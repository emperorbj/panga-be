import { ApiProperty } from '@nestjs/swagger';

export class VerificationDto {
  @ApiProperty({ example: 'api.shop.com' })
  host: string;

  @ApiProperty({
    example: 'https://api.shop.com/.well-known/panga-verification.txt',
    description: 'Where to put the file',
  })
  fileUrl: string;

  @ApiProperty({
    example: 'panga-3q2-7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    description: 'What to put in the file',
  })
  code: string;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'Null until verified',
  })
  verifiedAt: Date | null;
}
