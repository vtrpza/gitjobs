import { FastifyInstance } from 'fastify';

import { prisma } from '../lib/prisma.js';
import { syncService } from '../services/sync-service.js';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => {
    await syncService.recoverStaleRuns();

    const lastFinishedRun = await prisma.syncRun.findFirst({
      where: { finishedAt: { not: null } },
      orderBy: { finishedAt: 'desc' },
    });

    return {
      ok: true,
      running: syncService.isRunning(),
      lastSyncAt: lastFinishedRun?.finishedAt ?? null,
    };
  });
}
