import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ColumnDef, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';

import {
  fetchApiHealth,
  deleteOpportunity,
  fetchGmailHealth,
  fetchOpportunity,
  fetchOpportunities,
  fetchSyncRuns,
  fetchTags,
  generateEmailDraft,
  runSync,
  runSyncIntl,
  sendEmail,
  updateOpportunity,
} from './api/client';
import type {
  Classifier,
  EmailFilter,
  Opportunity,
  OpportunityFilters,
  OpportunityStatus,
  Priority,
  Region,
  UpdateOpportunityInput,
  WorkMode,
} from './types';

const STATUS_TABS_PRIMARY: Array<{ label: string; value?: OpportunityStatus }> = [
  { label: 'All' },
  { label: 'NEW', value: 'NEW' },
  { label: 'REVIEWING', value: 'REVIEWING' },
  { label: 'SENT', value: 'SENT' },
  { label: 'SAVED', value: 'SAVED' },
];

const STATUS_TABS_NOISE: Array<{ label: string; value: OpportunityStatus }> = [
  { label: 'QUARANTINE', value: 'QUARANTINE' },
  { label: 'DISCARDED', value: 'DISCARDED' },
];

const REGION_OPTIONS: Array<{ label: string; value: Region | '' }> = [
  { label: 'All Regions', value: '' },
  { label: 'BR', value: 'BR' },
  { label: 'INTERNATIONAL', value: 'INTERNATIONAL' },
  { label: 'UNKNOWN', value: 'UNKNOWN' },
];

const WORK_MODE_OPTIONS: Array<{ label: string; value: WorkMode | '' }> = [
  { label: 'All Work Modes', value: '' },
  { label: 'REMOTE', value: 'REMOTE' },
  { label: 'HYBRID', value: 'HYBRID' },
  { label: 'ONSITE', value: 'ONSITE' },
  { label: 'UNKNOWN', value: 'UNKNOWN' },
];

const CLASSIFIER_OPTIONS: Array<{ label: string; value: Classifier | '' }> = [
  { label: 'All Classifiers', value: '' },
  { label: 'JOB', value: 'JOB' },
  { label: 'QUARANTINE', value: 'QUARANTINE' },
  { label: 'NON_JOB', value: 'NON_JOB' },
];

const SORT_OPTIONS = [
  { label: 'Score (high to low)', value: 'score_desc' },
  { label: 'Score (low to high)', value: 'score_asc' },
  { label: 'Posted (newest)', value: 'postedAt_desc' },
  { label: 'Posted (oldest)', value: 'postedAt_asc' },
  { label: 'Updated (newest)', value: 'updatedAt_desc' },
];

const POSTED_TIMEFRAME_OPTIONS = [
  { label: 'Any time', value: '' },
  { label: 'Last 24h', value: '24' },
  { label: 'Last 72h', value: '72' },
  { label: 'Last 7d', value: '168' },
  { label: 'Last 14d', value: '336' },
];

const EMAIL_FILTER_OPTIONS: Array<{ label: string; value: EmailFilter | '' }> = [
  { label: 'All email states', value: '' },
  { label: 'Direct recipient email', value: 'direct' },
  { label: 'Any detected email', value: 'any' },
  { label: 'No detected email', value: 'none' },
];

function formatDate(value: string | null): string {
  if (!value) {
    return '-';
  }

  return new Date(value).toLocaleString();
}

function formatShortDate(value: string): string {
  return new Date(value).toLocaleDateString();
}

function statusClass(status: OpportunityStatus): string {
  if (status === 'SENT') return 'pill pill-sent';
  if (status === 'DISCARDED') return 'pill pill-discarded';
  if (status === 'SAVED') return 'pill pill-saved';
  if (status === 'REVIEWING') return 'pill pill-reviewing';
  if (status === 'QUARANTINE') return 'pill pill-quarantine';
  return 'pill pill-new';
}

function classifierClass(classifier: Classifier): string {
  if (classifier === 'JOB') return 'pill pill-job';
  if (classifier === 'NON_JOB') return 'pill pill-discarded';
  return 'pill pill-quarantine';
}

function emailSignal(opportunity: Opportunity): { label: string; className: string } {
  if (opportunity.hasDirectEmail) {
    return { label: 'DIRECT', className: 'pill pill-direct' };
  }

  if (opportunity.contactEmails.length > 0) {
    return { label: 'SUPPORT-ONLY', className: 'pill pill-support' };
  }

  return { label: 'NONE', className: 'pill pill-none' };
}

