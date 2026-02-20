import { Classifier, Priority, Region } from '@prisma/client';

import { prisma } from '../lib/prisma.js';
import {
  ClassificationResult,
  ClassifierConfig,
  classifyIssueIntent,
  defaultClassifierConfig,
  deserializeObject,
  serializeObject,
} from '../utils/derive.js';

type FeatureMap = Record<string, number>;

type ScoreWeights = {
  jobIntentStrong: number;
  applyIntentStrong: number;
  remoteOrGlobal: number;
  coreStackMatch: number;
  latamFriendly: number;
  compensationPresent: number;
  englishSignal: number;
  freshCreated: number;
  freshUpdated: number;
  titleKillSwitch: number;
  issueIntentHigh: number;
  vagueNonApply: number;
  hardNegative: number;
  noApplyPath: number;
};

type ScoreThresholds = {
  fastQueueMinScore: number;
  highPriorityScore: number;
  mediumPriorityScore: number;
};

type ConfigPayload = {
  weights: Partial<ScoreWeights>;
  thresholds: Partial<ScoreThresholds>;
  classifierConfig: Partial<ClassifierConfig>;
};

const APPLY_PATH_RE = /\b(apply|application|how to apply|send resume|send cv|email your resume|apply here)\b/i;
const REMOTE_GLOBAL_RE = /\b(remote|worldwide|global|work from anywhere)\b/i;
const COMPENSATION_RE = /\b(salary|compensation|usd|eur|\$)\b/i;
const ENGLISH_RE = /\b(english|fluent english|b2 english|c1 english|international team|global team)\b/i;
const VAGUE_RE = /\b(register|event|webinar|certificate|testflight)\b/i;
const HARD_NEGATIVE_RE = /\b(renovate|dependency dashboard|nomethoderror|stack trace|feature request|steps to reproduce)\b/i;

const defaultWeightsByRegion: Record<Region, ScoreWeights> = {
  BR: {
    jobIntentStrong: 4,
    applyIntentStrong: 3,
    remoteOrGlobal: 2,
    coreStackMatch: 2,
    latamFriendly: 0,
    compensationPresent: 2,
    englishSignal: 1,
    freshCreated: 1,
    freshUpdated: 1,
    titleKillSwitch: -8,
    issueIntentHigh: -4,
    vagueNonApply: -3,
    hardNegative: -3,
    noApplyPath: -2,
  },
  INTERNATIONAL: {
    jobIntentStrong: 4,
    applyIntentStrong: 3,
    remoteOrGlobal: 2,
    coreStackMatch: 2,
    latamFriendly: 2,
    compensationPresent: 2,
    englishSignal: 1,
    freshCreated: 1,
    freshUpdated: 1,
    titleKillSwitch: -8,
    issueIntentHigh: -4,
    vagueNonApply: -3,
    hardNegative: -2,
    noApplyPath: -2,
  },
  UNKNOWN: {
    jobIntentStrong: 4,
    applyIntentStrong: 3,
    remoteOrGlobal: 2,
    coreStackMatch: 2,
    latamFriendly: 0,
    compensationPresent: 2,
    englishSignal: 1,
    freshCreated: 1,
    freshUpdated: 1,
    titleKillSwitch: -8,
    issueIntentHigh: -4,
    vagueNonApply: -3,
    hardNegative: -3,
    noApplyPath: -2,
  },
};

const defaultThresholdsByRegion: Record<Region, ScoreThresholds> = {
  BR: {
    fastQueueMinScore: 9,
    highPriorityScore: 9,
    mediumPriorityScore: 6,
  },
  INTERNATIONAL: {
    fastQueueMinScore: 9,
    highPriorityScore: 9,
    mediumPriorityScore: 6,
  },
  UNKNOWN: {
    fastQueueMinScore: 9,
    highPriorityScore: 9,
    mediumPriorityScore: 6,
  },
};

export type ScoringDecision = {
  classifier: Classifier;
  classifierReasons: string[];
  jobIntentScore: number;
  issueIntentScore: number;
  gatingOutcome: 'pass' | 'blocked_non_job' | 'blocked_no_apply';
  score: number;
  scoreBreakdown: Array<{ rule: string; value: number; reason: string }>;
  scoreVersion: string;
  scoreConfidence: number;
  scoreFeatures: FeatureMap;
  priority: Priority;
};

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function mergeWeights(region: Region, override: Partial<ScoreWeights>): ScoreWeights {
  return { ...defaultWeightsByRegion[region], ...override };
}

function mergeThresholds(region: Region, override: Partial<ScoreThresholds>): ScoreThresholds {
  return { ...defaultThresholdsByRegion[region], ...override };
}

