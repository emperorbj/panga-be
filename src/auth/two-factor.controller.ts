import { CurrentUser } from '@nestjs/authentication';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { minutes, Throttle } from '@nestjs/throttler';
import {
  ConfirmTwoFactorDto,
  ConfirmTwoFactorResponseDto,
  DisableTwoFactorDto,
  EnrollTwoFactorDto,
  EnrollTwoFactorResponseDto,
} from './dto/two-factor.dto.js';
import { TwoFactorService } from './two-factor.service.js';

@ApiBearerAuth()
@ApiUnauthorizedResponse({
  description: 'Missing, invalid or expired token',
  example: { message: 'token expired', error: 'Unauthorized', statusCode: 401 },
})
@ApiTooManyRequestsResponse({
  description: 'Too many attempts, try later',
  example: {
    statusCode: 429,
    message: 'ThrottlerException: Too Many Requests',
  },
})
@Throttle({ default: { limit: 10, ttl: minutes(15) } })
@Controller('auth/2fa')
export class TwoFactorController {
  constructor(private readonly twoFactorService: TwoFactorService) {}

  @Post('enroll')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start turning on 2FA and get the QR code link' })
  @ApiOkResponse({ type: EnrollTwoFactorResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['password must be a string'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiForbiddenResponse({
    description: 'Wrong password',
    example: { message: 'Wrong password', error: 'Forbidden', statusCode: 403 },
  })
  @ApiConflictResponse({
    description: '2FA is already on',
    example: {
      message: 'Authenticator already enrolled',
      error: 'Conflict',
      statusCode: 409,
    },
  })
  enroll(
    @CurrentUser('id') userId: string,
    @Body() dto: EnrollTwoFactorDto,
  ): Promise<EnrollTwoFactorResponseDto> {
    return this.twoFactorService.enroll(userId, dto.password);
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn on 2FA with a code from the app',
    description: 'Logs out every device. Log in again with a code.',
  })
  @ApiOkResponse({ type: ConfirmTwoFactorResponseDto })
  @ApiBadRequestResponse({
    description: 'Wrong code, or 2FA setup was not started',
    example: { message: 'Invalid code', error: 'Bad Request', statusCode: 400 },
  })
  confirm(
    @CurrentUser('id') userId: string,
    @Body() dto: ConfirmTwoFactorDto,
  ): Promise<ConfirmTwoFactorResponseDto> {
    return this.twoFactorService.confirm(userId, dto.code);
  }

  @Post('disable')
  @HttpCode(204)
  @ApiOperation({ summary: 'Turn off 2FA with an app or recovery code' })
  @ApiNoContentResponse({ description: '2FA is off' })
  @ApiBadRequestResponse({
    description: 'Wrong code, or 2FA is not on',
    example: { message: 'Invalid code', error: 'Bad Request', statusCode: 400 },
  })
  async disable(
    @CurrentUser('id') userId: string,
    @Body() dto: DisableTwoFactorDto,
  ): Promise<void> {
    await this.twoFactorService.disable(userId, dto.code);
  }
}
