import { prisma } from '@homeseva/db';
import { createLeaveApplicationHandlers } from '@/lib/attendanceApiHandlers';

export const dynamic = 'force-dynamic';

const { GET, POST, PATCH } = createLeaveApplicationHandlers({
  businessSlug: 'adjs',
  delegate: prisma.printboothLeaveApplication,
  defaultRole: 'Coldcaller',
});

export { GET, POST, PATCH };
