import { prisma } from '@homeseva/db';
import { createLeaveApplicationHandlers } from '@/lib/attendanceApiHandlers';

export const dynamic = 'force-dynamic';

const handlers = createLeaveApplicationHandlers({
  businessSlug: 'gentle-hair-wigs',
  delegate: prisma.gentleLeaveApplication,
  defaultRole: 'Cold Caller',
});

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