export function App() {
  const queryClient = useQueryClient();

  const [selectedStatus, setSelectedStatus] = useState<OpportunityStatus | undefined>(undefined);
  const [region, setRegion] = useState<Region | ''>('');
  const [workMode, setWorkMode] = useState<WorkMode | ''>('');
  const [classifier, setClassifier] = useState<Classifier | ''>('');
  const [search, setSearch] = useState('');
  const [emailFilter, setEmailFilter] = useState<EmailFilter | ''>('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sort, setSort] = useState('score_desc');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [minScore, setMinScore] = useState('');
  const [postedWithin, setPostedWithin] = useState('');
  const [queueFast, setQueueFast] = useState(false);
  const [queueFastIntl, setQueueFastIntl] = useState(false);
  const [includeNoise, setIncludeNoise] = useState(false);

  const filtersBase: OpportunityFilters = {
    status: selectedStatus,
    region: region || undefined,
    workMode: workMode || undefined,
    classifier: classifier || undefined,
    q: search || undefined,
    emailFilter: emailFilter || undefined,
    includeNoise: includeNoise || undefined,
    tag: selectedTags.length > 0 ? selectedTags.join(',') : undefined,
    sort,
    minScore: minScore ? Number(minScore) : undefined,
    postedWithinHours: postedWithin ? Number(postedWithin) : undefined,
    preset: queueFast ? 'QUEUE_FAST' : queueFastIntl ? 'QUEUE_FAST_INTL' : undefined,
  };

  const filters: OpportunityFilters = {
    ...filtersBase,
    page,
    pageSize: 25,
  };

  const opportunitiesQuery = useQuery({
    queryKey: ['opportunities', filters],
    queryFn: () => fetchOpportunities(filters),
  });

  const selectedOpportunityQuery = useQuery({
    queryKey: ['opportunity', selectedId],
    queryFn: () => fetchOpportunity(selectedId!),
    enabled: Boolean(selectedId),
  });

  const syncRunsQuery = useQuery({
    queryKey: ['sync-runs'],
    queryFn: () => fetchSyncRuns(20),
    refetchInterval: 30_000,
  });

  const tagsQuery = useQuery({
    queryKey: ['tags'],
    queryFn: () => fetchTags(),
  });

  const gmailHealthQuery = useQuery({
    queryKey: ['gmail-health'],
    queryFn: () => fetchGmailHealth(),
    refetchInterval: 30_000,
  });

  const apiHealthQuery = useQuery({
    queryKey: ['api-health'],
    queryFn: () => fetchApiHealth(),
    refetchInterval: 10_000,
  });

  const directCountQuery = useQuery({
    queryKey: ['stats-direct', filtersBase],
    queryFn: () => fetchOpportunities({ ...filtersBase, emailFilter: 'direct', page: 1, pageSize: 1 }),
  });

  const anyEmailCountQuery = useQuery({
    queryKey: ['stats-any-email', filtersBase],
    queryFn: () => fetchOpportunities({ ...filtersBase, emailFilter: 'any', page: 1, pageSize: 1 }),
  });

  const strongScoreCountQuery = useQuery({
    queryKey: ['stats-strong-score', filtersBase, minScore],
    queryFn: () =>
      fetchOpportunities({
        ...filtersBase,
        minScore: Math.max(minScore ? Number(minScore) : 0, 9),
        page: 1,
        pageSize: 1,
      }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateOpportunityInput }) =>
      updateOpportunity(id, payload),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      queryClient.setQueryData(['opportunity', updated.id], updated);
    },
  });

  const runSyncMutation = useMutation({
    mutationFn: () => runSync(),
    onSuccess: () => {
      setSyncNotice('');
      queryClient.invalidateQueries({ queryKey: ['sync-runs'] });
      queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      queryClient.invalidateQueries({ queryKey: ['tags'] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : 'Sync failed';
      if (message.toLowerCase().includes('already running')) {
        setSyncNotice('A sync is already running. Please wait for it to finish.');
        queryClient.invalidateQueries({ queryKey: ['sync-runs'] });
        return;
      }

      setSyncNotice(`Sync failed: ${message}`);
    },
  });

  const runIntlSyncMutation = useMutation({
    mutationFn: () => runSyncIntl(),
    onSuccess: () => {
      setSyncNotice('');
      queryClient.invalidateQueries({ queryKey: ['sync-runs'] });
      queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      queryClient.invalidateQueries({ queryKey: ['tags'] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : 'INTL sync failed';
      if (message.toLowerCase().includes('already running')) {
        setSyncNotice('A sync is already running. Please wait for it to finish.');
        queryClient.invalidateQueries({ queryKey: ['sync-runs'] });
        return;
      }

      setSyncNotice(`INTL sync failed: ${message}`);
    },
  });

  const generateMutation = useMutation({
    mutationFn: (opportunityId: string) => generateEmailDraft(opportunityId),
    onSuccess: (draft, opportunityId) => {
      setSubjectDraft(draft.subject);
      setBodyDraft(draft.body);
      setDraftWarnings(draft.warnings ?? []);
      queryClient.invalidateQueries({ queryKey: ['opportunity', opportunityId] });
      queryClient.invalidateQueries({ queryKey: ['opportunities'] });
    },
    onError: () => {
      setDraftWarnings([]);
    },
  });

  const sendMutation = useMutation({
    mutationFn: (input: {
      opportunityId: string;
      to: string;
      subject: string;
      body: string;
      confirmed: boolean;
    }) => sendEmail(input),
    onSuccess: (result, input) => {
      setSendWarnings(result.warnings ?? []);
      queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      queryClient.invalidateQueries({ queryKey: ['opportunity', input.opportunityId] });
      setConfirmSendOpen(false);
    },
    onError: () => {
      setSendWarnings([]);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteOpportunity(id),
    onSuccess: (_result, deletedId) => {
      queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      queryClient.invalidateQueries({ queryKey: ['opportunity', deletedId] });
      setSelectedId(null);
    },
  });

  const selected = selectedOpportunityQuery.data ?? null;
  const [notesDraft, setNotesDraft] = useState('');
  const [appliedEmailDraft, setAppliedEmailDraft] = useState('');
  const [appliedViaDraft, setAppliedViaDraft] = useState('');
  const [toDraft, setToDraft] = useState('');
  const [subjectDraft, setSubjectDraft] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [draftWarnings, setDraftWarnings] = useState<string[]>([]);
  const [sendWarnings, setSendWarnings] = useState<string[]>([]);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');

  useEffect(() => {
    if (!selected) {
      setNotesDraft('');
      setAppliedEmailDraft('');
      setAppliedViaDraft('');
      setToDraft('');
      setSubjectDraft('');
      setBodyDraft('');
      setDraftWarnings([]);
      setSendWarnings([]);
      return;
    }

    setNotesDraft(selected.notes);
    setAppliedEmailDraft(selected.appliedEmail ?? '');
    setAppliedViaDraft(selected.appliedVia ?? '');
    setToDraft(selected.contactEmails[0] ?? selected.sentTo ?? '');
    setSubjectDraft(selected.generatedSubject ?? '');
    setBodyDraft(selected.generatedBody ?? '');
    setDraftWarnings([]);
    setSendWarnings([]);
  }, [selected]);

  const opportunities = opportunitiesQuery.data?.items ?? [];
  const availableTags = useMemo(() => tagsQuery.data ?? [], [tagsQuery.data]);

  const columns = useMemo<ColumnDef<Opportunity>[]>(
    () => [
      {
        header: 'Opportunity',
        accessorKey: 'title',
        cell: (ctx) => (
          <div>
            <div className="row-title">{ctx.row.original.title}</div>
            <div className="row-subtitle">{ctx.row.original.company ?? ctx.row.original.repoFullName}</div>
          </div>
        ),
      },
      {
        header: 'Status',
        accessorKey: 'status',
        cell: (ctx) => <span className={statusClass(ctx.row.original.status)}>{ctx.row.original.status}</span>,
      },
      {
        header: 'Classifier',
        accessorKey: 'classifier',
        cell: (ctx) => (
          <span className={classifierClass(ctx.row.original.classifier)}>{ctx.row.original.classifier}</span>
        ),
      },
      {
        header: 'Source',
        cell: (ctx) => (
          <span title={ctx.row.original.sourceType}>{ctx.row.original.sourceName || ctx.row.original.source}</span>
        ),
      },
      {
        header: 'LATAM',
        cell: (ctx) => (
          <span className={ctx.row.original.latamFriendly ? 'pill pill-latam-yes' : 'pill pill-latam-no'}>
            {ctx.row.original.latamFriendly ? 'YES' : 'NO'}
          </span>
        ),
      },
      {
        header: 'Email Signal',
        cell: (ctx) => {
          const signal = emailSignal(ctx.row.original);
          return <span className={signal.className}>{signal.label}</span>;
        },
      },
      {
        header: 'Emails',
        cell: (ctx) => ctx.row.original.contactEmails.length,
      },
      {
        header: () => (
          <button type="button" className="sort-head" onClick={() => toggleListSort('score')}>
            Score {sort === 'score_desc' ? '↓' : sort === 'score_asc' ? '↑' : ''}
          </button>
        ),
        accessorKey: 'score',
      },
      {
        header: 'Region/Mode',
        cell: (ctx) => `${ctx.row.original.region} • ${ctx.row.original.workMode}`,
      },
      {
        header: () => (
          <button type="button" className="sort-head" onClick={() => toggleListSort('postedAt')}>
            Posted {sort === 'postedAt_desc' ? '↓' : sort === 'postedAt_asc' ? '↑' : ''}
          </button>
        ),
        accessorKey: 'postedAt',
        cell: (ctx) => formatShortDate(ctx.row.original.postedAt),
      },
    ],
    [sort],
  );

  const table = useReactTable({
    data: opportunities,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const total = opportunitiesQuery.data?.total ?? 0;
  const pageSize = opportunitiesQuery.data?.pageSize ?? 25;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const lastRun = syncRunsQuery.data?.[0];
  const syncInProgress = Boolean(apiHealthQuery.data?.running);
  const gmailHealth = gmailHealthQuery.data;

  const directCount = directCountQuery.data?.total ?? 0;
  const anyEmailCount = anyEmailCountQuery.data?.total ?? 0;
  const strongScoreCount = strongScoreCountQuery.data?.total ?? 0;

  const isNoiseStatusSelected = selectedStatus === 'QUARANTINE' || selectedStatus === 'DISCARDED';
  const statusTabs = includeNoise || isNoiseStatusSelected
    ? [...STATUS_TABS_PRIMARY, ...STATUS_TABS_NOISE]
    : STATUS_TABS_PRIMARY;

  const activeFilterCount =
    Number(Boolean(selectedStatus)) +
    Number(Boolean(region)) +
    Number(Boolean(workMode)) +
    Number(Boolean(classifier)) +
    Number(Boolean(search)) +
    Number(Boolean(emailFilter)) +
    Number(includeNoise) +
    Number(Boolean(minScore)) +
    Number(Boolean(postedWithin)) +
    Number(selectedTags.length > 0) +
    Number(queueFast) +
    Number(queueFastIntl);

  function resetPageAndSet(action: () => void) {
    action();
    setPage(1);
  }

  function updateFilter(action: () => void) {
    resetPageAndSet(() => {
      if (queueFast || queueFastIntl) {
        setQueueFast(false);
        setQueueFastIntl(false);
      }
      action();
    });
  }

  function clearAllFilters() {
    setQueueFast(false);
    setQueueFastIntl(false);
    setSelectedStatus(undefined);
    setRegion('');
    setWorkMode('');
    setClassifier('');
    setSearch('');
    setEmailFilter('');
    setSelectedTags([]);
    setSort('score_desc');
    setMinScore('');
    setPostedWithin('');
    setIncludeNoise(false);
    setPage(1);
  }

  function toggleListSort(field: 'score' | 'postedAt') {
    if (field === 'score') {
      updateFilter(() => {
        setSort((previous) => (previous === 'score_desc' ? 'score_asc' : 'score_desc'));
      });
      return;
    }

    updateFilter(() => {
      setSort((previous) => (previous === 'postedAt_desc' ? 'postedAt_asc' : 'postedAt_desc'));
    });
  }

  function quickStatus(status: OpportunityStatus) {
    if (!selected) {
      return;
    }

    updateMutation.mutate({ id: selected.id, payload: { status } });
  }

  function quickPriority(priority: Priority) {
    if (!selected) {
      return;
    }

    updateMutation.mutate({ id: selected.id, payload: { priority } });
  }

  function deleteSelectedFalsePositive() {
    if (!selected) {
      return;
    }

    const ok = window.confirm('Delete this false positive permanently? This cannot be undone.');
    if (!ok) {
      return;
    }

    deleteMutation.mutate(selected.id);
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!selected) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 'e') quickStatus('SENT');
      if (key === 'd') quickStatus('DISCARDED');
      if (key === 's') quickStatus('SAVED');
      if (key === 'r') quickStatus('REVIEWING');
      if (key === '1') quickPriority('LOW');
      if (key === '2') quickPriority('MEDIUM');
      if (key === '3') quickPriority('HIGH');
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selected]);

  return (
    <div className="app-shell">
      <div className="ambient ambient-a" />
      <div className="ambient ambient-b" />

      <header className="topbar">
        <div className="brand-block">
          <p className="kicker">Job triage console</p>
          <h1>JobRadar Operator Deck</h1>
          <p className="subtitle">Find real opportunities fast, keep noisy issues out, and draft with explicit control.</p>
        </div>

        <div className="status-card">
          <div className="status-grid">
            <div>
              <span className="label">Last sync</span>
              <strong>{lastRun ? formatDate(lastRun.finishedAt ?? lastRun.startedAt) : 'Never'}</strong>
            </div>
            <div>
              <span className="label">Fetched</span>
              <strong>{lastRun?.fetchedCount ?? 0}</strong>
            </div>
            <div>
              <span className="label">Stored jobs</span>
              <strong>{lastRun?.storedJobCount ?? 0}</strong>
            </div>
            <div>
              <span className="label">Quarantine</span>
              <strong>{lastRun?.quarantinedCount ?? 0}</strong>
            </div>
          </div>
          <div className="health-row">
            Gmail <strong className={gmailHealth?.connected ? 'ok' : 'bad'}>{gmailHealth?.status ?? 'unknown'}</strong>
            <span className="dot" />
            Mode <strong>Draft only</strong>
          </div>
          <div className="sync-actions">
            <button
              onClick={() => runSyncMutation.mutate()}
              disabled={runSyncMutation.isPending || runIntlSyncMutation.isPending || syncInProgress}
              className="cta-primary"
            >
              {runSyncMutation.isPending || syncInProgress ? 'Syncing...' : 'Sync now'}
            </button>
            <button
              onClick={() => runIntlSyncMutation.mutate()}
              disabled={runIntlSyncMutation.isPending || runSyncMutation.isPending || syncInProgress}
              className="cta-secondary"
            >
              {runIntlSyncMutation.isPending || syncInProgress ? 'Syncing INTL...' : 'Sync INTL only'}
            </button>
          </div>
          {syncNotice && <p className="muted">{syncNotice}</p>}
        </div>
      </header>

      <section className="signal-grid">
        <article className="signal-card">
          <p>Visible opportunities</p>
          <strong>{opportunities.length}</strong>
        </article>
        <article className="signal-card">
          <p>Direct email</p>
          <strong>{directCount}</strong>
        </article>
        <article className="signal-card">
          <p>Any email detected</p>
          <strong>{anyEmailCount}</strong>
        </article>
        <article className="signal-card">
          <p>Score 9+</p>
          <strong>{strongScoreCount}</strong>
        </article>
      </section>

      <main className={selected ? 'workspace with-detail' : 'workspace'}>
        <section className="list-panel">
          <div className="status-row">
            <div className="tabs">
              {statusTabs.map((tab) => (
                <button
                  key={tab.label}
                  className={tab.value === selectedStatus || (!tab.value && !selectedStatus) ? 'tab active' : 'tab'}
                  onClick={() =>
                    updateFilter(() => {
                      setSelectedStatus(tab.value);
                    })
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              className={queueFast ? 'queue-toggle active' : 'queue-toggle'}
              onClick={() =>
                resetPageAndSet(() => {
                  setQueueFast((previous) => {
                    const next = !previous;
                    if (next) {
                      setQueueFastIntl(false);
                      setSelectedStatus(undefined);
                      setClassifier('');
                      setMinScore('');
                      setPostedWithin('');
                      setIncludeNoise(false);
                      setSort('score_desc');
                    }
                    return next;
                  });
                })
              }
            >
              QUEUE_FAST
            </button>
          </div>

          <div className="filters-panel">
            <div className="filters-header">
              <h2>Filters</h2>
              <div className="filter-actions">
                <span>{activeFilterCount} active</span>
                <button onClick={clearAllFilters}>Reset all</button>
              </div>
            </div>

            <div className="filters-grid">
              <label>
                Search
                <input
                  value={search}
                  onChange={(event) =>
                    updateFilter(() => {
                      setSearch(event.target.value);
                    })
                  }
                  placeholder="title, repo, author, body"
                />
              </label>

              <label>
                Region
                <select
                  value={region}
                  onChange={(event) =>
                    updateFilter(() => {
                      setRegion(event.target.value as Region | '');
                    })
                  }
                >
                  {REGION_OPTIONS.map((option) => (
                    <option value={option.value} key={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Work mode
                <select
                  value={workMode}
                  onChange={(event) =>
                    updateFilter(() => {
                      setWorkMode(event.target.value as WorkMode | '');
                    })
                  }
                >
                  {WORK_MODE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Classifier
                <select
                  value={classifier}
                  onChange={(event) =>
                    updateFilter(() => {
                      setClassifier(event.target.value as Classifier | '');
                    })
                  }
                >
                  {CLASSIFIER_OPTIONS.map((option) => (
                    <option value={option.value} key={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Email truth
                <select
                  value={emailFilter}
                  onChange={(event) =>
                    updateFilter(() => {
                      setEmailFilter(event.target.value as EmailFilter | '');
                    })
                  }
                >
                  {EMAIL_FILTER_OPTIONS.map((option) => (
                    <option value={option.value} key={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="toggle-field">
                Include QUARANTINE/DISCARDED
                <button
                  type="button"
                  className={includeNoise ? 'toggle-btn active' : 'toggle-btn'}
                  onClick={() =>
                    updateFilter(() => {
                      setIncludeNoise((previous) => {
                        const next = !previous;
                        if (!next && isNoiseStatusSelected) {
                          setSelectedStatus(undefined);
                        }
                        return next;
                      });
                    })
                  }
                >
                  {includeNoise ? 'Enabled' : 'Disabled'}
                </button>
              </label>

              <label className="toggle-field">
                Preset QUEUE_FAST_INTL
                <button
                  type="button"
                  className={queueFastIntl ? 'toggle-btn active' : 'toggle-btn'}
                  onClick={() =>
                    updateFilter(() => {
                      setQueueFastIntl((previous) => {
                        const next = !previous;
                        if (next) {
                          setQueueFast(false);
                          setRegion('INTERNATIONAL');
                          setSelectedStatus(undefined);
                          setClassifier('JOB');
                          setMinScore('9');
                          setPostedWithin('');
                          setIncludeNoise(false);
                          setSort('score_desc');
                        }
                        return next;
                      });
                    })
                  }
                >
                  {queueFastIntl ? 'Enabled' : 'Disabled'}
                </button>
              </label>

              <label>
                Sort
                <select
                  value={sort}
                  onChange={(event) =>
                    updateFilter(() => {
                      setSort(event.target.value);
                    })
                  }
                >
                  {SORT_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Min score
                <input
                  value={minScore}
                  onChange={(event) =>
                    updateFilter(() => {
                      setMinScore(event.target.value.replace(/[^0-9]/g, ''));
                    })
                  }
                  placeholder="0-99"
                />
              </label>

              <label>
                Posted within
                <select
                  value={postedWithin}
                  onChange={(event) =>
                    updateFilter(() => {
                      setPostedWithin(event.target.value);
                    })
                  }
                >
                  {POSTED_TIMEFRAME_OPTIONS.map((option) => (
                    <option value={option.value} key={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="tag-row">
              {availableTags.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    className={active ? 'tag active' : 'tag'}
                    onClick={() =>
                      updateFilter(() => {
                        setSelectedTags((previous) =>
                          previous.includes(tag) ? previous.filter((item) => item !== tag) : [...previous, tag],
                        );
                      })
                    }
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="table-shell">
            {opportunitiesQuery.isError && (
              <p className="error-row">Failed to load opportunities: {(opportunitiesQuery.error as Error).message}</p>
            )}

            <div className="table-wrap">
              <table>
                <thead>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <tr key={headerGroup.id}>
                      {headerGroup.headers.map((header) => (
                        <th key={header.id}>
                          {header.isPlaceholder
                            ? null
                            : flexRender(header.column.columnDef.header, header.getContext())}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {opportunitiesQuery.isLoading ? (
                    <tr>
                      <td colSpan={columns.length}>Loading opportunities...</td>
                    </tr>
                  ) : opportunities.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length}>No opportunities match current filters.</td>
                    </tr>
                  ) : (
                    table.getRowModel().rows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedId(row.original.id)}
                        className={selectedId === row.original.id ? 'selected-row' : ''}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="pagination">
              <button onClick={() => setPage((previous) => Math.max(1, previous - 1))} disabled={page <= 1}>
                Previous
              </button>
              <span>
                Page {page} of {totalPages} ({total} total)
              </span>
              <button
                onClick={() => setPage((previous) => Math.min(totalPages, previous + 1))}
                disabled={page >= totalPages}
              >
                Next
              </button>
            </div>
          </div>
        </section>

        <aside className="detail-panel">
          {!selected && <p className="placeholder">Select an opportunity to inspect details, actions, and draft controls.</p>}

          {selected && (
            <>
              <div className="detail-header">
                <div>
                  <h2>{selected.title}</h2>
                  <p>{selected.company ?? selected.repoFullName}</p>
                </div>
                <button className="ghost-btn" onClick={() => setSelectedId(null)}>
                  Close
                </button>
              </div>

              <div className="meta-grid">
                <div>
                  <span>Classifier</span>
                  <strong className={classifierClass(selected.classifier)}>{selected.classifier}</strong>
                </div>
                <div>
                  <span>Status</span>
                  <strong className={statusClass(selected.status)}>{selected.status}</strong>
                </div>
                <div>
                  <span>Score</span>
                  <strong>{selected.score}</strong>
                </div>
                <div>
                  <span>Score model</span>
                  <strong>{selected.scoreVersion}</strong>
                </div>
                <div>
                  <span>Confidence</span>
                  <strong>{Math.round(selected.scoreConfidence * 100)}%</strong>
                </div>
                <div>
                  <span>Gate</span>
                  <strong>{selected.gatingOutcome}</strong>
                </div>
                <div>
                  <span>Posted</span>
                  <strong>{formatDate(selected.postedAt)}</strong>
                </div>
                <div>
                  <span>Email truth</span>
                  <strong className={emailSignal(selected).className}>{emailSignal(selected).label}</strong>
                </div>
                <div>
                  <span>Detected emails</span>
                  <strong>{selected.contactEmails.length}</strong>
                </div>
                <div>
                  <span>Source</span>
                  <strong title={selected.sourceType}>{selected.sourceName || selected.source}</strong>
                </div>
                <div>
                  <span>LATAM-friendly</span>
                  <strong className={selected.latamFriendly ? 'pill pill-latam-yes' : 'pill pill-latam-no'}>
                    {selected.latamFriendly ? 'YES' : 'NO'}
                  </strong>
                </div>
              </div>

              <p className="muted">LATAM reason: {selected.latamReason ?? 'n/a'}</p>

              <div className="section-block">
                <h3>Classifier reasons</h3>
                {selected.classifierReasons.length === 0 ? (
                  <p className="muted">No classifier reasons available.</p>
                ) : (
                  <div className="score-list">
                    {selected.classifierReasons.map((reason) => (
                      <div key={reason} className="score-item">
                        <span>{reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="section-block">
                <h3>Score breakdown</h3>
                {selected.scoreBreakdown.length === 0 ? (
                  <p className="muted">No score rules available for this record yet.</p>
                ) : (
                  <div className="score-list">
                    {selected.scoreBreakdown.map((entry) => (
                      <div key={entry.rule} className="score-item">
                        <span>{entry.rule}</span>
                        <span title={entry.reason}>{entry.value > 0 ? `+${entry.value}` : entry.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="section-block">
                <h3>Score features</h3>
                {Object.keys(selected.scoreFeatures).length === 0 ? (
                  <p className="muted">No feature debug values available.</p>
                ) : (
                  <div className="score-list">
                    {Object.entries(selected.scoreFeatures).map(([key, value]) => (
                      <div key={key} className="score-item">
                        <span>{key}</span>
                        <span>{String(value)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="section-block">
                <h3>Contact emails</h3>
                {selected.contactEmails.length === 0 ? (
                  <p className="muted">No email found in issue body.</p>
                ) : (
                  <div className="email-list">
                    {selected.contactEmails.map((email) => (
                      <button key={email} onClick={() => navigator.clipboard.writeText(email)} className="email-chip">
                        {email}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="button-row">
                <button onClick={() => quickStatus('SENT')}>Mark SENT (E)</button>
                <button onClick={() => quickStatus('DISCARDED')}>Mark DISCARDED (D)</button>
                <button onClick={() => quickStatus('SAVED')}>Mark SAVED (S)</button>
                <button onClick={() => quickStatus('REVIEWING')}>Mark REVIEWING (R)</button>
              </div>

              <div className="section-block">
                <h3>False positive actions</h3>
                <div className="button-row">
                  <button onClick={() => quickStatus('QUARANTINE')}>Quarantine false positive</button>
                  <button onClick={() => quickStatus('DISCARDED')}>Discard false positive</button>
                  <button onClick={deleteSelectedFalsePositive} disabled={deleteMutation.isPending}>
                    {deleteMutation.isPending ? 'Deleting...' : 'Delete false positive'}
                  </button>
                </div>
              </div>

              <div className="button-row">
                <button onClick={() => quickPriority('LOW')}>Priority LOW (1)</button>
                <button onClick={() => quickPriority('MEDIUM')}>Priority MED (2)</button>
                <button onClick={() => quickPriority('HIGH')}>Priority HIGH (3)</button>
              </div>

              <div className="form-block">
                <label htmlFor="appliedEmail">Applied email</label>
                <div className="inline-form">
                  <input
                    id="appliedEmail"
                    value={appliedEmailDraft}
                    onChange={(event) => setAppliedEmailDraft(event.target.value)}
                    placeholder="candidate@example.com"
                  />
                  <button
                    onClick={() =>
                      updateMutation.mutate({
                        id: selected.id,
                        payload: { appliedEmail: appliedEmailDraft || null },
                      })
                    }
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="form-block">
                <label htmlFor="appliedVia">Applied via</label>
                <div className="inline-form">
                  <input
                    id="appliedVia"
                    value={appliedViaDraft}
                    onChange={(event) => setAppliedViaDraft(event.target.value)}
                    placeholder="email / linkedin / website"
                  />
                  <button
                    onClick={() =>
                      updateMutation.mutate({
                        id: selected.id,
                        payload: { appliedVia: appliedViaDraft || null },
                      })
                    }
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="form-block">
                <label htmlFor="notes">Notes</label>
                <textarea
                  id="notes"
                  rows={5}
                  value={notesDraft}
                  onChange={(event) => setNotesDraft(event.target.value)}
                />
                <button
                  onClick={() =>
                    updateMutation.mutate({
                      id: selected.id,
                      payload: { notes: notesDraft },
                    })
                  }
                >
                  Save notes
                </button>
              </div>

              <div className="form-block email-panel">
                <h3>Email draft</h3>
                <label htmlFor="emailTo">To</label>
                <select id="emailTo" value={toDraft} onChange={(event) => setToDraft(event.target.value)}>
                  <option value="">Select detected email</option>
                  {selected.contactEmails.map((email) => (
                    <option value={email} key={email}>
                      {email}
                    </option>
                  ))}
                </select>

                <label htmlFor="emailSubject">Subject</label>
                <input
                  id="emailSubject"
                  value={subjectDraft}
                  onChange={(event) => setSubjectDraft(event.target.value)}
                  placeholder="Application - Role - React/Next.js - Name"
                />

                <label htmlFor="emailBody">Body</label>
                <textarea
                  id="emailBody"
                  rows={10}
                  value={bodyDraft}
                  onChange={(event) => setBodyDraft(event.target.value)}
                  placeholder="Generate draft or write manually"
                />

                <p className="muted">Creates a Gmail draft only. No automatic send.</p>

                {draftWarnings.length > 0 && (
                  <div className="warning-box">
                    {draftWarnings.map((warning) => (
                      <p key={warning} className="warning-text">
                        {warning}
                      </p>
                    ))}
                  </div>
                )}

                {generateMutation.isError && (
                  <p className="error-row">Generate failed: {(generateMutation.error as Error).message}</p>
                )}
                {sendMutation.isError && <p className="error-row">Draft failed: {(sendMutation.error as Error).message}</p>}

                {sendWarnings.length > 0 && (
                  <div className="warning-box">
                    {sendWarnings.map((warning) => (
                      <p key={warning} className="warning-text">
                        {warning}
                      </p>
                    ))}
                  </div>
                )}

                <div className="button-row">
                  <button onClick={() => generateMutation.mutate(selected.id)} disabled={generateMutation.isPending}>
                    {generateMutation.isPending ? 'Generating...' : 'Generate'}
                  </button>
                  <button
                    className="cta-primary"
                    onClick={() => setConfirmSendOpen(true)}
                    disabled={sendMutation.isPending || !toDraft || !subjectDraft || !bodyDraft}
                  >
                    {sendMutation.isPending ? 'Drafting...' : 'Create draft'}
                  </button>
                </div>
              </div>

              <div className="markdown-block">
                <a href={selected.url} target="_blank" rel="noreferrer" className="cta-primary link-btn">
                  Open original issue
                </a>
                <ReactMarkdown>{selected.descriptionMd || '_No body available_'}</ReactMarkdown>
              </div>
            </>
          )}
        </aside>
      </main>

      {confirmSendOpen && selected && (
        <div className="modal-overlay">
          <div className="modal">
            <h3>Confirm Gmail draft</h3>
            <p>
              This will create a Gmail draft to <strong>{toDraft || '-'}</strong>. It will <strong>not</strong> be sent automatically.
            </p>
            <div className="button-row">
              <button onClick={() => setConfirmSendOpen(false)}>Cancel</button>
              <button
                className="cta-primary"
                onClick={() =>
                  sendMutation.mutate({
                    opportunityId: selected.id,
                    to: toDraft,
                    subject: subjectDraft,
                    body: bodyDraft,
                    confirmed: true,
                  })
                }
              >
                Confirm draft
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
