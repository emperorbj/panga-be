-- CreateEnum
CREATE TYPE "CredentialType" AS ENUM ('BEARER', 'API_KEY');

-- AlterTable
ALTER TABLE "apis" ADD COLUMN     "credential_encrypted" TEXT,
ADD COLUMN     "credential_header" TEXT,
ADD COLUMN     "credential_type" "CredentialType";
