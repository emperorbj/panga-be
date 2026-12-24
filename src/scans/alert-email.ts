import type { HttpMethod } from '../generated/prisma/client.js';
import { WHOLE_API } from './api-rules.js';
import type { Severity } from './rules.js';

const MAX_LISTED = 20;

interface AlertFinding {
  severity: Severity;
  title: string;
  method: HttpMethod;
  path: string;
  advice: string;
}

/** Leaves out the evidence, because emails get forwarded. */
export function writeAlertEmail(apiName: string, findings: AlertFinding[]) {
  const count =
    findings.length === 1
      ? '1 serious problem'
      : `${findings.length} serious problems`;
  const list = findings
    .slice(0, MAX_LISTED)
    .map(({ severity, title, method, path, advice }) => {
      const where = path === WHOLE_API ? 'The whole API' : `${method} ${path}`;
      return `${severity}: ${title}\n${where}\n${advice}`;
    });
  if (findings.length > MAX_LISTED) {
    list.push(`And ${findings.length - MAX_LISTED} more.`);
  }

  return {
    subject: `${count} found in ${apiName}`,
    text: [
      `The latest scan of ${apiName} found ${count}.`,
      ...list,
      'Open panga to see the details.',
    ].join('\n\n'),
  };
}
