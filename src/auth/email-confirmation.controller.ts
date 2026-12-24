import { CurrentUser, Public } from '@nestjs/authentication';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ApiProtected } from '../common/api-protected.decorator.js';
import { ConfirmEmailDto, EmailSentDto } from './dto/email-confirmation.dto.js';
import { EmailConfirmationService } from './email-confirmation.service.js';
import type { AuthUser } from './jwt-auth.provider.js';

@Controller('auth/email-confirmation')
export class EmailConfirmationController {
  constructor(private readonly confirmations: EmailConfirmationService) {}

  @Post('confirm')
  @Public()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Confirm your email with the token we sent (no login needed)',
  })
  @ApiNoContentResponse({ description: 'Confirmed' })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['token must be a string'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiNotFoundResponse({
    description: 'Unknown, used or expired token',
    example: {
      message: 'Token is invalid or has expired',
      error: 'Not Found',
      statusCode: 404,
    },
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many requests, try later',
    example: {
      statusCode: 429,
      message: 'ThrottlerException: Too Many Requests',
    },
  })
  async confirm(@Body() { token }: ConfirmEmailDto): Promise<void> {
    await this.confirmations.confirm(token);
  }

  @Post('resend')
  @HttpCode(200)
  @ApiTooManyRequestsResponse({
    description: 'Too many requests, or 5 confirmation emails in a day',
    example: {
      statusCode: 429,
      message: 'Too many confirmation emails today, try again tomorrow',
    },
  })
  @ApiProtected()
  @ApiOperation({ summary: 'Send yourself a new confirmation email' })
  @ApiOkResponse({ type: EmailSentDto })
  @ApiConflictResponse({
    description: 'Already confirmed',
    example: {
      message: 'Your email is already confirmed',
      error: 'Conflict',
      statusCode: 409,
    },
  })
  async resend(@CurrentUser() user: AuthUser): Promise<EmailSentDto> {
    return {
      emailSent: await this.confirmations.resend(user.id, user.email),
    };
  }
}
