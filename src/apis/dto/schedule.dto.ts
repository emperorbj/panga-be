import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { ScanSchedule } from '../../generated/prisma/client.js';

export class SetScheduleDto {
  @ApiProperty({ enum: ScanSchedule, enumName: 'ScanSchedule' })
  @IsEnum(ScanSchedule)
  schedule: ScanSchedule;
}
