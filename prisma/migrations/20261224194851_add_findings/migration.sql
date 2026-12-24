-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'ACCEPTED_RISK', 'FIXED');

-- CreateEnum
CREATE TYPE "FindingChange" AS ENUM ('NEW', 'FIXED', 'REOPENED');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'FINDING_STATUS_CHANGED';

-- AlterTable
ALTER TABLE "scans" ADD COLUMN     "checked_endpoints" INTEGER,
ADD COLUMN     "score" INTEGER,
ADD COLUMN     "total_endpoints" INTEGER;

-- CreateTable
CREATE TABLE "findings" (
    "id" UUID NOT NULL,
    "api_id" UUID NOT NULL,
    "method" "HttpMethod" NOT NULL,
    "path" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "status" "FindingStatus" NOT NULL DEFAULT 'OPEN',
    "status_reason" TEXT,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scan_changes" (
    "scan_id" UUID NOT NULL,
    "finding_id" UUID NOT NULL,
    "change" "FindingChange" NOT NULL,

    CONSTRAINT "scan_changes_pkey" PRIMARY KEY ("scan_id","finding_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "findings_api_id_method_path_rule_key" ON "findings"("api_id", "method", "path", "rule");

-- CreateIndex
CREATE INDEX "scan_changes_finding_id_idx" ON "scan_changes"("finding_id");

-- AddForeignKey
ALTER TABLE "findings" ADD CONSTRAINT "findings_api_id_fkey" FOREIGN KEY ("api_id") REFERENCES "apis"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scan_changes" ADD CONSTRAINT "scan_changes_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scan_changes" ADD CONSTRAINT "scan_changes_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "findings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
