import { execFileSync } from 'node:child_process';
import { lookup } from 'node:dns';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
  createServer as createHttpServer,
  type RequestListener,
  type Server as HttpServer,
} from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { isPublicAddress } from './public-address.js';
import { askPlainHttp, safeGet } from './safe-get.js';

vi.mock('node:dns', async (original) => ({
  ...(await original<typeof import('node:dns')>()),
  lookup: vi.fn(),
}));
vi.mock('./public-address.js', { spy: true });

const HOST = 'api.example.test';

describe('safeGet', () => {
  const dir = mkdtempSync(join(tmpdir(), 'safe-get-'));
  const originalCertificates = getCACertificates();
  let server: Server;
  let port: number;
  let handler: ReturnType<typeof vi.fn<RequestListener>>;

  const resolveTo = (...addresses: string[]) =>
    vi.mocked(lookup).mockImplementation(((
      _host: string,
      _options: object,
      callback: (error: null, addresses: object[]) => void,
    ) =>
      callback(
        null,
        addresses.map((address) => ({
          address,
          family: address.includes(':') ? 6 : 4,
        })),
      )) as never);

  // The test server runs on localhost, which is normally blocked.
  const allowLocalhost = () => vi.mocked(isPublicAddress).mockReturnValue(true);

  beforeAll(async () => {
    // A throwaway certificate for the test server.
    const key = join(dir, 'key.pem');
    const cert = join(dir, 'cert.pem');
    const options =
      `req -x509 -nodes -days 1 -newkey rsa:2048 -subj /CN=${HOST} ` +
      `-addext subjectAltName=DNS:${HOST}`;
    execFileSync(
      'openssl',
      options.split(' ').concat('-keyout', key, '-out', cert),
      { stdio: 'ignore' },
    );
    setDefaultCACertificates([readFileSync(cert, 'utf8')]);

    server = createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (req, res) => handler(req, res),
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    handler = vi.fn<RequestListener>((_req, res) => res.end('hello'));
    resolveTo('127.0.0.1');
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
    setDefaultCACertificates(originalCertificates);
    rmSync(dir, { recursive: true });
  });

  it('returns the status, headers and body', async () => {
    allowLocalhost();
    handler.mockImplementation((_req, res) =>
      res.writeHead(404, { 'x-test': 'yes' }).end('not here'),
    );

    const response = await safeGet(`https://${HOST}:${port}/path?a=1`);

    expect(response).toMatchObject({
      status: 404,
      headers: { 'x-test': 'yes' },
      body: 'not here',
    });
    expect(handler.mock.calls[0][0].url).toBe('/path?a=1');
    // Looked up once, so the address checked is the address used.
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('sends the headers it is given', async () => {
    allowLocalhost();

    await safeGet(`https://${HOST}:${port}`, {
      headers: { 'X-API-Key': 'secret' },
    });

    expect(handler.mock.calls[0][0].headers).toMatchObject({
      'x-api-key': 'secret',
      'user-agent': 'Panga',
    });
  });

  it('measures the answer time and reads the certificate', async () => {
    allowLocalhost();
    handler.mockImplementation((_req, res) => {
      setTimeout(() => res.end('slow'), 100);
    });

    const response = await safeGet(`https://${HOST}:${port}`);

    expect(response.latencyMs).toBeGreaterThanOrEqual(95);
    expect(response.latencyMs).toBeLessThan(1000);
    // The test certificate is valid for one day.
    const hoursLeft =
      (response.certificateExpiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hoursLeft).toBeGreaterThan(23);
    expect(hoursLeft).toBeLessThanOrEqual(24);
  });

  it.each([
    ['a private address', ['127.0.0.1']],
    ['AWS metadata', ['169.254.169.254']],
    ['a public and a private address', ['1.1.1.1', '127.0.0.1']],
  ])('blocks a name that points to %s', async (_label, addresses) => {
    resolveTo(...addresses);

    await expect(safeGet(`https://${HOST}:${port}`)).rejects.toMatchObject({
      reason: 'BLOCKED_ADDRESS',
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    '127.0.0.1',
    '2130706433', // other ways to write 127.0.0.1
    '0x7f.1',
    '[::1]',
    '[::ffff:127.0.0.1]',
  ])('blocks the address %s', async (host) => {
    await expect(safeGet(`https://${host}:${port}`)).rejects.toMatchObject({
      reason: 'BLOCKED_ADDRESS',
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('does not follow redirects', async () => {
    allowLocalhost();
    handler.mockImplementation((_req, res) =>
      res.writeHead(302, { location: `https://${HOST}:${port}/other` }).end(),
    );

    const response = await safeGet(`https://${HOST}:${port}`);

    expect(response.status).toBe(302);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('stops reading a response that is too large', async () => {
    allowLocalhost();
    handler.mockImplementation((_req, res) =>
      res.end(Buffer.alloc(2 * 1024 * 1024)),
    );

    await expect(safeGet(`https://${HOST}:${port}`)).rejects.toMatchObject({
      reason: 'TOO_LARGE',
      status: 200,
    });
  });

  it.each([
    ['never answers', () => {}],
    ['stops halfway', (_req, res) => res.write('hel')],
  ] satisfies [string, RequestListener][])(
    'gives up on a server that %s',
    async (_label, listener) => {
      allowLocalhost();
      handler.mockImplementation(listener);

      await expect(
        safeGet(`https://${HOST}:${port}`, { timeoutMs: 200 }),
      ).rejects.toMatchObject({ reason: 'TIMEOUT' });
    },
  );

  it('gives up on a slow name lookup', async () => {
    vi.mocked(lookup).mockImplementation((() => {}) as never);

    await expect(
      safeGet(`https://${HOST}`, { timeoutMs: 200 }),
    ).rejects.toMatchObject({
      reason: 'TIMEOUT',
    });
  });

  it('refuses a certificate for another name', async () => {
    allowLocalhost();

    await expect(
      safeGet(`https://other.example.test:${port}`),
    ).rejects.toMatchObject({ reason: 'INVALID_CERTIFICATE' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses a certificate from an unknown issuer', async () => {
    allowLocalhost();
    const trusted = getCACertificates();
    setDefaultCACertificates([]);

    try {
      await expect(safeGet(`https://${HOST}:${port}`)).rejects.toMatchObject({
        reason: 'INVALID_CERTIFICATE',
      });
    } finally {
      setDefaultCACertificates(trusted);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses plain http and dropped connections', async () => {
    allowLocalhost();
    handler.mockImplementation((req) => req.socket.destroy());

    for (const url of [`http://${HOST}`, `https://${HOST}:${port}`]) {
      await expect(safeGet(url)).rejects.toMatchObject({
        reason: 'UNREACHABLE',
      });
    }
  });

  describe('askPlainHttp', () => {
    let httpServer: HttpServer;
    let url: string;

    beforeAll(async () => {
      httpServer = createHttpServer((req, res) => handler(req, res));
      await new Promise<void>((done) =>
        httpServer.listen(0, '127.0.0.1', done),
      );
      url = `http://${HOST}:${(httpServer.address() as AddressInfo).port}`;
    });

    afterAll(() => {
      httpServer.closeAllConnections();
      httpServer.close();
    });

    it('returns the status and where it redirects to', async () => {
      allowLocalhost();
      expect(await askPlainHttp(`${url}/a`)).toEqual({ status: 200 });

      handler.mockImplementation((_req, res) =>
        res.writeHead(301, { location: 'https://a.example/' }).end(),
      );
      expect(await askPlainHttp(url)).toEqual({
        status: 301,
        location: 'https://a.example/',
      });
      expect(handler).toHaveBeenCalledTimes(2);
    });

    it('does not wait for the body', async () => {
      allowLocalhost();
      handler.mockImplementation((_req, res) => res.write('never ends'));

      expect(await askPlainHttp(url)).toEqual({ status: 200 });
    });

    it('never contacts a private address', async () => {
      expect(await askPlainHttp(url)).toBeNull();
      expect(await askPlainHttp(url.replace(HOST, '127.0.0.1'))).toBeNull();
      expect(handler).not.toHaveBeenCalled();
    });

    it('returns null when nothing answers', async () => {
      allowLocalhost();
      handler.mockImplementation(() => {});
      expect(await askPlainHttp(url, 200)).toBeNull();

      handler.mockImplementation((req) => req.socket.destroy());
      expect(await askPlainHttp(url)).toBeNull();
    });
  });
});
