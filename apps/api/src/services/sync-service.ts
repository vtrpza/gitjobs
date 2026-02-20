import crypto from 'node:crypto';

import { Classifier, OpportunityStatus, Prisma, Query, Region, SourceType, SyncRun, WorkMode } from '@prisma/client';

import { prisma } from '../lib/prisma.js';
import {
  classifyIssueIntent,
  deserializeArray,
  deserializeObject,
  deriveHasDirectEmail,
  detectCompany,
  detectRegion,
  detectTags,
  detectWorkMode,
  extractEmails,
  scoreOpportunity,
  serializeArray,
  serializeObject,
} from '../utils/derive.js';
import { env } from '../utils/env.js';
import { scoringService } from './scoring-service.js';

type SyncTrigger = 'manual' | 'cron';
type SyncScope = 'all' | 'intl';

type GitHubSearchResponse = {
  total_count: number;
  incomplete_results: boolean;
  items: GitHubIssueSearchItem[];
};

type GitHubIssueSearchItem = {
  node_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  url: string;
  html_url: string;
  repository_url: string;
  user: { login: string };
  labels?: Array<{ name: string }>;
};

type GitHubIssue = GitHubIssueSearchItem & {
  body: string | null;
};

type GitHubRepoIssue = {
  id: number;
  node_id: string;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  created_at: string;
  updated_at: string;
  html_url: string;
  repository_url: string;
  user: { login: string };
  labels: Array<{ name: string }>;
  pull_request?: unknown;
};

type GitHubReadmeResponse = {
  content?: string;
  encoding?: string;
  download_url?: string;
};

type GitHubTreeResponse = {
  tree: Array<{
    path: string;
    type: string;
  }>;
};

type HnAlgoliaSearchHit = {
  objectID: string;
  created_at_i?: number;
};

type HnAlgoliaSearchResponse = {
  hits: HnAlgoliaSearchHit[];
};

type HnItemResponse = {
  id?: number;
  time?: number;
  title?: string;
  text?: string;
  dead?: boolean;
  deleted?: boolean;
  kids?: number[];
};

type QuerySyncMetrics = {
  queryId: string;
  queryName: string;
  fetchedCount: number;
  newCount: number;
  updatedCount: number;
  storedJobCount: number;
  quarantinedCount: number;
  droppedNonJobCount: number;
  discardReasons: Record<string, number>;
};

type SyncQueryResult = {
  newCount: number;
  updatedCount: number;
  fetchedCount: number;
  storedJobCount: number;
  quarantinedCount: number;
  droppedNonJobCount: number;
  discardReasons: Record<string, number>;
};

type QuerySourceConfig = {
  repo?: string;
  includeClosedDays?: number;
  maxFiles?: number;
};

class GitHubRateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'GitHubRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

type AllowlistEntry = {
  name: string;
  domain: string;
};

type Candidate = {
  source: string;
  sourceType: SourceType;
  sourceName: string;
  sourceId: string;
  url: string;
  title: string;
  body: string;
  repoFullName: string;
  authorLogin: string;
  postedAt: Date;
  updatedAtSource: Date;
  trustedSource: boolean;
};

const BR_DEDUPE_WINDOW_MS = 36 * 60 * 60 * 1000;
const AMERICAS_TIMEZONE_RE = /\b(utc-?3|utc-?4|utc-?5|utc-?6|est|edt|cst|cdt|pst|pdt|brazil|sao paulo|americas?)\b/i;
const LATAM_RE = /\b(latam|latin america|south america|central america|americas|worldwide|global|remote)\b/i;
const APPLY_PATH_RE = /\b(apply|application|how to apply|send resume|send cv|email your resume)\b/i;
const HN_DATASET_REPOS = new Set(['jordinl/hnhiring', 'gabfl/hn-whoishiring']);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRepoFullName(repositoryUrl: string): string {
  const parts = repositoryUrl.split('/');
  const owner = parts.at(-2) ?? '';
  const repo = parts.at(-1) ?? '';
  return `${owner}/${repo}`;
}

function normalizeTitleForDedup(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\[[^\]]*]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function pickWorkModePreferred(a: WorkMode, b: WorkMode): WorkMode {
  if (a !== WorkMode.UNKNOWN) {
    return a;
  }

  return b;
}

function normalizeDomain(input: string): string {
  const cleaned = input.trim().toLowerCase();
  if (!cleaned) {
    return '';
  }

  const noProtocol = cleaned.replace(/^https?:\/\//, '').replace(/^www\./, '');
  return noProtocol.split('/')[0] ?? '';
}

function extractDomainFromUrl(input: string): string {
  try {
    return normalizeDomain(new URL(input).hostname);
  } catch {
    return '';
  }
}

function decodeBase64Content(content: string): string {
  return Buffer.from(content.replace(/\n/g, ''), 'base64').toString('utf8');
}

function parseCsv(content: string): Array<Record<string, string>> {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return [];
  }

  const headers = lines[0].split(',').map((value) => value.trim());
  const rows: Array<Record<string, string>> = [];

  for (const line of lines.slice(1)) {
    const values = line.split(',');
    const row: Record<string, string> = {};

    for (let index = 0; index < headers.length; index += 1) {
      row[headers[index] ?? `col_${index}`] = (values[index] ?? '').trim();
    }

    rows.push(row);
  }

  return rows;
}

