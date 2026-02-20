import type {
  ApiHealth,
  EmailDraft,
  EmailQuota,
  GmailHealth,
  Opportunity,
  OpportunityFilters,
  OpportunitiesResponse,
  Profile,
  SendEmailResponse,
  SyncRun,
  SyncTriggerResponse,
  UpdateOpportunityInput,
} from '../types';

const API_BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3001';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const hasBody = init?.body !== undefined && init?.body !== null;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Request failed: ${response.status}`);
  }

  return response.json() as Promise<T>;
}

function toSearchParams(filters: OpportunityFilters): URLSearchParams {
  const params = new URLSearchParams();

  const entries = Object.entries(filters) as Array<[keyof OpportunityFilters, string | number | boolean | undefined]>;
  for (const [key, value] of entries) {
    if (value === undefined || value === '') {
      continue;
    }

    params.set(key, String(value));
  }

  return params;
}

export async function fetchOpportunities(filters: OpportunityFilters): Promise<OpportunitiesResponse> {
  const params = toSearchParams(filters);
  return request<OpportunitiesResponse>(`/api/opportunities?${params.toString()}`);
}

export async function fetchOpportunity(id: string): Promise<Opportunity> {
  return request<Opportunity>(`/api/opportunities/${id}`);
}

export async function fetchTags(): Promise<string[]> {
  return request<string[]>('/api/opportunities/tags');
}

export async function updateOpportunity(id: string, input: UpdateOpportunityInput): Promise<Opportunity> {
  return request<Opportunity>(`/api/opportunities/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteOpportunity(id: string): Promise<{ deletedId: string }> {
  return request<{ deletedId: string }>(`/api/opportunities/${id}`, {
    method: 'DELETE',
  });
}

export async function runSync(): Promise<SyncTriggerResponse> {
  return request<SyncTriggerResponse>('/api/sync/run', { method: 'POST' });
}

export async function runSyncIntl(): Promise<SyncTriggerResponse> {
  return request<SyncTriggerResponse>('/api/sync/run-intl', { method: 'POST' });
}

export async function fetchSyncRuns(limit = 20): Promise<SyncRun[]> {
  return request<SyncRun[]>(`/api/sync/runs?limit=${limit}`);
}

export async function fetchProfile(): Promise<Profile> {
  return request<Profile>('/api/profile');
}

export async function fetchGmailHealth(): Promise<GmailHealth> {
  return request<GmailHealth>('/api/gmail/health');
}

export async function fetchApiHealth(): Promise<ApiHealth> {
  return request<ApiHealth>('/api/health');
}

export async function fetchEmailQuota(): Promise<EmailQuota> {
  return request<EmailQuota>('/api/email/quotas');
}

export async function generateEmailDraft(opportunityId: string): Promise<EmailDraft> {
  return request<EmailDraft>('/api/email/generate', {
    method: 'POST',
    body: JSON.stringify({ opportunityId }),
  });
}

export async function sendEmail(input: {
  opportunityId: string;
  to: string;
  subject: string;
  body: string;
  confirmed: boolean;
}): Promise<SendEmailResponse> {
  return request<SendEmailResponse>('/api/email/send', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
