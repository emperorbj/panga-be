import { ApiProperty } from '@nestjs/swagger';

export class RegisterResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'ada@shop.com' })
  email: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({
    description:
      'Whether we sent the confirmation email. If false, log in and ask for another',
  })
  emailSent: boolean;
}
