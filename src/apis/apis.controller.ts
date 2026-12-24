import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { RequireWorkspaceRole } from '../workspaces/workspace-role.guard.js';
import { ApisService } from './apis.service.js';
import { ApiDto, CreateApiDto, UpdateApiDto } from './dto/api.dto.js';

const invalidInput = {
  description: 'Invalid input',
  example: {
    message: [
      'baseUrl must be an https address without a login, query or fragment',
    ],
    error: 'Bad Request',
    statusCode: 400,
  },
};

const invalidId = {
  description: 'apiId is not a UUID',
  example: {
    message: 'Validation failed (uuid is expected)',
    error: 'Bad Request',
    statusCode: 400,
  },
};

const apiNotFound = {
  description: 'No such workspace or API, or you are not a member',
  example: { message: 'API not found', error: 'Not Found', statusCode: 404 },
};

const duplicateUrl = {
  description: 'Base URL already registered in this workspace',
  example: {
    message: 'This workspace already has this base URL',
    error: 'Conflict',
    statusCode: 409,
  },
};

@ApiProtected()
@Controller('workspaces/:workspaceId/apis')
export class ApisController {
  constructor(private readonly apisService: ApisService) {}

  @Post()
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({ summary: 'Register an API (members and owners)' })
  @ApiCreatedResponse({ type: ApiDto })
  @ApiBadRequestResponse(invalidInput)
  @ApiConflictResponse(duplicateUrl)
  create(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateApiDto,
  ): Promise<ApiDto> {
    return this.apisService.create(workspaceId, dto);
  }

  @Get()
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({ summary: "List a workspace's APIs" })
  @ApiOkResponse({ type: [ApiDto] })
  list(@Param('workspaceId') workspaceId: string): Promise<ApiDto[]> {
    return this.apisService.list(workspaceId);
  }

  @Get(':apiId')
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({ summary: 'Get one API' })
  @ApiOkResponse({ type: ApiDto })
  @ApiBadRequestResponse(invalidId)
  get(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<ApiDto> {
    return this.apisService.get(workspaceId, apiId);
  }

  @Patch(':apiId')
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Edit an API (members and owners)',
    description: 'Send only the fields you want to change.',
  })
  @ApiOkResponse({ type: ApiDto })
  @ApiBadRequestResponse(invalidInput)
  @ApiConflictResponse(duplicateUrl)
  update(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Body() dto: UpdateApiDto,
  ): Promise<ApiDto> {
    return this.apisService.update(workspaceId, apiId, dto);
  }

  @Delete(':apiId')
  @HttpCode(204)
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({ summary: 'Delete an API (members and owners)' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiBadRequestResponse(invalidId)
  async remove(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<void> {
    await this.apisService.remove(workspaceId, apiId);
  }
}
