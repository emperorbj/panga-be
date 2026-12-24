import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Prisma, type ScanSchedule } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CredentialCipher } from './credential-cipher.js';
import type { CreateApiDto, UpdateApiDto } from './dto/api.dto.js';
import type { SaveCredentialDto } from './dto/credential.dto.js';
import { isHostVerified } from './is-host-verified.js';

const apiFields = {
  id: true,
  name: true,
  baseUrl: true,
  environment: true,
  credentialType: true,
  credentialHeader: true,
  schedule: true,
  nextScanAt: true,
  createdAt: true,
} as const;

const NO_CREDENTIAL = {
  credentialType: null,
  credentialHeader: null,
  credentialEncrypted: null,
};

/** Turns the database errors we expect into clear replies. */
function toHttpError(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2025') {
      return new NotFoundException('API not found');
    }
    if (error.code === 'P2002') {
      return new ConflictException('This workspace already has this base URL');
    }
  }
  return error;
}

// Every query includes workspaceId, so an API's id is useless in another
// workspace.
@Injectable()
export class ApisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cipher: CredentialCipher,
    private readonly audit: AuditService,
  ) {}

  async create(workspaceId: string, dto: CreateApiDto) {
    const { name, baseUrl, environment } = dto;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const api = await tx.api.create({
          data: { workspaceId, name, baseUrl, environment },
          select: apiFields,
        });
        await this.audit.record(tx, {
          workspaceId,
          action: 'API_CREATED',
          targetId: api.id,
          details: { name, baseUrl, environment },
        });
        return api;
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  list(workspaceId: string) {
    return this.prisma.api.findMany({
      where: { workspaceId },
      select: apiFields,
      orderBy: { createdAt: 'asc' },
    });
  }

  async get(workspaceId: string, id: string) {
    const api = await this.prisma.api.findUnique({
      where: { id, workspaceId },
      select: apiFields,
    });
    if (!api) {
      throw new NotFoundException('API not found');
    }
    return api;
  }

  async update(workspaceId: string, id: string, dto: UpdateApiDto) {
    const { name, baseUrl, environment } = dto;
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Never send a saved credential to a server it wasn't meant for.
        const moved =
          baseUrl && (await this.isNewServer(tx, workspaceId, id, baseUrl));

        const api = await tx.api.update({
          where: { id, workspaceId },
          data: {
            name,
            baseUrl,
            environment,
            ...(moved ? NO_CREDENTIAL : {}),
          },
          select: apiFields,
        });
        await this.audit.record(tx, {
          workspaceId,
          action: 'API_UPDATED',
          targetId: id,
          details: { name, baseUrl, environment },
        });
        return api;
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  /** Turns scheduled scans on or off. The first one starts right away. */
  async setSchedule(workspaceId: string, id: string, schedule: ScanSchedule) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const api = await tx.api.findUniqueOrThrow({
          where: { id, workspaceId },
          select: apiFields,
        });
        if (api.schedule === schedule) {
          return api;
        }
        const { baseUrl } = api;
        const isOff = schedule === 'OFF';
        if (!isOff && !(await isHostVerified(tx, { workspaceId, baseUrl }))) {
          throw new UnprocessableEntityException(
            'Verify that you own this host before scanning it',
          );
        }

        await this.audit.record(tx, {
          workspaceId,
          action: 'SCHEDULE_CHANGED',
          targetId: id,
          details: { schedule },
        });
        return tx.api.update({
          where: { id, workspaceId },
          data: { schedule, nextScanAt: isOff ? null : new Date() },
          select: apiFields,
        });
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  async saveCredential(
    workspaceId: string,
    id: string,
    { type, headerName, secret }: SaveCredentialDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.setCredential(tx, workspaceId, id, {
        credentialType: type,
        credentialHeader: type === 'API_KEY' ? headerName : null,
        credentialEncrypted: this.cipher.encrypt(secret, id),
      });
      await this.audit.record(tx, {
        workspaceId,
        action: 'CREDENTIAL_SAVED',
        targetId: id,
        details: { type },
      });
    });
  }

  async removeCredential(workspaceId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.setCredential(tx, workspaceId, id, NO_CREDENTIAL);
      await this.audit.record(tx, {
        workspaceId,
        action: 'CREDENTIAL_REMOVED',
        targetId: id,
      });
    });
  }

  async remove(workspaceId: string, id: string) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const { name, baseUrl } = await tx.api.delete({
          where: { id, workspaceId },
          select: { name: true, baseUrl: true },
        });
        await this.audit.record(tx, {
          workspaceId,
          action: 'API_DELETED',
          targetId: id,
          details: { name, baseUrl },
        });
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private async setCredential(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    id: string,
    data: Prisma.ApiUpdateManyMutationInput,
  ) {
    const { count } = await tx.api.updateMany({
      where: { id, workspaceId },
      data,
    });
    if (count === 0) {
      throw new NotFoundException('API not found');
    }
  }

  private async isNewServer(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    id: string,
    baseUrl: string,
  ) {
    // Locks the API, so its address can't change between this check and the
    // update.
    const [current] = await tx.$queryRaw<{ base_url: string }[]>`
      SELECT base_url FROM apis
      WHERE id = ${id}::uuid AND workspace_id = ${workspaceId}::uuid
      FOR UPDATE`;

    return (
      current && new URL(current.base_url).origin !== new URL(baseUrl).origin
    );
  }
}
