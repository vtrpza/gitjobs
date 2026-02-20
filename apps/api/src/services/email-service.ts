import { prisma } from '../lib/prisma.js';
import { codexService } from './codex-service.js';
import { gmailService } from './gmail-service.js';
import { loadProfile } from './profile-service.js';
import { QuotaService } from './quota-service.js';
import { env } from '../utils/env.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const quotaService = new QuotaService(env.sendMaxPerHour, env.sendMaxPerDay);

export class EmailService {
  async generate(opportunityId: string): Promise<{ subject: string; body: string; language: string; warnings: string[] }> {
    const [profile, opportunity] = await Promise.all([
      loadProfile(),
      prisma.opportunity.findUnique({ where: { id: opportunityId } }),
    ]);

    if (!opportunity) {
      throw new Error('Opportunity not found');
    }

    const generated = await codexService.generate(opportunity, profile);

    await prisma.opportunity.update({
      where: { id: opportunityId },
      data: {
        generatedSubject: generated.subject,
        generatedBody: generated.body,
      },
    });

    return generated;
  }

  async send(input: {
    opportunityId: string;
    to: string;
    subject: string;
    body: string;
    confirmed: boolean;
  }): Promise<{
    threadId: string | null;
    sentAt: string;
    sentFrom: string;
    sentWithAttachment: boolean;
    warnings: string[];
    quota: Awaited<ReturnType<QuotaService['getQuotaState']>>;
  }> {
    if (!input.confirmed) {
      throw new Error('Explicit confirmation is required before sending');
    }

    if (!EMAIL_REGEX.test(input.to)) {
      throw new Error('Invalid recipient email address');
    }

    const opportunity = await prisma.opportunity.findUnique({ where: { id: input.opportunityId } });

    if (!opportunity) {
      throw new Error('Opportunity not found');
    }

    const senderEmail = await gmailService.getSenderEmail();
    const sentAt = new Date();
    const warnings: string[] = ['Gmail draft created. Email was not sent automatically.'];

    try {
      const draftResult = await gmailService.createDraft({
        to: input.to,
        subject: input.subject,
        body: input.body,
      });

      await prisma.opportunity.update({
        where: { id: opportunity.id },
        data: {
          generatedSubject: input.subject,
          generatedBody: input.body,
          gmailThreadId: draftResult.threadId ?? draftResult.draftId,
        },
      });

      return {
        threadId: draftResult.threadId ?? draftResult.draftId,
        sentAt: sentAt.toISOString(),
        sentFrom: senderEmail,
        sentWithAttachment: false,
        warnings,
        quota: await quotaService.getQuotaState(),
      };
    } catch (error) {
      throw error;
    }
  }

  async quotas() {
    return quotaService.getQuotaState();
  }
}

export const emailService = new EmailService();
