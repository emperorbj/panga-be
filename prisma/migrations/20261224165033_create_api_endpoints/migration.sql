-- CreateEnum
CREATE TYPE "HttpMethod" AS ENUM ('GET', 'PUT', 'POST', 'DELETE', 'OPTIONS', 'HEAD', 'PATCH', 'TRACE');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'OPENAPI_IMPORTED';

-- CreateTable
CREATE TABLE "api_endpoints" (
    "id" UUID NOT NULL,
    "api_id" UUID NOT NULL,
    "method" "HttpMethod" NOT NULL,
    "path" TEXT NOT NULL,
    "requires_auth" BOOLEAN NOT NULL,

    CONSTRAINT "api_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "api_endpoints_api_id_method_path_key" ON "api_endpoints"("api_id", "method", "path");

-- AddForeignKey
ALTER TABLE "api_endpoints" ADD CONSTRAINT "api_endpoints_api_id_fkey" FOREIGN KEY ("api_id") REFERENCES "apis"("id") ON DELETE CASCADE ON UPDATE CASCADE;
