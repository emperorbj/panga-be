import { ApiProperty } from '@nestjs/swagger';
import { ScanProblem, ScanStatus } from '../../generated/prisma/client.js';

export class ScanDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ScanStatus, enumName: 'ScanStatus' })
  status: ScanStatus;

  @ApiProperty({
    enum: ScanProblem,
    enumName: 'ScanProblem',
    nullable: true,
    description: 'Why the scan failed, or null',
  })
  problem: ScanProblem | null;

  @ApiProperty({ type: Date, nullable: true })
  certificateExpiresAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true })
  startedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null;
}
