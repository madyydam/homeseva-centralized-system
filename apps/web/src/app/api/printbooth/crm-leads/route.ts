import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { PrintboothLeadItem } from '@/businesses/adjs/types';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import {
  deleteLeadActivities,
  detectPatchActivityActions,
  hasMeaningfulLeadCall,
  isCallerActivityActor,
  recordBatchCreatedLeadActivities,
  recordCrmLeadActivity,
} from '@/lib/crmActivityTracker';
import { getIstNowParts, serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

function sanitizeLeadDate(raw: unknown): string | null {
  const fallback = getIstNowParts().dateYmd;
  if (raw === null || raw === undefined) return fallback;
  const trimmed = String(raw).trim();
  if (!trimmed) return fallback;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (Number.isFinite(serial) && serial >= 20000 && serial <= 80000) {
      const utc = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
      const yr = utc.getUTCFullYear();
      if (yr >= 1900 && yr <= 2100) return utc.toISOString().slice(0, 10);
    }
    return null;
  }

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (y >= 1900 && y <= 2100 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return trimmed;
    }
    return null;
  }

  const dmyMatch = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (y >= 1900 && y <= 2100 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  return null;
}

async function getAuthContext() {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return { authorized: true, saSession, staffSession: null };
  const staffSession = await getCurrentStaffSession();
  if (
    staffSession &&
    (staffSession.businessSlug === 'adjs' ||
      staffSession.businessSlug === 'printbooth' ||
      staffSession.businessSlug === '7')
  ) {
    return { authorized: true, saSession: null, staffSession };
  }
  return { authorized: false, saSession: null, staffSession: null };
}

