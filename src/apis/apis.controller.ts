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
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { minutes, Throttle } from '@nestjs/throttler';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { RequireWorkspaceRole } from '../workspaces/workspace-role.guard.js';
import { ApisService } from './apis.service.js';
import { ApiDto, CreateApiDto, UpdateApiDto } from './dto/api.dto.js';
import { SaveCredentialDto } from './dto/credential.dto.js';
import { SetScheduleDto } from './dto/schedule.dto.js';
import { VerificationDto } from './dto/verification.dto.js';
import { VerificationService } from './verification.service.js';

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

export const invalidId = {
  description: 'apiId is not a UUID',
  example: {
    message: 'Validation failed (uuid is expected)',
    error: 'Bad Request',
    statusCode: 400,
  },
};

export const apiNotFound = {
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
  constructor(
    private readonly apisService: ApisService,
    private readonly verificationService: VerificationService,
  ) {}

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
    description:
      'Send only the fields you want to change. Moving to a different host or port removes the saved credential.',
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

  @Put(':apiId/credentials')
  @HttpCode(204)
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Save or replace the credential for scans (members and owners)',
    description: 'Stored encrypted and never sent back.',
  })
  @ApiNoContentResponse({ description: 'Saved' })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['secret must be plain text without spaces'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  async saveCredential(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Body() dto: SaveCredentialDto,
  ): Promise<void> {
    await this.apisService.saveCredential(workspaceId, apiId, dto);
  }

  @Delete(':apiId/credentials')
  @HttpCode(204)
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({ summary: 'Remove the saved credential (members and owners)' })
  @ApiNoContentResponse({ description: 'Removed' })
  @ApiBadRequestResponse(invalidId)
  async removeCredential(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<void> {
    await this.apisService.removeCredential(workspaceId, apiId);
  }

  @Put(':apiId/schedule')
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({
    summary: 'Turn scheduled scans on or off (members and owners)',
    description:
      'The first scan starts within 10 minutes. Keep the verification file online, because every scheduled scan checks it first.',
  })
  @ApiOkResponse({ type: ApiDto })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: [
        'schedule must be one of the following values: OFF, DAILY, WEEKLY',
      ],
      error: 'Bad Request',
      statusCode: 400,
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
  setSchedule(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
    @Body() { schedule }: SetScheduleDto,
  ): Promise<ApiDto> {
    return this.apisService.setSchedule(workspaceId, apiId, schedule);
  }

  @Get(':apiId/verification')
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({
    summary: "Get the code that proves you own the API's host",
    description:
      'Put the code in a text file at fileUrl, then call verify. One code covers all APIs on the same host.',
  })
  @ApiOkResponse({ type: VerificationDto })
  @ApiBadRequestResponse(invalidId)
  getVerification(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<VerificationDto> {
    return this.verificationService.get(workspaceId, apiId);
  }

  @Post(':apiId/verify')
  @HttpCode(200)
  // Each call makes us visit someone's server.
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @ApiNotFoundResponse(apiNotFound)
  @RequireWorkspaceRole('MEMBER')
  @ApiOperation({ summary: 'Check the verification file (members and owners)' })
  @ApiOkResponse({ type: VerificationDto })
  @ApiBadRequestResponse(invalidId)
  @ApiUnprocessableEntityResponse({
    description: 'Not verified. The message says what to fix',
    example: {
      message: 'File not found',
      error: 'Unprocessable Entity',
      statusCode: 422,
    },
  })
  verify(
    @Param('workspaceId') workspaceId: string,
    @Param('apiId', ParseUUIDPipe) apiId: string,
  ): Promise<VerificationDto> {
    return this.verificationService.verify(workspaceId, apiId);
  }
}
