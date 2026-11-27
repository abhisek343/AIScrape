-- AlterTable: WorkflowExecution (Chaos Lab v2 + inputs)
ALTER TABLE "WorkflowExecution"
  ADD COLUMN IF NOT EXISTS "inputs" TEXT,
  ADD COLUMN IF NOT EXISTS "chaosSnapshot" TEXT,
  ADD COLUMN IF NOT EXISTS "chaosScore" INTEGER,
  ADD COLUMN IF NOT EXISTS "chaosPredictedSuccess" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "chaosP95DurationMs" INTEGER,
  ADD COLUMN IF NOT EXISTS "chaosFingerprint" TEXT,
  ADD COLUMN IF NOT EXISTS "chaosGeneratedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "chaosFaultConfig" TEXT;

-- AlterTable: ExecutionPhase (Self-healing metadata + visual filmstrip screenshot)
ALTER TABLE "ExecutionPhase"
  ADD COLUMN IF NOT EXISTS "healMetadata" TEXT,
  ADD COLUMN IF NOT EXISTS "screenshot" TEXT;

-- CreateTable: WorkflowSelectorCache
CREATE TABLE IF NOT EXISTS "WorkflowSelectorCache" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "originalSelector" TEXT NOT NULL,
    "healedSelector" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "reasoning" TEXT,
    "hitCount" INTEGER NOT NULL DEFAULT 0,
    "lastHealedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowSelectorCache_pkey" PRIMARY KEY ("id")
);

-- CreateTable: ApiKey
CREATE TABLE IF NOT EXISTS "ApiKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "scopes" TEXT NOT NULL DEFAULT 'workflows:run,mcp:use',
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable: WorkflowVersion
CREATE TABLE IF NOT EXISTS "WorkflowVersion" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" TEXT NOT NULL,
    "changeNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "WorkflowSelectorCache_workflowId_nodeId_originalSelector_key"
  ON "WorkflowSelectorCache"("workflowId", "nodeId", "originalSelector");
CREATE INDEX IF NOT EXISTS "WorkflowSelectorCache_userId_workflowId_idx"
  ON "WorkflowSelectorCache"("userId", "workflowId");

CREATE UNIQUE INDEX IF NOT EXISTS "ApiKey_keyHash_key" ON "ApiKey"("keyHash");
CREATE INDEX IF NOT EXISTS "ApiKey_userId_revokedAt_idx" ON "ApiKey"("userId", "revokedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "WorkflowVersion_workflowId_version_key"
  ON "WorkflowVersion"("workflowId", "version");
CREATE INDEX IF NOT EXISTS "WorkflowVersion_workflowId_createdAt_idx"
  ON "WorkflowVersion"("workflowId", "createdAt");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "WorkflowSelectorCache"
    ADD CONSTRAINT "WorkflowSelectorCache_workflowId_fkey"
    FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "WorkflowVersion"
    ADD CONSTRAINT "WorkflowVersion_workflowId_fkey"
    FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
