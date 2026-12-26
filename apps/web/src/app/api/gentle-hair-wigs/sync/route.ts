import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

async function getGentleActor(): Promise<{
  authorized: boolean;
  canManage: boolean;
  isCaller: boolean;
}> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return { authorized: true, canManage: true, isCaller: false };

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
    const isCaller = roleLower.includes('cold') || roleLower.includes('telecaller');
    return { authorized: true, canManage, isCaller };
  }

  return { authorized: false, canManage: false, isCaller: false };
}

async function assertTenantOwnership(
  existing: { businessId: string } | null,
  allowedBizIds: string[]
): Promise<boolean> {
  if (!existing) return true;
  return allowedBizIds.includes(existing.businessId);
}

export async function GET(req: NextRequest) {
  try {
    const actor = await getGentleActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (actor.isCaller) {
      // Telecallers only use /api/gentle-hair-wigs/crm-leads; return empty studio payload with zero DB exposure.
      return NextResponse.json({
        success: true,
        data: {
          orders: [],
          measurements: [],
          appointments: [],
          inventory: [],
          invoices: [],
          assets: [],
          dailyTasks: [],
          callLogs: [],
          financeTransactions: [],
        },
      });
    }

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const studioSlug = searchParams.get('studioSlug') || 'viman-nagar';

    const where: any = { businessId: { in: [canonicalBizId, '3', 'gentle-hair-wigs'] } };
    if (studioSlug && studioSlug !== 'all') {
      where.studioSlug = studioSlug;
    }

    const [
      orders,
      measurements,
      appointments,
      inventory,
      invoices,
      assets,
      dailyTasks,
      callLogs,
      transactions,
    ] = await Promise.all([
      prisma.gentleHairWigsOrder.findMany({ where, orderBy: { createdAt: 'desc' } }),
      prisma.gentleHairWigsMeasurement.findMany({ where, orderBy: { createdAt: 'desc' } }),
      prisma.gentleHairWigsAppointment.findMany({ where, orderBy: { createdAt: 'desc' } }),
      prisma.gentleHairWigsInventoryItem.findMany({ where, orderBy: { createdAt: 'desc' } }),
      prisma.gentleHairWigsInvoice.findMany({ where, orderBy: { createdAt: 'desc' } }),
      prisma.gentleHairWigsAsset.findMany({ where, orderBy: { createdAt: 'desc' } }),
      prisma.gentleHairWigsDailyTask.findMany({ where, orderBy: { createdAt: 'asc' } }),
      prisma.gentleHairWigsCallLog.findMany({ where, orderBy: { createdAt: 'desc' } }),
      actor.canManage
        ? prisma.gentleHairWigsFinanceTransaction.findMany({ where, orderBy: { createdAt: 'desc' } })
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        orders: orders.map((o) => ({
          id: o.id,
          studioSlug: o.studioSlug,
          clientName: o.clientName?.trim() || "Don't know",
          phone: o.phone,
          wigType: o.wigType,
          density: o.density,
          hairLength: o.hairLength,
          hairShade: o.hairShade,
          amount: Number(o.amount),
          advancePaid: Number(o.advancePaid),
          fittingDate: o.fittingDate,
          stage: o.stage,
          createdAt: o.createdAt.toISOString().slice(0, 10),
        })),
        measurements: measurements.map((m) => ({
          id: m.id,
          studioSlug: m.studioSlug,
          clientName: m.clientName?.trim() || "Don't know",
          phone: m.phone,
          hairLossType: m.hairLossType,
          circumference: m.circumference,
          frontToNape: m.frontToNape,
          earToEar: m.earToEar,
          templeToTemple: m.templeToTemple,
          baseSize: m.baseSize,
          baseMaterial: m.baseMaterial,
          attachmentMethod: m.attachmentMethod,
          notes: m.notes ?? '',
          recordedAt: m.recordedAt,
        })),
        appointments: appointments.map((a) => ({
          id: a.id,
          studioSlug: a.studioSlug,
          clientName: a.clientName?.trim() || "Don't know",
          phone: a.phone,
          serviceType: a.serviceType,
          suite: a.suite,
          stylistName: a.stylistName,
          appointmentDate: a.appointmentDate,
          timeSlot: a.timeSlot,
          status: a.status,
        })),
        inventory: inventory.map((i) => ({
          id: i.id,
          studioSlug: i.studioSlug,
          sku: i.sku,
          name: i.name,
          category: i.category,
          stockQuantity: i.stockQuantity,
          reorderLevel: i.reorderLevel,
          unitPrice: Number(i.unitPrice),
          unit: i.unit,
        })),
        invoices: invoices.map((inv) => ({
          id: inv.id,
          studioSlug: inv.studioSlug,
          invoiceNumber: inv.invoiceNumber,
          clientName: inv.clientName?.trim() || "Don't know",
          phone: inv.phone,
          itemsSummary: inv.itemsSummary,
          subtotal: Number(inv.subtotal),
          gstAmount: Number(inv.gstAmount),
          totalAmount: Number(inv.totalAmount),
          paymentMode: inv.paymentMode,
          paymentStatus: inv.paymentStatus,
          invoiceDate: inv.invoiceDate,
        })),
        assets: assets.map((ast) => ({
          id: ast.id,
          studioSlug: ast.studioSlug,
          name: ast.name,
          category: ast.category,
          quantity: ast.quantity,
          condition: ast.condition,
          purchaseCost: Number(ast.purchaseCost),
          location: ast.location,
          lastServiceDate: ast.lastServiceDate ?? undefined,
        })),
        dailyTasks: dailyTasks.map((t) => ({
          id: t.id,
          studioSlug: t.studioSlug,
          taskTitle: t.taskTitle,
          category: t.category,
          assignedTo: t.assignedTo,
          timeSlot: t.timeSlot,
          completed: t.completed,
          completedAt: t.completedAt ?? undefined,
        })),
        callLogs: callLogs.map((c) => ({
          id: c.id,
          studioSlug: c.studioSlug,
          clientName: c.clientName?.trim() || "Don't know",
          phone: c.phone,
          callType: c.callType,
          status: c.status,
          notes: c.notes,
          date: c.date,
        })),
        financeTransactions: transactions.map((f) => ({
          id: f.id,
          studioSlug: f.studioSlug,
          type: f.type,
          category: f.category,
          description: f.description,
          amount: Number(f.amount),
          date: f.date,
          month: f.month,
          paymentMode: f.paymentMode,
          recordedBy: f.recordedBy,
        })),
      },
    });
  } catch (error: unknown) {
    return serverErrorResponse(error, 'GET /api/gentle-hair-wigs/sync', 'Failed to load studio data.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getGentleActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (actor.isCaller) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Telecallers cannot modify studio operational records.' },
        { status: 403 }
      );
    }
    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const allowedBizIds = [canonicalBizId, '3', 'gentle-hair-wigs'];

    const body = await req.json().catch(() => ({}));
    const { entity, studioSlug = 'viman-nagar', item, items } = body;

    const dataList = Array.isArray(items) ? items : item ? [item] : [];
    if (!entity || dataList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Entity and item(s) are required' },
        { status: 400 }
      );
    }

    const results: any[] = [];

    for (const record of dataList) {
      if (!record || typeof record !== 'object') {
        return NextResponse.json({ success: false, error: 'Invalid record payload' }, { status: 400 });
      }
      const recordId = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : undefined;

      switch (entity) {
        case 'order': {
          if (recordId) {
            const existing = await prisma.gentleHairWigsOrder.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const updateOrder: any = {};
          if (record.stage !== undefined) updateOrder.stage = String(record.stage);
          if (record.advancePaid != null) updateOrder.advancePaid = Math.max(0, Number(record.advancePaid) || 0);
          if (record.amount != null) updateOrder.amount = Math.max(0, Number(record.amount) || 0);
          if (record.fittingDate !== undefined) updateOrder.fittingDate = String(record.fittingDate || '');

          const res = recordId
            ? await prisma.gentleHairWigsOrder.upsert({
                where: { id: recordId },
                update: updateOrder,
                create: {
                  id: recordId,
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  clientName: record.clientName?.trim() || "Don't know",
                  phone: record.phone || '',
                  wigType: record.wigType || '',
                  density: record.density || '130%',
                  hairLength: record.hairLength || '10 Inch',
                  hairShade: record.hairShade || '#1B',
                  amount: Math.max(0, Number(record.amount) || 0),
                  advancePaid: Math.max(0, Number(record.advancePaid) || 0),
                  fittingDate: record.fittingDate || '',
                  stage: record.stage || 'Measurements Recorded',
                },
              })
            : await prisma.gentleHairWigsOrder.create({
                data: {
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  clientName: record.clientName?.trim() || "Don't know",
                  phone: record.phone || '',
                  wigType: record.wigType || '',
                  density: record.density || '130%',
                  hairLength: record.hairLength || '10 Inch',
                  hairShade: record.hairShade || '#1B',
                  amount: Math.max(0, Number(record.amount) || 0),
                  advancePaid: Math.max(0, Number(record.advancePaid) || 0),
                  fittingDate: record.fittingDate || '',
                  stage: record.stage || 'Measurements Recorded',
                },
              });
          results.push(res);
          break;
        }

        case 'measurement': {
          // Allowlisted mutable fields only — no mass assignment (B38)
          if (recordId) {
            const existing = await prisma.gentleHairWigsMeasurement.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const updateMeas: Record<string, any> = {};
          if (record.studioSlug !== undefined) updateMeas.studioSlug = String(record.studioSlug);
          if (record.clientName !== undefined) updateMeas.clientName = String(record.clientName).trim() || "Don't know";
          if (record.phone !== undefined) updateMeas.phone = String(record.phone);
          if (record.hairLossType !== undefined) updateMeas.hairLossType = String(record.hairLossType);
          if (record.circumference !== undefined) updateMeas.circumference = String(record.circumference);
          if (record.frontToNape !== undefined) updateMeas.frontToNape = String(record.frontToNape);
          if (record.earToEar !== undefined) updateMeas.earToEar = String(record.earToEar);
          if (record.templeToTemple !== undefined) updateMeas.templeToTemple = String(record.templeToTemple);
          if (record.baseSize !== undefined) updateMeas.baseSize = String(record.baseSize);
          if (record.baseMaterial !== undefined) updateMeas.baseMaterial = String(record.baseMaterial);
          if (record.attachmentMethod !== undefined) updateMeas.attachmentMethod = String(record.attachmentMethod);
          if (record.notes !== undefined) updateMeas.notes = String(record.notes);
          if (record.recordedAt !== undefined) updateMeas.recordedAt = String(record.recordedAt);

          const res = recordId
            ? await prisma.gentleHairWigsMeasurement.upsert({
                where: { id: recordId },
                update: updateMeas,
                create: {
                  id: recordId,
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  clientName: record.clientName?.trim() || "Don't know",
                  phone: record.phone || '',
                  hairLossType: record.hairLossType || '',
                  circumference: record.circumference || '',
                  frontToNape: record.frontToNape || '',
                  earToEar: record.earToEar || '',
                  templeToTemple: record.templeToTemple || '',
                  baseSize: record.baseSize || '',
                  baseMaterial: record.baseMaterial || '',
                  attachmentMethod: record.attachmentMethod || '',
                  notes: record.notes || '',
                  recordedAt: record.recordedAt || '',
                },
              })
            : await prisma.gentleHairWigsMeasurement.create({
                data: {
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  clientName: record.clientName?.trim() || "Don't know",
                  phone: record.phone || '',
                  hairLossType: record.hairLossType || '',
                  circumference: record.circumference || '',
                  frontToNape: record.frontToNape || '',
                  earToEar: record.earToEar || '',
                  templeToTemple: record.templeToTemple || '',
                  baseSize: record.baseSize || '',
                  baseMaterial: record.baseMaterial || '',
                  attachmentMethod: record.attachmentMethod || '',
                  notes: record.notes || '',
                  recordedAt: record.recordedAt || '',
                },
              });
          results.push(res);
          break;
        }

        case 'appointment': {
          if (recordId) {
            const existing = await prisma.gentleHairWigsAppointment.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const updateAppt: any = {};
          if (record.status !== undefined) updateAppt.status = String(record.status);
          if (record.stylistName !== undefined) updateAppt.stylistName = String(record.stylistName);
          if (record.suite !== undefined) updateAppt.suite = String(record.suite);

          const res = recordId
            ? await prisma.gentleHairWigsAppointment.upsert({
                where: { id: recordId },
                update: updateAppt,
                create: {
                  id: recordId,
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  clientName: record.clientName?.trim() || "Don't know",
                  phone: record.phone || '',
                  serviceType: record.serviceType || '',
                  suite: record.suite || '',
                  stylistName: record.stylistName || '',
                  appointmentDate: record.appointmentDate || '',
                  timeSlot: record.timeSlot || '',
                  status: record.status || 'Scheduled',
                },
              })
            : await prisma.gentleHairWigsAppointment.create({
                data: {
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  clientName: record.clientName?.trim() || "Don't know",
                  phone: record.phone || '',
                  serviceType: record.serviceType || '',
                  suite: record.suite || '',
                  stylistName: record.stylistName || '',
                  appointmentDate: record.appointmentDate || '',
                  timeSlot: record.timeSlot || '',
                  status: record.status || 'Scheduled',
                },
              });
          results.push(res);
          break;
        }

        case 'inventory': {
          if (recordId) {
            const existing = await prisma.gentleHairWigsInventoryItem.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const updateInv: any = {};
          if (record.stockQuantity != null) updateInv.stockQuantity = Math.max(0, Math.floor(Number(record.stockQuantity) || 0));
          if (record.unitPrice != null) updateInv.unitPrice = Math.max(0, Number(record.unitPrice) || 0);

          const res = recordId
            ? await prisma.gentleHairWigsInventoryItem.upsert({
                where: { id: recordId },
                update: updateInv,
                create: {
                  id: recordId,
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  sku: record.sku || '',
                  name: record.name || '',
                  category: record.category || '',
                  stockQuantity: Math.max(0, Math.floor(Number(record.stockQuantity) || 0)),
                  reorderLevel: Math.max(0, Math.floor(Number(record.reorderLevel) || 0)),
                  unitPrice: Math.max(0, Number(record.unitPrice) || 0),
                  unit: record.unit || 'Units',
                },
              })
            : await prisma.gentleHairWigsInventoryItem.create({
                data: {
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  sku: record.sku || '',
                  name: record.name || '',
                  category: record.category || '',
                  stockQuantity: Math.max(0, Math.floor(Number(record.stockQuantity) || 0)),
                  reorderLevel: Math.max(0, Math.floor(Number(record.reorderLevel) || 0)),
                  unitPrice: Math.max(0, Number(record.unitPrice) || 0),
                  unit: record.unit || 'Units',
                },
              });
          results.push(res);
          break;
        }

        case 'invoice': {
          if (recordId) {
            const existing = await prisma.gentleHairWigsInvoice.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const subtotal = Number(record.subtotal ?? 0);
          const gstAmount = Number(record.gstAmount ?? 0);
          if (!Number.isFinite(subtotal) || subtotal < 0 || !Number.isFinite(gstAmount) || gstAmount < 0) {
            return NextResponse.json({ success: false, error: 'Invoice subtotal and gstAmount must be non-negative numbers.' }, { status: 400 });
          }
          const totalAmount = Math.round((subtotal + gstAmount) * 100) / 100;
          const res = await prisma.gentleHairWigsInvoice.create({
            data: {
              ...(recordId ? { id: recordId } : {}),
              businessId: canonicalBizId,
              studioSlug: record.studioSlug || studioSlug,
              invoiceNumber: record.invoiceNumber || `INV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
              clientName: record.clientName?.trim() || "Don't know",
              phone: record.phone || '',
              itemsSummary: record.itemsSummary || '',
              subtotal: Math.round(subtotal * 100) / 100,
              gstAmount: Math.round(gstAmount * 100) / 100,
              totalAmount,
              paymentMode: record.paymentMode || 'UPI / QR Pay',
              paymentStatus: record.paymentStatus || 'Paid',
              invoiceDate: record.invoiceDate || '',
            },
          });
          results.push(res);
          break;
        }

        case 'asset': {
          if (recordId) {
            const existing = await prisma.gentleHairWigsAsset.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const updateAsset: any = {};
          if (record.condition !== undefined) updateAsset.condition = String(record.condition);
          if (record.lastServiceDate !== undefined) updateAsset.lastServiceDate = record.lastServiceDate || null;

          const res = recordId
            ? await prisma.gentleHairWigsAsset.upsert({
                where: { id: recordId },
                update: updateAsset,
                create: {
                  id: recordId,
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  name: record.name || '',
                  category: record.category || '',
                  quantity: Math.max(1, Math.floor(Number(record.quantity) || 1)),
                  condition: record.condition || 'Good',
                  purchaseCost: Math.max(0, Number(record.purchaseCost) || 0),
                  location: record.location || '',
                  lastServiceDate: record.lastServiceDate || null,
                },
              })
            : await prisma.gentleHairWigsAsset.create({
                data: {
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  name: record.name || '',
                  category: record.category || '',
                  quantity: Math.max(1, Math.floor(Number(record.quantity) || 1)),
                  condition: record.condition || 'Good',
                  purchaseCost: Math.max(0, Number(record.purchaseCost) || 0),
                  location: record.location || '',
                  lastServiceDate: record.lastServiceDate || null,
                },
              });
          results.push(res);
          break;
        }

        case 'dailyTask': {
          if (recordId) {
            const existing = await prisma.gentleHairWigsDailyTask.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const updateTask: any = {};
          if (record.completed !== undefined) updateTask.completed = Boolean(record.completed);
          if (record.completedAt !== undefined) updateTask.completedAt = record.completedAt || null;

          const res = recordId
            ? await prisma.gentleHairWigsDailyTask.upsert({
                where: { id: recordId },
                update: updateTask,
                create: {
                  id: recordId,
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  taskTitle: record.taskTitle || '',
                  category: record.category || '',
                  assignedTo: record.assignedTo || '',
                  timeSlot: record.timeSlot || '',
                  completed: Boolean(record.completed),
                  completedAt: record.completedAt || null,
                },
              })
            : await prisma.gentleHairWigsDailyTask.create({
                data: {
                  businessId: canonicalBizId,
                  studioSlug: record.studioSlug || studioSlug,
                  taskTitle: record.taskTitle || '',
                  category: record.category || '',
                  assignedTo: record.assignedTo || '',
                  timeSlot: record.timeSlot || '',
                  completed: Boolean(record.completed),
                  completedAt: record.completedAt || null,
                },
              });
          results.push(res);
          break;
        }

        case 'callLog': {
          if (recordId) {
            const existing = await prisma.gentleHairWigsCallLog.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const res = await prisma.gentleHairWigsCallLog.create({
            data: {
              ...(recordId ? { id: recordId } : {}),
              businessId: canonicalBizId,
              studioSlug: record.studioSlug || studioSlug,
              clientName: record.clientName?.trim() || "Don't know",
              phone: record.phone || '',
              callType: record.callType || '',
              status: record.status || '',
              notes: record.notes || '',
              date: record.date || '',
            },
          });
          results.push(res);
          break;
        }

        case 'financeTransaction': {
          if (!actor.canManage) {
            return NextResponse.json(
              { success: false, error: 'Forbidden: Only Owner or Manager can record finance transactions.' },
              { status: 403 }
            );
          }
          if (recordId) {
            const existing = await prisma.gentleHairWigsFinanceTransaction.findUnique({ where: { id: recordId }, select: { businessId: true } });
            if (!(await assertTenantOwnership(existing, allowedBizIds))) {
              return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record.' }, { status: 403 });
            }
          }
          const amount = Number(record.amount);
          if (!Number.isFinite(amount) || amount < 0) {
            return NextResponse.json({ success: false, error: 'Amount must be a non-negative number.' }, { status: 400 });
          }
          const res = await prisma.gentleHairWigsFinanceTransaction.create({
            data: {
              ...(recordId ? { id: recordId } : {}),
              businessId: canonicalBizId,
              studioSlug: record.studioSlug || studioSlug,
              type: record.type === 'income' ? 'income' : 'expense',
              category: record.category || '',
              description: record.description || '',
              amount: Math.round(amount * 100) / 100,
              date: record.date || '',
              month: record.month || '',
              paymentMode: record.paymentMode || 'UPI / QR Pay',
              recordedBy: record.recordedBy || '',
            },
          });
          results.push(res);
          break;
        }

        default:
          return NextResponse.json({ success: false, error: `Unsupported entity '${entity}'` }, { status: 400 });
      }
    }

    return NextResponse.json({
      success: true,
      count: results.length,
      data: results,
    });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'Duplicate record ID or number.' }, { status: 409 });
    }
    return serverErrorResponse(error, 'POST /api/gentle-hair-wigs/sync', 'Failed to save studio record.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await getGentleActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.canManage) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Owner or Manager can delete records.' },
        { status: 403 }
      );
    }

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const entity = searchParams.get('entity');
    const id = searchParams.get('id');

    if (!entity || !id) {
      return NextResponse.json(
        { success: false, error: 'Entity and id are required' },
        { status: 400 }
      );
    }

    const businessWhere = { in: [canonicalBizId, '3', 'gentle-hair-wigs'] };
    let deletedCount = 0;

    switch (entity) {
      case 'financeTransaction':
        deletedCount = (await prisma.gentleHairWigsFinanceTransaction.deleteMany({ where: { id, businessId: businessWhere } })).count;
        break;
      case 'order':
        deletedCount = (await prisma.gentleHairWigsOrder.deleteMany({ where: { id, businessId: businessWhere } })).count;
        break;
      case 'appointment':
        deletedCount = (await prisma.gentleHairWigsAppointment.deleteMany({ where: { id, businessId: businessWhere } })).count;
        break;
      case 'inventory':
        deletedCount = (await prisma.gentleHairWigsInventoryItem.deleteMany({ where: { id, businessId: businessWhere } })).count;
        break;
      case 'asset':
        deletedCount = (await prisma.gentleHairWigsAsset.deleteMany({ where: { id, businessId: businessWhere } })).count;
        break;
      case 'dailyTask':
        deletedCount = (await prisma.gentleHairWigsDailyTask.deleteMany({ where: { id, businessId: businessWhere } })).count;
        break;
      case 'callLog':
        deletedCount = (await prisma.gentleHairWigsCallLog.deleteMany({ where: { id, businessId: businessWhere } })).count;
        break;
      default:
        return NextResponse.json({ success: false, error: `Unsupported entity '${entity}'` }, { status: 400 });
    }

    if (deletedCount === 0) {
      return NextResponse.json({ success: false, error: 'Record not found.' }, { status: 404 });
    }

    return NextResponse.json({ success: true, deletedId: id });
  } catch (error: unknown) {
    return serverErrorResponse(error, 'DELETE /api/gentle-hair-wigs/sync', 'Failed to delete studio record.');
  }
}
