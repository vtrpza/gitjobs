import { FastifyInstance } from 'fastify';

import { gmailService } from '../services/gmail-service.js';

export async function gmailRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/gmail/health', async () => {
    try {
      return await gmailService.health();
    } catch (error) {
      return {
        connected: false,
        status: error instanceof Error ? error.message : 'unavailable',
        connectionId: 'unknown',
        lastCheckedAt: new Date().toISOString(),
      };
    }
  });
}
