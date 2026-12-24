import { ApiProperty } from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client.js';

export class MyWorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Shop Team' })
  name: string;

  @ApiProperty({ enum: Role, enumName: 'Role' })
  role: Role;
}

export class MeResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'ada@shop.com' })
  email: string;

  @ApiProperty()
  emailConfirmed: boolean;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  twoFactorEnabled: boolean;

  @ApiProperty({ type: [MyWorkspaceDto] })
  workspaces: MyWorkspaceDto[];
}
