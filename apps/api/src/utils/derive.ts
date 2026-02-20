import { Classifier, Priority, Region, WorkMode } from '@prisma/client';

const TAG_PATTERNS: Array<{ tag: string; patterns: RegExp[] }> = [
  { tag: 'react', patterns: [/\breact\b/i] },
  { tag: 'nextjs', patterns: [/\bnext(?:\.js|js)\b/i] },
  { tag: 'typescript', patterns: [/\btypescript\b/i, /\bts\b/i] },
  { tag: 'node', patterns: [/\bnode(?:\.js|js)?\b/i] },
  { tag: 'python', patterns: [/\bpython\b/i] },
  { tag: 'postgres', patterns: [/\bpostgres(?:ql)?\b/i] },
  { tag: 'docker', patterns: [/\bdocker\b/i] },
  { tag: 'aws', patterns: [/\baws\b/i, /\bamazon web services\b/i] },
  { tag: 'graphql', patterns: [/\bgraphql\b/i] },
];

const BR_REPOS = new Set(['frontendbr/vagas', 'backend-br/vagas', 'react-brasil/vagas']);

const ENGLISH_KEYWORDS = ['english', 'fluent english', 'b2 english', 'c1 english', 'english required'];
const SCAM_KEYWORDS = [
  'registration fee',
  'wire transfer',
  'crypto investment',
  'bitcoin only',
  'urgent payment',
  'pay to apply',
  'application fee',
];

