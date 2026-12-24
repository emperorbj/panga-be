import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

// No shutdown hooks on purpose: they would wait for running scans, which can
// take minutes. A stopped scan continues when a worker picks it up again.
await NestFactory.createApplicationContext(WorkerModule);
new Logger('Worker').log('Waiting for scans');
