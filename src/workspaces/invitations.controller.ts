import { CurrentUser } from '@nestjs/authentication';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '../auth/jwt-auth.provider.js';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { MyWorkspaceDto } from '../users/dto/me-response.dto.js';
import {
  AcceptInvitationDto,
  CreatedInvitationDto,
  CreateInvitationDto,
  InvitationDto,
} from './dto/invitation.dto.js';
import { InvitationsService } from './invitations.service.js';
import { RequireWorkspaceRole } from './workspace-role.guard.js';

@ApiProtected()
@Controller()
export class InvitationsController {
  constructor(private readonly invitationsService: InvitationsService) {}

  @Post('workspaces/:workspaceId/invitations')
  @ApiForbiddenResponse({
    description:
      'You are not an owner, or you gave an email without confirming your own',
    example: {
      message: 'Confirm your own email first',
      error: 'Forbidden',
      statusCode: 403,
    },
  })
  @RequireWorkspaceRole('OWNER')
  @ApiOperation({
    summary: 'Create an invite link token (owners only)',
    description:
      'Works once and expires after 7 days. With an email, panga also sends it, up to 20 times a day per workspace.',
  })
  @ApiCreatedResponse({ type: CreatedInvitationDto })
  @ApiTooManyRequestsResponse({
    description: 'Too many requests, or too many invitation emails today',
    example: {
      message: 'This workspace has sent 20 invitation emails today',
      error: 'Too Many Requests',
      statusCode: 429,
    },
  })
  @ApiBadRequestResponse({
    description: 'Invalid role or email',
    example: {
      message: ['role must be one of the following values: MEMBER, VIEWER'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  create(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateInvitationDto,
    @CurrentUser() user: AuthUser,
  ): Promise<CreatedInvitationDto> {
    return this.invitationsService.create(workspaceId, dto, user);
  }

  @Get('workspaces/:workspaceId/invitations')
  @RequireWorkspaceRole('OWNER')
  @ApiOperation({ summary: 'List open invitations (owners only)' })
  @ApiOkResponse({ type: [InvitationDto] })
  list(@Param('workspaceId') workspaceId: string): Promise<InvitationDto[]> {
    return this.invitationsService.list(workspaceId);
  }

  @Delete('workspaces/:workspaceId/invitations/:invitationId')
  @HttpCode(204)
  @ApiNotFoundResponse({
    description: 'No such workspace or invitation, or you are not a member',
    example: {
      message: 'Invitation not found',
      error: 'Not Found',
      statusCode: 404,
    },
  })
  @RequireWorkspaceRole('OWNER')
  @ApiOperation({ summary: 'Cancel an invitation (owners only)' })
  @ApiNoContentResponse({ description: 'Cancelled' })
  @ApiBadRequestResponse({
    description: 'invitationId is not a UUID',
    example: {
      message: 'Validation failed (uuid is expected)',
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  async cancel(
    @Param('workspaceId') workspaceId: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ): Promise<void> {
    await this.invitationsService.cancel(workspaceId, invitationId);
  }

  @Post('invitations/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Join a workspace with an invite token' })
  @ApiOkResponse({ type: MyWorkspaceDto })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['token must be a string'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiNotFoundResponse({
    description: 'Unknown, used, cancelled or expired invitation',
    example: {
      message: 'Invitation is invalid or has expired',
      error: 'Not Found',
      statusCode: 404,
    },
  })
  @ApiConflictResponse({
    description: 'Already a member. The invitation stays unused',
    example: {
      message: 'You are already in this workspace',
      error: 'Conflict',
      statusCode: 409,
    },
  })
  accept(
    @CurrentUser('id') userId: string,
    @Body() dto: AcceptInvitationDto,
  ): Promise<MyWorkspaceDto> {
    return this.invitationsService.accept(userId, dto.token);
  }
}
