-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "PlanTier" AS ENUM ('FREE', 'PRO', 'AGENCY');

-- CreateEnum
CREATE TYPE "PairStatus" AS ENUM ('CONNECTED', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "SyncMode" AS ENUM ('DRY_RUN', 'SYNC', 'ROLLBACK');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "RunTrigger" AS ENUM ('MANUAL', 'SCHEDULED', 'ROLLBACK');

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN,
    "locale" TEXT,
    "collaborator" BOOLEAN,
    "emailVerified" BOOLEAN,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shop" (
    "id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "name" TEXT,
    "plan" "PlanTier" NOT NULL DEFAULT 'FREE',
    "subscriptionId" TEXT,
    "subscriptionName" TEXT,
    "subscriptionStatus" TEXT,
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uninstalledAt" TIMESTAMP(3),
    "pairingFailures" INTEGER NOT NULL DEFAULT 0,
    "pairingFailureWindowStart" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PairingCode" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PairingCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StorePair" (
    "id" TEXT NOT NULL,
    "sourceShopId" TEXT NOT NULL,
    "destinationShopId" TEXT NOT NULL,
    "status" "PairStatus" NOT NULL DEFAULT 'CONNECTED',
    "resourceConfig" JSONB NOT NULL,
    "scheduleEnabled" BOOLEAN NOT NULL DEFAULT false,
    "scheduleHourUtc" INTEGER NOT NULL DEFAULT 6,
    "scheduleEnabledAt" TIMESTAMP(3),
    "webhookUrl" TEXT,
    "lastSyncAt" TIMESTAMP(3),
    "lastScheduledAt" TIMESTAMP(3),
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StorePair_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncRun" (
    "id" TEXT NOT NULL,
    "storePairId" TEXT NOT NULL,
    "mode" "SyncMode" NOT NULL,
    "status" "RunStatus" NOT NULL,
    "trigger" "RunTrigger" NOT NULL,
    "planAtRun" "PlanTier" NOT NULL,
    "priority" BOOLEAN NOT NULL DEFAULT false,
    "triggeredByShop" TEXT,
    "summary" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncRunItem" (
    "id" TEXT NOT NULL,
    "syncRunId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "matchKey" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "title" TEXT,
    "error" TEXT,
    "warning" TEXT,
    "sourceId" TEXT,
    "destId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncRunItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetySnapshot" (
    "id" TEXT NOT NULL,
    "storePairId" TEXT NOT NULL,
    "syncRunId" TEXT,
    "payload" JSONB NOT NULL,
    "restoredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SafetySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Session_shop_idx" ON "Session"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "Shop_domain_key" ON "Shop"("domain");

-- CreateIndex
CREATE INDEX "Shop_plan_idx" ON "Shop"("plan");

-- CreateIndex
CREATE INDEX "PairingCode_codeHash_idx" ON "PairingCode"("codeHash");

-- CreateIndex
CREATE INDEX "PairingCode_shopId_createdAt_idx" ON "PairingCode"("shopId", "createdAt");

-- CreateIndex
CREATE INDEX "StorePair_destinationShopId_idx" ON "StorePair"("destinationShopId");

-- CreateIndex
CREATE INDEX "StorePair_status_scheduleEnabled_idx" ON "StorePair"("status", "scheduleEnabled");

-- CreateIndex
CREATE UNIQUE INDEX "StorePair_sourceShopId_destinationShopId_key" ON "StorePair"("sourceShopId", "destinationShopId");

-- CreateIndex
CREATE INDEX "SyncRun_storePairId_createdAt_idx" ON "SyncRun"("storePairId", "createdAt");

-- CreateIndex
CREATE INDEX "SyncRun_status_priority_createdAt_idx" ON "SyncRun"("status", "priority", "createdAt");

-- CreateIndex
CREATE INDEX "SyncRunItem_syncRunId_position_idx" ON "SyncRunItem"("syncRunId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "SafetySnapshot_syncRunId_key" ON "SafetySnapshot"("syncRunId");

-- CreateIndex
CREATE INDEX "SafetySnapshot_storePairId_createdAt_idx" ON "SafetySnapshot"("storePairId", "createdAt");

-- AddForeignKey
ALTER TABLE "PairingCode" ADD CONSTRAINT "PairingCode_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StorePair" ADD CONSTRAINT "StorePair_sourceShopId_fkey" FOREIGN KEY ("sourceShopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StorePair" ADD CONSTRAINT "StorePair_destinationShopId_fkey" FOREIGN KEY ("destinationShopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncRun" ADD CONSTRAINT "SyncRun_storePairId_fkey" FOREIGN KEY ("storePairId") REFERENCES "StorePair"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncRunItem" ADD CONSTRAINT "SyncRunItem_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "SyncRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetySnapshot" ADD CONSTRAINT "SafetySnapshot_storePairId_fkey" FOREIGN KEY ("storePairId") REFERENCES "StorePair"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetySnapshot" ADD CONSTRAINT "SafetySnapshot_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "SyncRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

