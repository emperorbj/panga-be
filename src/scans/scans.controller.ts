import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { apiNotFound, invalidId } from '../apis/apis.controller.js';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { RequireWorkspaceRole } from '../workspaces/workspace-role.guard.js';
import { ScanDetailsDto, ScanDto } from './dto/scan.dto.js';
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
      'Answers at once, and the scan runs in the background. Sends GET requests only, one at a time and at most 2 per second, to at most 200 endpoints. An endpoint that needs a login gets 3: with the saved key, without a key and with a made-up one. Two more requests check the API as a whole. These can show up as failed logins in the logs of the API.',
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

  @Get()
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({ summary: "List an API's latest 50 scans, newest first" })
  @ApiOkResponse({ type: [ScanDto] })
  @ApiBadRequestResponse(invalidId)
  @ApiNotFoundResponse(apiNotFound)
  list(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<ScanDto[]> {
    return this.scansService.list(workspaceId, apiId);
  }

  @Get(':scanId')
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({
    summary: 'Show one scan with its changes, findings and results',
    description: 'While the scan is running, shows the results so far.',
  })
  @ApiOkResponse({ type: ScanDetailsDto })
  @ApiBadRequestResponse({
    ...invalidId,
    description: 'apiId or scanId is not a UUID',
  })
  @ApiNotFoundResponse({
    description: 'No such workspace, API or scan, or you are not a member',
    example: { message: 'Scan not found', error: 'Not Found', statusCode: 404 },
  })
  get(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Param('scanId', ParseUUIDPipe) scanId: string,
  ): Promise<ScanDetailsDto> {
    return this.scansService.get(workspaceId, apiId, scanId);
  }
}
