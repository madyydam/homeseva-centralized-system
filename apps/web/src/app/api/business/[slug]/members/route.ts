import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';

export const dynamic = 'force-dynamic';

/**
 * Read-only tenant-scoped staff members directory for Owner/Manager views.
 * Never returns passwords or PINs; middleware enforces slug matching with session.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const requestedBizId = await resolveBusinessId(params.slug);
    const saSession = await getCurrentSuperAdminSession();
    const staffSession = await getCurrentStaffSession();

    const isAllowedSa = Boolean(saSession?.isSuperAdmin);
    const staffBizId = staffSession ? await resolveBusinessId(staffSession.businessSlug) : null;
    const isAllowedStaff = Boolean(staffBizId && staffBizId === requestedBizId);

    if (!isAllowedSa && !isAllowedStaff) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Tenant access required.' },
        { status: 401 }
      );
    }

    const businessId = requestedBizId;
    const members = await prisma.roleMember.findMany({
      where: {
        businessId,
        isActive: true,
        NOT: {
          email: { startsWith: 'test.staff.' },
        },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        businessId: true,
        roleId: true,
        subcompanySlug: true,
        name: true,
        email: true,
        isActive: true,
        createdAt: true,
      },
    });

    const sanitized = members.map((m) => ({
      id: m.id,
      business_id: m.businessId,
      role_id: m.roleId,
      subcompany_slug: m.subcompanySlug || 'SHARED',
      name: m.name,
      email: m.email,
      is_active: m.isActive,
      created_at: m.createdAt.toISOString(),
    }));

    return NextResponse.json({ success: true, members: sanitized });
  } catch (err: any) {
    console.error('Error fetching tenant members:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
