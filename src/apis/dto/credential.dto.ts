import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CredentialType } from '../../generated/prisma/client.js';

// These control the request itself, so a credential must not replace them.
const HEADER_NAME =
  /^(?!(?:host|connection|content-length|transfer-encoding|upgrade|expect|te|trailer)$)[\w-]+$/i;

export class SaveCredentialDto {
  @ApiProperty({ enum: CredentialType, enumName: 'CredentialType' })
  @IsEnum(CredentialType)
  type: CredentialType;

  @ApiProperty({
    required: false,
    example: 'X-API-Key',
    description: 'Required for API_KEY, ignored for BEARER',
    maxLength: 100,
  })
  @ValidateIf((dto: SaveCredentialDto) => dto.type === 'API_KEY')
  @Matches(HEADER_NAME, { message: 'headerName must be a valid header name' })
  @MaxLength(100)
  headerName?: string;

  @ApiProperty({
    example: 'my-test-token',
    description: 'The token or key itself, without "Bearer"',
    maxLength: 8192,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/^[\x21-\x7e]+$/, {
    message: 'secret must be plain text without spaces',
  })
  @MaxLength(8192)
  secret: string;
}
