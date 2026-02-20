import { OpportunityStatus, PrismaClient, WorkMode } from '@prisma/client';

import { deserializeArray, serializeArray } from '../src/utils/derive.js';

const prisma = new PrismaClient();
const DEDUPE_WINDOW_MS = 36 * 60 * 60 * 1000;

function normalizeTitleForDedup(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\[[^\]]*]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function statusRank(status: OpportunityStatus): number {
  switch (status) {
    case OpportunityStatus.SENT:
      return 6;
    case OpportunityStatus.REVIEWING:
      return 5;
    case OpportunityStatus.SAVED:
      return 4;
    case OpportunityStatus.NEW:
      return 3;
    case OpportunityStatus.QUARANTINE:
      return 2;
    case OpportunityStatus.DISCARDED:
      return 1;
    default:
      return 0;
  }
}

function pickWorkModePreferred(current: WorkMode, incoming: WorkMode): WorkMode {
  if (current !== WorkMode.UNKNOWN) {
    return current;
  }

  return incoming;
}

async function main() {
  const rows = await prisma.opportunity.findMany({
    where: { region: 'BR' },
    orderBy: [{ postedAt: 'asc' }],
  });

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = normalizeTitleForDedup(row.title);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key)!.push(row);
  }

  const clusters: typeof rows[] = [];
  for (const groupedRows of groups.values()) {
    const localClusters: typeof rows[] = [];

    for (const row of groupedRows) {
      const match = localClusters.find((cluster) =>
        cluster.some((existing) => Math.abs(existing.postedAt.getTime() - row.postedAt.getTime()) <= DEDUPE_WINDOW_MS),
      );

      if (!match) {
        localClusters.push([row]);
      } else {
        match.push(row);
      }
    }

    for (const cluster of localClusters) {
      if (cluster.length > 1) {
        clusters.push(cluster);
      }
    }
  }

  let removed = 0;

  for (const cluster of clusters) {
    const sorted = [...cluster].sort((a, b) => {
      const statusDiff = statusRank(b.status) - statusRank(a.status);
      if (statusDiff !== 0) return statusDiff;
      if (b.hasDirectEmail !== a.hasDirectEmail) return Number(b.hasDirectEmail) - Number(a.hasDirectEmail);
      if (b.score !== a.score) return b.score - a.score;
      return b.postedAt.getTime() - a.postedAt.getTime();
    });

    const keeper = sorted[0];
    const duplicates = sorted.slice(1);

    const mergedEmails = new Set(deserializeArray(keeper.contactEmails));
    const mergedTags = new Set(deserializeArray(keeper.tags));
    let mergedDescription = keeper.descriptionMd;
    let mergedUpdatedAtSource = keeper.updatedAtSource;
    let mergedWorkMode = keeper.workMode;
    let mergedNotes = keeper.notes;
    let mergedAppliedAt = keeper.appliedAt;
    let mergedAppliedVia = keeper.appliedVia;
    let mergedAppliedEmail = keeper.appliedEmail;
    let mergedSentAt = keeper.sentAt;
    let mergedSentTo = keeper.sentTo;
    let mergedSentFrom = keeper.sentFrom;
    let mergedGeneratedSubject = keeper.generatedSubject;
    let mergedGeneratedBody = keeper.generatedBody;
    let mergedThreadId = keeper.gmailThreadId;
    let mergedScore = keeper.score;
    let mergedScoreBreakdown = keeper.scoreBreakdown;
    let mergedPriority = keeper.priority;
    let mergedClassifier = keeper.classifier;
    let mergedClassifierReasons = keeper.classifierReasons;
    let mergedJobIntentScore = keeper.jobIntentScore;
    let mergedIssueIntentScore = keeper.issueIntentScore;

    for (const row of duplicates) {
      for (const email of deserializeArray(row.contactEmails)) mergedEmails.add(email);
      for (const tag of deserializeArray(row.tags)) mergedTags.add(tag);
      if (row.descriptionMd.length > mergedDescription.length) mergedDescription = row.descriptionMd;
      if (row.updatedAtSource.getTime() > mergedUpdatedAtSource.getTime()) mergedUpdatedAtSource = row.updatedAtSource;
      mergedWorkMode = pickWorkModePreferred(mergedWorkMode, row.workMode);
      if (!mergedNotes && row.notes) mergedNotes = row.notes;
      if (!mergedAppliedAt && row.appliedAt) mergedAppliedAt = row.appliedAt;
      if (!mergedAppliedVia && row.appliedVia) mergedAppliedVia = row.appliedVia;
      if (!mergedAppliedEmail && row.appliedEmail) mergedAppliedEmail = row.appliedEmail;
      if (!mergedSentAt && row.sentAt) mergedSentAt = row.sentAt;
      if (!mergedSentTo && row.sentTo) mergedSentTo = row.sentTo;
      if (!mergedSentFrom && row.sentFrom) mergedSentFrom = row.sentFrom;
      if (!mergedGeneratedSubject && row.generatedSubject) mergedGeneratedSubject = row.generatedSubject;
      if (!mergedGeneratedBody && row.generatedBody) mergedGeneratedBody = row.generatedBody;
      if (!mergedThreadId && row.gmailThreadId) mergedThreadId = row.gmailThreadId;
      if (row.score > mergedScore) {
        mergedScore = row.score;
        mergedScoreBreakdown = row.scoreBreakdown;
        mergedPriority = row.priority;
        mergedClassifier = row.classifier;
        mergedClassifierReasons = row.classifierReasons;
        mergedJobIntentScore = row.jobIntentScore;
        mergedIssueIntentScore = row.issueIntentScore;
      }
    }

    await prisma.opportunity.update({
      where: { id: keeper.id },
      data: {
        contactEmails: serializeArray(Array.from(mergedEmails)),
        hasDirectEmail: keeper.hasDirectEmail || duplicates.some((row) => row.hasDirectEmail),
        tags: serializeArray(Array.from(mergedTags)),
        descriptionMd: mergedDescription,
        updatedAtSource: mergedUpdatedAtSource,
        workMode: mergedWorkMode,
        notes: mergedNotes,
        appliedAt: mergedAppliedAt,
        appliedVia: mergedAppliedVia,
        appliedEmail: mergedAppliedEmail,
        sentAt: mergedSentAt,
        sentTo: mergedSentTo,
        sentFrom: mergedSentFrom,
        generatedSubject: mergedGeneratedSubject,
        generatedBody: mergedGeneratedBody,
        gmailThreadId: mergedThreadId,
        score: mergedScore,
        scoreBreakdown: mergedScoreBreakdown,
        priority: mergedPriority,
        classifier: mergedClassifier,
        classifierReasons: mergedClassifierReasons,
        jobIntentScore: mergedJobIntentScore,
        issueIntentScore: mergedIssueIntentScore,
      },
    });

    await prisma.opportunity.deleteMany({
      where: {
        id: {
          in: duplicates.map((row) => row.id),
        },
      },
    });

    removed += duplicates.length;
  }

  const finalBrCount = await prisma.opportunity.count({
    where: { region: 'BR' },
  });

  const report = {
    beforeBrCount: rows.length,
    duplicateClusters: clusters.length,
    removed,
    afterBrCount: finalBrCount,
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

