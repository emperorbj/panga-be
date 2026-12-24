import { Module } from '@nestjs/common';
import { EmailSender } from '../email/email-sender.js';
import { InvitationsController } from './invitations.controller.js';
import { InvitationsService } from './invitations.service.js';
import { MembersController } from './members.controller.js';
import { MembersService } from './members.service.js';
import { WorkspacesController } from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';

@Module({
  controllers: [WorkspacesController, InvitationsController, MembersController],
  providers: [
    EmailSender,
    WorkspacesService,
    InvitationsService,
    MembersService,
  ],
})
export class WorkspacesModule {}
