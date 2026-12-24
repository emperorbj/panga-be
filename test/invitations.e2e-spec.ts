import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('Workspace invitations (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let ownerToken: string;

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;

  // Skips register and login, which have their own tests.
  const createUser = async (role?: Role) => {
    const { id } = await prisma.user.create({
      data: {
        email: `${randomUUID()}-${runId}@example.test`,
        passwordHash: 'unused',
        memberships: role && { create: { workspaceId, role } },
      },
    });
    return (await app.get(TokenService).issue(id)).accessToken;
  };

  const send = (
    method: 'get' | 'post' | 'delete',
    path: string,
    token: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const invite = async (role: Role = 'MEMBER') => {
    const response = await send(
      'post',
      `/workspaces/${workspaceId}/invitations`,
      ownerToken,
      { role },
    ).expect(201);
    return response.body as { id: string; token: string };
  };

  const accept = (userToken: string, token: string) =>
    send('post', '/invitations/accept', userToken, { token });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    ({ id: workspaceId } = await prisma.workspace.create({ data: { name } }));
    ownerToken = await createUser('OWNER');
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('lets someone join with the invited role', async () => {
    const { token } = await invite('VIEWER');
    const response = await accept(await createUser(), token).expect(200);

    expect(response.body).toEqual({ id: workspaceId, name, role: 'VIEWER' });
  });

  it('lets only one of two people use the same link', async () => {
    const [first, second] = [await createUser(), await createUser()];

    // One try could pass by luck, so race for 20 links.
    for (let i = 0; i < 20; i++) {
      const { token } = await invite();
      const responses = await Promise.all([
        accept(first, token),
        accept(second, token),
      ]);
      expect(
        responses.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([200, 404]);

      await prisma.membership.deleteMany({
        where: { workspaceId, role: 'MEMBER' },
      });
    }
  });

  it('keeps the link unused when a member tries to accept it', async () => {
    const { token } = await invite();

    await accept(ownerToken, token).expect(409);
    await accept(await createUser(), token).expect(200);
  });

  it('rejects expired and unknown links', async () => {
    const { id, token } = await invite();
    await prisma.workspaceInvitation.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const user = await createUser();

    await accept(user, token).expect(404);
    await accept(user, 'not-a-real-token').expect(404);
  });

  it('lists open invitations without their tokens, and cancels them', async () => {
    const { id, token } = await invite();
    const path = `/workspaces/${workspaceId}/invitations`;

    const response = await send('get', path, ownerToken).expect(200);
    expect(response.body).toContainEqual(expect.objectContaining({ id }));
    expect(JSON.stringify(response.body)).not.toContain(token);

    await send('delete', `${path}/${id}`, ownerToken).expect(204);
    await send('delete', `${path}/${id}`, ownerToken).expect(404);
    await accept(await createUser(), token).expect(404);
  });

  it('cannot invite an owner', async () => {
    await send('post', `/workspaces/${workspaceId}/invitations`, ownerToken, {
      role: 'OWNER',
    }).expect(400);
  });

  it.each([
    ['MEMBER', 403],
    ['VIEWER', 403],
    [undefined, 404],
  ] as const)('keeps out a user with role %s', async (role, status) => {
    const { id } = await invite();
    const user = await createUser(role);
    const path = `/workspaces/${workspaceId}/invitations`;

    await send('post', path, user, { role: 'MEMBER' }).expect(status);
    await send('get', path, user).expect(status);
    await send('delete', `${path}/${id}`, user).expect(status);
  });

  it("cannot cancel another workspace's invitation", async () => {
    const { id } = await invite();
    const otherOwner = await createUser();
    const other = await send('post', '/workspaces', otherOwner, {
      name,
    }).expect(201);

    await send(
      'delete',
      `/workspaces/${other.body.id}/invitations/${id}`,
      otherOwner,
    ).expect(404);
  });
});
