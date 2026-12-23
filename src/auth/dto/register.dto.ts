import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { IsWorkspaceName } from '../../workspaces/dto/workspace-name.decorator.js';

export class RegisterDto {
  @ApiProperty({ example: 'ada@shop.com', format: 'email', maxLength: 254 })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({
    example: 'correct-horse-battery',
    minLength: 12,
    maxLength: 128,
  })
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password: string;

  @IsWorkspaceName()
  workspaceName: string;
}
