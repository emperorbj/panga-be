import { ApiProperty } from '@nestjs/swagger';
import { IsObject, IsUrl, MaxLength } from 'class-validator';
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

export class EndpointSummaryDto {
  @ApiProperty({ enum: HttpMethod, enumName: 'HttpMethod' })
  method: HttpMethod;

  @ApiProperty({ example: '/orders/{id}' })
  path: string;

  @ApiProperty({ description: 'Whether the file says it needs a login' })
  requiresAuth: boolean;
}

export class EndpointDto extends EndpointSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
    example: { id: '1' },
    description: 'The example values a scan uses in the path, or null',
  })
  pathValues: Record<string, string> | null;
}

export class SavePathValuesDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { id: '1' },
    description:
      'One value for each name in the path, or {} to remove the saved values',
  })
  @IsObject()
  values: Record<string, unknown>;
}

export class EndpointChangesDto {
  @ApiProperty({ type: [EndpointSummaryDto] })
  added: EndpointSummaryDto[];

  @ApiProperty({ type: [EndpointSummaryDto] })
  removed: EndpointSummaryDto[];

  @ApiProperty({
    type: [EndpointSummaryDto],
    description: 'Their requiresAuth is different now. Shows the new value',
  })
  changed: EndpointSummaryDto[];
}
