import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { RegisterDto } from './register.dto.js';

export class LoginDto extends PickType(RegisterDto, ['email']) {
  @ApiProperty({ example: 'correct-horse-battery', maxLength: 128 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;

  @ApiPropertyOptional({
    example: '123456',
    description: 'Only with 2FA on: a code from the app, or a recovery code',
    maxLength: 20,
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string;
}
