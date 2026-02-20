import { FastifyInstance } from 'fastify';

import { getProfilePath, loadProfile } from '../services/profile-service.js';

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/profile', async () => {
    const [profile, profilePath] = await Promise.all([loadProfile(), getProfilePath()]);
    return {
      ...profile,
      profilePath,
    };
  });
}
