import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusiness } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

/**
 * Read-only tenant-scoped staff members directory for Owner/Manager views.
 * Never returns passwords or PINs; enforces strict tenant & vertical isolation (B44).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    let requestedSlug = params.slug;
    try {
      requestedSlug = decodeURIComponent(requestedSlug).toLowerCase().trim();
    } catch {
      requestedSlug = requestedSlug.toLowerCase().trim();
    }

    const biz = await resolveBusiness(requestedSlug);
    if (!biz) {
      return NextResponse.json({ success: false, error: 'Business not found.' }, { status: 404 });
    }

    const saSession = await getCurrentSuperAdminSession();
    const staffSession = await getCurrentStaffSession();
    const isAllowedSa = Boolean(saSession?.isSuperAdmin);

    if (!isAllowedSa && !staffSession) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Tenant access required.' },
        { status: 401 }
      );
    }

    if (!isAllowedSa && staffSession) {
      const staffBiz = await resolveBusiness(staffSession.businessSlug);
      if (!staffBiz || staffBiz.id !== biz.id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cross-tenant access denied.' },
          { status: 403 }
        );
      }
      if (biz.slug === 'horeca-essentials') {
        if (requestedSlug === 'crockery-rental' && staffSession.subcompanySlug !== 'crockery-rental') {
          return NextResponse.json({ success: false, error: 'Forbidden: Cross-vertical access denied.' }, { status: 403 });
        }
        if (requestedSlug === 'essentials-sales' && staffSession.subcompanySlug !== 'essentials-sales') {
          return NextResponse.json({ success: false, error: 'Forbidden: Cross-vertical access denied.' }, { status: 403 });
        }
      }
    }

    const roleLower = (staffSession?.role || '').toLowerCase();
    const isManager =
      isAllowedSa ||
      roleLower.includes('own') ||
      roleLower.includes('manag') ||
      roleLower.includes('chief exec') ||
      roleLower.includes('executive director') ||
      roleLower === 'executive' ||
      roleLower.includes('partner');
    if (!isManager) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Owner or Manager can list staff members.' },
        { status: 403 }
      );
    }

    const subcompanyFilter =
      biz.slug === 'horeca-essentials' && (requestedSlug === 'crockery-rental' || requestedSlug === 'essentials-sales')
        ? { subcompanySlug: requestedSlug }
        : {};

    const members = await prisma.roleMember.findMany({
      where: {
        businessId: biz.id,
        isActive: true,
        ...subcompanyFilter,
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
  } catch (err: unknown) {
    return serverErrorResponse(err, 'business/[slug]/members GET', 'Failed to fetch tenant members.');
  }
}
