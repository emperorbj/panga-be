import { applyDecorators } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

/** Swagger docs shared by every route that needs a logged-in user. */
export const ApiProtected = () =>
  applyDecorators(
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      description: 'Missing, invalid or expired token',
      example: {
        message: 'token expired',
        error: 'Unauthorized',
        statusCode: 401,
      },
    }),
    ApiTooManyRequestsResponse({
      description: 'Too many requests, try later',
      example: {
        statusCode: 429,
        message: 'ThrottlerException: Too Many Requests',
      },
    }),
  );
