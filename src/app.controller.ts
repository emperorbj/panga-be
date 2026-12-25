import { Public } from '@nestjs/authentication';
import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { HealthDto } from './health.dto.js';

@Public()
@Controller()
export class AppController {
  /**
   * Doesn't ask the database. A restart wouldn't fix a database that is down,
   * and asking every 30 seconds would never let Neon sleep.
   */
  @Get('health')
  @SkipThrottle({ default: true, account: true })
  @ApiOperation({ summary: 'Check that the API is running' })
  @ApiOkResponse({ type: HealthDto })
  getHealth(): HealthDto {
    return { status: 'ok' };
  }
}
