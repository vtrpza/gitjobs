import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

const profileSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  location: z.string().min(1),
  timezone: z.string().min(1),
  years_experience: z.number().int().positive(),
  primary_stack: z.array(z.string()).min(1),
  secondary_stack: z.array(z.string()).default([]),
  highlights: z.array(z.string()).min(1),
  github: z.string().url(),
  linkedin: z.string().url(),
  availability: z.string().min(1),
  cvPath: z.string().min(1).optional(),
  cvPathEn: z.string().min(1),
  cvPathBr: z.string().min(1),
  cvDriveUrl: z.string().url().optional(),
  cvDriveUrlEn: z.string().url().optional(),
  cvDriveUrlBr: z.string().url().optional(),
});

export type Profile = z.infer<typeof profileSchema>;

async function resolveProfilePath(): Promise<string> {
  const candidates = [
    path.resolve(process.cwd(), 'profile.json'),
    path.resolve(process.cwd(), '../../profile.json'),
  ];

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }

  return candidates[0];
}

export async function loadProfile(): Promise<Profile> {
  const profilePath = await resolveProfilePath();
  const raw = await readFile(profilePath, 'utf8');
  const parsed = JSON.parse(raw);
  return profileSchema.parse(parsed);
}

export async function getProfilePath(): Promise<string> {
  return resolveProfilePath();
}
