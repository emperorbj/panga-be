import type { Prisma } from '../generated/prisma/client.js';

export const getVerificationUrl = (host: string) =>
  `https://${host}/.well-known/panga-verification.txt`;

/** Whether the workspace has proved that it owns an API's host. */
export async function isHostVerified(
  db: Prisma.TransactionClient,
  { workspaceId, baseUrl }: { workspaceId: string; baseUrl: string },
): Promise<boolean> {
  const { host } = new URL(baseUrl);
  const verification = await db.hostVerification.findUnique({
    where: { workspaceId_host: { workspaceId, host } },
  });
  return Boolean(verification?.verifiedAt);
}
