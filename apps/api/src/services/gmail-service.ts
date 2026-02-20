import { access } from 'node:fs/promises';
import path from 'node:path';

import { env } from '../utils/env.js';
import { runCommand } from '../utils/shell.js';

const SMITHERY_TIMEOUT_MS = 30_000;

export type GmailHealth = {
  connected: boolean;
  status: string;
  connectionId: string;
  lastCheckedAt: string;
};

export type GmailSendInput = {
  to: string;
  subject: string;
  body: string;
  attachmentPath?: string | null;
};

export type GmailSendResult = {
  ok: boolean;
  messageId: string | null;
  threadId: string | null;
  usedAttachment: boolean;
  raw: unknown;
};

export type GmailDraftInput = {
  to: string;
  subject: string;
  body: string;
};

export type GmailDraftResult = {
  ok: boolean;
  draftId: string | null;
  threadId: string | null;
  raw: unknown;
};

function parseJsonOutput(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Smithery returned empty response');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }

    throw new Error(`Invalid Smithery JSON output: ${trimmed.slice(0, 400)}`);
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function extractResponseData(payload: unknown): Record<string, unknown> {
  const root = asRecord(payload);
  const structured = asRecord(root.structuredContent);
  const responseData = asRecord(structured.response_data);

  if (Object.keys(responseData).length > 0) {
    return responseData;
  }

  const content = Array.isArray(root.content) ? root.content : [];
  for (const item of content) {
    const text = asRecord(item).text;
    if (typeof text !== 'string' || text.length === 0) {
      continue;
    }

    try {
      const parsed = JSON.parse(text);
      const data = asRecord(asRecord(parsed).response_data);
      if (Object.keys(data).length > 0) {
        return data;
      }
    } catch {
      continue;
    }
  }

  return {};
}

function extractErrorMessage(payload: unknown): string | null {
  const root = asRecord(payload);
  const structured = asRecord(root.structuredContent);
  const structuredMessage = structured.message;

  if (typeof structuredMessage === 'string' && /fail|error|forbidden|invalid/i.test(structuredMessage)) {
    return structuredMessage;
  }

  const content = Array.isArray(root.content) ? root.content : [];
  for (const item of content) {
    const text = asRecord(item).text;
    if (typeof text !== 'string' || text.length === 0) {
      continue;
    }

    try {
      const parsed = JSON.parse(text);
      const message = asRecord(parsed).message;
      if (typeof message === 'string' && /fail|error|forbidden|invalid/i.test(message)) {
        return message;
      }
    } catch {
      continue;
    }
  }

  return null;
}

function extractThreadId(payload: unknown): string | null {
  const responseData = extractResponseData(payload);
  const nestedMessage = asRecord(responseData.message);

  const candidates = [
    nestedMessage.threadId,
    nestedMessage.thread_id,
    responseData.threadId,
    responseData.thread_id,
    responseData.id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }

  return null;
}

function extractMessageId(payload: unknown): string | null {
  const responseData = extractResponseData(payload);
  const nestedMessage = asRecord(responseData.message);

  const candidates = [
    responseData.id,
    nestedMessage.id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }

  return null;
}

function mimeFromFilePath(filePath: string): string {
  const extension = path.extname(filePath).toLowerCase();

  if (extension === '.pdf') {
    return 'application/pdf';
  }

  if (extension === '.docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }

  if (extension === '.doc') {
    return 'application/msword';
  }

  return 'application/octet-stream';
}

function toS3Key(filePath: string): string {
  if (path.isAbsolute(filePath)) {
    return path.basename(filePath);
  }

  return filePath.replace(/^\.\//, '').replaceAll('\\', '/');
}

async function resolveAttachmentAbsolutePath(filePath: string): Promise<string> {
  const cleaned = filePath.replace(/^\.\//, '');
  const candidates = [
    path.resolve(process.cwd(), filePath),
    path.resolve(process.cwd(), '../../', cleaned),
  ];

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }

  throw new Error(`Attachment file not found: ${filePath}`);
}

export class GmailService {
  constructor(private readonly connectionId: string) {}

  async health(): Promise<GmailHealth> {
    const result = await runCommand('npx', ['@smithery/cli@latest', 'mcp', 'list', '--json'], SMITHERY_TIMEOUT_MS);
    if (result.exitCode !== 0) {
      throw new Error(`Unable to list Smithery MCP connections: ${result.stderr || result.stdout}`);
    }

    const parsed = asRecord(parseJsonOutput(result.stdout));
    const servers = Array.isArray(parsed.servers) ? parsed.servers : [];

    const match = servers.find((entry) => {
      const record = asRecord(entry);
      return record.id === this.connectionId;
    });

    const status = match ? String(asRecord(match).status ?? 'unknown') : 'not_found';

    return {
      connected: status === 'connected',
      status,
      connectionId: this.connectionId,
      lastCheckedAt: new Date().toISOString(),
    };
  }

  async getSenderEmail(): Promise<string> {
    const result = await runCommand(
      'npx',
      ['@smithery/cli@latest', 'tool', 'call', this.connectionId, 'get_profile', '{}', '--json'],
      SMITHERY_TIMEOUT_MS,
    );

    if (result.exitCode !== 0) {
      throw new Error(`Unable to fetch Gmail profile: ${result.stderr || result.stdout}`);
    }

    const parsed = asRecord(parseJsonOutput(result.stdout));
    const structured = asRecord(parsed.structuredContent);
    const responseData = asRecord(structured.response_data);
    const emailAddress = responseData.emailAddress;

    if (typeof emailAddress !== 'string' || emailAddress.length === 0) {
      return 'me';
    }

    return emailAddress;
  }

  async sendEmail(input: GmailSendInput): Promise<GmailSendResult> {
    const payload: Record<string, unknown> = {
      recipient_email: input.to,
      subject: input.subject,
      body: input.body,
      is_html: false,
    };

    if (input.attachmentPath) {
      await resolveAttachmentAbsolutePath(input.attachmentPath);

      payload.attachment = {
        name: path.basename(input.attachmentPath),
        mimetype: mimeFromFilePath(input.attachmentPath),
        s3key: toS3Key(input.attachmentPath),
      };
    }

    const result = await runCommand(
      'npx',
      ['@smithery/cli@latest', 'tool', 'call', this.connectionId, 'send_email', JSON.stringify(payload), '--json'],
      SMITHERY_TIMEOUT_MS,
    );

    if (result.exitCode !== 0) {
      throw new Error(`Gmail send failed: ${result.stderr || result.stdout}`);
    }

    const parsed = parseJsonOutput(result.stdout);
    const errorMessage = extractErrorMessage(parsed);

    if (errorMessage) {
      throw new Error(`Gmail send failed: ${errorMessage}`);
    }

    const messageId = extractMessageId(parsed);
    const threadId = extractThreadId(parsed);

    if (!messageId && !threadId) {
      throw new Error('Gmail send failed: unexpected response payload without message/thread id');
    }

    return {
      ok: true,
      messageId,
      threadId,
      usedAttachment: Boolean(input.attachmentPath),
      raw: parsed,
    };
  }

  async createDraft(input: GmailDraftInput): Promise<GmailDraftResult> {
    const payload: Record<string, unknown> = {
      recipient_email: input.to,
      subject: input.subject,
      body: input.body,
      is_html: false,
    };

    const result = await runCommand(
      'npx',
      ['@smithery/cli@latest', 'tool', 'call', this.connectionId, 'create_email_draft', JSON.stringify(payload), '--json'],
      SMITHERY_TIMEOUT_MS,
    );

    if (result.exitCode !== 0) {
      throw new Error(`Gmail draft failed: ${result.stderr || result.stdout}`);
    }

    const parsed = parseJsonOutput(result.stdout);
    const errorMessage = extractErrorMessage(parsed);

    if (errorMessage) {
      throw new Error(`Gmail draft failed: ${errorMessage}`);
    }

    const draftId = extractMessageId(parsed);
    const threadId = extractThreadId(parsed);

    if (!draftId && !threadId) {
      throw new Error('Gmail draft failed: unexpected response payload without draft/thread id');
    }

    return {
      ok: true,
      draftId,
      threadId,
      raw: parsed,
    };
  }
}

export const gmailService = new GmailService(env.gmailMcpConnectionId);