function formatPrintboothLead(row: any): PrintboothLeadItem {
  let notesList: [string, string, string, string, string] = ['', '', '', '', ''];
  const rawNotes = row.notesList ?? row.notes_list;
  if (Array.isArray(rawNotes)) {
    notesList = [rawNotes[0] || '', rawNotes[1] || '', rawNotes[2] || '', rawNotes[3] || '', rawNotes[4] || ''];
  } else if (typeof rawNotes === 'string') {
    try {
      const parsed = JSON.parse(rawNotes);
      if (Array.isArray(parsed)) {
        notesList = [parsed[0] || '', parsed[1] || '', parsed[2] || '', parsed[3] || '', parsed[4] || ''];
      }
    } catch {}
  }

  const createdAt = row.createdAt ?? row.created_at;
  const updatedAt = row.updatedAt ?? row.updated_at;

  return {
    id: String(row.id),
    telecallerId: (row.telecallerId ?? row.telecaller_id) || undefined,
    telecallerName: (row.telecallerName ?? row.telecaller_name) || undefined,
    telecallerEmail: (row.telecallerEmail ?? row.telecaller_email) || undefined,
    clientName: (row.clientName ?? row.client_name) || 'Merchant Inquiry',
    phone: row.phone || '',
    shopName: (row.shopName ?? row.shop_name) || undefined,
    locationCategory: (row.locationCategory ?? row.location_category) || undefined,
    city: row.city || undefined,
    status: row.status || 'Interested',
    callCount: typeof (row.callCount ?? row.call_count) === 'number' ? (row.callCount ?? row.call_count) : 0,
    notesList,
    leadDate: (row.leadDate ?? row.lead_date) || (createdAt ? new Date(createdAt).toISOString().slice(0, 10) : getIstNowParts().dateYmd),
    createdAt: createdAt instanceof Date ? createdAt.toISOString() : String(createdAt || new Date().toISOString()),
    updatedAt: updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt || new Date().toISOString()),
    kioskModel: (row.kioskModel ?? row.kiosk_model) || undefined,
    unitsOrdered: typeof (row.unitsOrdered ?? row.units_ordered) === 'number' ? (row.unitsOrdered ?? row.units_ordered) : undefined,
    installationCity: (row.installationCity ?? row.installation_city) || undefined,
  };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthContext();
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const isCallerActor = isCallerActivityActor({
      isSuperAdmin: auth.saSession?.isSuperAdmin,
      staffRole: auth.staffSession?.role,
    });

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found', leads: [] }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const requestedTelecallerId = searchParams.get('telecallerId') || searchParams.get('memberId');
    const month = searchParams.get('month');
    const year = searchParams.get('year');

    const where: any = {
      businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] },
    };

    // Enforce caller isolation (B43)
    if (isCallerActor) {
      where.telecallerId = auth.staffSession?.memberId || auth.staffSession?.sub || '';
    } else if (requestedTelecallerId && requestedTelecallerId !== 'all') {
      where.telecallerId = requestedTelecallerId;
    }

    if (month && /^\d{4}-\d{2}$/.test(month)) {
      where.leadDate = { startsWith: month };
    } else if (year && /^\d{4}$/.test(year)) {
      where.leadDate = { startsWith: year };
    }

    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limitParam = searchParams.get('limit');
    const take = limitParam ? Math.min(2500, Math.max(1, parseInt(limitParam, 10) || 2500)) : 2500;
    const skip = (!limitParam && !searchParams.get('page')) ? undefined : (page - 1) * take;

    const [rows, total] = await Promise.all([
      prisma.printboothLead.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        ...(skip ? { skip } : {}),
      }),
      prisma.printboothLead.count({ where }),
    ]);

    const leads = rows.map(formatPrintboothLead);
    return NextResponse.json({
      success: true,
      count: leads.length,
      total,
      page,
      truncated: skip !== undefined ? skip + leads.length < total : leads.length < total,
      leads,
    });
  } catch (error: unknown) {
    return serverErrorResponse(error, 'GET /api/printbooth/crm-leads', 'Failed to fetch Printbooth leads.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await getAuthContext();
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const isCallerActor = isCallerActivityActor({
      isSuperAdmin: auth.saSession?.isSuperAdmin,
      staffRole: auth.staffSession?.role,
    });
    const ownId = auth.staffSession?.memberId || auth.staffSession?.sub || null;
    const ownName = auth.staffSession?.memberName || auth.staffSession?.username || null;
    const ownEmail = auth.staffSession?.email || null;

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));

    // Batch import with chunked dup checks (B68)
    if (Array.isArray(body?.leads)) {
      const incomingDigits: string[] = Array.from(
        new Set<string>(
          body.leads
            .map((item: any) => String(item?.phone || '').replace(/\D/g, '').slice(-10))
            .filter((d: string) => d.length >= 10)
        )
      );

      const seenPhones = new Set<string>();
      for (let i = 0; i < incomingDigits.length; i += 200) {
        const chunk = incomingDigits.slice(i, i + 200);
        const existingInDb = await prisma.printboothLead.findMany({
          where: {
            businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] },
            OR: chunk.map((d) => ({ phone: { endsWith: d } })),
          },
          select: { phone: true },
        });
        for (const l of existingInDb) {
          const d = (l.phone || '').replace(/\D/g, '').slice(-10);
          if (d) seenPhones.add(d);
        }
      }

      const toCreate: any[] = [];
      for (const item of body.leads) {
        const rawPhone = String(item?.phone || '').trim();
        const itemDigits = rawPhone.replace(/\D/g, '').slice(-10);
        if (itemDigits.length >= 10 && seenPhones.has(itemDigits)) continue;
        if (itemDigits.length >= 10) seenPhones.add(itemDigits);

        const cleanDate = sanitizeLeadDate(item?.leadDate);
        if (!cleanDate) {
          return NextResponse.json(
            { success: false, error: `Invalid leadDate: "${String(item?.leadDate)}"` },
            { status: 400 }
          );
        }

        toCreate.push({
          businessId: canonicalBizId,
          telecallerId: isCallerActor ? ownId : (item?.telecallerId || ownId || null),
          telecallerName: isCallerActor ? ownName : (item?.telecallerName || ownName || null),
          telecallerEmail: isCallerActor ? ownEmail : (item?.telecallerEmail || ownEmail || null),
          clientName: String(item?.clientName || '').trim() || 'Merchant Inquiry',
          phone: rawPhone,
          shopName: item?.shopName || null,
          locationCategory: item?.locationCategory || null,
          city: item?.city || null,
          status: item?.status || 'Interested',
          callCount: typeof item?.callCount === 'number' && Number.isFinite(item.callCount) ? Math.max(0, Math.floor(item.callCount)) : 0,
          notesList: Array.isArray(item?.notesList) ? item.notesList : ['', '', '', '', ''],
          leadDate: cleanDate,
          kioskModel: item?.kioskModel || null,
          unitsOrdered: typeof item?.unitsOrdered === 'number' && Number.isFinite(item.unitsOrdered) ? Math.max(1, Math.floor(item.unitsOrdered)) : 1,
          installationCity: item?.installationCity || null,
        });
      }

      // Execute creates outside a single interactive transaction so a P2002 on one formatted phone
      // does NOT abort the PostgreSQL transaction (25P02) and roll back valid rows.
      const created: any[] = [];
      if (toCreate.length > 0) {
        for (let i = 0; i < toCreate.length; i += 10) {
          const chunk = toCreate.slice(i, i + 10);
          const settled = await Promise.all(
            chunk.map(async (data) => {
              try {
                const row = await prisma.printboothLead.create({ data });
                return formatPrintboothLead(row);
              } catch (e: any) {
                if (e?.code === 'P2002') return null;
                throw e;
              }
            })
          );
          for (const entry of settled) {
            if (entry) created.push(entry);
          }
        }
      }
      if (created.length > 0) {
        try {
          await recordBatchCreatedLeadActivities({
            businessSlug: 'adjs',
            leads: created.map((c) => ({
              id: c.id,
              telecallerId: c.telecallerId || ownId,
              status: c.status,
            })),
          });
        } catch (actErr) {
          console.warn('Batch Printbooth activity tracking warning:', actErr);
        }
      }
      return NextResponse.json({ success: true, count: created.length, leads: created });
    }

    const rawPhone = String(body?.phone || '').trim();
    if (!rawPhone) {
      return NextResponse.json({ success: false, error: 'Phone number is required.' }, { status: 400 });
    }
    const phoneDigits = rawPhone.replace(/\D/g, '').slice(-10);

    if (phoneDigits.length >= 10) {
      const existing = await prisma.printboothLead.findFirst({
        where: {
          businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] },
          phone: { endsWith: phoneDigits },
        },
        select: { id: true },
      });
      if (existing) {
        return NextResponse.json(
          { success: false, error: `This phone number (${rawPhone}) already exists in the CRM.` },
          { status: 409 }
        );
      }
    }

    const assignedId =
      typeof body.id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)
        ? body.id
        : crypto.randomUUID();

    const singleLeadDate = sanitizeLeadDate(body.leadDate);
    if (!singleLeadDate) {
      return NextResponse.json({ success: false, error: 'Invalid leadDate format.' }, { status: 400 });
    }

    const createdLead = await prisma.printboothLead.create({
      data: {
        id: assignedId,
        businessId: canonicalBizId,
        telecallerId: isCallerActor ? ownId : (body.telecallerId || ownId || null),
        telecallerName: isCallerActor ? ownName : (body.telecallerName || ownName || null),
        telecallerEmail: isCallerActor ? ownEmail : (body.telecallerEmail || ownEmail || null),
        clientName: String(body.clientName || '').trim() || 'Merchant Inquiry',
        phone: rawPhone,
        shopName: body.shopName || null,
        locationCategory: body.locationCategory || null,
        city: body.city || null,
        status: body.status || 'Interested',
        callCount: typeof body.callCount === 'number' && Number.isFinite(body.callCount) ? Math.max(0, Math.floor(body.callCount)) : 0,
        notesList: Array.isArray(body.notesList) ? body.notesList : ['', '', '', '', ''],
        leadDate: singleLeadDate,
        kioskModel: body.kioskModel || null,
        unitsOrdered: typeof body.unitsOrdered === 'number' && Number.isFinite(body.unitsOrdered) ? Math.max(1, Math.floor(body.unitsOrdered)) : 1,
        installationCity: body.installationCity || null,
      },
    });

    try {
      await recordCrmLeadActivity({
        businessSlug: 'adjs',
        memberId: createdLead.telecallerId,
        leadId: createdLead.id,
        isNewLead: true,
        hasCallTouch: isCallerActor && hasMeaningfulLeadCall(createdLead),
        actions: ['created'],
        statusAtTime: createdLead.status,
      });
    } catch (actErr) {
      console.warn('Printbooth lead activity tracking warning:', actErr);
    }

    return NextResponse.json({ success: true, lead: formatPrintboothLead(createdLead) });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'A lead with this phone number already exists.' }, { status: 409 });
    }
    return serverErrorResponse(error, 'POST /api/printbooth/crm-leads', 'Failed to create Printbooth lead.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await getAuthContext();
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const isCallerActor = isCallerActivityActor({
      isSuperAdmin: auth.saSession?.isSuperAdmin,
      staffRole: auth.staffSession?.role,
    });
    const ownId = auth.staffSession?.memberId || auth.staffSession?.sub || '';

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const { id, ...updates } = body;

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ success: false, error: 'Lead id is required' }, { status: 400 });
    }

    const existing = await prisma.printboothLead.findFirst({
      where: {
        id,
        businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] },
      },
    });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Lead not found' }, { status: 404 });
    }
    if (isCallerActor && existing.telecallerId !== ownId) {
      return NextResponse.json({ success: false, error: 'Forbidden: Cannot edit another caller lead.' }, { status: 403 });
    }

    const data: any = {};
    if (updates.clientName !== undefined) {
      data.clientName = String(updates.clientName || '').trim() || 'Merchant Inquiry';
    }
    if (updates.phone !== undefined) data.phone = String(updates.phone || '').trim();
    if (updates.status !== undefined) data.status = updates.status;
    if (updates.callCount !== undefined) {
      const parsedCalls = Number(updates.callCount);
      if (!Number.isFinite(parsedCalls) || parsedCalls < 0) {
        return NextResponse.json({ success: false, error: 'callCount must be a non-negative number.' }, { status: 400 });
      }
      data.callCount = Math.floor(parsedCalls);
    }
    if (updates.notesList !== undefined) data.notesList = updates.notesList;
    if (updates.leadDate !== undefined) {
      const cleanDate = sanitizeLeadDate(updates.leadDate);
      if (!cleanDate) {
        return NextResponse.json({ success: false, error: 'Invalid leadDate format.' }, { status: 400 });
      }
      data.leadDate = cleanDate;
    }
    if (updates.shopName !== undefined) data.shopName = updates.shopName;
    if (updates.locationCategory !== undefined) data.locationCategory = updates.locationCategory;
    if (updates.city !== undefined) data.city = updates.city ? String(updates.city).trim() : null;
    if (updates.kioskModel !== undefined) data.kioskModel = updates.kioskModel;
    if (updates.unitsOrdered !== undefined) {
      const parsedUnits = Number(updates.unitsOrdered);
      if (!Number.isFinite(parsedUnits) || parsedUnits < 1) {
        return NextResponse.json({ success: false, error: 'unitsOrdered must be >= 1.' }, { status: 400 });
      }
      data.unitsOrdered = Math.floor(parsedUnits);
    }
    if (updates.installationCity !== undefined) data.installationCity = updates.installationCity;

    const updated = await prisma.printboothLead.update({ where: { id }, data });

    if (isCallerActor) {
      const { actions, hasCallTouch } = detectPatchActivityActions(updates, existing);
      if (hasCallTouch) {
        try {
          await recordCrmLeadActivity({
            businessSlug: 'adjs',
            memberId: updated.telecallerId || ownId,
            leadId: updated.id,
            hasCallTouch: true,
            actions,
            statusAtTime: updated.status,
          });
        } catch (actErr) {
          console.warn('Printbooth patch activity tracking warning:', actErr);
        }
      }
    }

    return NextResponse.json({ success: true, lead: formatPrintboothLead(updated) });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'Another lead already uses this phone number.' }, { status: 409 });
    }
    return serverErrorResponse(error, 'PATCH /api/printbooth/crm-leads', 'Failed to update Printbooth lead.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await getAuthContext();
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const isCallerActor = isCallerActivityActor({
      isSuperAdmin: auth.saSession?.isSuperAdmin,
      staffRole: auth.staffSession?.role,
    });
    const ownId = auth.staffSession?.memberId || auth.staffSession?.sub || '';

    const canonicalBizId = await resolveBusinessId('adjs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Lead id is required' }, { status: 400 });
    }

    const del = await prisma.printboothLead.deleteMany({
      where: {
        id,
        businessId: { in: [canonicalBizId, 'adjs', 'printbooth', '7'] },
        ...(isCallerActor ? { telecallerId: ownId } : {}),
      },
    });
    if (del.count === 0) {
      return NextResponse.json({ success: false, error: 'Lead not found or not permitted.' }, { status: 404 });
    }

    await deleteLeadActivities('adjs', id).catch(() => {});
    return NextResponse.json({ success: true, message: 'Lead deleted successfully' });
  } catch (error: unknown) {
    return serverErrorResponse(error, 'DELETE /api/printbooth/crm-leads', 'Failed to delete Printbooth lead.');
  }
}
