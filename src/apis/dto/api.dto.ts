import { ApiProperty, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, MaxLength } from 'class-validator';
import { IsName } from '../../common/is-name.decorator.js';
import {
  CredentialType,
  Environment,
  ScanSchedule,
} from '../../generated/prisma/client.js';

/** Puts the address in one standard form, or returns '' if we don't accept it. */
function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return '';
  }
  const { protocol, username, password, search, hash, origin, pathname } =
    new URL(value);

  if (protocol !== 'https:' || username || password || search || hash) {
    return '';
  }
  return origin + pathname.replace(/\/+$/, '');
}

export class CreateApiDto {
  @IsName('Shop API')
  name: string;

  @ApiProperty({
    example: 'https://api.shop.com/v1',
    description: 'HTTPS only, without a login, query or fragment',
    maxLength: 2048,
  })
  @Transform(({ value }) => normalizeBaseUrl(value))
  @IsNotEmpty({
    message:
      'baseUrl must be an https address without a login, query or fragment',
  })
  @MaxLength(2048)
  baseUrl: string;

  @ApiProperty({ enum: Environment, enumName: 'Environment' })
  @IsEnum(Environment)
  environment: Environment;
}

// Fields can be left out, but by default null would also skip the checks.
export class UpdateApiDto extends PartialType(CreateApiDto, {
  skipNullProperties: false,
}) {}

export class ApiDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Shop API' })
  name: string;

  @ApiProperty({ example: 'https://api.shop.com/v1' })
  baseUrl: string;

  @ApiProperty({ enum: Environment, enumName: 'Environment' })
  environment: Environment;

  @ApiProperty({
    enum: CredentialType,
    enumName: 'CredentialType',
    nullable: true,
    description: 'The kind of credential saved, or null',
  })
  credentialType: CredentialType | null;

  @ApiProperty({ type: String, nullable: true, example: 'X-API-Key' })
  credentialHeader: string | null;

  @ApiProperty({ enum: ScanSchedule, enumName: 'ScanSchedule' })
  schedule: ScanSchedule;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'When the next scheduled scan is due, or null',
  })
  nextScanAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}
