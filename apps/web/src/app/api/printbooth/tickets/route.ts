import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

async function getActor(): Promise<{ authorized: boolean; canManage: boolean }> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return { authorized: true, canManage: true };

  const staffSession = await getCurrentStaffSession();
  if (
    staffSession &&
    (staffSession.businessSlug === 'adjs' ||
      staffSession.businessSlug === 'printbooth' ||
      staffSession.businessSlug === '7')
  ) {
    const roleLower = (staffSession.role || '').trim().toLowerCase();
    const canManage =
      roleLower.includes('own') ||
      roleLower.includes('manag') ||
      roleLower.includes('chief exec') ||
      roleLower.includes('executive director') ||
      roleLower === 'executive' ||
      roleLower.includes('admin');
    return { authorized: true, canManage };
  }

  return { authorized: false, canManage: false };
}

function formatTicket(t: any) {
  return {
    id: String(t.id),
    ticketNumber: t.ticketNumber,
    merchantName: t.merchantName,
    phone: t.phone,
    issueType: t.issueType,
    status: t.status,
    resolutionNotes: t.resolutionNotes || undefined,
    createdAt: t.createdAt instanceof Date ? t.createdAt.toISOString() : String(t.createdAt),
    updatedAt: t.updatedAt instanceof Date ? t.updatedAt.toISOString() : String(t.updatedAt),
  };
}

export async function GET() {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found', tickets: [] }, { status: 404 });
    }
    const rows = await prisma.printboothSupportTicket.findMany({
      where: {
        businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return NextResponse.json({ success: true, tickets: rows.map(formatTicket) });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'GET /api/printbooth/tickets', 'Failed to fetch tickets.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const merchantName = typeof body?.merchantName === 'string' ? body.merchantName.trim() : '';
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const issueType = typeof body?.issueType === 'string' ? body.issueType.trim() : '';

    if (!merchantName || !phone || !issueType) {
      return NextResponse.json(
        { success: false, error: 'Merchant Name, Phone, and Issue Type are required' },
        { status: 400 }
      );
    }

    const assignedId =
      typeof body.id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)
        ? body.id
        : crypto.randomUUID();
    const assignedNumber = typeof body.ticketNumber === 'string' && body.ticketNumber.trim()
      ? body.ticketNumber.trim()
      : `PB-TCK-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const ticket = await prisma.printboothSupportTicket.create({
      data: {
        id: assignedId,
        businessId: canonicalBizId,
        ticketNumber: assignedNumber,
        merchantName,
        phone,
        issueType,
        status: typeof body.status === 'string' && body.status.trim() ? body.status.trim() : 'Open',
        resolutionNotes: typeof body.resolutionNotes === 'string' ? body.resolutionNotes.trim() || null : null,
      },
    });

    return NextResponse.json({ success: true, ticket: formatTicket(ticket) });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'Ticket number already exists.' }, { status: 409 });
    }
    return serverErrorResponse(err, 'POST /api/printbooth/tickets', 'Failed to create ticket.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.canManage) {
      return NextResponse.json({ success: false, error: 'Forbidden: Only Owner or Manager can update support tickets.' }, { status: 403 });
    }

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const { id, status, resolutionNotes } = body;

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ success: false, error: 'Ticket ID is required' }, { status: 400 });
    }

    const existing = await prisma.printboothSupportTicket.findFirst({
      where: { id, businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] } },
    });

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Ticket not found' }, { status: 404 });
    }

    const data: any = {};
    if (status !== undefined) data.status = String(status);
    if (resolutionNotes !== undefined) data.resolutionNotes = resolutionNotes ? String(resolutionNotes) : null;

    const updated = await prisma.printboothSupportTicket.update({ where: { id }, data });
    return NextResponse.json({ success: true, ticket: formatTicket(updated) });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'PATCH /api/printbooth/tickets', 'Failed to update ticket.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.canManage) {
      return NextResponse.json({ success: false, error: 'Forbidden: Only Owner or Manager can delete support tickets.' }, { status: 403 });
    }

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Ticket ID is required' }, { status: 400 });
    }

    const del = await prisma.printboothSupportTicket.deleteMany({
      where: { id, businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] } },
    });
    if (del.count === 0) {
      return NextResponse.json({ success: false, error: 'Ticket not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: 'Ticket deleted successfully' });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'DELETE /api/printbooth/tickets', 'Failed to delete ticket.');
  }
}
