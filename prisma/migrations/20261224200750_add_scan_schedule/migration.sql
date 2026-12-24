-- CreateEnum
CREATE TYPE "ScanSchedule" AS ENUM ('OFF', 'DAILY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "ScanTrigger" AS ENUM ('MANUAL', 'SCHEDULED');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'SCHEDULE_CHANGED';

-- AlterTable
ALTER TABLE "apis" ADD COLUMN     "next_scan_at" TIMESTAMPTZ(3),
ADD COLUMN     "schedule" "ScanSchedule" NOT NULL DEFAULT 'OFF';

-- AlterTable
ALTER TABLE "scans" ADD COLUMN     "trigger" "ScanTrigger" NOT NULL DEFAULT 'MANUAL';

-- CreateIndex
CREATE INDEX "apis_next_scan_at_idx" ON "apis"("next_scan_at");
