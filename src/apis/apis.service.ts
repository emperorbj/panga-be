import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateApiDto, UpdateApiDto } from './dto/api.dto.js';

const apiFields = {
  id: true,
  name: true,
  baseUrl: true,
  environment: true,
  createdAt: true,
} as const;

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
  constructor(private readonly prisma: PrismaService) {}

  async create(workspaceId: string, dto: CreateApiDto) {
    const { name, baseUrl, environment } = dto;
    try {
      return await this.prisma.api.create({
        data: { workspaceId, name, baseUrl, environment },
        select: apiFields,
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
    try {
      return await this.prisma.api.update({
        where: { id, workspaceId },
        data: dto,
        select: apiFields,
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  async remove(workspaceId: string, id: string) {
    const { count } = await this.prisma.api.deleteMany({
      where: { id, workspaceId },
    });
    if (count === 0) {
      throw new NotFoundException('API not found');
    }
  }
}
