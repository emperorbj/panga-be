import { Module } from '@nestjs/common';
import { ApisController } from './apis.controller.js';
import { ApisService } from './apis.service.js';
import { CredentialCipher } from './credential-cipher.js';
import { VerificationService } from './verification.service.js';

@Module({
  controllers: [ApisController],
  providers: [ApisService, CredentialCipher, VerificationService],
})
export class ApisModule {}
