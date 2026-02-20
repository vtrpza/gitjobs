import { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { emailService } from '../services/email-service.js';

const generateSchema = z.object({
  opportunityId: z.string().min(1),
});

const sendSchema = z.object({
  opportunityId: z.string().min(1),
  to: z.string().email(),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(15000),
  confirmed: z.boolean(),
});

export async function emailRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/email/quotas', async () => {
    return emailService.quotas();
  });

  app.post('/api/email/generate', async (request, reply) => {
    const body = generateSchema.parse(request.body);
    try {
      return await emailService.generate(body.opportunityId);
    } catch (error) {
      return reply.status(400).send({ error: error instanceof Error ? error.message : 'Email generation failed' });
    }
  });

  app.post('/api/email/send', async (request, reply) => {
    const body = sendSchema.parse(request.body);
    try {
      return await emailService.send({
        opportunityId: body.opportunityId,
        to: body.to,
        subject: body.subject,
        body: body.body,
        confirmed: body.confirmed,
      });
    } catch (error) {
      return reply.status(400).send({ error: error instanceof Error ? error.message : 'Email send failed' });
    }
  });
}
