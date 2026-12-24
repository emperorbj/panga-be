import { Module } from '@nestjs/common';
import { FindingsController } from './findings.controller.js';
import { FindingsService } from './findings.service.js';
import { ScanQueueModule } from './scan-queue.js';
import { ScansController } from './scans.controller.js';
import { ScansService } from './scans.service.js';

@Module({
  imports: [ScanQueueModule],
  controllers: [ScansController, FindingsController],
  providers: [ScansService, FindingsService],
})
export class ScansModule {}
