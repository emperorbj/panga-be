import { ApiProperty, PickType } from '@nestjs/swagger';
import {
  FindingChange,
  HttpMethod,
  ScanProblem,
  ScanStatus,
  ScanTrigger,
} from '../../generated/prisma/client.js';
import { SEVERITIES, type Severity } from '../rules.js';

export class ScanDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ScanTrigger, enumName: 'ScanTrigger' })
  trigger: ScanTrigger;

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

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 60,
    description: 'The security score after this scan, or null if not completed',
  })
  score: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 12,
    description: 'How many endpoints answered, or null if not completed',
  })
  checkedEndpoints: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 14 })
  totalEndpoints: number | null;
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

  @ApiProperty({
    example: '/orders',
    description: 'The path, or * for the whole API',
  })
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

export class ScanChangeDto extends PickType(FindingDto, [
  'rule',
  'severity',
  'title',
  'method',
  'path',
]) {
  @ApiProperty({ enum: FindingChange, enumName: 'FindingChange' })
  change: FindingChange;

  @ApiProperty({ format: 'uuid' })
  findingId: string;
}

export class ScanDetailsDto extends ScanDto {
  @ApiProperty({
    type: [ScanChangeDto],
    description: 'What is new, fixed or back since the scan before',
  })
  changes: ScanChangeDto[];

  @ApiProperty({
    type: [FindingDto],
    description: 'Everything this scan saw, most serious first',
  })
  findings: FindingDto[];

  @ApiProperty({ type: [ScanResultDto] })
  results: ScanResultDto[];
}
