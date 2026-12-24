import { ApiProperty } from '@nestjs/swagger';
import { IsUrl, MaxLength } from 'class-validator';
import { HttpMethod } from '../../generated/prisma/client.js';

export class OpenApiLinkDto {
  @ApiProperty({
    example: 'https://api.shop.com/openapi.json',
    description: 'A public https address, without a login',
    maxLength: 2048,
  })
  @IsUrl(
    { protocols: ['https'], require_protocol: true, disallow_auth: true },
    { message: 'url must be an https address without a login' },
  )
  @MaxLength(2048)
  url: string;
}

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