function deriveFeatures(input: {
  title: string;
  body: string;
  tags: string[];
  region: Region;
  latamFriendly: boolean;
  postedAt: Date;
  updatedAtSource: Date;
  classification: ClassificationResult;
  classifierConfig: ClassifierConfig;
}): FeatureMap {
  const text = `${input.title}\n${input.body}`.toLowerCase();
  const now = Date.now();

  const features: FeatureMap = {
    jobIntentStrong: input.classification.jobIntentScore >= input.classifierConfig.jobIntentThreshold ? 1 : 0,
    applyIntentStrong: APPLY_PATH_RE.test(text) ? 1 : 0,
    remoteOrGlobal: REMOTE_GLOBAL_RE.test(text) ? 1 : 0,
    coreStackMatch: input.tags.some((tag) => ['react', 'nextjs', 'typescript'].includes(tag)) ? 1 : 0,
    latamFriendly: input.region === Region.INTERNATIONAL && input.latamFriendly ? 1 : 0,
    compensationPresent: COMPENSATION_RE.test(text) ? 1 : 0,
    englishSignal: ENGLISH_RE.test(text) ? 1 : 0,
    freshCreated: now - input.postedAt.getTime() <= 72 * 60 * 60 * 1000 ? 1 : 0,
    freshUpdated: now - input.updatedAtSource.getTime() <= 72 * 60 * 60 * 1000 ? 1 : 0,
    titleKillSwitch: input.classification.titleKillSwitch ? 1 : 0,
    issueIntentHigh: input.classification.issueIntentScore >= input.classifierConfig.issueIntentHighThreshold ? 1 : 0,
    vagueNonApply: VAGUE_RE.test(text) && !APPLY_PATH_RE.test(text) ? 1 : 0,
    hardNegative: HARD_NEGATIVE_RE.test(text) ? 1 : 0,
    noApplyPath: APPLY_PATH_RE.test(text) ? 0 : 1,
  };

  return features;
}

function scoreFromFeatures(features: FeatureMap, weights: ScoreWeights): {
  score: number;
  breakdown: Array<{ rule: string; value: number; reason: string }>;
} {
  const breakdown: Array<{ rule: string; value: number; reason: string }> = [];
  let score = 0;

  const reasonByRule: Record<string, string> = {
    jobIntentStrong: 'Hiring intent is strong.',
    applyIntentStrong: 'Clear apply path found.',
    remoteOrGlobal: 'Remote/global signal found.',
    coreStackMatch: 'Core stack match (React/Next/TS).',
    latamFriendly: 'LATAM-friendly signal found.',
    compensationPresent: 'Compensation mention found.',
    englishSignal: 'English/international signal found.',
    freshCreated: 'Freshly created posting.',
    freshUpdated: 'Recently updated posting.',
    titleKillSwitch: 'Issue-like title kill-switch.',
    issueIntentHigh: 'Issue intent is high.',
    vagueNonApply: 'Vague non-apply signal detected.',
    hardNegative: 'Hard negative keywords found.',
    noApplyPath: 'No clear apply path found.',
  };

  (Object.keys(weights) as Array<keyof ScoreWeights>).forEach((rule) => {
    const featureValue = features[rule] ?? 0;
    if (!featureValue) return;
    const value = weights[rule] * featureValue;
    score += value;
    breakdown.push({
      rule,
      value,
      reason: reasonByRule[rule],
    });
  });

  return { score, breakdown };
}

function deriveConfidence(features: FeatureMap, classification: ClassificationResult): number {
  const activeFeatures = Object.values(features).filter((value) => value !== 0).length;
  const coverage = clamp01(activeFeatures / 10);
  const intentSeparation = clamp01((classification.jobIntentScore - classification.issueIntentScore + 6) / 12);
  return Number(clamp01(coverage * 0.5 + intentSeparation * 0.5).toFixed(3));
}

