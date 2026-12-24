import { Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { apiNotFound, invalidId } from '../apis/apis.controller.js';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { RequireWorkspaceRole } from '../workspaces/workspace-role.guard.js';
import { ScanDto } from './dto/scan.dto.js';
import { ScansService } from './scans.service.js';

@ApiProtected()
@Controller('workspaces/:workspaceId/apis/:apiId/scans')
export class ScansController {
  constructor(private readonly scansService: ScansService) {}

  @Post()
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Start a scan (members and owners)',
    description:
      'Answers at once, and the scan runs in the background. Sends GET requests only, one at a time and at most 2 per second, to at most 200 endpoints.',
  })
  @ApiCreatedResponse({ type: ScanDto, description: 'Waiting to run' })
  @ApiBadRequestResponse(invalidId)
  @ApiNotFoundResponse(apiNotFound)
  @ApiConflictResponse({
    description: 'A scan is already waiting or running',
    example: {
      message: 'This API is already being scanned',
      error: 'Conflict',
      statusCode: 409,
    },
  })
  @ApiUnprocessableEntityResponse({
    description: 'The host is not verified',
    example: {
      message: 'Verify that you own this host before scanning it',
      error: 'Unprocessable Entity',
      statusCode: 422,
    },
  })
  @ApiServiceUnavailableResponse({
    description: 'The queue is not available',
    example: {
      message: 'Scans are not available right now. Try again in a few minutes',
      error: 'Service Unavailable',
      statusCode: 503,
    },
  })
  start(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<ScanDto> {
    return this.scansService.start(workspaceId, apiId);
  }
}
