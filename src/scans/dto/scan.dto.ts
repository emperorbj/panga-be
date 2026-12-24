import { ApiProperty } from '@nestjs/swagger';
import {
  HttpMethod,
  ScanProblem,
  ScanStatus,
} from '../../generated/prisma/client.js';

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

export class ScanResultDto {
  @ApiProperty({ enum: HttpMethod, enumName: 'HttpMethod' })
  method: HttpMethod;

  @ApiProperty({ example: '/orders' })
  path: string;

  @ApiProperty({ type: Number, nullable: true, example: 200 })
  statusCode: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 85,
    description: 'How long the API took to start answering',
  })
  latencyMs: number | null;

  @ApiProperty({
    enum: ScanProblem,
    enumName: 'ScanProblem',
    nullable: true,
    description: 'Why the endpoint was skipped or gave no result, or null',
  })
  problem: ScanProblem | null;
}

export class ScanDetailsDto extends ScanDto {
  @ApiProperty({ type: [ScanResultDto] })
  results: ScanResultDto[];
}
