import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Role } from '../../generated/prisma/client.js';

const INVITABLE_ROLES = [Role.MEMBER, Role.VIEWER];

export class CreateInvitationDto {
  @ApiProperty({ enum: INVITABLE_ROLES, example: 'MEMBER' })
  @IsIn(INVITABLE_ROLES)
  role: Role;

  @ApiPropertyOptional({
    example: 'tunde@shop.com',
    format: 'email',
    maxLength: 254,
    description: 'Also sends the token to this address',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email?: string;
}

export class InvitationDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: Role, enumName: 'Role' })
  role: Role;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  expiresAt: Date;
}

export class CreatedInvitationDto extends InvitationDto {
  @ApiProperty({ description: 'Put this in the invite link. Shown only once' })
  token: string;

  @ApiProperty({
    description:
      'False if you gave no email, or if sending failed. Then share the token yourself',
  })
  emailSent: boolean;
}

export class AcceptInvitationDto {
  @ApiProperty({ description: 'The token from the invite link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token: string;
}
