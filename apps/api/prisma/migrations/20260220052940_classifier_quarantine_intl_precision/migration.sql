-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Opportunity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL DEFAULT 'github',
    "sourceId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "repoFullName" TEXT NOT NULL,
    "authorLogin" TEXT NOT NULL,
    "company" TEXT,
    "postedAt" DATETIME NOT NULL,
    "fetchedAt" DATETIME NOT NULL,
    "updatedAtSource" DATETIME NOT NULL,
    "descriptionMd" TEXT NOT NULL,
    "contactEmails" TEXT NOT NULL DEFAULT '[]',
    "tags" TEXT NOT NULL DEFAULT '[]',
    "workMode" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "region" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "classifier" TEXT NOT NULL DEFAULT 'JOB',
    "classifierReasons" TEXT NOT NULL DEFAULT '[]',
    "jobIntentScore" INTEGER NOT NULL DEFAULT 0,
    "issueIntentScore" INTEGER NOT NULL DEFAULT 0,
    "hasDirectEmail" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "notes" TEXT NOT NULL DEFAULT '',
    "appliedAt" DATETIME,
    "appliedVia" TEXT,
    "appliedEmail" TEXT,
    "score" INTEGER NOT NULL DEFAULT 0,
    "scoreBreakdown" TEXT NOT NULL DEFAULT '{}',
    "sentTo" TEXT,
    "sentFrom" TEXT,
    "sentAt" DATETIME,
    "generatedSubject" TEXT,
    "generatedBody" TEXT,
    "gmailThreadId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Opportunity" ("appliedAt", "appliedEmail", "appliedVia", "authorLogin", "company", "contactEmails", "createdAt", "descriptionMd", "fetchedAt", "generatedBody", "generatedSubject", "gmailThreadId", "id", "notes", "postedAt", "priority", "region", "repoFullName", "score", "scoreBreakdown", "sentAt", "sentFrom", "sentTo", "source", "sourceId", "status", "tags", "title", "updatedAt", "updatedAtSource", "url", "workMode") SELECT "appliedAt", "appliedEmail", "appliedVia", "authorLogin", "company", "contactEmails", "createdAt", "descriptionMd", "fetchedAt", "generatedBody", "generatedSubject", "gmailThreadId", "id", "notes", "postedAt", "priority", "region", "repoFullName", "score", "scoreBreakdown", "sentAt", "sentFrom", "sentTo", "source", "sourceId", "status", "tags", "title", "updatedAt", "updatedAtSource", "url", "workMode" FROM "Opportunity";
DROP TABLE "Opportunity";
ALTER TABLE "new_Opportunity" RENAME TO "Opportunity";
CREATE UNIQUE INDEX "Opportunity_sourceId_key" ON "Opportunity"("sourceId");
CREATE INDEX "Opportunity_status_idx" ON "Opportunity"("status");
CREATE INDEX "Opportunity_classifier_idx" ON "Opportunity"("classifier");
CREATE INDEX "Opportunity_hasDirectEmail_idx" ON "Opportunity"("hasDirectEmail");
CREATE INDEX "Opportunity_region_idx" ON "Opportunity"("region");
CREATE INDEX "Opportunity_workMode_idx" ON "Opportunity"("workMode");
CREATE INDEX "Opportunity_postedAt_idx" ON "Opportunity"("postedAt");
CREATE INDEX "Opportunity_score_idx" ON "Opportunity"("score");
CREATE TABLE "new_SyncRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "startedAt" DATETIME NOT NULL,
    "finishedAt" DATETIME,
    "ok" BOOLEAN NOT NULL DEFAULT false,
    "newCount" INTEGER NOT NULL DEFAULT 0,
    "updatedCount" INTEGER NOT NULL DEFAULT 0,
    "fetchedCount" INTEGER NOT NULL DEFAULT 0,
    "storedJobCount" INTEGER NOT NULL DEFAULT 0,
    "quarantinedCount" INTEGER NOT NULL DEFAULT 0,
    "droppedNonJobCount" INTEGER NOT NULL DEFAULT 0,
    "topDiscardReasons" TEXT NOT NULL DEFAULT '{}',
    "queryMetrics" TEXT NOT NULL DEFAULT '[]',
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_SyncRun" ("createdAt", "error", "finishedAt", "id", "newCount", "ok", "startedAt", "updatedCount") SELECT "createdAt", "error", "finishedAt", "id", "newCount", "ok", "startedAt", "updatedCount" FROM "SyncRun";
DROP TABLE "SyncRun";
ALTER TABLE "new_SyncRun" RENAME TO "SyncRun";
CREATE INDEX "SyncRun_startedAt_idx" ON "SyncRun"("startedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
