-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'PATH_VALUES_SAVED';

-- AlterTable
ALTER TABLE "api_endpoints" ADD COLUMN     "path_values" JSONB;
