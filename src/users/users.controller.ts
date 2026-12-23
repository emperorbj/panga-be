import { CurrentUser } from '@nestjs/authentication';
import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { MeResponseDto } from './dto/me-response.dto.js';
import { UsersService } from './users.service.js';

@ApiBearerAuth()
@Controller()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get the logged-in user and their workspaces' })
  @ApiOkResponse({ type: MeResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
    example: {
      message: 'token expired',
      error: 'Unauthorized',
      statusCode: 401,
    },
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many requests, try later',
    example: {
      statusCode: 429,
      message: 'ThrottlerException: Too Many Requests',
    },
  })
  getMe(@CurrentUser('id') userId: string): Promise<MeResponseDto> {
    return this.usersService.getProfile(userId);
  }
}
