import { Region } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { prisma } from '../lib/prisma.js';
import { scoringService } from '../services/scoring-service.js';
import { deserializeObject } from '../utils/derive.js';

export async function scoringRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/scoring/config', async (request) => {
    const query = z
      .object({
        region: z.nativeEnum(Region),
      })
      .parse(request.query);

    const rows = await prisma.scoringConfig.findMany({
      where: { region: query.region },
      orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }],
      take: 10,
    });

    return rows.map((row) => ({
      ...row,
      weightsJson: deserializeObject<Record<string, unknown>>(row.weightsJson, {}),
      thresholdsJson: deserializeObject<Record<string, unknown>>(row.thresholdsJson, {}),
    }));
  });

  app.post('/api/scoring/config/activate', async (request) => {
    const body = z
      .object({
        region: z.nativeEnum(Region),
        version: z.string().min(1),
      })
      .parse(request.body);

    const target = await prisma.scoringConfig.findUnique({
      where: {
        region_version: {
          region: body.region,
          version: body.version,
        },
      },
    });

    if (!target) {
      return { ok: false, error: 'Config version not found' };
    }

    await prisma.$transaction([
      prisma.scoringConfig.updateMany({
        where: { region: body.region, active: true },
        data: { active: false },
      }),
      prisma.scoringConfig.update({
        where: { id: target.id },
        data: { active: true, approvedAt: new Date() },
      }),
    ]);

    return { ok: true };
  });

  app.post('/api/scoring/evals/run', async (request) => {
    const body = z
      .object({
        region: z.nativeEnum(Region),
        version: z.string().min(1).optional(),
      })
      .parse(request.body);

    let version = body.version;
    if (!version) {
      const active = await scoringService.getActiveConfig(body.region);
      version = active.version;
    }

    return scoringService.runEvaluation(body.region, version);
  });

  app.get('/api/scoring/evals', async (request) => {
    const query = z
      .object({
        region: z.nativeEnum(Region).optional(),
        limit: z.coerce.number().int().positive().max(100).default(30),
      })
      .parse(request.query);

    const rows = await prisma.scoringEvalRun.findMany({
      where: query.region ? { region: query.region } : undefined,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
    });

    return rows.map((row) => ({
      ...row,
      detailsJson: deserializeObject<Record<string, unknown>>(row.detailsJson, {}),
      proposedWeightsJson: row.proposedWeightsJson
        ? deserializeObject<Record<string, unknown>>(row.proposedWeightsJson, {})
        : null,
    }));
  });

  app.post('/api/scoring/evals/:id/approve', async (request, reply) => {
    const params = z.object({ id: z.string() }).parse(request.params);

    const row = await prisma.scoringEvalRun.findUnique({ where: { id: params.id } });
    if (!row) {
      return reply.status(404).send({ error: 'Evaluation run not found' });
    }

    const updated = await prisma.scoringEvalRun.update({
      where: { id: row.id },
      data: { approved: true, approvedAt: new Date() },
    });

    return updated;
  });
}
