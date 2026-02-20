import { PrismaClient, Region, SourceType } from '@prisma/client';

const prisma = new PrismaClient();

const activeQueries = [
  {
    name: 'BR Frontend BR vagas',
    q: 'repo:frontendbr/vagas is:issue is:open (React OR "Next.js" OR TypeScript)',
    sourceType: SourceType.github_issues_repo,
    sourceConfig: JSON.stringify({ repo: 'frontendbr/vagas', includeClosedDays: 60 }),
    regionHint: Region.BR,
    enabled: true,
  },
  {
    name: 'BR Backend BR vagas',
    q: 'repo:backend-br/vagas is:issue is:open (Fullstack OR "Full Stack") (React OR Node)',
    sourceType: SourceType.github_issues_repo,
    sourceConfig: JSON.stringify({ repo: 'backend-br/vagas', includeClosedDays: 60 }),
    regionHint: Region.BR,
    enabled: true,
  },
  {
    name: 'BR React Brasil vagas',
    q: 'repo:react-brasil/vagas is:issue is:open (React OR "Next.js")',
    sourceType: SourceType.github_issues_repo,
    sourceConfig: JSON.stringify({ repo: 'react-brasil/vagas', includeClosedDays: 60 }),
    regionHint: Region.BR,
    enabled: true,
  },
  {
    name: 'INTL JobsWorldwide Board',
    q: '',
    sourceType: SourceType.github_issues_repo,
    sourceConfig: JSON.stringify({ repo: 'jobsworldwide/roles', includeClosedDays: 60 }),
    regionHint: Region.INTERNATIONAL,
    enabled: true,
  },
  {
    name: 'INTL TechnologyMasters jobs',
    q: '',
    sourceType: SourceType.github_issues_repo,
    sourceConfig: JSON.stringify({ repo: 'TechnologyMasters/jobs', includeClosedDays: 60 }),
    regionHint: Region.INTERNATIONAL,
    enabled: true,
  },
  {
    name: 'INTL LATAM allowlist matildaexp',
    q: '',
    sourceType: SourceType.github_repo_list,
    sourceConfig: JSON.stringify({ repo: 'matildaexp/remote-latam' }),
    regionHint: Region.INTERNATIONAL,
    enabled: true,
  },
  {
    name: 'INTL LATAM allowlist remoteintech',
    q: '',
    sourceType: SourceType.github_repo_list,
    sourceConfig: JSON.stringify({ repo: 'remoteintech/remote-jobs' }),
    regionHint: Region.INTERNATIONAL,
    enabled: true,
  },
  {
    name: 'INTL HN dataset jordinl',
    q: '',
    sourceType: SourceType.github_dataset,
    sourceConfig: JSON.stringify({ repo: 'jordinl/hnhiring', maxFiles: 8 }),
    regionHint: Region.INTERNATIONAL,
    enabled: true,
  },
  {
    name: 'INTL HN dataset gabfl',
    q: '',
    sourceType: SourceType.github_dataset,
    sourceConfig: JSON.stringify({ repo: 'gabfl/hn-whoishiring', maxFiles: 8 }),
    regionHint: Region.INTERNATIONAL,
    enabled: true,
  },
  {
    name: 'INTL Optional RemoteYeah dataset',
    q: '',
    sourceType: SourceType.github_dataset,
    sourceConfig: JSON.stringify({ repo: 'RemoteYeah/remote-software-developer-jobs', maxFiles: 5 }),
    regionHint: Region.INTERNATIONAL,
    enabled: false,
  },
];

const oldBroadInternationalQueryNames = [
  'Intl Hiring Remote React',
  'Intl Apply via Email',
  'Hidden Gems Contract Remote',
  'Hidden Gems Startup Remote',
];

const scoringConfigSeeds = [
  {
    region: Region.BR,
    version: 'v2-br-2026-02',
    active: true,
    weightsJson: JSON.stringify({
      weights: {
        jobIntentStrong: 4,
        applyIntentStrong: 3,
        remoteOrGlobal: 2,
        coreStackMatch: 2,
        compensationPresent: 2,
        freshCreated: 1,
        freshUpdated: 1,
        titleKillSwitch: -8,
        issueIntentHigh: -4,
        vagueNonApply: -3,
        hardNegative: -3,
        noApplyPath: -2,
      },
      classifierConfig: {},
    }),
    thresholdsJson: JSON.stringify({
      fastQueueMinScore: 9,
      highPriorityScore: 9,
      mediumPriorityScore: 6,
    }),
  },
  {
    region: Region.INTERNATIONAL,
    version: 'v2-intl-2026-02',
    active: true,
    weightsJson: JSON.stringify({
      weights: {
        jobIntentStrong: 4,
        applyIntentStrong: 3,
        remoteOrGlobal: 2,
        coreStackMatch: 2,
        latamFriendly: 2,
        compensationPresent: 2,
        englishSignal: 1,
        freshCreated: 1,
        freshUpdated: 1,
        titleKillSwitch: -8,
        issueIntentHigh: -4,
        vagueNonApply: -3,
        hardNegative: -2,
        noApplyPath: -2,
      },
      classifierConfig: {},
    }),
    thresholdsJson: JSON.stringify({
      fastQueueMinScore: 9,
      highPriorityScore: 9,
      mediumPriorityScore: 6,
    }),
  },
];

async function main() {
  for (const query of activeQueries) {
    await prisma.query.upsert({
      where: { name: query.name },
      update: {
        q: query.q,
        sourceType: query.sourceType,
        sourceConfig: query.sourceConfig,
        enabled: query.enabled,
        regionHint: query.regionHint,
      },
      create: query,
    });
  }

  await prisma.query.updateMany({
    where: {
      OR: [
        { name: { in: oldBroadInternationalQueryNames } },
        {
          regionHint: Region.INTERNATIONAL,
          q: {
            contains: 'is:issue',
          },
          NOT: {
            q: {
              contains: 'repo:',
            },
          },
        },
      ],
    },
    data: {
      enabled: false,
    },
  });

  for (const config of scoringConfigSeeds) {
    await prisma.scoringConfig.upsert({
      where: {
        region_version: {
          region: config.region,
          version: config.version,
        },
      },
      update: {
        active: true,
        weightsJson: config.weightsJson,
        thresholdsJson: config.thresholdsJson,
        approvedAt: new Date(),
      },
      create: {
        ...config,
        approvedAt: new Date(),
      },
    });

    await prisma.scoringConfig.updateMany({
      where: {
        region: config.region,
        version: { not: config.version },
        active: true,
      },
      data: { active: false },
    });
  }

  console.log(`Seeded ${activeQueries.length} active queries and disabled ${oldBroadInternationalQueryNames.length} legacy broad international queries.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
