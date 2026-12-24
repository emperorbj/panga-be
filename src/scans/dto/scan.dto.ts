import { ApiProperty } from '@nestjs/swagger';
import {
  HttpMethod,
  ScanProblem,
  ScanStatus,
} from '../../generated/prisma/client.js';
import { SEVERITIES, type Severity } from '../rules.js';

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

export class FindingDto {
  @ApiProperty({ example: 'AUTH_NOT_ENFORCED' })
  rule: string;

  @ApiProperty({ enum: SEVERITIES, enumName: 'Severity' })
  severity: Severity;

  @ApiProperty({ example: 'Answers without a login' })
  title: string;

  @ApiProperty({ enum: HttpMethod, enumName: 'HttpMethod' })
  method: HttpMethod;

  @ApiProperty({ example: '/orders' })
  path: string;

  @ApiProperty({
    example: 'Returned 200 without a key',
    description: 'What we saw, with private data hidden',
  })
  evidence: string;

  @ApiProperty({ example: 'Check the key or token before returning any data.' })
  advice: string;

  @ApiProperty({ example: 'API2:2023 Broken Authentication' })
  owasp: string;
}

export class ScanDetailsDto extends ScanDto {
  @ApiProperty({
    type: [FindingDto],
    description: 'What is wrong, most serious first',
  })
  findings: FindingDto[];

  @ApiProperty({ type: [ScanResultDto] })
  results: ScanResultDto[];
}
