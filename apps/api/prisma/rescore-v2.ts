import { Classifier, OpportunityStatus, Region } from '@prisma/client';

import { prisma } from '../src/lib/prisma.js';
import { scoringService } from '../src/services/scoring-service.js';
import { deserializeArray, serializeArray, serializeObject } from '../src/utils/derive.js';

async function main() {
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const rows = await prisma.opportunity.findMany({
    where: {
      postedAt: { gte: cutoff },
    },
    orderBy: { postedAt: 'desc' },
  });

  let updated = 0;
  let gated = 0;

  for (const row of rows) {
    const tags = deserializeArray(row.tags);
    const decision = await scoringService.evaluate({
      title: row.title,
      body: row.descriptionMd,
      tags,
      region: row.region,
      latamFriendly: row.latamFriendly,
      postedAt: row.postedAt,
      updatedAtSource: row.updatedAtSource,
    });

    const classifierReasons = Array.from(new Set([...decision.classifierReasons, ...(row.latamReason ? [`latam:${row.latamReason}`] : [])]));

    let status: OpportunityStatus = row.status;
    if (decision.classifier === Classifier.NON_JOB) {
      status = OpportunityStatus.DISCARDED;
      gated += 1;
    } else if (decision.classifier === Classifier.QUARANTINE) {
      status = row.region === Region.INTERNATIONAL ? OpportunityStatus.REVIEWING : OpportunityStatus.QUARANTINE;
      gated += 1;
    } else if (status === OpportunityStatus.QUARANTINE || status === OpportunityStatus.REVIEWING) {
      status = OpportunityStatus.NEW;
    }

    await prisma.opportunity.update({
      where: { id: row.id },
      data: {
        classifier: decision.classifier,
        classifierReasons: serializeArray(classifierReasons),
        jobIntentScore: decision.jobIntentScore,
        issueIntentScore: decision.issueIntentScore,
        score: decision.score,
        scoreBreakdown: serializeObject(decision.scoreBreakdown),
        scoreVersion: decision.scoreVersion,
        scoreConfidence: decision.scoreConfidence,
        scoreFeatures: serializeObject(decision.scoreFeatures),
        gatingOutcome: decision.gatingOutcome,
        priority: decision.priority,
        status,
      },
    });

    updated += 1;
  }

  console.log(`Rescored ${updated} opportunities from last 90 days.`);
  console.log(`Gated into quarantine/discarded: ${gated}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
