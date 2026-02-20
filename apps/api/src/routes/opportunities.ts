import { Classifier, OpportunityStatus, Prisma, Priority, Region, SourceType, WorkMode } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { prisma } from '../lib/prisma.js';
import { scoringService } from '../services/scoring-service.js';
import { deserializeArray, deserializeObject } from '../utils/derive.js';

const listQuerySchema = z.object({
  status: z.nativeEnum(OpportunityStatus).optional(),
  region: z.nativeEnum(Region).optional(),
  workMode: z.nativeEnum(WorkMode).optional(),
  classifier: z.nativeEnum(Classifier).optional(),
  tag: z.string().optional(),
  q: z.string().optional(),
  sort: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(25),
  hasEmail: z.coerce.boolean().optional(),
  emailFilter: z.enum(['direct', 'any', 'none']).optional(),
  includeNoise: z.coerce.boolean().optional(),
  minScore: z.coerce.number().int().optional(),
  postedWithinHours: z.coerce.number().int().positive().optional(),
  preset: z.enum(['QUEUE_FAST', 'QUEUE_FAST_INTL']).optional(),
});

const patchBodySchema = z
  .object({
    status: z.nativeEnum(OpportunityStatus).optional(),
    priority: z.nativeEnum(Priority).optional(),
    notes: z.string().max(10000).optional(),
    appliedAt: z.string().datetime().nullable().optional(),
    appliedVia: z.string().max(255).nullable().optional(),
    appliedEmail: z.string().email().nullable().optional(),
    generatedSubject: z.string().max(200).nullable().optional(),
    generatedBody: z.string().max(15000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

function parseSort(sort?: string): Prisma.OpportunityOrderByWithRelationInput[] {
  switch (sort) {
    case 'postedAt_asc':
      return [{ postedAt: 'asc' }];
    case 'postedAt_desc':
      return [{ postedAt: 'desc' }];
    case 'score_asc':
      return [{ score: 'asc' }, { postedAt: 'desc' }];
    case 'score_desc':
      return [{ score: 'desc' }, { postedAt: 'desc' }];
    case 'updatedAt_desc':
      return [{ updatedAt: 'desc' }];
    default:
      return [{ score: 'desc' }, { postedAt: 'desc' }];
  }
}

function deserializeScoreBreakdown(
  value: string,
): Array<{
  rule: string;
  value: number;
  reason: string;
}> {
  const parsed = deserializeObject<unknown>(value, []);

  if (Array.isArray(parsed)) {
    return parsed.filter(
      (entry): entry is { rule: string; value: number; reason: string } =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as { rule?: unknown }).rule === 'string' &&
        typeof (entry as { value?: unknown }).value === 'number' &&
        typeof (entry as { reason?: unknown }).reason === 'string',
    );
  }

  if (parsed && typeof parsed === 'object') {
    const legacy = Object.entries(parsed as Record<string, unknown>)
      .filter(([, rawValue]) => typeof rawValue === 'number')
      .map(([rule, rawValue]) => ({
        rule,
        value: rawValue as number,
        reason: 'Legacy score rule.',
      }))
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

    return legacy;
  }

  return [];
}

function toDto(opportunity: {
  id: string;
  source: string;
  sourceType: SourceType;
  sourceName: string;
  sourceId: string;
  url: string;
  title: string;
  repoFullName: string;
  authorLogin: string;
  company: string | null;
  postedAt: Date;
  fetchedAt: Date;
  updatedAtSource: Date;
  descriptionMd: string;
  contactEmails: string;
  tags: string;
  workMode: WorkMode;
  region: Region;
  classifier: Classifier;
  classifierReasons: string;
  jobIntentScore: number;
  issueIntentScore: number;
  hasDirectEmail: boolean;
  latamFriendly: boolean;
  latamReason: string | null;
  status: OpportunityStatus;
  priority: Priority;
  notes: string;
  appliedAt: Date | null;
  appliedVia: string | null;
  appliedEmail: string | null;
  score: number;
  scoreBreakdown: string;
  scoreVersion: string;
  scoreConfidence: number;
  scoreFeatures: string;
  gatingOutcome: string;
  sentTo: string | null;
  sentFrom: string | null;
  sentAt: Date | null;
  generatedSubject: string | null;
  generatedBody: string | null;
  gmailThreadId: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...opportunity,
    contactEmails: deserializeArray(opportunity.contactEmails),
    tags: deserializeArray(opportunity.tags),
    classifierReasons: deserializeArray(opportunity.classifierReasons),
    scoreBreakdown: deserializeScoreBreakdown(opportunity.scoreBreakdown),
    scoreFeatures: deserializeObject<Record<string, number | string | boolean>>(opportunity.scoreFeatures, {}),
  };
}

export async function opportunitiesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/opportunities', async (request) => {
    const query = listQuerySchema.parse(request.query);

    const where: Prisma.OpportunityWhereInput = {};

    if (query.preset === 'QUEUE_FAST') {
      let thresholdRegion: Region = Region.BR;
      if (query.region === Region.INTERNATIONAL) {
        thresholdRegion = Region.INTERNATIONAL;
      }
      const fastMin = await scoringService.getFastQueueMinScore(thresholdRegion);
      where.status = OpportunityStatus.NEW;
      where.classifier = Classifier.JOB;
      where.score = { gte: fastMin };
    } else if (query.preset === 'QUEUE_FAST_INTL') {
      const fastMinIntl = await scoringService.getFastQueueMinScore(Region.INTERNATIONAL);
      where.status = OpportunityStatus.NEW;
      where.region = Region.INTERNATIONAL;
      where.classifier = Classifier.JOB;
      where.score = { gte: fastMinIntl };
    }

    if (query.status) {
      where.status = query.status;
    } else if (!query.includeNoise) {
      where.status = {
        notIn: [OpportunityStatus.QUARANTINE, OpportunityStatus.DISCARDED],
      };
    }

    if (query.region) {
      where.region = query.region;
    }

    if (query.workMode) {
      where.workMode = query.workMode;
    }

    if (query.classifier) {
      where.classifier = query.classifier;
    }

    if (query.q) {
      where.OR = [
        { title: { contains: query.q } },
        { repoFullName: { contains: query.q } },
        { authorLogin: { contains: query.q } },
        { company: { contains: query.q } },
        { descriptionMd: { contains: query.q } },
      ];
    }

    if (query.emailFilter === 'direct') {
      where.hasDirectEmail = true;
    } else if (query.emailFilter === 'any') {
      where.contactEmails = { not: '[]' };
    } else if (query.emailFilter === 'none') {
      where.contactEmails = '[]';
    } else if (query.hasEmail !== undefined) {
      if (query.hasEmail) {
        where.hasDirectEmail = true;
      } else {
        where.contactEmails = '[]';
      }
    }

    if (query.minScore !== undefined) {
      where.score = {
        ...(typeof where.score === 'object' && where.score !== null ? where.score : {}),
        gte: query.minScore,
      };
    }

    if (query.postedWithinHours !== undefined) {
      where.postedAt = {
        ...(typeof where.postedAt === 'object' && where.postedAt !== null ? where.postedAt : {}),
        gte: new Date(Date.now() - query.postedWithinHours * 60 * 60 * 1000),
      };
    }

    if (query.tag) {
      const tags = query.tag
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0);

      const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
      where.AND = [...existingAnd, ...tags.map((tag) => ({ tags: { contains: `"${tag}"` } }))];
    }

    const [total, items] = await prisma.$transaction([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy: parseSort(query.sort),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: items.map(toDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  });

  app.get('/api/opportunities/tags', async () => {
    const rows = await prisma.opportunity.findMany({
      select: { tags: true },
    });

    const tagSet = new Set<string>();
    for (const row of rows) {
      for (const tag of deserializeArray(row.tags)) {
        tagSet.add(tag);
      }
    }

    return Array.from(tagSet).sort();
  });

  app.get('/api/opportunities/:id', async (request, reply) => {
    const params = z.object({ id: z.string() }).parse(request.params);

    const opportunity = await prisma.opportunity.findUnique({ where: { id: params.id } });
    if (!opportunity) {
      return reply.status(404).send({ error: 'Opportunity not found' });
    }

    return toDto(opportunity);
  });

  app.patch('/api/opportunities/:id', async (request, reply) => {
    const params = z.object({ id: z.string() }).parse(request.params);
    const body = patchBodySchema.parse(request.body);

    const existing = await prisma.opportunity.findUnique({ where: { id: params.id } });
    if (!existing) {
      return reply.status(404).send({ error: 'Opportunity not found' });
    }

    const data: Prisma.OpportunityUpdateInput = {
      ...body,
      appliedAt: body.appliedAt === undefined ? undefined : body.appliedAt ? new Date(body.appliedAt) : null,
    };

    if (body.status === OpportunityStatus.SENT && body.appliedAt === undefined && !existing.appliedAt) {
      data.appliedAt = new Date();
    }

    const updated = await prisma.opportunity.update({
      where: { id: params.id },
      data,
    });

    if (body.status && body.status !== existing.status) {
      if (body.status === OpportunityStatus.SENT || body.status === OpportunityStatus.SAVED) {
        await scoringService.recordLabel({
          opportunityId: existing.id,
          region: existing.region,
          sourceAction: `status:${body.status}`,
          label: 'positive',
        });
      } else if (body.status === OpportunityStatus.DISCARDED) {
        await scoringService.recordLabel({
          opportunityId: existing.id,
          region: existing.region,
          sourceAction: 'status:DISCARDED',
          label: 'negative',
        });
      }
    }

    return toDto(updated);
  });

  app.delete('/api/opportunities/:id', async (request, reply) => {
    const params = z.object({ id: z.string() }).parse(request.params);

    const existing = await prisma.opportunity.findUnique({ where: { id: params.id } });
    if (!existing) {
      return reply.status(404).send({ error: 'Opportunity not found' });
    }

    await scoringService.recordLabel({
      opportunityId: existing.id,
      region: existing.region,
      sourceAction: 'delete',
      label: 'negative',
    }).catch(() => undefined);

    await prisma.opportunity.delete({ where: { id: params.id } });
    return { deletedId: params.id };
  });
}
