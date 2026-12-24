import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ConfirmEmailDto {
  @ApiProperty({ description: 'The token from the email' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token: string;
}

export class EmailSentDto {
  @ApiProperty({
    description: 'False if sending failed. Then try again later',
  })
  emailSent: boolean;
}
