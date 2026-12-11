import { prisma } from '@homeseva/db';
import { createDailyReportHandlers } from '@/lib/attendanceApiHandlers';

export const dynamic = 'force-dynamic';

const handlers = createDailyReportHandlers({
  businessSlug: 'gentle-hair-wigs',
  delegate: prisma.gentleDailyReport,
});

export const GET = handlers.GET;
export const POST = handlers.POST;
