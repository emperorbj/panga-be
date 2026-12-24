import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { FindingStatus } from '../../generated/prisma/client.js';
import { SEVERITIES, type Severity } from '../rules.js';
import { FindingDto } from './scan.dto.js';

const STATUSES = Object.values(FindingStatus);
// Only a scan can say that something is fixed.
const USER_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'ACCEPTED_RISK'] as const;

export class TrackedFindingDto extends FindingDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: FindingStatus, enumName: 'FindingStatus' })
  status: FindingStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'This is our public support address',
    description: 'What a user wrote about the status, or null',
  })
  statusReason: string | null;

  @ApiProperty()
  firstSeenAt: Date;

  @ApiProperty()
  lastSeenAt: Date;
}

export class FindingFilterDto {
  @ApiPropertyOptional({ enum: FindingStatus, enumName: 'FindingStatus' })
  @IsOptional()
  @IsIn(STATUSES)
  status?: FindingStatus;

  @ApiPropertyOptional({ enum: SEVERITIES, enumName: 'Severity' })
  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: Severity;
}

const EXPORT_FORMATS = ['json', 'csv', 'html'] as const;

export class ExportFindingsDto extends FindingFilterDto {
  @ApiProperty({ enum: EXPORT_FORMATS })
  @IsIn(EXPORT_FORMATS)
  format: (typeof EXPORT_FORMATS)[number];
}

export class UpdateFindingDto {
  @ApiProperty({ enum: USER_STATUSES })
  @IsIn(USER_STATUSES)
  status: (typeof USER_STATUSES)[number];

  @ApiPropertyOptional({
    maxLength: 500,
    example: 'This is our public support address',
    description: 'Required for ACCEPTED_RISK',
  })
  @ValidateIf(
    ({ status, reason }: UpdateFindingDto) =>
      status === 'ACCEPTED_RISK' || reason !== undefined,
  )
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason?: string;
}

export class ScorePointDto {
  @ApiProperty({ format: 'uuid' })
  scanId: string;

  @ApiProperty({ example: 60 })
  score: number;

  @ApiProperty({ example: 12 })
  checkedEndpoints: number;

  @ApiProperty({ example: 14 })
  totalEndpoints: number;

  @ApiProperty()
  finishedAt: Date;
}

export class ScoreDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    example: 75,
    description:
      'From 0 to 100, right now. Null until a scan has completed. Fixed findings and accepted risks do not count.',
  })
  score: number | null;

  @ApiProperty({
    type: [ScorePointDto],
    description: 'The score after each of the latest 50 scans, newest first',
  })
  trend: ScorePointDto[];
}
