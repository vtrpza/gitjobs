import { Classifier, OpportunityStatus, Region, PrismaClient } from '@prisma/client';

import {
  classifyIssueIntent,
  deriveHasDirectEmail,
  detectRegion,
  detectTags,
  detectWorkMode,
  extractEmails,
  scoreOpportunity,
  serializeArray,
  serializeObject,
} from '../src/utils/derive.js';
import { env } from '../src/utils/env.js';

const prisma = new PrismaClient();

function toCounter<T extends string>(items: T[]): Record<T, number> {
  return items.reduce(
    (acc, item) => {
      acc[item] = (acc[item] ?? 0) + 1;
      return acc;
    },
    {} as Record<T, number>,
  );
}

async function main() {
  const rows = await prisma.opportunity.findMany({
    where: { region: Region.INTERNATIONAL },
  });

  const before = {
    total: rows.length,
    status: toCounter(rows.map((row) => row.status)),
    classifier: toCounter(rows.map((row) => row.classifier)),
  };

  let movedToDiscarded = 0;
  let movedToQuarantine = 0;
  let movedToNew = 0;

  for (const row of rows) {
    const body = row.descriptionMd ?? '';
    const classification = classifyIssueIntent(row.title, body, {
      jobIntentThreshold: env.classifierJobIntentThreshold,
      issueIntentLowThreshold: env.classifierIssueIntentLowThreshold,
      issueIntentHighThreshold: env.classifierIssueIntentHighThreshold,
      overrideJobIntentThreshold: env.classifierOverrideJobIntentThreshold,
    });

    const emails = extractEmails(body);
    const hasDirectEmail = deriveHasDirectEmail(emails);
    const tags = detectTags(`${row.title}\n${body}`);
    const workMode = detectWorkMode(row.title, body);
    const region = detectRegion(row.repoFullName, row.title, body, row.region);

    const scored = scoreOpportunity({
      emails,
      hasDirectEmail,
      tags,
      workMode,
      region,
      title: row.title,
      body,
      postedAt: row.postedAt,
      classification,
      classifierConfig: {
        jobIntentThreshold: env.classifierJobIntentThreshold,
        issueIntentLowThreshold: env.classifierIssueIntentLowThreshold,
        issueIntentHighThreshold: env.classifierIssueIntentHighThreshold,
        overrideJobIntentThreshold: env.classifierOverrideJobIntentThreshold,
      },
    });

    let nextStatus = row.status;
    if (row.status !== OpportunityStatus.SENT) {
      if (classification.classifier === Classifier.NON_JOB) {
        nextStatus = OpportunityStatus.DISCARDED;
      } else if (classification.classifier === Classifier.QUARANTINE) {
        nextStatus = OpportunityStatus.QUARANTINE;
      } else if (row.status === OpportunityStatus.QUARANTINE) {
        nextStatus = OpportunityStatus.NEW;
      }
    }

    if (nextStatus !== row.status) {
      if (nextStatus === OpportunityStatus.DISCARDED) movedToDiscarded += 1;
      if (nextStatus === OpportunityStatus.QUARANTINE) movedToQuarantine += 1;
      if (nextStatus === OpportunityStatus.NEW) movedToNew += 1;
    }

    await prisma.opportunity.update({
      where: { id: row.id },
      data: {
        contactEmails: serializeArray(emails),
        hasDirectEmail,
        tags: serializeArray(tags),
        workMode,
        region,
        classifier: classification.classifier,
        classifierReasons: serializeArray(classification.reasons),
        jobIntentScore: classification.jobIntentScore,
        issueIntentScore: classification.issueIntentScore,
        score: scored.score,
        scoreBreakdown: serializeObject(scored.breakdown),
        priority: scored.suggestedPriority,
        status: nextStatus,
      },
    });
  }

  const afterRows = await prisma.opportunity.findMany({
    where: { region: Region.INTERNATIONAL },
    select: {
      status: true,
      classifier: true,
    },
  });

  const after = {
    total: afterRows.length,
    status: toCounter(afterRows.map((row) => row.status)),
    classifier: toCounter(afterRows.map((row) => row.classifier)),
  };

  const report = {
    before,
    after,
    changes: {
      movedToDiscarded,
      movedToQuarantine,
      movedToNew,
    },
  };

  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
