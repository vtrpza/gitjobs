import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(currentDir, '../..');
const workspaceRoot = path.resolve(apiRoot, '../..');

// Load workspace env first, then api-local env without overriding existing vars.
loadEnv({ path: path.join(workspaceRoot, '.env') });
loadEnv({ path: path.join(apiRoot, '.env') });

function toInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function sanitizeGitHubToken(value: string | undefined): string {
  if (!value) {
    return '';
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  const lower = trimmed.toLowerCase();
  if (
    lower.includes('your_token_here') ||
    lower === 'ghp_your_token_here' ||
    lower === 'github_token_here'
  ) {
    return '';
  }

  return trimmed;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: toInt(process.env.PORT, 3001),
  githubToken: sanitizeGitHubToken(process.env.GITHUB_TOKEN),
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
  syncCron: process.env.SYNC_CRON ?? '0 */6 * * *',
  syncStaleMinutes: toInt(process.env.SYNC_STALE_MINUTES, 5),
  lookbackDays: toInt(process.env.LOOKBACK_DAYS, 90),
  createdLookbackDays: toInt(process.env.CREATED_LOOKBACK_DAYS, 30),
  updatedLookbackDays: toInt(process.env.UPDATED_LOOKBACK_DAYS, 60),
  syncPageSize: Math.min(toInt(process.env.SYNC_PAGE_SIZE, 50), 100),
  githubFetchTimeoutMs: toInt(process.env.GITHUB_FETCH_TIMEOUT_MS, 12000),
  githubRateLimitMaxBackoffMs: toInt(process.env.GITHUB_RATE_LIMIT_MAX_BACKOFF_MS, 15000),
  gmailMcpConnectionId: process.env.GMAIL_MCP_CONNECTION_ID ?? 'gmail-o1fh',
  codexTimeoutMs: toInt(process.env.CODEX_TIMEOUT_MS, 30000),
  sendMaxPerHour: toInt(process.env.SEND_MAX_PER_HOUR, 4),
  sendMaxPerDay: toInt(process.env.SEND_MAX_PER_DAY, 12),
  classifierJobIntentThreshold: toInt(process.env.CLASSIFIER_JOB_INTENT_THRESHOLD, 4),
  classifierIssueIntentLowThreshold: toInt(process.env.CLASSIFIER_ISSUE_INTENT_LOW_THRESHOLD, 2),
  classifierIssueIntentHighThreshold: toInt(process.env.CLASSIFIER_ISSUE_INTENT_HIGH_THRESHOLD, 4),
  classifierOverrideJobIntentThreshold: toInt(process.env.CLASSIFIER_OVERRIDE_JOB_INTENT_THRESHOLD, 7),
};
