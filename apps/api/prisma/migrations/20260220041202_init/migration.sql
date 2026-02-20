-- CreateTable
CREATE TABLE "Opportunity" (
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

-- CreateTable
CREATE TABLE "Query" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "q" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "regionHint" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "lastRunAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SyncRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "startedAt" DATETIME NOT NULL,
    "finishedAt" DATETIME,
    "ok" BOOLEAN NOT NULL DEFAULT false,
    "newCount" INTEGER NOT NULL DEFAULT 0,
    "updatedCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "SendEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "opportunityId" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "sentAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "provider" TEXT NOT NULL DEFAULT 'gmail_mcp',
    "threadId" TEXT,
    "ok" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SendEvent_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Opportunity_sourceId_key" ON "Opportunity"("sourceId");

-- CreateIndex
CREATE INDEX "Opportunity_status_idx" ON "Opportunity"("status");

-- CreateIndex
CREATE INDEX "Opportunity_region_idx" ON "Opportunity"("region");

-- CreateIndex
CREATE INDEX "Opportunity_workMode_idx" ON "Opportunity"("workMode");

-- CreateIndex
CREATE INDEX "Opportunity_postedAt_idx" ON "Opportunity"("postedAt");

-- CreateIndex
CREATE INDEX "Opportunity_score_idx" ON "Opportunity"("score");

-- CreateIndex
CREATE UNIQUE INDEX "Query_name_key" ON "Query"("name");

-- CreateIndex
CREATE INDEX "SyncRun_startedAt_idx" ON "SyncRun"("startedAt");

-- CreateIndex
CREATE INDEX "SendEvent_sentAt_idx" ON "SendEvent"("sentAt");

-- CreateIndex
CREATE INDEX "SendEvent_ok_idx" ON "SendEvent"("ok");

-- CreateIndex
CREATE INDEX "SendEvent_opportunityId_idx" ON "SendEvent"("opportunityId");