const JOB_INTENT_SIGNALS: Array<{ key: string; score: number; pattern: RegExp }> = [
  { key: 'hiring_phrase', score: 2, pattern: /\b(we'?re hiring|we are hiring|hiring|job|role|position|vacancy|opening|join our team)\b/i },
  { key: 'apply_phrase', score: 3, pattern: /\b(apply|send resume|send your resume|send cv|email your resume|contact for hiring|apply here)\b/i },
  { key: 'requirements_heading', score: 1, pattern: /\b(requirements?|qualifications?)\b\s*:?\s*(\n|$)/i },
  { key: 'responsibilities_heading', score: 1, pattern: /\b(responsibilities|what you'll do|what you will do)\b\s*:?\s*(\n|$)/i },
  { key: 'benefits_heading', score: 1, pattern: /\b(benefits?|perks)\b\s*:?\s*(\n|$)/i },
  { key: 'compensation_heading', score: 1, pattern: /\b(compensation|salary|budget|pay range)\b\s*:?\s*(\n|$)/i },
  { key: 'location_heading', score: 1, pattern: /\b(location|timezone|time zone)\b\s*:?\s*(\n|$)/i },
  { key: 'how_to_apply_heading', score: 1, pattern: /\b(how to apply|application process)\b\s*:?\s*(\n|$)/i },
];

const ISSUE_INTENT_SIGNALS: Array<{ key: string; score: number; pattern: RegExp }> = [
  { key: 'steps_to_reproduce', score: 3, pattern: /\b(steps to reproduce|repro steps|reproduc(e|ible))\b/i },
  { key: 'expected_behavior', score: 2, pattern: /\b(expected behavior|actual behavior)\b/i },
  { key: 'stack_trace', score: 3, pattern: /\b(stack trace|traceback|exception|nomethoderror)\b/i },
  { key: 'logs', score: 2, pattern: /\b(logs?|error logs?)\b/i },
  { key: 'feature_request', score: 3, pattern: /\b(feature request|enhancement request)\b/i },
  { key: 'bug_fix_terms', score: 2, pattern: /\b(bug|regression|hotfix|fix)\b/i },
];

const TITLE_KILL_SWITCH = /^(bug|feat|fix|chore|docs|refactor|request|feature request|issue|epic)\s*:/i;
const HIGH_SIGNAL_OVERRIDE_TERMS = /\b(hiring|we'?re hiring|we are hiring)\b/i;
const APPLY_TERMS = /\b(apply|send resume|send your resume|send cv|resume|cv|apply here|email your resume)\b/i;
const COMPENSATION_TERMS = /\b(salary|compensation|\$|usd|eur)\b/i;
const REMOTE_TERMS = /\b(remote|remoto|work from anywhere|worldwide|global)\b/i;
const INTERNATIONAL_TERMS = /\b(global|worldwide|international|latam)\b/i;
const IMMEDIATE_TERMS = /\b(immediate start|start immediately|immediately|asap)\b/i;
const CONTRACT_TERMS = /\b(contract|freelance|contractor|part-time)\b/i;
const SUPPORT_EMAIL_LOCAL_PARTS = new Set(['support', 'help', 'hello', 'info', 'contact', 'admin']);
const HARD_NEGATIVE_KEYWORDS = /\b(testflight|certificate|renovate|nomethoderror|contact page|support)\b/i;
const VAGUE_NON_APPLY_RE = /\b(register|event|webinar|testflight|certificate)\b/i;

export type ScoreRule = {
  rule: string;
  value: number;
  reason: string;
};

export type ClassifierConfig = {
  jobIntentThreshold: number;
  issueIntentLowThreshold: number;
  issueIntentHighThreshold: number;
  overrideJobIntentThreshold: number;
};

export const defaultClassifierConfig: ClassifierConfig = {
  jobIntentThreshold: 4,
  issueIntentLowThreshold: 2,
  issueIntentHighThreshold: 4,
  overrideJobIntentThreshold: 7,
};

export type ClassificationResult = {
  classifier: Classifier;
  reasons: string[];
  jobIntentScore: number;
  issueIntentScore: number;
  titleKillSwitch: boolean;
  applyIntentPresent: boolean;
};

export type ScoreInput = {
  emails: string[];
  hasDirectEmail: boolean;
  tags: string[];
  workMode: WorkMode;
  region?: Region;
  latamFriendly?: boolean;
  title: string;
  body: string;
  postedAt: Date;
  classification: ClassificationResult;
  classifierConfig?: Partial<ClassifierConfig>;
};

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function pushRule(rules: ScoreRule[], rule: string, value: number, reason: string): void {
  if (value !== 0) {
    rules.push({ rule, value, reason });
  }
}

function isRecent(postedAt: Date): boolean {
  return Date.now() - postedAt.getTime() <= 72 * 60 * 60 * 1000;
}

function isSupportOnlyEmail(email: string): boolean {
  const localPart = email.split('@')[0] ?? '';
  return SUPPORT_EMAIL_LOCAL_PARTS.has(localPart.toLowerCase());
}

function isIgnoredEmail(email: string): boolean {
  const lower = email.toLowerCase();
  return lower === 'noreply@github.com' || lower.endsWith('@users.noreply.github.com');
}

export function extractEmails(text: string): string[] {
  const matches = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [];

  const unique = new Set<string>();
  for (const match of matches) {
    const email = match.trim().toLowerCase();
    if (!isIgnoredEmail(email)) {
      unique.add(email);
    }
  }

  return Array.from(unique);
}

export function deriveHasDirectEmail(emails: string[]): boolean {
  return emails.some((email) => !isSupportOnlyEmail(email));
}

export function detectTags(text: string): string[] {
  const tags = new Set<string>();
  for (const entry of TAG_PATTERNS) {
    if (entry.patterns.some((pattern) => pattern.test(text))) {
      tags.add(entry.tag);
    }
  }

  return Array.from(tags);
}

export function detectWorkMode(title: string, body: string): WorkMode {
  const text = normalize(`${title} ${body}`);

  if (text.includes('remote') || text.includes('remoto')) {
    return WorkMode.REMOTE;
  }

  if (text.includes('hybrid') || text.includes('hibrido')) {
    return WorkMode.HYBRID;
  }

  if (text.includes('onsite') || text.includes('presencial')) {
    return WorkMode.ONSITE;
  }

  return WorkMode.UNKNOWN;
}

export function detectRegion(repoFullName: string, title: string, body: string, hint: Region): Region {
  if (BR_REPOS.has(repoFullName.toLowerCase())) {
    return Region.BR;
  }

  const text = normalize(`${title} ${body}`);
  if (INTERNATIONAL_TERMS.test(text)) {
    return Region.INTERNATIONAL;
  }

  return hint;
}

export function detectCompany(title: string, body: string, repoFullName: string): string | null {
  const normalizedBody = body.trim();
  const patterns = [
    /(?:company|empresa)\s*[:\-]\s*([^\n|]{2,80})/i,
    /(?:at|na empresa)\s+([A-Z][A-Za-z0-9&.\- ]{1,60})/i,
    /^\s*\*\*(.+?)\*\*\s*-\s*(?:hiring|vaga|job)/im,
  ];

  for (const pattern of patterns) {
    const match = normalizedBody.match(pattern);
    if (match?.[1]) {
      const cleaned = match[1].trim().replace(/[\]|*`]/g, '');
      if (cleaned.length >= 2) {
        return cleaned;
      }
    }
  }

  const titleByDash = title.split('-')[0]?.trim();
  if (titleByDash && titleByDash.length > 1 && !titleByDash.toLowerCase().includes('react')) {
    return titleByDash;
  }

  const repoName = repoFullName.split('/')[0];
  if (repoName) {
    return repoName;
  }

  return null;
}

function scoreIntent(text: string, rules: Array<{ key: string; score: number; pattern: RegExp }>): {
  score: number;
  matches: string[];
} {
  const matches: string[] = [];
  let score = 0;

  for (const rule of rules) {
    if (rule.pattern.test(text)) {
      score += rule.score;
      matches.push(rule.key);
    }
  }

  return { score, matches };
}

export function classifyIssueIntent(
  title: string,
  body: string,
  config: Partial<ClassifierConfig> = {},
): ClassificationResult {
  const mergedConfig = { ...defaultClassifierConfig, ...config };
  const text = `${title}\n${body}`;
  const normalizedTitle = normalize(title);
  const normalizedText = normalize(text);

  const titleKillSwitch = TITLE_KILL_SWITCH.test(normalizedTitle);
  const jobIntent = scoreIntent(normalizedText, JOB_INTENT_SIGNALS);
  const issueIntent = scoreIntent(normalizedText, ISSUE_INTENT_SIGNALS);
  const applyIntentPresent = APPLY_TERMS.test(normalizedText);
  const compensationPresent = COMPENSATION_TERMS.test(normalizedText);
  const hiringPresent = HIGH_SIGNAL_OVERRIDE_TERMS.test(normalizedText);

  const reasons: string[] = [];
  if (titleKillSwitch) {
    reasons.push('title_kill_switch');
  }
  reasons.push(...jobIntent.matches.slice(0, 4), ...issueIntent.matches.slice(0, 4));

  const overrideToJob =
    titleKillSwitch &&
    jobIntent.score >= mergedConfig.overrideJobIntentThreshold &&
    hiringPresent &&
    applyIntentPresent &&
    compensationPresent;

  if (overrideToJob) {
    reasons.push('override_strong_hiring_signals');
    return {
      classifier: Classifier.JOB,
      reasons: Array.from(new Set(reasons)),
      jobIntentScore: jobIntent.score,
      issueIntentScore: issueIntent.score,
      titleKillSwitch,
      applyIntentPresent,
    };
  }

  if (titleKillSwitch) {
    return {
      classifier: Classifier.NON_JOB,
      reasons: Array.from(new Set(reasons)),
      jobIntentScore: jobIntent.score,
      issueIntentScore: issueIntent.score,
      titleKillSwitch,
      applyIntentPresent,
    };
  }

  if (issueIntent.score >= mergedConfig.issueIntentHighThreshold && jobIntent.score < mergedConfig.jobIntentThreshold + 1) {
    reasons.push('high_issue_intent');
    return {
      classifier: Classifier.NON_JOB,
      reasons: Array.from(new Set(reasons)),
      jobIntentScore: jobIntent.score,
      issueIntentScore: issueIntent.score,
      titleKillSwitch,
      applyIntentPresent,
    };
  }

  if (jobIntent.score >= mergedConfig.jobIntentThreshold && issueIntent.score <= mergedConfig.issueIntentLowThreshold) {
    reasons.push('job_intent_over_threshold');
    return {
      classifier: Classifier.JOB,
      reasons: Array.from(new Set(reasons)),
      jobIntentScore: jobIntent.score,
      issueIntentScore: issueIntent.score,
      titleKillSwitch,
      applyIntentPresent,
    };
  }

  if (jobIntent.score >= mergedConfig.jobIntentThreshold + 2 && issueIntent.score < mergedConfig.issueIntentHighThreshold) {
    reasons.push('strong_job_intent');
    return {
      classifier: Classifier.JOB,
      reasons: Array.from(new Set(reasons)),
      jobIntentScore: jobIntent.score,
      issueIntentScore: issueIntent.score,
      titleKillSwitch,
      applyIntentPresent,
    };
  }

  reasons.push('ambiguous_intent');
  return {
    classifier: Classifier.QUARANTINE,
    reasons: Array.from(new Set(reasons)),
    jobIntentScore: jobIntent.score,
    issueIntentScore: issueIntent.score,
    titleKillSwitch,
    applyIntentPresent,
  };
}

export function scoreOpportunity(input: ScoreInput): {
  score: number;
  breakdown: ScoreRule[];
  suggestedPriority: Priority;
} {
  const classifierConfig = { ...defaultClassifierConfig, ...(input.classifierConfig ?? {}) };
  const normalizedText = normalize(`${input.title}\n${input.body}`);
  const rules: ScoreRule[] = [];

  const jobIntentHigh = input.classification.jobIntentScore >= classifierConfig.jobIntentThreshold;
  const applyIntentPresent = input.classification.applyIntentPresent || APPLY_TERMS.test(normalizedText);
  const coreStackMatch = input.tags.some((tag) => ['react', 'nextjs', 'typescript'].includes(tag));
  const remoteGlobalPresent = input.workMode === WorkMode.REMOTE || REMOTE_TERMS.test(normalizedText);
  const compensationPresent = COMPENSATION_TERMS.test(normalizedText);
  const immediateStartPresent = IMMEDIATE_TERMS.test(normalizedText);
  const internationalTeamPresent =
    /\b(international team|global team|english|english required|fluent english)\b/i.test(normalizedText);
  const contractPresent = CONTRACT_TERMS.test(normalizedText);
  const issueIntentHigh = input.classification.issueIntentScore >= classifierConfig.issueIntentHighThreshold;
  const hardNegativePresent = HARD_NEGATIVE_KEYWORDS.test(normalizedText);
  const hasSupportOnlyEmail = input.emails.length > 0 && !input.hasDirectEmail;
  const hasEmailNoIntentPenalty = input.emails.length > 0 && !applyIntentPresent && !jobIntentHigh;
  const suspiciousPresent = SCAM_KEYWORDS.some((keyword) => normalizedText.includes(keyword));
  const latamOrGlobalPresent = input.latamFriendly || /\b(latam|latin america|americas|worldwide|global)\b/i.test(normalizedText);
  const englishSignalPresent = /\b(english|b2|c1|fluent english|international team|global team)\b/i.test(normalizedText);
  const vagueNonApplyPresent = VAGUE_NON_APPLY_RE.test(normalizedText) && !applyIntentPresent;

  if (input.region === Region.INTERNATIONAL) {
    pushRule(rules, 'job_intent_strong', jobIntentHigh ? 4 : 0, 'Hiring intent is strong.');
    pushRule(rules, 'apply_intent_strong', applyIntentPresent ? 3 : 0, 'Clear apply path.');
    pushRule(rules, 'remote_or_global', remoteGlobalPresent ? 2 : 0, 'Remote/global terms detected.');
    pushRule(rules, 'core_stack_match', coreStackMatch ? 2 : 0, 'React/Next.js/TypeScript match.');
    pushRule(rules, 'latam_friendly', latamOrGlobalPresent ? 2 : 0, 'LATAM/global compatibility signal.');
    pushRule(rules, 'compensation_present', compensationPresent ? 2 : 0, 'Compensation terms detected.');
    pushRule(rules, 'posted_within_72h', isRecent(input.postedAt) ? 1 : 0, 'Fresh posting.');
    pushRule(rules, 'english_environment', englishSignalPresent ? 1 : 0, 'English/international environment signal.');

    pushRule(rules, 'title_kill_switch', input.classification.titleKillSwitch ? -8 : 0, 'Title looks issue-like.');
    pushRule(rules, 'issue_intent_high', issueIntentHigh ? -4 : 0, 'Issue intent outweighs hiring intent.');
    pushRule(rules, 'vague_non_apply_post', vagueNonApplyPresent ? -3 : 0, 'Looks like event/register style post.');
    pushRule(
      rules,
      'email_without_job_intent',
      hasEmailNoIntentPenalty ? -2 : 0,
      'Email present but no hiring/apply intent.',
    );
  } else {
    pushRule(rules, 'job_intent_high', jobIntentHigh ? 4 : 0, 'Hiring intent is strong.');
    pushRule(rules, 'apply_intent_present', applyIntentPresent ? 3 : 0, 'Application intent is explicit.');
    pushRule(rules, 'has_direct_email', input.hasDirectEmail ? 3 : 0, 'Direct recipient email detected.');
    pushRule(rules, 'core_stack_match', coreStackMatch ? 2 : 0, 'React/Next.js/TypeScript match.');
    pushRule(rules, 'remote_or_global', remoteGlobalPresent ? 2 : 0, 'Remote/global terms detected.');
    pushRule(rules, 'compensation_present', compensationPresent ? 2 : 0, 'Compensation terms detected.');
    pushRule(rules, 'immediate_start', immediateStartPresent ? 1 : 0, 'Immediate start signal.');
    pushRule(rules, 'international_or_english', internationalTeamPresent ? 1 : 0, 'International/English signal.');
    pushRule(rules, 'contract_or_freelance', contractPresent ? 1 : 0, 'Contract/freelance allowed.');
    pushRule(rules, 'posted_within_72h', isRecent(input.postedAt) ? 1 : 0, 'Fresh posting.');

    pushRule(rules, 'title_kill_switch', input.classification.titleKillSwitch ? -8 : 0, 'Title looks issue-like.');
    pushRule(rules, 'issue_intent_high', issueIntentHigh ? -4 : 0, 'Issue intent outweighs hiring intent.');
    pushRule(rules, 'hard_negative_keywords', hardNegativePresent ? -3 : 0, 'Hard-negative keywords present.');
    pushRule(
      rules,
      'email_without_job_intent',
      hasEmailNoIntentPenalty ? -2 : 0,
      'Email present but no apply/hiring intent.',
    );
    pushRule(rules, 'support_only_email', hasSupportOnlyEmail ? -1 : 0, 'Only support-style emails detected.');
    pushRule(rules, 'suspicious_keywords', suspiciousPresent ? -2 : 0, 'Suspicious payment/scam terms detected.');
  }

  const score = rules.reduce((sum, rule) => sum + rule.value, 0);

  let suggestedPriority: Priority = Priority.LOW;
  if (score >= 9) {
    suggestedPriority = Priority.HIGH;
  } else if (score >= 6) {
    suggestedPriority = Priority.MEDIUM;
  }

  return {
    score,
    breakdown: rules,
    suggestedPriority,
  };
}

export function serializeArray(values: string[]): string {
  return JSON.stringify(values);
}

export function deserializeArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.filter((entry) => typeof entry === 'string');
    }
  } catch {
    return [];
  }

  return [];
}

export function serializeObject(value: object): string {
  return JSON.stringify(value);
}

export function deserializeObject<T>(value: string, fallback: T): T {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      return parsed as T;
    }
  } catch {
    return fallback;
  }

  return fallback;
}
