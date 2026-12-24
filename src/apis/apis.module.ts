import { Module } from '@nestjs/common';
import { ApisController } from './apis.controller.js';
import { ApisService } from './apis.service.js';

@Module({
  controllers: [ApisController],
  providers: [ApisService],
})
export class ApisModule {}
