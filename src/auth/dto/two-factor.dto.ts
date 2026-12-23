import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class EnrollTwoFactorDto {
  @ApiProperty({ example: 'correct-horse-battery', maxLength: 128 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;
}

export class EnrollTwoFactorResponseDto {
  @ApiProperty({
    example: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    description: 'For typing into the app when scanning is not possible',
  })
  secret: string;

  @ApiProperty({
    example: 'otpauth://totp/Panga:ada%40shop.com?secret=JBSWY3DP...',
    description: 'Show this as a QR code',
  })
  uri: string;
}

export class ConfirmTwoFactorDto {
  @ApiProperty({ example: '123456', description: 'Code from the app' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code: string;
}

export class ConfirmTwoFactorResponseDto {
  @ApiProperty({
    example: ['7KQ2M-XW9RT', 'H4TNP-3VBCD'],
    description: '10 codes, shown only this once. Each works one time',
  })
  recoveryCodes: string[];
}

export class DisableTwoFactorDto {
  @ApiProperty({
    example: '123456',
    description: 'Code from the app, or a recovery code',
    maxLength: 20,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code: string;
}
