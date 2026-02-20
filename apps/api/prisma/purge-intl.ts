import { Classifier, Region } from '@prisma/client';

import { prisma } from '../src/lib/prisma.js';

async function main() {
  const intlRows = await prisma.opportunity.findMany({
    where: { region: Region.INTERNATIONAL },
    select: { id: true, source: true, sourceName: true, repoFullName: true },
  });

  const nonJobVisibleRows = await prisma.opportunity.findMany({
    where: {
      classifier: Classifier.NON_JOB,
      status: {
        not: 'DISCARDED',
      },
    },
    select: { id: true, source: true, sourceName: true, repoFullName: true },
  });

  const uniqueIds = new Set<string>();
  const grouped = new Map<string, number>();

  for (const row of [...intlRows, ...nonJobVisibleRows]) {
    if (uniqueIds.has(row.id)) {
      continue;
    }

    uniqueIds.add(row.id);

    const sourceKey = row.sourceName || row.repoFullName || row.source || 'unknown';
    grouped.set(sourceKey, (grouped.get(sourceKey) ?? 0) + 1);
  }

  const ids = Array.from(uniqueIds);
  if (ids.length > 0) {
    await prisma.opportunity.deleteMany({
      where: {
        id: {
          in: ids,
        },
      },
    });
  }

  const disabled = await prisma.query.updateMany({
    where: {
      regionHint: Region.INTERNATIONAL,
      OR: [
        {
          name: {
            startsWith: 'INTL_QUERY_',
          },
        },
        {
          q: {
            contains: 'is:issue',
          },
        },
      ],
      NOT: {
        q: {
          contains: 'repo:',
        },
      },
    },
    data: {
      enabled: false,
    },
  });

  const sorted = Array.from(grouped.entries()).sort((a, b) => b[1] - a[1]);

  console.log('\nINTL purge report');
  console.log('=================');
  console.log(`Purged INTERNATIONAL records: ${intlRows.length}`);
  console.log(`Purged visible NON_JOB records: ${nonJobVisibleRows.length}`);
  console.log(`Total purged unique records: ${ids.length}`);
  console.log(`Disabled broad INTL queries: ${disabled.count}`);

  if (sorted.length === 0) {
    console.log('By source/query: none');
  } else {
    console.log('By source/query:');
    for (const [name, count] of sorted) {
      console.log(`- ${name}: ${count}`);
    }
  }

  const remainingIntl = await prisma.opportunity.count({
    where: { region: Region.INTERNATIONAL },
  });

  console.log(`Remaining INTERNATIONAL records: ${remainingIntl}`);
  if (remainingIntl > 0) {
    console.log('Warning: INTERNATIONAL is not empty after purge.');
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
