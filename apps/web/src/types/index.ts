export type OpportunityStatus = 'NEW' | 'QUARANTINE' | 'REVIEWING' | 'SENT' | 'DISCARDED' | 'SAVED';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH';
export type Region = 'BR' | 'INTERNATIONAL' | 'UNKNOWN';
export type WorkMode = 'REMOTE' | 'HYBRID' | 'ONSITE' | 'UNKNOWN';
export type Classifier = 'JOB' | 'QUARANTINE' | 'NON_JOB';
export type EmailFilter = 'direct' | 'any' | 'none';

export type ScoreRule = {
  rule: string;
  value: number;
  reason: string;
};

export type GatingOutcome = 'pass' | 'blocked_non_job' | 'blocked_no_apply';

export type Opportunity = {
  id: string;
  source: string;
  sourceType: 'github_issues_repo' | 'github_repo_list' | 'github_dataset';
  sourceName: string;
  sourceId: string;
  url: string;
  title: string;
  repoFullName: string;
  authorLogin: string;
  company: string | null;
  postedAt: string;
  fetchedAt: string;
  updatedAtSource: string;
  descriptionMd: string;
  contactEmails: string[];
  tags: string[];
  workMode: WorkMode;
  region: Region;
  classifier: Classifier;
  classifierReasons: string[];
  jobIntentScore: number;
  issueIntentScore: number;
  hasDirectEmail: boolean;
  latamFriendly: boolean;
  latamReason: string | null;
  status: OpportunityStatus;
  priority: Priority;
  notes: string;
  appliedAt: string | null;
  appliedVia: string | null;
  appliedEmail: string | null;
  score: number;
  scoreBreakdown: ScoreRule[];
  scoreVersion: string;
  scoreConfidence: number;
  scoreFeatures: Record<string, number | string | boolean>;
  gatingOutcome: GatingOutcome;
  sentTo: string | null;
  sentFrom: string | null;
  sentAt: string | null;
  generatedSubject: string | null;
  generatedBody: string | null;
  gmailThreadId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OpportunitiesResponse = {
  items: Opportunity[];
  total: number;
  page: number;
  pageSize: number;
};

export type SyncRun = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  ok: boolean;
  newCount: number;
  updatedCount: number;
  fetchedCount: number;
  storedJobCount: number;
  quarantinedCount: number;
  droppedNonJobCount: number;
  topDiscardReasons: Record<string, number>;
  queryMetrics: Array<{
    queryId: string;
    queryName: string;
    fetchedCount: number;
    newCount: number;
    updatedCount: number;
    storedJobCount: number;
    quarantinedCount: number;
    droppedNonJobCount: number;
    discardReasons: Record<string, number>;
  }>;
  error: string | null;
};

export type SyncTriggerResponse = {
  accepted: boolean;
  scope: 'all' | 'intl';
};

export type OpportunityFilters = {
  status?: OpportunityStatus;
  region?: Region;
  workMode?: WorkMode;
  classifier?: Classifier;
  tag?: string;
  q?: string;
  hasEmail?: boolean;
  emailFilter?: EmailFilter;
  includeNoise?: boolean;
  page?: number;
  pageSize?: number;
  sort?: string;
  minScore?: number;
  postedWithinHours?: number;
  preset?: 'QUEUE_FAST' | 'QUEUE_FAST_INTL';
};

export type UpdateOpportunityInput = Partial<{
  status: OpportunityStatus;
  priority: Priority;
  notes: string;
  appliedAt: string | null;
  appliedVia: string | null;
  appliedEmail: string | null;
  generatedSubject: string | null;
  generatedBody: string | null;
}>;

export type Profile = {
  name: string;
  email: string;
  location: string;
  timezone: string;
  years_experience: number;
  primary_stack: string[];
  secondary_stack: string[];
  highlights: string[];
  github: string;
  linkedin: string;
  availability: string;
  cvPath?: string;
  cvPathEn: string;
  cvPathBr: string;
  profilePath: string;
};

export type GmailHealth = {
  connected: boolean;
  status: string;
  connectionId: string;
  lastCheckedAt: string;
};

export type ApiHealth = {
  ok: boolean;
  running: boolean;
  lastSyncAt: string | null;
};

export type EmailDraft = {
  subject: string;
  body: string;
  language: string;
  warnings: string[];
};

export type SendEmailResponse = {
  threadId: string | null;
  sentAt: string;
  sentFrom: string;
  sentWithAttachment: boolean;
  warnings: string[];
  quota: EmailQuota;
};

export type EmailQuota = {
  hourlyLimit: number;
  dailyLimit: number;
  sentLastHour: number;
  sentLastDay: number;
  remainingHour: number;
  remainingDay: number;
  canSend: boolean;
};
