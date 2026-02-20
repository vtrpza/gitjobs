import { prisma } from '../lib/prisma.js';

export type QuotaState = {
  hourlyLimit: number;
  dailyLimit: number;
  sentLastHour: number;
  sentLastDay: number;
  remainingHour: number;
  remainingDay: number;
  canSend: boolean;
};

export class QuotaService {
  constructor(private readonly hourlyLimit: number, private readonly dailyLimit: number) {}

  async getQuotaState(now = new Date()): Promise<QuotaState> {
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [sentLastHour, sentLastDay] = await Promise.all([
      prisma.sendEvent.count({
        where: {
          ok: true,
          sentAt: { gte: hourAgo },
        },
      }),
      prisma.sendEvent.count({
        where: {
          ok: true,
          sentAt: { gte: dayAgo },
        },
      }),
    ]);

    const remainingHour = Math.max(this.hourlyLimit - sentLastHour, 0);
    const remainingDay = Math.max(this.dailyLimit - sentLastDay, 0);

    return {
      hourlyLimit: this.hourlyLimit,
      dailyLimit: this.dailyLimit,
      sentLastHour,
      sentLastDay,
      remainingHour,
      remainingDay,
      canSend: remainingHour > 0 && remainingDay > 0,
    };
  }
}
