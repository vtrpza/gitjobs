-- Add source abstraction and LATAM metadata
ALTER TABLE "Opportunity" ADD COLUMN "sourceType" TEXT NOT NULL DEFAULT 'github_issues_repo';
ALTER TABLE "Opportunity" ADD COLUMN "sourceName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Opportunity" ADD COLUMN "latamFriendly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Opportunity" ADD COLUMN "latamReason" TEXT;

ALTER TABLE "Query" ADD COLUMN "sourceType" TEXT NOT NULL DEFAULT 'github_issues_repo';
ALTER TABLE "Query" ADD COLUMN "sourceConfig" TEXT NOT NULL DEFAULT '{}';

CREATE TABLE "CompanyAllowlist" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "domain" TEXT NOT NULL,
  "tags" TEXT NOT NULL DEFAULT '[]',
  "sourceRepo" TEXT NOT NULL,
  "updatedAt" DATETIME NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "CompanyAllowlist_domain_sourceRepo_key" ON "CompanyAllowlist"("domain", "sourceRepo");
CREATE INDEX "CompanyAllowlist_domain_idx" ON "CompanyAllowlist"("domain");
CREATE INDEX "CompanyAllowlist_sourceRepo_idx" ON "CompanyAllowlist"("sourceRepo");

CREATE INDEX "Opportunity_sourceType_idx" ON "Opportunity"("sourceType");
CREATE INDEX "Opportunity_sourceName_idx" ON "Opportunity"("sourceName");
CREATE INDEX "Opportunity_latamFriendly_idx" ON "Opportunity"("latamFriendly");
