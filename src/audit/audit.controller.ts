import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { RequireWorkspaceRole } from '../workspaces/workspace-role.guard.js';
import { AuditService } from './audit.service.js';
import { AuditLogPageDto, AuditLogQueryDto } from './dto/audit-log.dto.js';

@ApiProtected()
@Controller('workspaces/:workspaceId/audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequireWorkspaceRole('OWNER')
  @ApiOperation({
    summary: 'Show who changed what, newest first (owners only)',
    description: 'Returns 50 entries per page.',
  })
  @ApiOkResponse({ type: AuditLogPageDto })
  @ApiBadRequestResponse({
    description: 'cursor is not a UUID',
    example: {
      message: ['cursor must be a UUID'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  list(
    @Param('workspaceId') workspaceId: string,
    @Query() { cursor }: AuditLogQueryDto,
  ): Promise<AuditLogPageDto> {
    return this.auditService.list(workspaceId, cursor);
  }
}
