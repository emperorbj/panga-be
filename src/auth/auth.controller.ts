import { Public } from '@nestjs/authentication';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { hours, minutes, SkipThrottle, Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterResponseDto } from './dto/register-response.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { TokenResponseDto } from './dto/token-response.dto.js';

@Public()
@ApiTooManyRequestsResponse({
  description: 'Too many attempts, try later',
  example: {
    statusCode: 429,
    message: 'ThrottlerException: Too Many Requests',
  },
})
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @SkipThrottle({ account: true })
  @Throttle({ default: { limit: 20, ttl: hours(1) } })
  @ApiOperation({
    summary: 'Register a user and create their first workspace',
    description:
      'Also sends an email with a token to confirm the address. Without confirming, a user gets no alerts and cannot send invitation emails.',
  })
  @ApiCreatedResponse({ type: RegisterResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['email must be an email'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiConflictResponse({
    description: 'Email already registered',
    example: {
      message: 'Email is already registered',
      error: 'Conflict',
      statusCode: 409,
    },
  })
  register(@Body() dto: RegisterDto): Promise<RegisterResponseDto> {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: minutes(15) } })
  @ApiOperation({ summary: 'Log in and get an access and refresh token' })
  @ApiOkResponse({ type: TokenResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['email must be an email'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiUnauthorizedResponse({
    description:
      'Wrong email or password, or a 2FA code is needed (errorCode mfa_required)',
    examples: {
      wrongPassword: {
        summary: 'Wrong email or password',
        value: {
          message: 'Invalid email or password',
          error: 'Unauthorized',
          statusCode: 401,
        },
      },
      codeNeeded: {
        summary: '2FA code missing',
        value: {
          message: 'Second factor required',
          error: 'mfa_required',
          statusCode: 401,
          errorCode: 'mfa_required',
        },
      },
    },
  })
  login(@Body() dto: LoginDto): Promise<TokenResponseDto> {
    return this.authService.login(dto);
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Swap a refresh token for a new pair of tokens' })
  @ApiOkResponse({ type: TokenResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['refreshToken must be a string'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  @ApiUnauthorizedResponse({
    description: 'Unknown, expired, already used or logged-out refresh token',
    example: {
      message: 'Refresh token invalid',
      error: 'Unauthorized',
      statusCode: 401,
    },
  })
  refresh(@Body() dto: RefreshTokenDto): Promise<TokenResponseDto> {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Log out this device by cancelling its tokens' })
  @ApiNoContentResponse({ description: 'Logged out' })
  @ApiBadRequestResponse({
    description: 'Invalid input',
    example: {
      message: ['refreshToken must be a string'],
      error: 'Bad Request',
      statusCode: 400,
    },
  })
  async logout(@Body() dto: RefreshTokenDto): Promise<void> {
    await this.authService.logout(dto.refreshToken);
  }
}
