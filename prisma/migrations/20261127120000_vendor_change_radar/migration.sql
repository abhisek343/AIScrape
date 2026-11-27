-- CreateTable: VendorMonitor
CREATE TABLE IF NOT EXISTS "VendorMonitor" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'PRICING',
    "cadence" TEXT NOT NULL DEFAULT 'DAILY',
    "minSeverity" TEXT NOT NULL DEFAULT 'MEDIUM',
    "webhookUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lastCheckedAt" TIMESTAMP(3),
    "lastChangedAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastError" TEXT,
    "lastHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorMonitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable: VendorSnapshot
CREATE TABLE IF NOT EXISTS "VendorSnapshot" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "markdown" TEXT NOT NULL,
    "screenshot" TEXT,
    "httpStatus" INTEGER,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable: VendorChangeEvent
CREATE TABLE IF NOT EXISTS "VendorChangeEvent" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "previousSnapshotId" TEXT,
    "currentSnapshotId" TEXT NOT NULL,
    "isNoise" BOOLEAN NOT NULL DEFAULT false,
    "severity" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "headline" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "recommendedAction" TEXT,
    "diffExcerpt" TEXT NOT NULL,
    "beforeQuote" TEXT,
    "afterQuote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "webhookDelivered" BOOLEAN NOT NULL DEFAULT false,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorChangeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "VendorMonitor_userId_url_key" ON "VendorMonitor"("userId", "url");
CREATE INDEX IF NOT EXISTS "VendorMonitor_userId_status_idx" ON "VendorMonitor"("userId", "status");

CREATE INDEX IF NOT EXISTS "VendorSnapshot_monitorId_capturedAt_idx" ON "VendorSnapshot"("monitorId", "capturedAt");
CREATE INDEX IF NOT EXISTS "VendorSnapshot_userId_capturedAt_idx" ON "VendorSnapshot"("userId", "capturedAt");

CREATE INDEX IF NOT EXISTS "VendorChangeEvent_userId_detectedAt_idx" ON "VendorChangeEvent"("userId", "detectedAt");
CREATE INDEX IF NOT EXISTS "VendorChangeEvent_monitorId_detectedAt_idx" ON "VendorChangeEvent"("monitorId", "detectedAt");
CREATE INDEX IF NOT EXISTS "VendorChangeEvent_userId_isNoise_severity_idx" ON "VendorChangeEvent"("userId", "isNoise", "severity");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "VendorSnapshot"
    ADD CONSTRAINT "VendorSnapshot_monitorId_fkey"
    FOREIGN KEY ("monitorId") REFERENCES "VendorMonitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "VendorChangeEvent"
    ADD CONSTRAINT "VendorChangeEvent_monitorId_fkey"
    FOREIGN KEY ("monitorId") REFERENCES "VendorMonitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
