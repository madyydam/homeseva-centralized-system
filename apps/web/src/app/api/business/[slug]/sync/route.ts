import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusiness } from '@homeseva/db';
import { getCurrentSuperAdminSession, getCurrentStaffSession } from '@/lib/authSession';
import { serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

const MAX_WORKSPACE_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MB cap (B44)
const SAFE_SECTION_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function safeDecodeLower(slug: string | null | undefined): string {
  if (!slug) return '';
  try {
    return decodeURIComponent(slug).toLowerCase().trim();
  } catch {
    return slug.toLowerCase().trim();
  }
}

async function verifyAccess(requestedSlug: string): Promise<{
  authorized: boolean;
  isSuperAdmin: boolean;
  status?: number;
  error?: string;
  business?: NonNullable<Awaited<ReturnType<typeof resolveBusiness>>>;
}> {
  const cleanRequested = safeDecodeLower(requestedSlug);
  const targetBiz = await resolveBusiness(cleanRequested);
  if (!targetBiz) {
    return {
      authorized: false,
      isSuperAdmin: false,
      status: 404,
      error: `Business not found for '${requestedSlug}'`,
    };
  }

  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) {
    return { authorized: true, isSuperAdmin: true, business: targetBiz };
  }

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) {
    return {
      authorized: false,
      isSuperAdmin: false,
      status: 401,
      error: 'Unauthorized: Session authentication required.',
    };
  }

  const staffBiz = await resolveBusiness(staffSession.businessSlug);
  if (!staffBiz || staffBiz.id !== targetBiz.id) {
    return {
      authorized: false,
      isSuperAdmin: false,
      status: 403,
      error: 'Forbidden: Cross-tenant access denied.',
    };
  }

  // Strict HoReCa subcompany vertical isolation (B44)
  if (targetBiz.slug === 'horeca-essentials') {
    if (cleanRequested === 'crockery-rental' && staffSession.subcompanySlug !== 'crockery-rental') {
      return {
        authorized: false,
        isSuperAdmin: false,
        status: 403,
        error: 'Forbidden: Cross-vertical access denied.',
      };
    }
    if (cleanRequested === 'essentials-sales' && staffSession.subcompanySlug !== 'essentials-sales') {
      return {
        authorized: false,
        isSuperAdmin: false,
        status: 403,
        error: 'Forbidden: Cross-vertical access denied.',
      };
    }
  }

  return { authorized: true, isSuperAdmin: false, business: targetBiz };
}

export async function GET(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const auth = await verifyAccess(params.slug);
    if (!auth.authorized || !auth.business) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status || 401 }
      );
    }

    const url = new URL(req.url);
    const rawSection = (url.searchParams.get('section') || 'main').trim();
    if (!SAFE_SECTION_RE.test(rawSection)) {
      return NextResponse.json({ success: false, error: 'Invalid section identifier.' }, { status: 400 });
    }

    const record = await prisma.businessWorkspaceData.findUnique({
      where: {
        businessId_section: {
          businessId: auth.business.id,
          section: rawSection,
        },
      },
    });

    return NextResponse.json({
      success: true,
      businessId: auth.business.id,
      slug: auth.business.slug,
      section: rawSection,
      data: record?.data ?? null,
      updatedAt: record?.updatedAt ?? null,
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'business/[slug]/sync GET', 'Failed to load workspace data.');
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const auth = await verifyAccess(params.slug);
    if (!auth.authorized || !auth.business) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status || 401 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || body.data === undefined) {
      return NextResponse.json(
        { success: false, error: 'Missing required "data" field in payload' },
        { status: 400 }
      );
    }

    const section =
      typeof body.section === 'string' && body.section.trim()
        ? body.section.trim()
        : 'main';
    if (!SAFE_SECTION_RE.test(section)) {
      return NextResponse.json({ success: false, error: 'Invalid section identifier.' }, { status: 400 });
    }

    const serialized = JSON.stringify(body.data);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_WORKSPACE_PAYLOAD_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Workspace payload exceeds 2 MB limit.' },
        { status: 413 }
      );
    }

    // Atomic optimistic concurrency check when expectedUpdatedAt is supplied (B44)
    const expectedUpdatedAt = typeof body.expectedUpdatedAt === 'string' && body.expectedUpdatedAt.trim()
      ? body.expectedUpdatedAt.trim()
      : null;

    if (expectedUpdatedAt) {
      const expectedDate = new Date(expectedUpdatedAt);
      if (Number.isNaN(expectedDate.getTime())) {
        return NextResponse.json(
          { success: false, error: 'Invalid expectedUpdatedAt timestamp.' },
          { status: 400 }
        );
      }

      const txResult = await prisma.$transaction(async (tx) => {
        const updated = await tx.businessWorkspaceData.updateMany({
          where: {
            businessId: auth.business!.id,
            section,
            updatedAt: expectedDate,
          },
          data: {
            data: body.data,
          },
        });
        if (updated.count === 1) {
          const fresh = await tx.businessWorkspaceData.findUnique({
            where: { businessId_section: { businessId: auth.business!.id, section } },
            select: { section: true, updatedAt: true },
          });
          return { conflict: false as const, saved: fresh! };
        }
        const existing = await tx.businessWorkspaceData.findUnique({
          where: { businessId_section: { businessId: auth.business!.id, section } },
          select: { updatedAt: true },
        });
        if (existing) {
          return { conflict: true as const, serverUpdatedAt: existing.updatedAt.toISOString() };
        }
        const created = await tx.businessWorkspaceData.create({
          data: {
            businessId: auth.business!.id,
            section,
            data: body.data,
          },
          select: { section: true, updatedAt: true },
        });
        return { conflict: false as const, saved: created };
      });

      if (txResult.conflict) {
        return NextResponse.json(
          {
            success: false,
            error: 'Workspace was updated elsewhere. Please refresh and try again.',
            conflict: true,
            serverUpdatedAt: txResult.serverUpdatedAt,
          },
          { status: 409 }
        );
      }

      return NextResponse.json({
        success: true,
        businessId: auth.business.id,
        slug: auth.business.slug,
        section: txResult.saved.section,
        updatedAt: txResult.saved.updatedAt,
      });
    }

    const saved = await prisma.businessWorkspaceData.upsert({
      where: {
        businessId_section: {
          businessId: auth.business.id,
          section,
        },
      },
      create: {
        businessId: auth.business.id,
        section,
        data: body.data,
      },
      update: {
        data: body.data,
      },
    });

    return NextResponse.json({
      success: true,
      businessId: auth.business.id,
      slug: auth.business.slug,
      section: saved.section,
      updatedAt: saved.updatedAt,
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'business/[slug]/sync POST', 'Failed to save workspace data.');
  }
}
