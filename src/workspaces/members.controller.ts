import { CurrentUser } from '@nestjs/authentication';
import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { ChangeRoleDto } from './dto/change-role.dto.js';
import { MembersService } from './members.service.js';
import { RequireWorkspaceRole } from './workspace-role.guard.js';

const memberNotFound = {
  description: 'No such workspace or member, or you are not a member',
  example: {
    message: 'Member not found',
    error: 'Not Found',
    statusCode: 404,
  },
};

@ApiProtected()
@ApiConflictResponse({
  description: 'This is the last owner',
  example: {
    message: 'A workspace needs at least one owner',
    error: 'Conflict',
    statusCode: 409,
  },
})
@Controller('workspaces/:workspaceId')
export class MembersController {
  constructor(private readonly membersService: MembersService) {}

  @Patch('members/:userId')
  @HttpCode(204)
  @ApiNotFoundResponse(memberNotFound)
  @RequireWorkspaceRole('OWNER')
  @ApiOperation({ summary: "Change a member's role (owners only)" })
  @ApiNoContentResponse({ description: 'Role changed' })
  @ApiBadRequestResponse({
    description: 'Invalid role, or userId is not a UUID',
    example: {
      message: [
        'role must be one of the following values: OWNER, MEMBER, VIEWER',
      ],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  async changeRole(
    @Param('workspaceId') workspaceId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ChangeRoleDto,
  ): Promise<void> {
    await this.membersService.changeRole(workspaceId, userId, dto.role);
  }

  @Delete('members/:userId')
  @HttpCode(204)
  @ApiNotFoundResponse(memberNotFound)
  @RequireWorkspaceRole('OWNER')
  @ApiOperation({ summary: 'Remove a member (owners only)' })
  @ApiNoContentResponse({ description: 'Removed' })
  @ApiBadRequestResponse({
    description: 'userId is not a UUID',
    example: {
      message: 'Validation failed (uuid is expected)',
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  async remove(
    @Param('workspaceId') workspaceId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    await this.membersService.remove(workspaceId, userId);
  }

  @Post('leave')
  @HttpCode(204)
  @RequireWorkspaceRole('VIEWER')
  @ApiOperation({ summary: 'Leave a workspace' })
  @ApiNoContentResponse({ description: 'You left' })
  async leave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ): Promise<void> {
    await this.membersService.remove(workspaceId, userId);
  }
}
