-- CreateEnum
CREATE TYPE "ScanStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ScanProblem" AS ENUM ('BLOCKED_ADDRESS', 'INVALID_CERTIFICATE', 'TIMEOUT', 'TOO_LARGE', 'UNREACHABLE', 'NOT_GET', 'NEEDS_PATH_VALUE', 'LIMIT_REACHED', 'HOST_NOT_VERIFIED');

-- CreateTable
CREATE TABLE "scans" (
    "id" UUID NOT NULL,
    "api_id" UUID NOT NULL,
    "status" "ScanStatus" NOT NULL DEFAULT 'QUEUED',
    "problem" "ScanProblem",
    "certificate_expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "scans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scan_results" (
    "scan_id" UUID NOT NULL,
    "method" "HttpMethod" NOT NULL,
    "path" TEXT NOT NULL,
    "status_code" INTEGER,
    "latency_ms" INTEGER,
    "problem" "ScanProblem",

    CONSTRAINT "scan_results_pkey" PRIMARY KEY ("scan_id","method","path")
);

-- CreateIndex
CREATE INDEX "scans_api_id_idx" ON "scans"("api_id");

-- AddForeignKey
ALTER TABLE "scans" ADD CONSTRAINT "scans_api_id_fkey" FOREIGN KEY ("api_id") REFERENCES "apis"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scan_results" ADD CONSTRAINT "scan_results_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
