-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'HOST_VERIFIED';

-- CreateTable
CREATE TABLE "host_verifications" (
    "workspace_id" UUID NOT NULL,
    "host" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "host_verifications_pkey" PRIMARY KEY ("workspace_id","host")
);

-- AddForeignKey
ALTER TABLE "host_verifications" ADD CONSTRAINT "host_verifications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
