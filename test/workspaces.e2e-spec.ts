import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('Workspaces (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let owner: { id: string; token: string };
  let outsider: { id: string; token: string };

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;

  // Skips register and login, which have their own tests.
  const createUser = async (label: string) => {
    const { id } = await prisma.user.create({
      data: { email: `${label}-${runId}@example.test`, passwordHash: 'unused' },
    });
    const { accessToken } = await app.get(TokenService).issue(id);
    return { id, token: accessToken };
  };

  const createMember = async (role: Role) => {
    const user = await createUser(role.toLowerCase());
    await prisma.membership.create({
      data: { userId: user.id, workspaceId, role },
    });
    return user;
  };

  const get = (id: string, token: string) =>
    request(app.getHttpServer())
      .get(`/workspaces/${id}`)
      .set('Authorization', `Bearer ${token}`);

  const rename = (token: string, newName: string) =>
    request(app.getHttpServer())
      .patch(`/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: newName });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    owner = await createUser('owner');
    outsider = await createUser('outsider');
    const response = await request(app.getHttpServer())
      .post('/workspaces')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: ` ${name} ` })
      .expect(201);
    workspaceId = response.body.id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name: { contains: runId } } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('makes the creator the owner', async () => {
    const response = await get(workspaceId, owner.token).expect(200);

    expect(response.body).toEqual({
      id: workspaceId,
      name,
      createdAt: expect.any(String),
      members: [
        {
          userId: owner.id,
          email: `owner-${runId}@example.test`,
          role: 'OWNER',
          joinedAt: expect.any(String),
        },
      ],
    });
  });

  it('needs a logged-in user', async () => {
    await request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}`)
      .expect(401);
  });

  it('gives outsiders the same answer as a workspace that does not exist', async () => {
    const notTheirs = await get(workspaceId, outsider.token).expect(404);
    const missing = await get(randomUUID(), outsider.token).expect(404);
    const invalid = await get('not-an-id', outsider.token).expect(404);

    expect(notTheirs.body).toEqual(missing.body);
    expect(invalid.body).toEqual(missing.body);
    await rename(outsider.token, `Taken ${runId}`).expect(404);
  });

  it.each(['VIEWER', 'MEMBER'] as const)(
    'lets a %s view but not rename',
    async (role) => {
      const user = await createMember(role);

      await get(workspaceId, user.token).expect(200);
      await rename(user.token, `Changed ${runId}`).expect(403);
    },
  );

  it('lets the owner rename, but not to a blank name', async () => {
    const response = await rename(owner.token, `Renamed ${runId}`).expect(200);
    expect(response.body.name).toBe(`Renamed ${runId}`);

    await rename(owner.token, '   ').expect(400);
  });
});
