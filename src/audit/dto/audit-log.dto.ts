import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { AuditAction, type Prisma } from '../../generated/prisma/client.js';

export class AuditLogQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'nextCursor from the page before. Leave out for the first',
  })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class AuditActorDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'ada@shop.com' })
  email: string;
}

export class AuditEntryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: AuditAction, enumName: 'AuditAction' })
  action: AuditAction;

  @ApiProperty({
    type: AuditActorDto,
    nullable: true,
    description: 'Who did it, or null if their account was deleted',
  })
  actor: AuditActorDto | null;

  @ApiProperty({
    format: 'uuid',
    description: 'The member, invitation, API or workspace that changed',
  })
  targetId: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    example: { role: 'VIEWER' },
    description: 'The new values, or null',
  })
  details: Prisma.JsonValue;

  @ApiProperty()
  createdAt: Date;
}

export class AuditLogPageDto {
  @ApiProperty({ type: [AuditEntryDto] })
  entries: AuditEntryDto[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Send as cursor for the next page. Null on the last page',
  })
  nextCursor: string | null;
}
