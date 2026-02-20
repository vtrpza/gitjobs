import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Opportunity } from '@prisma/client';

import type { Profile } from './profile-service.js';
import { env } from '../utils/env.js';
import { runCommand } from '../utils/shell.js';

export type GeneratedEmail = {
  subject: string;
  body: string;
  language: 'en' | 'pt-BR';
  warnings: string[];
};

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function detectLanguage(opportunity: Opportunity): 'en' | 'pt-BR' {
  const text = normalize(`${opportunity.title}\n${opportunity.descriptionMd}\n${opportunity.repoFullName}`);
  const ptSignals = ['vaga', 'remoto', 'presencial', 'hibrido', 'brasil', 'portugues', 'clt'];
  const matches = ptSignals.filter((signal) => text.includes(signal)).length;
  return matches >= 2 ? 'pt-BR' : 'en';
}

function extractRole(title: string): string {
  return title
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function defaultSubject(role: string, profile: Profile): string {
  return `Application - ${role} - React/Next.js - ${profile.name}`;
}

function fallbackBody(language: 'en' | 'pt-BR', opportunity: Opportunity, profile: Profile): string {
  const role = extractRole(opportunity.title);
  const team = opportunity.company ?? opportunity.repoFullName;

  if (language === 'pt-BR') {
    return [
      `Olá ${team}, sou ${profile.name} (Brasil, ${profile.timezone}) e estou entrando em contato sobre a vaga de ${role}.`,
      '',
      `Tenho ${profile.years_experience}+ anos construindo produtos web com ${profile.primary_stack.join(', ')} e atuo também de ponta a ponta quando necessário. Destaques relevantes:`,
      `- ${profile.highlights[0]}`,
      `- ${profile.highlights[1]}`,
      `- ${profile.highlights[2]}`,
      '',
      `Tenho disponibilidade ${profile.availability.toLowerCase()} para iniciar. Podemos marcar uma conversa rápida de 15-20 minutos nesta semana?`,
      `GitHub: ${profile.github} | LinkedIn: ${profile.linkedin}`,
      '',
      `Obrigado,`,
      profile.name,
    ].join('\n');
  }

  return [
    `Hi ${team} - I'm ${profile.name} (${profile.location}, ${profile.timezone}). I'm reaching out about the ${role} opening.`,
    '',
    `I have ${profile.years_experience}+ years building production web applications with ${profile.primary_stack.join(', ')}, and I can deliver end-to-end when needed. Relevant highlights:`,
    `- ${profile.highlights[0]}`,
    `- ${profile.highlights[1]}`,
    `- ${profile.highlights[2]}`,
    '',
    `I'm available ${profile.availability.toLowerCase()} to start. Would a quick 15-20 minute call this week work?`,
    `GitHub: ${profile.github} | LinkedIn: ${profile.linkedin}`,
    '',
    `Thanks,`,
    profile.name,
  ].join('\n');
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first !== -1 && last !== -1 && last > first) {
      try {
        const parsed = JSON.parse(trimmed.slice(first, last + 1));
        if (parsed && typeof parsed === 'object') {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function isValidDraft(subject: string, body: string, profile: Profile): { ok: boolean; warning?: string } {
  if (!subject.trim() || !body.trim()) {
    return { ok: false, warning: 'Model returned empty subject/body.' };
  }

  const words = countWords(body);
  if (words < 90 || words > 130) {
    return { ok: false, warning: `Body has ${words} words, expected 90-130.` };
  }

  const bulletCount = body
    .split('\n')
    .filter((line) => line.trim().startsWith('-')).length;

  if (bulletCount > 3) {
    return { ok: false, warning: 'Body has more than 3 bullet points.' };
  }

  const normalized = normalize(body);
  if (!normalized.includes(normalize(profile.timezone))) {
    return { ok: false, warning: 'Body is missing timezone mention.' };
  }

  if (!normalized.includes(normalize(profile.github)) || !normalized.includes(normalize(profile.linkedin))) {
    return { ok: false, warning: 'Body is missing GitHub or LinkedIn.' };
  }

  return { ok: true };
}

function buildPrompt(opportunity: Opportunity, profile: Profile, language: 'en' | 'pt-BR'): string {
  const role = extractRole(opportunity.title);
  const team = opportunity.company ?? opportunity.repoFullName;

  return [
    'You are drafting a concise job application email.',
    'Return ONLY valid JSON with this exact shape:',
    '{"subject":"string","body":"string","language":"en|pt-BR"}',
    'Rules:',
    '- 90 to 130 words in body',
    '- 2 to 3 bullet points max',
    '- no hallucinations, use only provided facts',
    '- include timezone UTC-3, immediate availability, GitHub and LinkedIn links',
    '- ask for a short 15-20 min call',
    '- language should be English unless Portuguese is explicitly requested',
    '',
    `Preferred language: ${language}`,
    `Role: ${role}`,
    `Team/company: ${team}`,
    `Opportunity title: ${opportunity.title}`,
    `Opportunity URL: ${opportunity.url}`,
    '',
    `Profile name: ${profile.name}`,
    `Profile location: ${profile.location}`,
    `Profile timezone: ${profile.timezone}`,
    `Experience years: ${profile.years_experience}`,
    `Primary stack: ${profile.primary_stack.join(', ')}`,
    `Secondary stack: ${profile.secondary_stack.join(', ')}`,
    `Highlights: ${profile.highlights.join(' | ')}`,
    `Availability: ${profile.availability}`,
    `GitHub: ${profile.github}`,
    `LinkedIn: ${profile.linkedin}`,
  ].join('\n');
}

export class CodexService {
  async generate(opportunity: Opportunity, profile: Profile): Promise<GeneratedEmail> {
    const role = extractRole(opportunity.title);
    const language = detectLanguage(opportunity);
    const warnings: string[] = [];

    const tempDir = await mkdtemp(path.join(tmpdir(), 'jobradar-codex-'));
    const outputFile = path.join(tempDir, 'last-message.txt');

    try {
      const prompt = buildPrompt(opportunity, profile, language);
      const result = await runCommand(
        'codex',
        [
          'exec',
          '--skip-git-repo-check',
          '--sandbox',
          'read-only',
          '--output-last-message',
          outputFile,
          prompt,
        ],
        env.codexTimeoutMs,
      );

      if (result.exitCode !== 0) {
        warnings.push(`Codex generation failed: ${result.stderr || result.stdout}`);
        return {
          subject: defaultSubject(role, profile),
          body: fallbackBody(language, opportunity, profile),
          language,
          warnings,
        };
      }

      const text = await readFile(outputFile, 'utf8');
      const parsed = parseJsonObject(text);
      if (!parsed) {
        warnings.push('Codex did not return valid JSON. Using fallback template.');
        return {
          subject: defaultSubject(role, profile),
          body: fallbackBody(language, opportunity, profile),
          language,
          warnings,
        };
      }

      const subject = typeof parsed.subject === 'string' ? parsed.subject.trim() : '';
      const body = typeof parsed.body === 'string' ? parsed.body.trim() : '';
      const outputLanguage = parsed.language === 'pt-BR' ? 'pt-BR' : 'en';

      const validation = isValidDraft(subject, body, profile);
      if (!validation.ok) {
        warnings.push(validation.warning ?? 'Draft validation failed.');
        return {
          subject: defaultSubject(role, profile),
          body: fallbackBody(language, opportunity, profile),
          language,
          warnings,
        };
      }

      return {
        subject,
        body,
        language: outputLanguage,
        warnings,
      };
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : 'Unknown Codex error');
      return {
        subject: defaultSubject(role, profile),
        body: fallbackBody(language, opportunity, profile),
        language,
        warnings,
      };
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }
}

export const codexService = new CodexService();
