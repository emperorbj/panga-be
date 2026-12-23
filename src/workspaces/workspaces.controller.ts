import { CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { WorkspaceNameDto } from './dto/workspace-name.dto.js';
import {
  WorkspaceDetailsDto,
  WorkspaceResponseDto,
} from './dto/workspace-response.dto.js';
import { RequireWorkspaceRole } from './workspace-role.guard.js';
import { WorkspacesService } from './workspaces.service.js';

const invalidName = {
  description: 'Invalid input',
  example: {
    message: ['name must be longer than or equal to 1 characters'],
    error: 'Bad Request',
    statusCode: 400,
  },
};

@ApiProtected()
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a workspace and become its owner' })
  @ApiCreatedResponse({ type: WorkspaceResponseDto })
  @ApiBadRequestResponse(invalidName)
  create(
    @CurrentUser('id') userId: string,
    @Body() dto: WorkspaceNameDto,
  ): Promise<WorkspaceResponseDto> {
    return this.workspacesService.create(userId, dto.name);
  }

  @Get(':workspaceId')
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({ summary: 'Get a workspace and its members' })
  @ApiOkResponse({ type: WorkspaceDetailsDto })
  getDetails(
    @Param('workspaceId') workspaceId: string,
  ): Promise<WorkspaceDetailsDto> {
    return this.workspacesService.getDetails(workspaceId);
  }

  @Patch(':workspaceId')
  @RequireWorkspaceRole('OWNER')
  @ApiOperation({ summary: 'Rename a workspace (owners only)' })
  @ApiOkResponse({ type: WorkspaceResponseDto })
  @ApiBadRequestResponse(invalidName)
  rename(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: WorkspaceNameDto,
  ): Promise<WorkspaceResponseDto> {
    return this.workspacesService.rename(workspaceId, dto.name);
  }
}
