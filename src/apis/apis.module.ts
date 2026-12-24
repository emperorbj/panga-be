import { Module } from '@nestjs/common';
import { ApisController } from './apis.controller.js';
import { ApisService } from './apis.service.js';
import { CredentialCipher } from './credential-cipher.js';
import { EndpointsController } from './endpoints.controller.js';
import { EndpointsService } from './endpoints.service.js';
import { VerificationService } from './verification.service.js';

@Module({
  controllers: [ApisController, EndpointsController],
  providers: [
    ApisService,
    CredentialCipher,
    EndpointsService,
    VerificationService,
  ],
  exports: [CredentialCipher],
})
export class ApisModule {}
