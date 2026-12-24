import { ApiProperty } from '@nestjs/swagger';
import { HttpMethod } from '../../generated/prisma/client.js';

export class EndpointDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: HttpMethod, enumName: 'HttpMethod' })
  method: HttpMethod;

  @ApiProperty({ example: '/orders/{id}' })
  path: string;

  @ApiProperty({ description: 'Whether the file says it needs a login' })
  requiresAuth: boolean;
}
