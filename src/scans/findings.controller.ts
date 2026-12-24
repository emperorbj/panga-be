import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { apiNotFound, invalidId } from '../apis/apis.controller.js';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { RequireWorkspaceRole } from '../workspaces/workspace-role.guard.js';
import {
  FindingFilterDto,
  ScoreDto,
  TrackedFindingDto,
  UpdateFindingDto,
} from './dto/finding.dto.js';
import { FindingsService } from './findings.service.js';

@ApiProtected()
@Controller('workspaces/:workspaceId/apis/:apiId')
export class FindingsController {
  constructor(private readonly findingsService: FindingsService) {}

  @Get('findings')
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({
    summary: "List an API's findings, most serious first",
    description:
      'Each problem is listed once, however many scans have seen it. Without filters, fixed findings are included.',
  })
  @ApiOkResponse({ type: [TrackedFindingDto] })
  @ApiBadRequestResponse({
    ...invalidId,
    description: 'apiId is not a UUID, or a filter is invalid',
  })
  @ApiNotFoundResponse(apiNotFound)
  list(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Query() filter: FindingFilterDto,
  ): Promise<TrackedFindingDto[]> {
    return this.findingsService.list(workspaceId, apiId, filter);
  }

  @Patch('findings/:findingId')
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Change the status of a finding (members and owners)',
    description:
      'Only a scan can mark a finding as FIXED. An accepted risk stays accepted until a user changes it.',
  })
  @ApiOkResponse({ type: TrackedFindingDto })
  @ApiBadRequestResponse({
    description: 'The status or reason is invalid, or an id is not a UUID',
    example: {
      message: ['reason should not be empty'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiNotFoundResponse({
    description: 'No such workspace, API or finding, or you are not a member',
    example: {
      message: 'Finding not found',
      error: 'Not Found',
      statusCode: 404,
    },
  })
  @ApiConflictResponse({
    description: 'A scan has already marked it as fixed',
    example: {
      message: 'This finding is already fixed',
      error: 'Conflict',
      statusCode: 409,
    },
  })
  update(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Param('findingId', ParseUUIDPipe) findingId: string,
    @Body() body: UpdateFindingDto,
  ): Promise<TrackedFindingDto> {
    return this.findingsService.update(workspaceId, apiId, findingId, body);
  }

  @Get('score')
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({ summary: "Show an API's security score and its trend" })
  @ApiOkResponse({ type: ScoreDto })
  @ApiBadRequestResponse(invalidId)
  @ApiNotFoundResponse(apiNotFound)
  getScore(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<ScoreDto> {
    return this.findingsService.getScore(workspaceId, apiId);
  }
}
