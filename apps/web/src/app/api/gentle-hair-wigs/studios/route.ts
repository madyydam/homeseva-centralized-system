import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { asNonEmptyString, serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

async function getStudiosActor(): Promise<{ authorized: boolean; canManage: boolean }> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return { authorized: true, canManage: true };

  const staffSession = await getCurrentStaffSession();
  if (
    staffSession &&
    (staffSession.businessSlug === 'gentle-hair-wigs' || staffSession.businessSlug === '3')
  ) {
    const roleLower = (staffSession.role || '').trim().toLowerCase();
    const canManage =
      roleLower.includes('own') ||
      roleLower.includes('manag') ||
      roleLower.includes('partner') ||
      roleLower.includes('admin');
    return { authorized: true, canManage };
  }

  return { authorized: false, canManage: false };
}

export async function GET() {
  try {
    const actor = await getStudiosActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found', studios: [] }, { status: 404 });
    }

    const studios = await prisma.gentleHairWigsStudio.findMany({
      where: { businessId: { in: [canonicalBizId, '3', 'gentle-hair-wigs'] } },
      orderBy: { createdAt: 'asc' },
    });

    return NextResponse.json({
      success: true,
      studios: studios.map((s) => ({
        slug: s.slug,
        name: s.name,
        shortName: s.shortName,
        address: s.address ?? undefined,
        isCustom: s.isCustom,
      })),
    });
  } catch (error: unknown) {
    return serverErrorResponse(error, 'GET /api/gentle-hair-wigs/studios', 'Failed to fetch studios.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getStudiosActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.canManage) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Owner or Manager can create or update studios.' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const slug = asNonEmptyString(body?.slug).toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const name = asNonEmptyString(body?.name);
    const shortName = asNonEmptyString(body?.shortName);
    const address = asNonEmptyString(body?.address);

    if (!slug || !name || !shortName) {
      return NextResponse.json(
        { success: false, error: 'slug, name, and shortName are required' },
        { status: 400 }
      );
    }

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }

    const studio = await prisma.gentleHairWigsStudio.upsert({
      where: {
        businessId_slug: {
          businessId: canonicalBizId,
          slug,
        },
      },
      update: {
        name,
        shortName,
        address: address || null,
        isCustom: true,
      },
      create: {
        businessId: canonicalBizId,
        slug,
        name,
        shortName,
        address: address || null,
        isCustom: true,
      },
    });

    return NextResponse.json({
      success: true,
      studio: {
        slug: studio.slug,
        name: studio.name,
        shortName: studio.shortName,
        address: studio.address ?? undefined,
        isCustom: studio.isCustom,
      },
    });
  } catch (error: unknown) {
    return serverErrorResponse(error, 'POST /api/gentle-hair-wigs/studios', 'Failed to save studio.');
  }
}