export class ScoringService {
  async getActiveConfig(region: Region): Promise<{
    version: string;
    weights: ScoreWeights;
    thresholds: ScoreThresholds;
    classifierConfig: ClassifierConfig;
  }> {
    const row = await prisma.scoringConfig.findFirst({
      where: {
        region,
        active: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (!row) {
      return {
        version: 'v2-default',
        weights: defaultWeightsByRegion[region],
        thresholds: defaultThresholdsByRegion[region],
        classifierConfig: defaultClassifierConfig,
      };
    }

    const payload = deserializeObject<ConfigPayload>(row.weightsJson, {
      weights: {},
      thresholds: {},
      classifierConfig: {},
    });

    const thresholdsPayload = deserializeObject<Partial<ScoreThresholds>>(row.thresholdsJson, payload.thresholds ?? {});

    return {
      version: row.version,
      weights: mergeWeights(region, payload.weights ?? {}),
      thresholds: mergeThresholds(region, thresholdsPayload ?? {}),
      classifierConfig: { ...defaultClassifierConfig, ...(payload.classifierConfig ?? {}) },
    };
  }

  async evaluate(input: {
    title: string;
    body: string;
    tags: string[];
    region: Region;
    latamFriendly: boolean;
    postedAt: Date;
    updatedAtSource: Date;
  }): Promise<ScoringDecision> {
    const config = await this.getActiveConfig(input.region);
    const classification = classifyIssueIntent(input.title, input.body, config.classifierConfig);

    let gatingOutcome: ScoringDecision['gatingOutcome'] = 'pass';
    let classifier = classification.classifier;
    const reasons = [...classification.reasons];

    if (classification.classifier === Classifier.NON_JOB) {
      gatingOutcome = 'blocked_non_job';
      reasons.push('gated_non_job');
    } else if (!APPLY_PATH_RE.test(`${input.title}\n${input.body}`)) {
      gatingOutcome = 'blocked_no_apply';
      reasons.push('gated_no_apply_path');
      classifier = Classifier.QUARANTINE;
    }

    const features = deriveFeatures({
      ...input,
      classification,
      classifierConfig: config.classifierConfig,
    });

    const scored = scoreFromFeatures(features, config.weights);
    const confidence = deriveConfidence(features, classification);

    let priority: Priority = Priority.LOW;
    if (scored.score >= config.thresholds.highPriorityScore) {
      priority = Priority.HIGH;
    } else if (scored.score >= config.thresholds.mediumPriorityScore) {
      priority = Priority.MEDIUM;
    }

    return {
      classifier,
      classifierReasons: Array.from(new Set(reasons)),
      jobIntentScore: classification.jobIntentScore,
      issueIntentScore: classification.issueIntentScore,
      gatingOutcome,
      score: scored.score,
      scoreBreakdown: scored.breakdown,
      scoreVersion: config.version,
      scoreConfidence: confidence,
      scoreFeatures: features,
      priority,
    };
  }

  async getFastQueueMinScore(region: Region): Promise<number> {
    const config = await this.getActiveConfig(region);
    return config.thresholds.fastQueueMinScore;
  }

  async recordLabel(input: {
    opportunityId: string;
    region: Region;
    sourceAction: string;
    label: 'positive' | 'negative';
  }): Promise<void> {
    await prisma.scoringLabelEvent.create({
      data: {
        opportunityId: input.opportunityId,
        region: input.region,
        sourceAction: input.sourceAction,
        label: input.label,
      },
    });
  }

  async runEvaluation(region: Region, version: string): Promise<{
    evalRunId: string;
    sampleSize: number;
    precisionAt25: number;
    fastQueuePrecision: number;
    positiveCount: number;
    negativeCount: number;
  }> {
    const labels = await prisma.scoringLabelEvent.findMany({
      where: { region },
      orderBy: { decidedAt: 'desc' },
      take: 300,
      include: {
        opportunity: {
          select: {
            score: true,
            scoreVersion: true,
          },
        },
      },
    });

    const scoped = labels.filter((item) => item.opportunity.scoreVersion === version);
    const ranked = [...scoped].sort((a, b) => b.opportunity.score - a.opportunity.score);
    const top25 = ranked.slice(0, 25);

    const positiveTop = top25.filter((row) => row.label === 'positive').length;
    const precisionAt25 = top25.length > 0 ? positiveTop / top25.length : 0;

    const fastThreshold = await this.getFastQueueMinScore(region);
    const fastRows = scoped.filter((row) => row.opportunity.score >= fastThreshold);
    const fastPositive = fastRows.filter((row) => row.label === 'positive').length;
    const fastQueuePrecision = fastRows.length > 0 ? fastPositive / fastRows.length : 0;

    const positiveCount = scoped.filter((row) => row.label === 'positive').length;
    const negativeCount = scoped.filter((row) => row.label === 'negative').length;

    const evalRun = await prisma.scoringEvalRun.create({
      data: {
        region,
        version,
        sampleSize: scoped.length,
        precisionAt25,
        fastQueuePrecision,
        positiveCount,
        negativeCount,
        detailsJson: serializeObject({
          fastThreshold,
          evaluatedAt: new Date().toISOString(),
        }),
      },
    });

    return {
      evalRunId: evalRun.id,
      sampleSize: scoped.length,
      precisionAt25,
      fastQueuePrecision,
      positiveCount,
      negativeCount,
    };
  }
}

export const scoringService = new ScoringService();
