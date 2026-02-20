import { Classifier, WorkMode } from '@prisma/client';
import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyIssueIntent, deriveHasDirectEmail, detectTags, extractEmails, scoreOpportunity } from './derive.js';

test('classifies strong hiring issue as JOB and yields high score', () => {
  const title = "We're hiring React/Next.js Engineer (Remote Worldwide)";
  const body = `
Join our team.

Requirements:
- 5+ years with React and TypeScript

Responsibilities:
- Build product features

Compensation:
- USD 4k-6k monthly

How to apply:
- Send your resume to hiring@acme.dev
- English required
`;

  const classification = classifyIssueIntent(title, body);
  const emails = extractEmails(body);
  const hasDirectEmail = deriveHasDirectEmail(emails);
  const tags = detectTags(`${title}\n${body}`);
  const scored = scoreOpportunity({
    emails,
    hasDirectEmail,
    tags,
    workMode: WorkMode.REMOTE,
    title,
    body,
    postedAt: new Date(),
    classification,
  });

  assert.equal(classification.classifier, Classifier.JOB);
  assert.equal(hasDirectEmail, true);
  assert.ok(scored.score >= 9);
});

test('classifies bug-style issue as NON_JOB', () => {
  const title = 'bug: request fails after deploy';
  const body = `
Steps to reproduce:
1. Click save
2. Observe logs

Expected behavior:
Should persist data

Actual behavior:
NoMethodError in stack trace.
`;

  const classification = classifyIssueIntent(title, body);
  assert.equal(classification.classifier, Classifier.NON_JOB);
  assert.ok(classification.issueIntentScore >= 4);
});

test('classifies ambiguous issue as QUARANTINE', () => {
  const title = 'Looking for frontend advice';
  const body = `
React + TypeScript project with remote contributors.
Feel free to email contact@example.com for context.
`;

  const classification = classifyIssueIntent(title, body);
  assert.equal(classification.classifier, Classifier.QUARANTINE);
});

