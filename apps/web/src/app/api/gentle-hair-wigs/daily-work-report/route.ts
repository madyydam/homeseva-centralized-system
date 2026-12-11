import { createDailyWorkReportHandlers } from '@/lib/attendanceApiHandlers';

export const dynamic = 'force-dynamic';

const handlers = createDailyWorkReportHandlers('gentle-hair-wigs');

export const GET = handlers.GET;
