import { createDailyWorkReportHandlers } from '@/lib/attendanceApiHandlers';

export const dynamic = 'force-dynamic';

const handlers = createDailyWorkReportHandlers('adjs');

export const GET = handlers.GET;
