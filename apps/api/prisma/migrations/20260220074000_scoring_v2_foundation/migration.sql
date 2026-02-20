ALTER TABLE "Opportunity" ADD COLUMN "scoreVersion" TEXT NOT NULL DEFAULT 'v1';
ALTER TABLE "Opportunity" ADD COLUMN "scoreConfidence" REAL NOT NULL DEFAULT 0;
ALTER TABLE "Opportunity" ADD COLUMN "scoreFeatures" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "Opportunity" ADD COLUMN "gatingOutcome" TEXT NOT NULL DEFAULT 'pass';

CREATE TABLE "ScoringConfig" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "region" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "weightsJson" TEXT NOT NULL DEFAULT '{}',
  "thresholdsJson" TEXT NOT NULL DEFAULT '{}',
  "active" BOOLEAN NOT NULL DEFAULT false,
  "approvedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "ScoringConfig_region_version_key" ON "ScoringConfig"("region", "version");
CREATE INDEX "ScoringConfig_region_active_idx" ON "ScoringConfig"("region", "active");

CREATE TABLE "ScoringLabelEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "opportunityId" TEXT NOT NULL,
  "region" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "sourceAction" TEXT NOT NULL,
  "decidedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScoringLabelEvent_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ScoringLabelEvent_region_label_idx" ON "ScoringLabelEvent"("region", "label");
CREATE INDEX "ScoringLabelEvent_decidedAt_idx" ON "ScoringLabelEvent"("decidedAt");
CREATE INDEX "ScoringLabelEvent_opportunityId_idx" ON "ScoringLabelEvent"("opportunityId");

CREATE TABLE "ScoringEvalRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "region" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "comparedWith" TEXT,
  "sampleSize" INTEGER NOT NULL DEFAULT 0,
  "precisionAt25" REAL,
  "fastQueuePrecision" REAL,
  "positiveCount" INTEGER NOT NULL DEFAULT 0,
  "negativeCount" INTEGER NOT NULL DEFAULT 0,
  "proposedThreshold" INTEGER,
  "proposedWeightsJson" TEXT,
  "approved" BOOLEAN NOT NULL DEFAULT false,
  "approvedAt" DATETIME,
  "detailsJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "ScoringEvalRun_region_createdAt_idx" ON "ScoringEvalRun"("region", "createdAt");
CREATE INDEX "ScoringEvalRun_approved_createdAt_idx" ON "ScoringEvalRun"("approved", "createdAt");

CREATE INDEX "Opportunity_scoreVersion_idx" ON "Opportunity"("scoreVersion");
CREATE INDEX "Opportunity_gatingOutcome_idx" ON "Opportunity"("gatingOutcome");