function flattenJsonRecords(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object');
  }

  if (!value || typeof value !== 'object') {
    return [];
  }

  const data = value as Record<string, unknown>;
  for (const key of ['items', 'data', 'jobs', 'posts', 'results']) {
    const candidate = data[key];
    if (Array.isArray(candidate)) {
      return candidate.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object');
    }
  }

  return [];
}

function pickString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }

  return '';
}

function parseDate(input: string): Date | null {
  if (!input) {
    return null;
  }

  const parsed = new Date(input);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function htmlToText(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/<p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function hashStable(parts: string[]): string {
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex');
}

function parseSourceConfig(query: Query): QuerySourceConfig {
  return deserializeObject<QuerySourceConfig>(query.sourceConfig, {});
}

function sourceTypePriority(sourceType: SourceType): number {
  if (sourceType === SourceType.github_repo_list) return 0;
  if (sourceType === SourceType.github_issues_repo) return 1;
  return 2;
}

export class SyncService {
  private running = false;
  private activeRunId: string | null = null;
  private activeRunStartedAt: Date | null = null;

  isRunning(): boolean {
    return this.running;
  }

  async recoverStaleRuns(): Promise<number> {
    const cutoff = new Date(Date.now() - env.syncStaleMinutes * 60 * 1000);
    const result = await prisma.syncRun.updateMany({
      where: {
        finishedAt: null,
        startedAt: { lt: cutoff },
      },
      data: {
        finishedAt: new Date(),
        ok: false,
        error: 'Recovered stale sync run automatically.',
      },
    });

    if (
      this.running &&
      this.activeRunStartedAt &&
      this.activeRunStartedAt.getTime() < cutoff.getTime()
    ) {
      if (this.activeRunId) {
        await prisma.syncRun.update({
          where: { id: this.activeRunId },
          data: {
            finishedAt: new Date(),
            ok: false,
            error: 'Recovered stale in-memory sync run automatically.',
          },
        }).catch(() => undefined);
      }

      this.running = false;
      this.activeRunId = null;
      this.activeRunStartedAt = null;
    }

    return result.count;
  }

  async run(trigger: SyncTrigger, scope: SyncScope = 'all'): Promise<SyncRun> {
    await this.recoverStaleRuns();

    if (this.running) {
      throw new Error('Sync is already running');
    }

    this.running = true;
    const startedAt = new Date();

    const syncRun = await prisma.syncRun.create({
      data: {
        startedAt,
        ok: false,
      },
    });
    this.activeRunId = syncRun.id;
    this.activeRunStartedAt = startedAt;

    let newCount = 0;
    let updatedCount = 0;
    let fetchedCount = 0;
    let storedJobCount = 0;
    let quarantinedCount = 0;
    let droppedNonJobCount = 0;
    const queryMetrics: QuerySyncMetrics[] = [];
    const topDiscardReasonCounter = new Map<string, number>();
    const queryErrors: string[] = [];

    try {
      const enabledQueries = await prisma.query.findMany({
        where: {
          enabled: true,
          ...(scope === 'intl' ? { regionHint: Region.INTERNATIONAL } : {}),
        },
      });

      enabledQueries.sort((a, b) => sourceTypePriority(a.sourceType) - sourceTypePriority(b.sourceType));

      for (const query of enabledQueries) {
        try {
          const result = await this.syncQuery(query);
          newCount += result.newCount;
          updatedCount += result.updatedCount;
          fetchedCount += result.fetchedCount;
          storedJobCount += result.storedJobCount;
          quarantinedCount += result.quarantinedCount;
          droppedNonJobCount += result.droppedNonJobCount;
          queryMetrics.push({
            queryId: query.id,
            queryName: query.name,
            fetchedCount: result.fetchedCount,
            newCount: result.newCount,
            updatedCount: result.updatedCount,
            storedJobCount: result.storedJobCount,
            quarantinedCount: result.quarantinedCount,
            droppedNonJobCount: result.droppedNonJobCount,
            discardReasons: result.discardReasons,
          });

          for (const [reason, count] of Object.entries(result.discardReasons)) {
            topDiscardReasonCounter.set(reason, (topDiscardReasonCounter.get(reason) ?? 0) + count);
          }

          await prisma.query.update({
            where: { id: query.id },
            data: { lastRunAt: new Date() },
          });
        } catch (error) {
          if (error instanceof GitHubRateLimitError) {
            const retryAfterSec = Math.ceil(error.retryAfterMs / 1000);
            queryErrors.push(`${query.name}: ${error.message}`);
            queryErrors.push(`Sync aborted early due to GitHub rate limit. Retry after ~${retryAfterSec}s.`);
            break;
          }

          const message = error instanceof Error ? error.message : 'Unknown query sync error';
          queryErrors.push(`${query.name}: ${message}`);
          continue;
        }
      }

      const sortedDiscardReasons = Array.from(topDiscardReasonCounter.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .reduce<Record<string, number>>((acc, [reason, count]) => {
          acc[reason] = count;
          return acc;
        }, {});

      return await prisma.syncRun.update({
        where: { id: syncRun.id },
        data: {
          finishedAt: new Date(),
          ok: queryErrors.length === 0,
          newCount,
          updatedCount,
          fetchedCount,
          storedJobCount,
          quarantinedCount,
          droppedNonJobCount,
          topDiscardReasons: serializeObject(sortedDiscardReasons),
          queryMetrics: serializeObject(queryMetrics),
          error:
            queryErrors.length > 0
              ? queryErrors.join('\n').slice(0, 4000)
              : trigger === 'manual'
                ? null
                : undefined,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown sync error';

      return await prisma.syncRun.update({
        where: { id: syncRun.id },
        data: {
          finishedAt: new Date(),
          ok: false,
          newCount,
          updatedCount,
          fetchedCount,
          storedJobCount,
          quarantinedCount,
          droppedNonJobCount,
          error: message,
        },
      });
    } finally {
      this.running = false;
      this.activeRunId = null;
      this.activeRunStartedAt = null;
    }
  }

  private async syncQuery(query: Query): Promise<SyncQueryResult> {
    if (query.sourceType === SourceType.github_repo_list) {
      return this.syncRepoListSource(query);
    }

    if (query.sourceType === SourceType.github_dataset) {
      return this.syncDatasetSource(query);
    }

    return this.syncIssuesSource(query);
  }

  private async syncRepoListSource(query: Query): Promise<SyncQueryResult> {
    const config = parseSourceConfig(query);
    const repo = config.repo;

    if (!repo) {
      throw new Error(`Missing repo in sourceConfig for query ${query.name}`);
    }

    const readme = await this.fetchRepoReadme(repo);
    const parsed = this.extractAllowlistEntries(readme);

    await prisma.companyAllowlist.deleteMany({ where: { sourceRepo: repo } });

    for (const entry of parsed) {
      await prisma.companyAllowlist.create({
        data: {
          name: entry.name,
          domain: entry.domain,
          tags: serializeArray(['latam_allowlist']),
          sourceRepo: repo,
        },
      });
    }

    return {
      newCount: 0,
      updatedCount: 0,
      fetchedCount: parsed.length,
      storedJobCount: 0,
      quarantinedCount: 0,
      droppedNonJobCount: 0,
      discardReasons: {},
    };
  }

  private async syncDatasetSource(query: Query): Promise<SyncQueryResult> {
    const config = parseSourceConfig(query);
    const repo = config.repo;

    if (!repo) {
      throw new Error(`Missing repo in sourceConfig for query ${query.name}`);
    }

    const maxFiles = Math.min(Math.max(config.maxFiles ?? 8, 1), 15);
    const files = await this.findDatasetFiles(repo, maxFiles);
    const allowlist = await this.loadAllowlist();

    const stats: SyncQueryResult = {
      newCount: 0,
      updatedCount: 0,
      fetchedCount: 0,
      storedJobCount: 0,
      quarantinedCount: 0,
      droppedNonJobCount: 0,
      discardReasons: {},
    };

    const recordsBySource: Array<Record<string, unknown>> = [];

    for (const file of files) {
      const content = await this.fetchRepoFile(repo, file);
      const records = file.endsWith('.csv')
        ? parseCsv(content)
        : flattenJsonRecords(JSON.parse(content));
      recordsBySource.push(...records);
    }

    if (recordsBySource.length === 0 && HN_DATASET_REPOS.has(repo)) {
      const fallbackRecords = await this.fetchHnFallbackRecords(repo, maxFiles * 150);
      recordsBySource.push(...fallbackRecords);
    }

    for (const record of recordsBySource) {
      const candidate = this.toDatasetCandidate(repo, record);
      if (!candidate || !this.isCandidateWithinWindow(candidate)) {
        continue;
      }

      stats.fetchedCount += 1;
      const result = await this.processCandidate(query, candidate, allowlist);
      stats.newCount += result.newCount;
      stats.updatedCount += result.updatedCount;
      stats.storedJobCount += result.storedJobCount;
      stats.quarantinedCount += result.quarantinedCount;
      stats.droppedNonJobCount += result.droppedNonJobCount;
      for (const [reason, count] of Object.entries(result.discardReasons)) {
        stats.discardReasons[reason] = (stats.discardReasons[reason] ?? 0) + count;
      }
    }

    return stats;
  }

  private async syncIssuesSource(query: Query): Promise<SyncQueryResult> {
    const config = parseSourceConfig(query);

    const stats: SyncQueryResult = {
      newCount: 0,
      updatedCount: 0,
      fetchedCount: 0,
      storedJobCount: 0,
      quarantinedCount: 0,
      droppedNonJobCount: 0,
      discardReasons: {},
    };

    const allowlist = await this.loadAllowlist();

    let issues: Candidate[] = [];
    if (config.repo) {
      issues = await this.fetchRepoIssueCandidates(config.repo, config.includeClosedDays ?? env.updatedLookbackDays);
    } else {
      issues = await this.fetchSearchIssueCandidates(query.q);
    }

    for (const candidate of issues) {
      if (!this.isCandidateWithinWindow(candidate)) {
        continue;
      }

      stats.fetchedCount += 1;

      const result = await this.processCandidate(query, candidate, allowlist);
      stats.newCount += result.newCount;
      stats.updatedCount += result.updatedCount;
      stats.storedJobCount += result.storedJobCount;
      stats.quarantinedCount += result.quarantinedCount;
      stats.droppedNonJobCount += result.droppedNonJobCount;
      for (const [reason, count] of Object.entries(result.discardReasons)) {
        stats.discardReasons[reason] = (stats.discardReasons[reason] ?? 0) + count;
      }
    }

    return stats;
  }

  private async processCandidate(
    query: Query,
    candidate: Candidate,
    allowlist: AllowlistEntry[],
  ): Promise<Pick<SyncQueryResult, 'newCount' | 'updatedCount' | 'storedJobCount' | 'quarantinedCount' | 'droppedNonJobCount' | 'discardReasons'>> {
    const existing = await prisma.opportunity.findUnique({
      where: { sourceId: candidate.sourceId },
      select: { id: true, updatedAtSource: true, status: true },
    });

    if (existing && existing.updatedAtSource.getTime() === candidate.updatedAtSource.getTime()) {
      return {
        newCount: 0,
        updatedCount: 0,
        storedJobCount: 0,
        quarantinedCount: 0,
        droppedNonJobCount: 0,
        discardReasons: {},
      };
    }

    const emails = extractEmails(candidate.body);
    const hasDirectEmail = deriveHasDirectEmail(emails);
    const tags = detectTags(`${candidate.title}\n${candidate.body}`);
    const workMode = detectWorkMode(candidate.title, candidate.body);
    const region = detectRegion(candidate.repoFullName, candidate.title, candidate.body, query.regionHint);
    const company = detectCompany(candidate.title, candidate.body, candidate.repoFullName);
    const latam = this.detectLatamFriendly(candidate, company, allowlist);

    const scoringDecision = await scoringService.evaluate({
      title: candidate.title,
      body: candidate.body,
      tags,
      region,
      latamFriendly: latam.ok,
      postedAt: candidate.postedAt,
      updatedAtSource: candidate.updatedAtSource,
    });

    let effectiveClassifier = scoringDecision.classifier;
    const reasons = [...scoringDecision.classifierReasons, `source:${candidate.sourceName}`];

    if (region === Region.INTERNATIONAL) {
      const applyPathPresent = APPLY_PATH_RE.test(`${candidate.title}\n${candidate.body}`);

      if (scoringDecision.classifier === Classifier.NON_JOB) {
        effectiveClassifier = Classifier.NON_JOB;
      } else if (!latam.ok) {
        if (candidate.trustedSource) {
          effectiveClassifier = Classifier.QUARANTINE;
          reasons.push('latam_unclear_trusted_source');
        } else {
          effectiveClassifier = Classifier.NON_JOB;
          reasons.push('latam_filter_failed');
        }
      } else if (!applyPathPresent && candidate.trustedSource) {
        effectiveClassifier = Classifier.QUARANTINE;
        reasons.push('missing_clear_apply_path');
      } else if (!applyPathPresent) {
        effectiveClassifier = Classifier.NON_JOB;
        reasons.push('missing_clear_apply_path');
      } else if (scoringDecision.classifier === Classifier.QUARANTINE && !candidate.trustedSource) {
        effectiveClassifier = Classifier.NON_JOB;
        reasons.push('ambiguous_untrusted_source');
      }
    }

    if (effectiveClassifier === Classifier.NON_JOB) {
      if (existing) {
        await prisma.opportunity.delete({ where: { id: existing.id } });
      }

      return {
        newCount: 0,
        updatedCount: 0,
        storedJobCount: 0,
        quarantinedCount: 0,
        droppedNonJobCount: 1,
        discardReasons: {
          [reasons[0] ?? 'classifier_non_job']: 1,
        },
      };
    }

    const scoreBreakdown = scoringDecision.scoreBreakdown;
    const scoreFeatures = scoringDecision.scoreFeatures;

    const statusForCreate =
      effectiveClassifier === Classifier.QUARANTINE
        ? region === Region.INTERNATIONAL
          ? OpportunityStatus.REVIEWING
          : OpportunityStatus.QUARANTINE
        : OpportunityStatus.NEW;
    const hasManualTerminalStatus =
      existing?.status === OpportunityStatus.SENT ||
      existing?.status === OpportunityStatus.SAVED ||
      existing?.status === OpportunityStatus.DISCARDED;
    const statusForUpdate = hasManualTerminalStatus && existing ? existing.status : statusForCreate;

    const createData: Prisma.OpportunityUpsertArgs['create'] = {
      source: candidate.source,
      sourceType: candidate.sourceType,
      sourceName: candidate.sourceName,
      sourceId: candidate.sourceId,
      url: candidate.url,
      title: candidate.title,
      repoFullName: candidate.repoFullName,
      authorLogin: candidate.authorLogin,
      company,
      postedAt: candidate.postedAt,
      fetchedAt: new Date(),
      updatedAtSource: candidate.updatedAtSource,
      descriptionMd: candidate.body,
      contactEmails: serializeArray(emails),
      hasDirectEmail,
      latamFriendly: latam.ok,
      latamReason: latam.reason,
      tags: serializeArray(tags),
      workMode,
      region,
      classifier: effectiveClassifier,
      classifierReasons: serializeArray(Array.from(new Set([...reasons, `latam:${latam.reason}`]))),
      jobIntentScore: scoringDecision.jobIntentScore,
      issueIntentScore: scoringDecision.issueIntentScore,
      status: statusForCreate,
      score: scoringDecision.score,
      scoreBreakdown: serializeObject(scoreBreakdown),
      scoreVersion: scoringDecision.scoreVersion,
      scoreConfidence: scoringDecision.scoreConfidence,
      scoreFeatures: serializeObject(scoreFeatures),
      gatingOutcome: scoringDecision.gatingOutcome,
      priority: scoringDecision.priority,
    };

    if (region === Region.BR && effectiveClassifier === Classifier.JOB) {
      const duplicate = await this.findBrCrosspostDuplicate({
        sourceId: candidate.sourceId,
        title: candidate.title,
        postedAt: candidate.postedAt,
      });

      if (duplicate) {
        const mergedEmails = Array.from(new Set([...deserializeArray(duplicate.contactEmails), ...emails]));
        const mergedTags = Array.from(new Set([...deserializeArray(duplicate.tags), ...tags]));
        const mergedHasDirectEmail = duplicate.hasDirectEmail || hasDirectEmail;
        const mergedWorkMode = pickWorkModePreferred(duplicate.workMode, workMode);
        const mergedDescription = duplicate.descriptionMd.length >= candidate.body.length ? duplicate.descriptionMd : candidate.body;
        const mergedUpdatedAtSource =
          duplicate.updatedAtSource.getTime() >= candidate.updatedAtSource.getTime() ? duplicate.updatedAtSource : candidate.updatedAtSource;
        const mergedClassification = classifyIssueIntent(duplicate.title, mergedDescription, {
          jobIntentThreshold: env.classifierJobIntentThreshold,
          issueIntentLowThreshold: env.classifierIssueIntentLowThreshold,
          issueIntentHighThreshold: env.classifierIssueIntentHighThreshold,
          overrideJobIntentThreshold: env.classifierOverrideJobIntentThreshold,
        });
        const mergedScore = scoreOpportunity({
          emails: mergedEmails,
          hasDirectEmail: mergedHasDirectEmail,
          tags: mergedTags,
          workMode: mergedWorkMode,
          region: Region.BR,
          title: duplicate.title,
          body: mergedDescription,
          postedAt: duplicate.postedAt,
          classification: mergedClassification,
        });

        await prisma.opportunity.update({
          where: { id: duplicate.id },
          data: {
            fetchedAt: new Date(),
            updatedAtSource: mergedUpdatedAtSource,
            descriptionMd: mergedDescription,
            contactEmails: serializeArray(mergedEmails),
            hasDirectEmail: mergedHasDirectEmail,
            tags: serializeArray(mergedTags),
            workMode: mergedWorkMode,
            company: duplicate.company ?? company,
            classifier: mergedClassification.classifier,
            classifierReasons: serializeArray(mergedClassification.reasons),
            jobIntentScore: mergedClassification.jobIntentScore,
            issueIntentScore: mergedClassification.issueIntentScore,
        score: mergedScore.score,
        scoreBreakdown: serializeObject(mergedScore.breakdown),
        scoreVersion: 'v1-legacy-dedupe',
        scoreConfidence: 0.5,
        scoreFeatures: serializeObject({ dedupeMerge: 1 }),
        gatingOutcome: 'pass',
        priority: mergedScore.suggestedPriority,
      },
        });

        return {
          newCount: 0,
          updatedCount: 1,
          storedJobCount: 1,
          quarantinedCount: 0,
          droppedNonJobCount: 0,
          discardReasons: {},
        };
      }
    }

    await prisma.opportunity.upsert({
      where: { sourceId: candidate.sourceId },
      create: createData,
      update: {
        source: candidate.source,
        sourceType: candidate.sourceType,
        sourceName: candidate.sourceName,
        url: candidate.url,
        title: candidate.title,
        repoFullName: candidate.repoFullName,
        authorLogin: candidate.authorLogin,
        company,
        fetchedAt: new Date(),
        updatedAtSource: candidate.updatedAtSource,
        descriptionMd: candidate.body,
        contactEmails: serializeArray(emails),
        hasDirectEmail,
        latamFriendly: latam.ok,
        latamReason: latam.reason,
        tags: serializeArray(tags),
        workMode,
        region,
        classifier: effectiveClassifier,
        classifierReasons: serializeArray(Array.from(new Set([...reasons, `latam:${latam.reason}`]))),
        jobIntentScore: scoringDecision.jobIntentScore,
        issueIntentScore: scoringDecision.issueIntentScore,
        status: statusForUpdate,
        score: scoringDecision.score,
        scoreBreakdown: serializeObject(scoreBreakdown),
        scoreVersion: scoringDecision.scoreVersion,
        scoreConfidence: scoringDecision.scoreConfidence,
        scoreFeatures: serializeObject(scoreFeatures),
        gatingOutcome: scoringDecision.gatingOutcome,
      },
    });

    return {
      newCount: existing ? 0 : 1,
      updatedCount: existing ? 1 : 0,
      storedJobCount: effectiveClassifier === Classifier.QUARANTINE ? 0 : 1,
      quarantinedCount: effectiveClassifier === Classifier.QUARANTINE ? 1 : 0,
      droppedNonJobCount: 0,
      discardReasons: {},
    };
  }

  private detectLatamFriendly(candidate: Candidate, company: string | null, allowlist: AllowlistEntry[]): { ok: boolean; reason: string } {
    const text = `${candidate.title}\n${candidate.body}`;

    if (LATAM_RE.test(text)) {
      return { ok: true, reason: 'keyword_latam_or_global' };
    }

    if (AMERICAS_TIMEZONE_RE.test(text)) {
      return { ok: true, reason: 'americas_timezone_overlap' };
    }

    const companyNormalized = (company ?? '').toLowerCase();
    const candidateDomain = extractDomainFromUrl(candidate.url);
    const bodyDomains = Array.from(new Set((candidate.body.match(/https?:\/\/[^\s)]+/g) ?? []).map(extractDomainFromUrl).filter(Boolean)));
    const domains = [candidateDomain, ...bodyDomains].filter(Boolean);

    for (const entry of allowlist) {
      if (entry.domain && domains.some((domain) => domain === entry.domain || domain.endsWith(`.${entry.domain}`))) {
        return { ok: true, reason: `allowlist_domain:${entry.domain}` };
      }

      if (companyNormalized && entry.name && companyNormalized.includes(entry.name.toLowerCase())) {
        return { ok: true, reason: `allowlist_company:${entry.name}` };
      }
    }

    return { ok: false, reason: 'no_latam_signal' };
  }

  private async loadAllowlist(): Promise<AllowlistEntry[]> {
    const rows = await prisma.companyAllowlist.findMany({
      select: {
        name: true,
        domain: true,
      },
    });

    return rows.map((row) => ({
      name: row.name,
      domain: normalizeDomain(row.domain),
    }));
  }

  private async findBrCrosspostDuplicate(input: {
    sourceId: string;
    title: string;
    postedAt: Date;
  }): Promise<{
    id: string;
    sourceId: string;
    title: string;
    company: string | null;
    postedAt: Date;
    updatedAtSource: Date;
    descriptionMd: string;
    contactEmails: string;
    hasDirectEmail: boolean;
    tags: string;
    workMode: WorkMode;
  } | null> {
    const normalized = normalizeTitleForDedup(input.title);
    const windowStart = new Date(input.postedAt.getTime() - BR_DEDUPE_WINDOW_MS);
    const windowEnd = new Date(input.postedAt.getTime() + BR_DEDUPE_WINDOW_MS);

    const candidates = await prisma.opportunity.findMany({
      where: {
        region: Region.BR,
        sourceId: { not: input.sourceId },
        postedAt: {
          gte: windowStart,
          lte: windowEnd,
        },
      },
      select: {
        id: true,
        sourceId: true,
        title: true,
        company: true,
        postedAt: true,
        updatedAtSource: true,
        descriptionMd: true,
        contactEmails: true,
        hasDirectEmail: true,
        tags: true,
        workMode: true,
      },
      orderBy: [{ score: 'desc' }, { postedAt: 'desc' }],
      take: 30,
    });

    return candidates.find((candidate) => normalizeTitleForDedup(candidate.title) === normalized) ?? null;
  }

  private async fetchSearchIssueCandidates(q: string): Promise<Candidate[]> {
    const allItems: Candidate[] = [];
    const maxPages = 2;

    for (let page = 1; page <= maxPages; page += 1) {
      const url = new URL('https://api.github.com/search/issues');
      url.searchParams.set('q', q);
      url.searchParams.set('sort', 'created');
      url.searchParams.set('order', 'desc');
      url.searchParams.set('per_page', String(env.syncPageSize));
      url.searchParams.set('page', String(page));

      const response = await this.githubFetch<GitHubSearchResponse>(url.toString());

      for (const item of response.items) {
        const issue = await this.fetchIssue(item.url);
        allItems.push({
          source: 'github',
          sourceType: SourceType.github_issues_repo,
          sourceName: parseRepoFullName(issue.repository_url),
          sourceId: issue.node_id,
          url: issue.html_url,
          title: issue.title,
          body: issue.body ?? '',
          repoFullName: parseRepoFullName(issue.repository_url),
          authorLogin: issue.user.login,
          postedAt: new Date(issue.created_at),
          updatedAtSource: new Date(issue.updated_at),
          trustedSource: false,
        });
      }

      if (response.items.length < env.syncPageSize) {
        break;
      }
    }

    return allItems;
  }

  private async fetchRepoIssueCandidates(repo: string, includeClosedDays: number): Promise<Candidate[]> {
    const candidates: Candidate[] = [];
    const since = new Date(Date.now() - includeClosedDays * 24 * 60 * 60 * 1000).toISOString();

    for (const state of ['open', 'closed'] as const) {
      const maxPages = state === 'open' ? 2 : 1;
      for (let page = 1; page <= maxPages; page += 1) {
        const url = new URL(`https://api.github.com/repos/${repo}/issues`);
        url.searchParams.set('state', state);
        url.searchParams.set('sort', 'created');
        url.searchParams.set('direction', 'desc');
        url.searchParams.set('per_page', String(env.syncPageSize));
        url.searchParams.set('page', String(page));
        if (state === 'closed') {
          url.searchParams.set('since', since);
        }

        const rows = await this.githubFetch<GitHubRepoIssue[]>(url.toString());
        const issues = rows.filter((row) => !row.pull_request);

        for (const issue of issues) {
          candidates.push({
            source: 'github',
            sourceType: SourceType.github_issues_repo,
            sourceName: repo,
            sourceId: issue.node_id,
            url: issue.html_url,
            title: issue.title,
            body: issue.body ?? '',
            repoFullName: parseRepoFullName(issue.repository_url),
            authorLogin: issue.user.login,
            postedAt: new Date(issue.created_at),
            updatedAtSource: new Date(issue.updated_at),
            trustedSource: true,
          });
        }

        if (rows.length < env.syncPageSize) {
          break;
        }
      }
    }

    return candidates;
  }

  private isCandidateWithinWindow(candidate: Candidate): boolean {
    const now = Date.now();
    const createdLookbackMs = env.createdLookbackDays * 24 * 60 * 60 * 1000;
    const updatedLookbackMs = env.updatedLookbackDays * 24 * 60 * 60 * 1000;

    const createdRecent = now - candidate.postedAt.getTime() <= createdLookbackMs;
    const updatedRecent = now - candidate.updatedAtSource.getTime() <= updatedLookbackMs;

    return createdRecent || updatedRecent;
  }

  private async fetchHnFallbackRecords(repo: string, maxRecords: number): Promise<Array<Record<string, unknown>>> {
    const searchUrl = new URL('https://hn.algolia.com/api/v1/search_by_date');
    searchUrl.searchParams.set('query', '"Ask HN: Who is hiring?"');
    searchUrl.searchParams.set('tags', 'story');
    searchUrl.searchParams.set('hitsPerPage', '3');

    const stories = await this.fetchWithTimeout(searchUrl.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'jobradar-local-tracker',
      },
    });

    if (!stories.ok) {
      const text = await stories.text();
      throw new Error(`HN fallback search failed ${stories.status}: ${text.slice(0, 200)}`);
    }

    const payload = (await stories.json()) as HnAlgoliaSearchResponse;
    const records: Array<Record<string, unknown>> = [];

    for (const hit of payload.hits ?? []) {
      const storyId = Number.parseInt(hit.objectID, 10);
      if (!Number.isFinite(storyId)) {
        continue;
      }

      const story = await this.fetchHnItem(storyId);
      const kids = (story.kids ?? []).slice(0, 250);

      for (const commentId of kids) {
        if (records.length >= maxRecords) {
          break;
        }

        const comment = await this.fetchHnItem(commentId);
        if (!comment || comment.deleted || comment.dead || !comment.text) {
          continue;
        }

        const cleanText = htmlToText(comment.text);
        if (cleanText.length < 80) {
          continue;
        }

        const firstLine = cleanText.split('\n').find((line) => line.trim().length > 0) ?? '';
        const companyGuess = firstLine.split(/[|\-•]/)[0]?.trim() ?? '';

        records.push({
          id: String(comment.id ?? commentId),
          post_id: String(storyId),
          title: firstLine.slice(0, 140) || (story.title ?? 'HN hiring post'),
          company: companyGuess,
          description: cleanText,
          location: '',
          apply: cleanText,
          source_url: `https://news.ycombinator.com/item?id=${comment.id ?? commentId}`,
          source_name: `${repo}:hn_api_fallback`,
          created_at: comment.time ? new Date(comment.time * 1000).toISOString() : undefined,
          updated_at: comment.time ? new Date(comment.time * 1000).toISOString() : undefined,
        });
      }

      if (records.length >= maxRecords) {
        break;
      }
    }

    return records;
  }

  private async fetchHnItem(id: number): Promise<HnItemResponse> {
    const response = await this.fetchWithTimeout(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'jobradar-local-tracker',
      },
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HN item fetch failed ${response.status}: ${text.slice(0, 200)}`);
    }

    return (await response.json()) as HnItemResponse;
  }

  private toDatasetCandidate(repo: string, record: Record<string, unknown>): Candidate | null {
    const title = pickString(record, ['title', 'role', 'position', 'job_title', 'job']);
    const company = pickString(record, ['company', 'company_name', 'employer']);
    const description = pickString(record, ['description', 'body', 'text', 'details']);
    const apply = pickString(record, ['apply', 'apply_url', 'application', 'how_to_apply']);
    const location = pickString(record, ['location', 'timezone', 'remote']);
    const url = pickString(record, ['url', 'link', 'apply_url', 'source_url']);
    const dateText = pickString(record, ['created_at', 'posted_at', 'date', 'time']);
    const updatedText = pickString(record, ['updated_at', 'updatedAt']);
    const recordId = pickString(record, ['id', 'post_id', 'item_id']);
    const sourceName = pickString(record, ['source_name']);

    const body = [description, apply, location, company].filter(Boolean).join('\n');
    if (!title && !body) {
      return null;
    }

    const postedAt = parseDate(dateText) ?? new Date();
    const updatedAt = parseDate(updatedText) ?? postedAt;
    const owner = repo.split('/')[0] ?? 'dataset';
    const stableId = hashStable([repo, recordId, title, company, url, body.slice(0, 120)]);

    return {
      source: 'github_dataset',
      sourceType: SourceType.github_dataset,
      sourceName: sourceName || repo,
      sourceId: `dataset:${repo}:${stableId}`,
      url: url || `https://github.com/${repo}`,
      title: title || `${company || 'Unknown company'} role`,
      body,
      repoFullName: repo,
      authorLogin: owner,
      postedAt,
      updatedAtSource: updatedAt,
      trustedSource: true,
    };
  }

  private extractAllowlistEntries(markdown: string): AllowlistEntry[] {
    const entries = new Map<string, AllowlistEntry>();
    const regex = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;

    for (const match of markdown.matchAll(regex)) {
      const name = (match[1] ?? '').trim();
      const link = (match[2] ?? '').trim();
      const domain = extractDomainFromUrl(link);

      if (!name || !domain) {
        continue;
      }

      if (!entries.has(domain)) {
        entries.set(domain, { name, domain });
      }
    }

    return Array.from(entries.values());
  }

  private async findDatasetFiles(repo: string, maxFiles: number): Promise<string[]> {
    const url = `https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`;
    const tree = await this.githubFetch<GitHubTreeResponse>(url);

    const files = tree.tree
      .filter((entry) => entry.type === 'blob')
      .map((entry) => entry.path)
      .filter((path) => /\.(json|csv)$/i.test(path))
      .filter((path) => /(hiring|who|hn|job|role|remote|data)/i.test(path))
      .slice(0, maxFiles);

    return files;
  }

  private async fetchRepoReadme(repo: string): Promise<string> {
    const response = await this.githubFetch<GitHubReadmeResponse>(`https://api.github.com/repos/${repo}/readme`);

    if (response.content && response.encoding === 'base64') {
      return decodeBase64Content(response.content);
    }

    if (response.download_url) {
      return this.githubFetchText(response.download_url);
    }

    return '';
  }

  private async fetchRepoFile(repo: string, path: string): Promise<string> {
    const response = await this.githubFetch<GitHubReadmeResponse>(
      `https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path)}`,
    );

    if (response.content && response.encoding === 'base64') {
      return decodeBase64Content(response.content);
    }

    if (response.download_url) {
      return this.githubFetchText(response.download_url);
    }

    return '';
  }

  private async fetchIssue(url: string): Promise<GitHubIssue> {
    return this.githubFetch<GitHubIssue>(url);
  }

  private async githubFetchText(url: string): Promise<string> {
    const headers: Record<string, string> = {
      Accept: 'text/plain',
      'User-Agent': 'jobradar-local-tracker',
      'X-GitHub-Api-Version': '2022-11-28',
    };

    if (env.githubToken) {
      headers.Authorization = `Bearer ${env.githubToken}`;
    }

    const response = await this.fetchWithTimeout(url, { headers });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`GitHub raw ${response.status}: ${text.slice(0, 300)}`);
    }

    return response.text();
  }

  private async githubFetch<T>(url: string, attempt = 0): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'jobradar-local-tracker',
      'X-GitHub-Api-Version': '2022-11-28',
    };

    if (env.githubToken) {
      headers.Authorization = `Bearer ${env.githubToken}`;
    }

    const response = await this.fetchWithTimeout(url, { headers });

    if (response.status === 403 || response.status === 429) {
      const remaining = Number.parseInt(response.headers.get('x-ratelimit-remaining') ?? '1', 10);
      const resetAt = Number.parseInt(response.headers.get('x-ratelimit-reset') ?? '0', 10);
      const resetDelay = Math.max(resetAt * 1000 - Date.now(), 1500);
      const backoff = Math.min(Math.max(2 ** attempt * 1000, resetDelay), env.githubRateLimitMaxBackoffMs);
      const isRateLimited = remaining === 0 || response.status === 429;

      // Unauthenticated requests are heavily rate-limited; avoid long retry loops.
      const maxAttempts = env.githubToken ? 2 : 0;

      if (isRateLimited && attempt < maxAttempts) {
        console.warn(
          `GitHub rate limit hit (status ${response.status}). Retrying in ${Math.ceil(backoff / 1000)}s (attempt ${attempt + 1}/${maxAttempts + 1}).`,
        );
        await sleep(backoff);
        return this.githubFetch<T>(url, attempt + 1);
      }

      if (isRateLimited) {
        throw new GitHubRateLimitError(
          `GitHub rate limited (status ${response.status}, remaining=${remaining}).`,
          backoff,
        );
      }
    }

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`GitHub API ${response.status}: ${text.slice(0, 300)}`);
    }

    return (await response.json()) as T;
  }

  private async fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.githubFetchTimeoutMs);

    try {
      return await fetch(url, {
        ...init,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`GitHub request timed out after ${env.githubFetchTimeoutMs}ms`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export const syncService = new SyncService();
