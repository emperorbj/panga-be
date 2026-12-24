import { randomUUID } from 'node:crypto';
import { AuthenticationContext, TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { MembersService } from './../src/workspaces/members.service.js';

describe('Workspace members (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let owner: { id: string; token: string };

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
    const { accessToken } = await app.get(TokenService).issue(id);
    return { id, token: accessToken };
  };

  const send = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    token: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/workspaces/${workspaceId}${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const changeRole = (token: string, userId: string, role: string) =>
    send('patch', `/members/${userId}`, token, { role });

  const remove = (token: string, userId: string) =>
    send('delete', `/members/${userId}`, token);

  const leave = (token: string) => send('post', '/leave', token);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  // Each test gets its own workspace with one owner.
  beforeEach(async () => {
    ({ id: workspaceId } = await prisma.workspace.create({ data: { name } }));
    owner = await createUser('OWNER');
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('changes a role, which takes effect at once', async () => {
    const viewer = await createUser('VIEWER');
    await send('get', '/invitations', viewer.token).expect(403);

    await changeRole(owner.token, viewer.id, 'OWNER').expect(204);

    await send('get', '/invitations', viewer.token).expect(200);
  });

  it('removes a member, who loses access at once', async () => {
    const member = await createUser('MEMBER');

    await remove(owner.token, member.id).expect(204);

    await send('get', '', member.token).expect(404);
    await remove(owner.token, member.id).expect(404);
  });

  it.each(['MEMBER', 'VIEWER'] as const)('lets a %s leave', async (role) => {
    const user = await createUser(role);

    await leave(user.token).expect(204);
    await send('get', '', user.token).expect(404);
  });

  it('protects the last owner', async () => {
    await createUser('MEMBER');

    await leave(owner.token).expect(409);
    await remove(owner.token, owner.id).expect(409);
    await changeRole(owner.token, owner.id, 'MEMBER').expect(409);
    await changeRole(owner.token, owner.id, 'OWNER').expect(204);
  });

  it('lets an owner leave when there is another one', async () => {
    await createUser('OWNER');

    await leave(owner.token).expect(204);
  });

  it('keeps one owner when both leave at the same moment', async () => {
    const members = app.get(MembersService);
    const auth = app.get(AuthenticationContext);

    // One try could pass by luck, so race 20 pairs of owners.
    for (let i = 0; i < 20; i++) {
      const workspace = await prisma.workspace.create({ data: { name } });
      const owners = [await createUser(), await createUser()];
      await prisma.membership.createMany({
        data: owners.map(({ id }) => ({
          userId: id,
          workspaceId: workspace.id,
          role: 'OWNER' as const,
        })),
      });

      const results = await Promise.allSettled(
        owners.map(({ id }) =>
          auth.run({ user: { id } }, () => members.remove(workspace.id, id)),
        ),
      );
      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
    }
  });

  it('rejects invalid roles and ids', async () => {
    const member = await createUser('MEMBER');

    await changeRole(owner.token, member.id, 'ADMIN').expect(400);
    await changeRole(owner.token, 'not-an-id', 'MEMBER').expect(400);
    await remove(owner.token, 'not-an-id').expect(400);
  });

  it.each([
    ['MEMBER', 403],
    ['VIEWER', 403],
    [undefined, 404],
  ] as const)('keeps out a user with role %s', async (role, status) => {
    const user = await createUser(role);

    await changeRole(user.token, user.id, 'OWNER').expect(status);
    await remove(user.token, owner.id).expect(status);
  });

  it("cannot touch another workspace's members", async () => {
    const outsider = await createUser();

    await leave(outsider.token).expect(404);
    await changeRole(owner.token, outsider.id, 'VIEWER').expect(404);
    await remove(owner.token, outsider.id).expect(404);
  });
});
