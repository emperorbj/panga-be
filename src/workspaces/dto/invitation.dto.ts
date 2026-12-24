import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Role } from '../../generated/prisma/client.js';

const INVITABLE_ROLES = [Role.MEMBER, Role.VIEWER];

export class CreateInvitationDto {
  @ApiProperty({ enum: INVITABLE_ROLES, example: 'MEMBER' })
  @IsIn(INVITABLE_ROLES)
  role: Role;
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
}

export class AcceptInvitationDto {
  @ApiProperty({ description: 'The token from the invite link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token: string;
}
