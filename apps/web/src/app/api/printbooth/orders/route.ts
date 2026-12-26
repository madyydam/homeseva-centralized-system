import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import {
  getIstNowParts,
  parseFiniteInt,
  parsePositiveMoney,
  serverErrorResponse,
} from '@/lib/apiSecurity';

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

function formatOrder(o: any) {
  return {
    id: String(o.id),
    orderNumber: o.orderNumber,
    merchantName: o.merchantName,
    phone: o.phone,
    shopName: o.shopName || '',
    kioskModel: o.kioskModel,
    units: Number(o.units) || 1,
    unitPrice: Number(o.unitPrice) || 0,
    totalAmount: Number(o.totalAmount) || 0,
    stage: o.stage,
    city: o.city,
    orderDate: o.orderDate,
    trackingNumber: o.trackingNumber || undefined,
    createdAt: o.createdAt instanceof Date ? o.createdAt.toISOString() : String(o.createdAt),
    updatedAt: o.updatedAt instanceof Date ? o.updatedAt.toISOString() : String(o.updatedAt),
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
      return NextResponse.json({ success: false, error: 'Business not found', orders: [] }, { status: 404 });
    }
    const rows = await prisma.printboothMachineOrder.findMany({
      where: {
        businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return NextResponse.json({ success: true, orders: rows.map(formatOrder) });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'GET /api/printbooth/orders', 'Failed to fetch orders.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.canManage) {
      return NextResponse.json({ success: false, error: 'Forbidden: Only Owner or Manager can create machine orders.' }, { status: 403 });
    }

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const merchantName = typeof body?.merchantName === 'string' ? body.merchantName.trim() : '';
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const kioskModel = typeof body?.kioskModel === 'string' ? body.kioskModel.trim() : '';

    if (!merchantName || !phone || !kioskModel) {
      return NextResponse.json(
        { success: false, error: 'Merchant Name, Phone, and Kiosk Model are required' },
        { status: 400 }
      );
    }

    const units = parseFiniteInt(body?.units ?? 1, 1, 10000);
    const unitPrice = parsePositiveMoney(body?.unitPrice ?? 0, true);
    if (units === null || unitPrice === null) {
      return NextResponse.json(
        { success: false, error: 'units must be a positive integer and unitPrice must be non-negative.' },
        { status: 400 }
      );
    }
    // Authoritative server-computed totalAmount (B39)
    const computedTotalAmount = Math.round(units * unitPrice * 100) / 100;

    const assignedId =
      typeof body.id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)
        ? body.id
        : crypto.randomUUID();
    const assignedNumber = typeof body.orderNumber === 'string' && body.orderNumber.trim()
      ? body.orderNumber.trim()
      : `PB-ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const order = await prisma.printboothMachineOrder.create({
      data: {
        id: assignedId,
        businessId: canonicalBizId,
        orderNumber: assignedNumber,
        merchantName,
        phone,
        shopName: typeof body.shopName === 'string' ? body.shopName.trim() || null : null,
        kioskModel,
        units,
        unitPrice,
        totalAmount: computedTotalAmount,
        stage: typeof body.stage === 'string' && body.stage.trim() ? body.stage.trim() : 'Order Booked',
        city: typeof body.city === 'string' && body.city.trim() ? body.city.trim() : 'Pune',
        orderDate: typeof body.orderDate === 'string' && body.orderDate.trim() ? body.orderDate.trim() : getIstNowParts().dateYmd,
        trackingNumber: typeof body.trackingNumber === 'string' ? body.trackingNumber.trim() || null : null,
      },
    });

    return NextResponse.json({ success: true, order: formatOrder(order) });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'Order number already exists.' }, { status: 409 });
    }
    return serverErrorResponse(err, 'POST /api/printbooth/orders', 'Failed to create order.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.canManage) {
      return NextResponse.json({ success: false, error: 'Forbidden: Only Owner or Manager can update machine orders.' }, { status: 403 });
    }

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const { id, stage, trackingNumber } = body;

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ success: false, error: 'Order ID is required' }, { status: 400 });
    }

    const existing = await prisma.printboothMachineOrder.findFirst({
      where: { id, businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] } },
    });

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    const data: any = {};
    if (stage !== undefined) data.stage = String(stage);
    if (trackingNumber !== undefined) data.trackingNumber = trackingNumber ? String(trackingNumber) : null;

    const updated = await prisma.printboothMachineOrder.update({ where: { id }, data });
    return NextResponse.json({ success: true, order: formatOrder(updated) });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'PATCH /api/printbooth/orders', 'Failed to update order.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.canManage) {
      return NextResponse.json({ success: false, error: 'Forbidden: Only Owner or Manager can delete machine orders.' }, { status: 403 });
    }

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Order ID is required' }, { status: 400 });
    }

    const del = await prisma.printboothMachineOrder.deleteMany({
      where: { id, businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] } },
    });
    if (del.count === 0) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: 'Order deleted successfully' });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'DELETE /api/printbooth/orders', 'Failed to delete order.');
  }
}
