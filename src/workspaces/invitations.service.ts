import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/jwt-auth.provider.js';
import { createSecretToken, hashToken } from '../common/secret-token.js';
import { EmailSender } from '../email/email-sender.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateInvitationDto } from './dto/invitation.dto.js';

const ONE_DAY = 24 * 60 * 60 * 1000;
const SEVEN_DAYS = 7 * ONE_DAY;
const MAX_EMAILS_PER_DAY = 20;

const invitationFields = {
  id: true,
  role: true,
  createdAt: true,
  expiresAt: true,
} as const;

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly emailSender: EmailSender,
  ) {}

  async create(
    workspaceId: string,
    { role, email }: CreateInvitationDto,
    user: AuthUser,
  ) {
    if (email) {
      if (!user.emailConfirmedAt) {
        throw new ForbiddenException('Confirm your own email first');
      }
      await this.checkEmailLimit(workspaceId);
    }
    const { token, tokenHash } = createSecretToken();

    const { workspace, ...invitation } = await this.prisma.$transaction(
      async (tx) => {
        const invitation = await tx.workspaceInvitation.create({
          data: {
            workspaceId,
            role,
            tokenHash,
            expiresAt: new Date(Date.now() + SEVEN_DAYS),
          },
          select: {
            ...invitationFields,
            workspace: { select: { name: true } },
          },
        });
        await this.audit.record(tx, {
          workspaceId,
          action: 'INVITATION_CREATED',
          targetId: invitation.id,
          details: { role, ...(email && { email }) },
        });
        return invitation;
      },
    );

    // After the transaction, so we never send a token that isn't saved.
    const emailSent = email
      ? await this.sendEmail(email, workspace.name, token)
      : false;
    return { ...invitation, token, emailSent };
  }

  /** Stops people from using panga to send spam. */
  private async checkEmailLimit(workspaceId: string): Promise<void> {
    // The audit log also has the invitations that were cancelled.
    const sent = await this.prisma.auditLog.count({
      where: {
        workspaceId,
        action: 'INVITATION_CREATED',
        createdAt: { gt: new Date(Date.now() - ONE_DAY) },
        details: { path: ['email'], string_contains: '@' },
      },
    });
    if (sent >= MAX_EMAILS_PER_DAY) {
      throw new HttpException(
        {
          message: `This workspace has sent ${MAX_EMAILS_PER_DAY} invitation emails today`,
          error: 'Too Many Requests',
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async sendEmail(
    to: string,
    workspaceName: string,
    token: string,
  ): Promise<boolean> {
    try {
      await this.emailSender.send({
        to: [to],
        subject: `Join ${workspaceName} on panga`,
        text: [
          `You are invited to join ${workspaceName} on panga.`,
          'Log in to panga, or create an account, and accept the invitation with this token:',
          token,
          'It works once and expires after 7 days. If you did not expect this email, you can ignore it.',
        ].join('\n\n'),
      });
      return true;
    } catch (error) {
      // The invitation still works: the owner can share the token.
      this.logger.error('Could not send an invitation email', error);
      return false;
    }
  }

  list(workspaceId: string) {
    return this.prisma.workspaceInvitation.findMany({
      where: { workspaceId, expiresAt: { gt: new Date() } },
      select: invitationFields,
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancel(workspaceId: string, invitationId: string) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.workspaceInvitation.deleteMany({
        where: { id: invitationId, workspaceId },
      });
      if (count === 0) {
        throw new NotFoundException('Invitation not found');
      }
      await this.audit.record(tx, {
        workspaceId,
        action: 'INVITATION_CANCELLED',
        targetId: invitationId,
      });
    });
  }

  async accept(userId: string, token: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const invitation = await tx.workspaceInvitation.findUnique({
          where: {
            tokenHash: hashToken(token),
            expiresAt: { gt: new Date() },
          },
          select: {
            id: true,
            role: true,
            workspace: { select: { id: true, name: true } },
          },
        });
        if (!invitation) {
          throw new NotFoundException('Invitation is invalid or has expired');
        }
        // Two people can both find it, but only one can delete it. That is
        // what makes it work only once.
        const { count } = await tx.workspaceInvitation.deleteMany({
          where: { id: invitation.id },
        });
        if (count === 0) {
          throw new NotFoundException('Invitation is invalid or has expired');
        }
        const { role, workspace } = invitation;
        await tx.membership.create({
          data: { userId, workspaceId: workspace.id, role },
        });
        await this.audit.record(tx, {
          workspaceId: workspace.id,
          action: 'MEMBER_JOINED',
          targetId: userId,
          details: { role },
        });
        return { ...workspace, role };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('You are already in this workspace');
      }
      throw error;
    }
  }
}
