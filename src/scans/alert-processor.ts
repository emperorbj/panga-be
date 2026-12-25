import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { EmailSender } from '../email/email-sender.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { writeAlertEmail } from './alert-email.js';
import { bySeverity, describeFinding } from './describe-finding.js';
import { ALERT_QUEUE, QUIET_WORKER, type ScanJob } from './scan-queue.js';

/** Emails the owners when a scan found something serious. */
@Processor(ALERT_QUEUE, QUIET_WORKER)
export class AlertProcessor extends WorkerHost {
  private readonly logger = new Logger(AlertProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailSender: EmailSender,
  ) {
    super();
  }

  async process(job: Job<ScanJob>): Promise<void> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: job.data.scanId },
      select: {
        changes: {
          where: { change: { in: ['NEW', 'REOPENED'] } },
          select: { finding: true },
        },
        api: {
          select: {
            name: true,
            workspace: {
              select: {
                memberships: {
                  where: {
                    role: 'OWNER',
                    // Others may have typed someone else's address.
                    user: { emailConfirmedAt: { not: null } },
                  },
                  select: { user: { select: { email: true } } },
                },
              },
            },
          },
        },
      },
    });
    const serious = (scan?.changes ?? [])
      .flatMap(({ finding }) => describeFinding(finding))
      .filter(({ severity }) => severity === 'CRITICAL' || severity === 'HIGH')
      .sort(bySeverity);
    if (!scan || serious.length === 0) {
      return;
    }

    const { name, workspace } = scan.api;
    const to = workspace.memberships.map(({ user }) => user.email);
    if (to.length === 0) {
      return;
    }
    await this.emailSender.send({
      to,
      ...writeAlertEmail(name, serious),
    });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<ScanJob> | undefined, error: Error): void {
    this.logger.error(
      `Could not send the alert for scan ${job?.data.scanId}`,
      error.stack,
    );
  }
}
