import cors from '@fastify/cors';
import Fastify from 'fastify';
import cron from 'node-cron';
import { ZodError } from 'zod';

import { prisma } from './lib/prisma.js';
import { emailRoutes } from './routes/email.js';
import { gmailRoutes } from './routes/gmail.js';
import { healthRoutes } from './routes/health.js';
import { opportunitiesRoutes } from './routes/opportunities.js';
import { profileRoutes } from './routes/profile.js';
import { scoringRoutes } from './routes/scoring.js';
import { syncRoutes } from './routes/sync.js';
import { syncService } from './services/sync-service.js';
import { env } from './utils/env.js';

const app = Fastify({ logger: true });

await app.register(cors, {
  origin: env.webOrigin,
});

await app.register(healthRoutes);
await app.register(opportunitiesRoutes);
await app.register(syncRoutes);
await app.register(scoringRoutes);
await app.register(profileRoutes);
await app.register(gmailRoutes);
await app.register(emailRoutes);

app.setErrorHandler((error, _request, reply) => {
  if (error instanceof ZodError) {
    return reply.status(400).send({
      error: 'Validation error',
      details: error.flatten(),
    });
  }

  app.log.error(error);
  return reply.status(500).send({ error: 'Internal server error' });
});

cron.schedule(env.syncCron, async () => {
  app.log.info('Starting scheduled sync');

  if (syncService.isRunning()) {
    app.log.info('Skipping scheduled sync because another run is in progress');
    return;
  }

  const run = await syncService.run('cron');
  app.log.info({ runId: run.id, ok: run.ok, newCount: run.newCount, updatedCount: run.updatedCount }, 'Scheduled sync finished');
});

const start = async () => {
  try {
    await app.listen({ host: '0.0.0.0', port: env.port });
    app.log.info(`API ready at http://localhost:${env.port}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};

const shutdown = async () => {
  await app.close();
  await prisma.$disconnect();
};

process.on('SIGINT', () => {
  void shutdown().finally(() => process.exit(0));
});

process.on('SIGTERM', () => {
  void shutdown().finally(() => process.exit(0));
});

await start();
