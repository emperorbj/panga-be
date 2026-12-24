import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createSecretToken, hashToken } from '../common/secret-token.js';
import { EmailSender } from '../email/email-sender.js';
import { PrismaService } from '../prisma/prisma.service.js';

const ONE_DAY = 24 * 60 * 60 * 1000;
const MAX_EMAILS_PER_DAY = 5;

/** A new token for the email, and what to save about it. */
export function createConfirmation() {
  const { token, tokenHash } = createSecretToken();
  return {
    token,
    saved: { tokenHash, expiresAt: new Date(Date.now() + ONE_DAY) },
  };
}

@Injectable()
export class EmailConfirmationService {
  private readonly logger = new Logger(EmailConfirmationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailSender: EmailSender,
  ) {}

  /** Sends a new token. Older ones keep working until they expire. */
  async resend(userId: string, email: string): Promise<boolean> {
    const { token, saved } = createConfirmation();

    await this.prisma.$transaction(async (tx) => {
      // Locks the user, so requests at the same time are counted one by one.
      const [user] = await tx.$queryRaw<{ confirmed: boolean }[]>`
        SELECT email_confirmed_at IS NOT NULL AS confirmed FROM users
        WHERE id = ${userId}::uuid
        FOR UPDATE`;
      if (user?.confirmed) {
        throw new ConflictException('Your email is already confirmed');
      }

      // Each one lives for a day, so the ones left are from the last day.
      await tx.emailConfirmation.deleteMany({
        where: { userId, expiresAt: { lte: new Date() } },
      });
      const sent = await tx.emailConfirmation.count({ where: { userId } });
      if (sent >= MAX_EMAILS_PER_DAY) {
        throw new HttpException(
          'Too many confirmation emails today, try again tomorrow',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await tx.emailConfirmation.create({ data: { userId, ...saved } });
    });

    return this.send(email, token);
  }

  /** Returns false if it could not be sent. The user can ask for another. */
  async send(email: string, token: string): Promise<boolean> {
    try {
      await this.emailSender.send({
        to: [email],
        subject: 'Confirm your email for panga',
        text: [
          'Someone created a panga account with this email address.',
          'If it was you, confirm your email in panga with this token:',
          token,
          'It expires after 24 hours. If it was not you, ignore this email.',
        ].join('\n\n'),
      });
      return true;
    } catch (error) {
      this.logger.error('Could not send a confirmation email', error);
      return false;
    }
  }

  async confirm(token: string): Promise<void> {
    const confirmation = await this.prisma.emailConfirmation.findUnique({
      where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
    });
    if (!confirmation) {
      throw new NotFoundException('Token is invalid or has expired');
    }
    await this.prisma.user.update({
      where: { id: confirmation.userId },
      data: {
        emailConfirmedAt: new Date(),
        emailConfirmations: { deleteMany: {} },
      },
    });
  }
}
