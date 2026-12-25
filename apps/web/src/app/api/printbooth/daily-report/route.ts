import { prisma } from '@homeseva/db';
import { createDailyReportHandlers } from '@/lib/attendanceApiHandlers';

export const dynamic = 'force-dynamic';

const { GET, POST } = createDailyReportHandlers({
  businessSlug: 'adjs',
  delegate: prisma.printboothDailyReport,
});

export { GET, POST };
