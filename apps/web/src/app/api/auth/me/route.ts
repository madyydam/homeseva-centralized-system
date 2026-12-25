import { NextResponse } from 'next/server';
import { prisma } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { sanitizeServerError } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // 1. Check staff session
    const staffSession = await getCurrentStaffSession();
    if (staffSession) {
      const memberId = staffSession.memberId || staffSession.sub;
      let memberCreatedAt: string | undefined;
      try {
        const m = await prisma.roleMember.findUnique({
          where: { id: memberId },
          select: { createdAt: true },
        });
        memberCreatedAt = m?.createdAt?.toISOString();
      } catch {}

      return NextResponse.json({
        authenticated: true,
        isSuperAdmin: false,
        sub: staffSession.sub,
        role: staffSession.role,
        businessSlug: staffSession.businessSlug,
        subcompanySlug: staffSession.subcompanySlug,
        username: staffSession.username,
        memberId,
        memberName: staffSession.memberName || staffSession.username || 'Staff Member',
        email: staffSession.email || '',
        memberCreatedAt,
      });
    }

    // 2. Check super admin session
    const saSession = await getCurrentSuperAdminSession();
    if (saSession) {
      return NextResponse.json({
        authenticated: true,
        isSuperAdmin: true,
        sub: saSession.sub,
        role: saSession.role || 'Super Admin',
        username: saSession.username || 'Super Admin',
        memberId: saSession.sub,
        memberName: saSession.username || 'Super Admin',
        email: saSession.email || 'admin@homeseva.com',
      });
    }

    return NextResponse.json({
      authenticated: false,
      error: 'No active session found',
    }, { status: 401 });
  } catch (err: unknown) {
    return NextResponse.json({
      authenticated: false,
      error: sanitizeServerError(err, 'auth/me', 'Failed to verify session'),
    }, { status: 500 });
  }
}
