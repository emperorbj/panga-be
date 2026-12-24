import { Module } from '@nestjs/common';
import { ApisModule } from '../apis/apis.module.js';
import { ScanRunner } from './scan-runner.js';

@Module({
  imports: [ApisModule],
  providers: [ScanRunner],
})
export class ScansModule {}
