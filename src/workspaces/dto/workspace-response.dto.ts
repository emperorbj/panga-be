import { ApiProperty } from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client.js';

export class WorkspaceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Shop Team' })
  name: string;

  @ApiProperty()
  createdAt: Date;
}

export class WorkspaceMemberDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'ada@shop.com' })
  email: string;

  @ApiProperty({ enum: Role, enumName: 'Role' })
  role: Role;

  @ApiProperty()
  joinedAt: Date;
}

export class WorkspaceDetailsDto extends WorkspaceResponseDto {
  @ApiProperty({ type: [WorkspaceMemberDto] })
  members: WorkspaceMemberDto[];
}
