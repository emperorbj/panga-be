import { UnprocessableEntityException } from '@nestjs/common';
import { safeGet, SafeGetError, type SafeGetFailure } from './safe-get.js';

const FAILURES: Record<SafeGetFailure, string> = {
  BLOCKED_ADDRESS: 'This host points to a private address',
  INVALID_CERTIFICATE: "Your server's https certificate is not valid",
  TIMEOUT: 'Your server took too long to answer',
  TOO_LARGE: 'The file is larger than 1 MB',
  UNREACHABLE:
    'Could not connect. Check the address and that your server is running',
};

function findProblem(status: number): string | null {
  if (status === 200) {
    return null;
  }
  if (status === 404) {
    return 'File not found';
  }
  if (status === 401 || status === 403) {
    return 'The file must be public, but your server refused access';
  }
  if (status >= 300 && status < 400) {
    return 'The file must not redirect to another address';
  }
  return `Your server answered with status ${status}`;
}

/**
 * Downloads a public file from an address a customer gave us. If it can't, it
 * answers 422 with a message that says what to fix.
 */
export async function downloadFile(url: string): Promise<string> {
  try {
    const { status, body } = await safeGet(url);
    const problem = findProblem(status);
    if (problem) {
      throw new UnprocessableEntityException(problem);
    }
    return body;
  } catch (error) {
    if (error instanceof SafeGetError) {
      throw new UnprocessableEntityException(FAILURES[error.reason]);
    }
    throw error;
  }
}
