import { ApiProperty } from '@nestjs/swagger';

export class LoginResponseDto {
  @ApiProperty({ description: 'Send as: Authorization: Bearer <accessToken>' })
  accessToken: string;

  @ApiProperty({ example: 900, description: 'Token lifetime in seconds' })
  expiresIn: number;
}
