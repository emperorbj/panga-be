import { getClientIp } from './client-ip.js';

describe('getClientIp', () => {
  const req = { ip: '10.0.0.5', headers: { 'x-client-ip': '203.0.113.7' } };

  afterEach(() => vi.unstubAllEnvs());

  it('uses the header when it is turned on', () => {
    vi.stubEnv('CLIENT_IP_HEADER', 'x-client-ip');

    expect(getClientIp(req)).toBe('203.0.113.7');
    expect(getClientIp({ ...req, headers: {} })).toBe('10.0.0.5');
  });

  it('ignores the header otherwise, because anyone can send it', () => {
    vi.stubEnv('CLIENT_IP_HEADER', undefined);

    expect(getClientIp(req)).toBe('10.0.0.5');
  });
});
