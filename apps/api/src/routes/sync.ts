import { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { prisma } from '../lib/prisma.js';
import { syncService } from '../services/sync-service.js';
import { deserializeObject } from '../utils/derive.js';

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/sync/run', async (_request, reply) => {
    if (syncService.isRunning()) {
      return reply.status(409).send({ error: 'Sync is already running' });
    }

    void syncService.run('manual').catch((error) => {
      app.log.error({ error }, 'Background sync failed');
    });
    return reply.status(202).send({ accepted: true, scope: 'all' });
  });

  app.post('/api/sync/run-intl', async (_request, reply) => {
    if (syncService.isRunning()) {
      return reply.status(409).send({ error: 'Sync is already running' });
    }

    void syncService.run('manual', 'intl').catch((error) => {
      app.log.error({ error }, 'Background INTL sync failed');
    });
    return reply.status(202).send({ accepted: true, scope: 'intl' });
  });

  app.post('/api/sync/recover-stale', async () => {
    const recovered = await syncService.recoverStaleRuns();
    return { recovered };
  });

  app.get('/api/sync/runs', async (request) => {
    const query = z
      .object({
        limit: z.coerce.number().int().positive().max(100).default(30),
      })
      .parse(request.query);

    const rows = await prisma.syncRun.findMany({
      orderBy: { startedAt: 'desc' },
      take: query.limit,
    });

    return rows.map((row) => ({
      ...row,
      topDiscardReasons: deserializeObject<Record<string, number>>(row.topDiscardReasons, {}),
      queryMetrics: deserializeObject<
        Array<{
          queryId: string;
          queryName: string;
          fetchedCount: number;
          newCount: number;
          updatedCount: number;
          storedJobCount: number;
          quarantinedCount: number;
          droppedNonJobCount: number;
          discardReasons: Record<string, number>;
        }>
      >(row.queryMetrics, []),
    }));
  });
}
