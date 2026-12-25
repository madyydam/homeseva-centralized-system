import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusiness } from '@homeseva/db';
import { getCurrentSuperAdminSession } from '@/lib/authSession';
import { asNonEmptyString, serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const businessSlug = asNonEmptyString(searchParams.get('businessSlug'));

    if (!businessSlug) {
      return NextResponse.json({ success: false, error: 'businessSlug required' }, { status: 400 });
    }

    const business = await resolveBusiness(businessSlug);
    if (!business) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }

    const [tabs, roles, access] = await Promise.all([
      prisma.tab.findMany({
        where: { businessId: business.id },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.businessRole.findMany({
        where: { businessId: business.id },
        select: { id: true, roleId: true, label: true, department: true },
      }),
      prisma.roleTabAccess.findMany({
        where: { businessId: business.id },
      }),
    ]);

    return NextResponse.json({
      success: true,
      tabs: tabs.map((t) => ({
        id: t.id,
        business_id: t.businessId,
        tab_key: t.tabKey,
        label: t.label,
        description: t.description,
        path: t.path,
        sort_order: t.sortOrder,
        is_active: t.isActive,
        created_at: t.createdAt.toISOString(),
      })),
      roles: roles.map((r) => ({
        id: r.id,
        role_id: r.roleId,
        label: r.label,
        department: r.department,
      })),
      access: access.map((a) => ({
        id: a.id,
        business_id: a.businessId,
        role_id: a.roleId,
        tab_id: a.tabId,
        can_view: a.canView,
        can_edit: a.canEdit,
        created_at: a.createdAt.toISOString(),
      })),
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'admin/tab-access GET', 'Failed to fetch tab access.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const businessSlug = asNonEmptyString(body?.businessSlug);
    const roleId = asNonEmptyString(body?.roleId);
    const tabAccessList = body?.tabAccessList;

    if (!businessSlug || !roleId || !Array.isArray(tabAccessList)) {
      return NextResponse.json({ success: false, error: 'businessSlug, roleId, and tabAccessList required' }, { status: 400 });
    }

    const business = await resolveBusiness(businessSlug);
    if (!business) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }

    // Verify roleId belongs to this business (B25)
    const role = await prisma.businessRole.findFirst({
      where: { id: roleId, businessId: business.id },
      select: { id: true },
    });
    if (!role) {
      return NextResponse.json({ success: false, error: 'Role does not belong to this business.' }, { status: 403 });
    }

    // Verify all supplied tabIds belong to this business (B25)
    const requestedTabIds = Array.from(
      new Set(
        tabAccessList
          .map((item: any) => asNonEmptyString(item?.tabId))
          .filter(Boolean)
      )
    );
    if (requestedTabIds.length > 0) {
      const validTabs = await prisma.tab.findMany({
        where: { businessId: business.id, id: { in: requestedTabIds } },
        select: { id: true },
      });
      if (validTabs.length !== requestedTabIds.length) {
        return NextResponse.json({ success: false, error: 'One or more tabIds do not belong to this business.' }, { status: 403 });
      }
    }

    // Fail-closed defaults (false) and atomic transaction (B25)
    const inserts = tabAccessList
      .filter((item: any) => typeof item?.tabId === 'string' && item.tabId.trim())
      .map((item: any) => ({
        businessId: business.id,
        roleId: role.id,
        tabId: item.tabId.trim(),
        canView: item.canView === true,
        canEdit: item.canEdit === true,
      }));

    await prisma.$transaction(async (tx) => {
      await tx.roleTabAccess.deleteMany({
        where: {
          businessId: business.id,
          roleId: role.id,
        },
      });
      if (inserts.length > 0) {
        await tx.roleTabAccess.createMany({
          data: inserts,
          skipDuplicates: true,
        });
      }
    });

    try {
      await prisma.auditLog.create({
        data: {
          actorType: 'SUPER_ADMIN',
          actorIdentifier: session.username || 'SUPER_ADMIN',
          businessSlug: business.slug,
          action: 'role.tab_access_updated',
          metadata: { roleId: role.id, count: inserts.length },
        },
      });
    } catch {}

    return NextResponse.json({ success: true, message: 'Tab access saved successfully' });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'admin/tab-access POST', 'Failed to save tab access.');
  }
}
