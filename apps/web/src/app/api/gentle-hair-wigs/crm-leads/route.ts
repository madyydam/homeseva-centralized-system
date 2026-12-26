import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import {
  deleteLeadActivities,
  detectPatchActivityActions,
  hasMeaningfulLeadCall,
  isCallerActivityActor,
  recordBatchCreatedLeadActivities,
  recordCrmLeadActivity,
} from '@/lib/crmActivityTracker';
import { serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

function parseOptionalLeadDate(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d;
}

async function getAuthContext() {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) {
    return { authorized: true, saSession, staffSession: null };
  }

  const staffSession = await getCurrentStaffSession();
  if (staffSession && (staffSession.businessSlug === 'gentle-hair-wigs' || staffSession.businessSlug === '3')) {
    return { authorized: true, saSession: null, staffSession };
  }

  return { authorized: false, saSession: null, staffSession: null };
}

function formatLead(lead: any) {
  return {
    id: lead.id,
    srNo: lead.srNo ?? undefined,
    telecallerId: lead.telecallerId ?? undefined,
    telecallerName: lead.telecallerName ?? undefined,
    telecallerEmail: lead.telecallerEmail ?? undefined,
    studioSlug: lead.studioSlug,
    studioName: lead.studioName,
    clientName: lead.clientName?.trim() || "Don't know",
    phone: lead.phone,
    status: lead.status,
    customStatusText: lead.customStatusText ?? undefined,
    callCount: lead.callCount ?? 0,
    notesList: Array.isArray(lead.notesList) ? lead.notesList : [],
    city: lead.city ?? undefined,
    source: lead.source ?? undefined,
    stage: lead.stage ?? undefined,
    hairLossConcern: lead.hairLossConcern ?? undefined,
    interestCategory: lead.interestCategory ?? undefined,
    estimatedBudget: lead.estimatedBudget != null ? Number(lead.estimatedBudget) : undefined,
    assignedSpecialist: lead.assignedSpecialist ?? undefined,
    lastContactDate: lead.lastContactDate ?? undefined,
    nextFollowUpDate: lead.nextFollowUpDate ?? undefined,
    notes: lead.notes ?? undefined,
    priority: lead.priority ?? 'Normal',
    createdAt: lead.createdAt instanceof Date ? lead.createdAt.toISOString().slice(0, 10) : String(lead.createdAt).slice(0, 10),
    updatedAt: lead.updatedAt instanceof Date ? lead.updatedAt.toISOString().slice(0, 10) : undefined,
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

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found', leads: [] }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const studioSlug = searchParams.get('studioSlug');
    const month = searchParams.get('month'); // e.g. "2026-10"
    const year = searchParams.get('year'); // e.g. "2026"
    const since = searchParams.get('since');
    const requestedTelecallerId = searchParams.get('telecallerId') || searchParams.get('memberId');

    const where: any = {
      businessId: { in: [canonicalBizId, '3', 'gentle-hair-wigs'] },
    };

    if (studioSlug && studioSlug !== 'all') {
      where.studioSlug = studioSlug;
    }

    // Enforce caller isolation (B43)
    if (isCallerActor) {
      const ownId = auth.staffSession?.memberId || auth.staffSession?.sub || '';
      where.telecallerId = ownId;
    } else if (requestedTelecallerId && requestedTelecallerId !== 'all') {
      where.telecallerId = requestedTelecallerId;
    }

    // Push month/year filtering into Prisma where clause (B68)
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const [y, m] = month.split('-').map(Number);
      const start = new Date(Date.UTC(y!, m! - 1, 1));
      const end = new Date(Date.UTC(y!, m!, 1));
      where.createdAt = { gte: start, lt: end };
    } else if (year && /^\d{4}$/.test(year)) {
      const y = Number(year);
      where.createdAt = { gte: new Date(Date.UTC(y, 0, 1)), lt: new Date(Date.UTC(y + 1, 0, 1)) };
    }

    if (since) {
      const sinceDate = new Date(since);
      if (!Number.isNaN(sinceDate.getTime())) {
        where.updatedAt = { gt: sinceDate };
      }
    }

    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limitParam = searchParams.get('limit');
    const take = limitParam ? Math.min(2000, Math.max(1, parseInt(limitParam, 10) || 500)) : (since ? undefined : 1000);
    const skip = since || (!limitParam && !searchParams.get('page')) ? undefined : (page - 1) * (take || 1000);

    const [leads, total] = await Promise.all([
      prisma.gentleHairWigsLead.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...(take ? { take } : {}),
        ...(skip ? { skip } : {}),
      }),
      prisma.gentleHairWigsLead.count({ where }),
    ]);

    const formatted = leads.map(formatLead);

    return NextResponse.json(
      {
        success: true,
        count: formatted.length,
        total,
        page,
        truncated: skip !== undefined ? skip + formatted.length < total : formatted.length < total,
        serverTime: new Date().toISOString(),
        isDelta: Boolean(since),
        leads: formatted,
      },
      {
        headers: {
          'Cache-Control': 'private, no-cache, no-transform',
        },
      }
    );
  } catch (error: unknown) {
    return serverErrorResponse(error, 'GET /api/gentle-hair-wigs/crm-leads', 'Failed to fetch CRM leads.');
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

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
    }

    // Batch import
    if (Array.isArray(body)) {
      const incomingDigits = Array.from(
        new Set(
          body
            .map((b: any) => String(b?.phone || '').replace(/\D/g, '').slice(-10))
            .filter((d: string) => d.length >= 10)
        )
      );

      // Chunk duplicate phone checks across ALL incoming rows (B68)
      const seenPhones = new Set<string>();
      for (let i = 0; i < incomingDigits.length; i += 200) {
        const chunk = incomingDigits.slice(i, i + 200);
        const existingInDb = await prisma.gentleHairWigsLead.findMany({
          where: {
            businessId: { in: [canonicalBizId, '3', 'gentle-hair-wigs'] },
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
      for (const item of body) {
        const rawPhone = String(item?.phone || '').trim();
        const itemDigits = rawPhone.replace(/\D/g, '').slice(-10);
        if (itemDigits.length >= 10 && seenPhones.has(itemDigits)) {
          continue;
        }
        if (itemDigits.length >= 10) seenPhones.add(itemDigits);

        const parsedCreated = item?.createdAt ? parseOptionalLeadDate(item.createdAt) : new Date();
        if (item?.createdAt && !parsedCreated) {
          return NextResponse.json({ success: false, error: `Invalid createdAt date: "${String(item.createdAt)}"` }, { status: 400 });
        }

        toCreate.push({
          businessId: canonicalBizId,
          srNo: item?.srNo ?? null,
          studioSlug: item?.studioSlug || 'viman-nagar',
          studioName: item?.studioName || 'Studio of Viman Nagar',
          clientName: String(item?.clientName || '').trim() || "Don't know",
          phone: rawPhone,
          status: item?.status || 'Interested',
          customStatusText: item?.customStatusText ?? null,
          callCount: typeof item?.callCount === 'number' && Number.isFinite(item.callCount) ? Math.max(0, Math.floor(item.callCount)) : 0,
          notesList: Array.isArray(item?.notesList) ? item.notesList : [],
          city: item?.city ?? null,
          source: item?.source ?? null,
          stage: item?.stage ?? null,
          hairLossConcern: item?.hairLossConcern ?? null,
          interestCategory: item?.interestCategory ?? null,
          estimatedBudget: item?.estimatedBudget != null && Number.isFinite(Number(item.estimatedBudget)) ? Math.max(0, Number(item.estimatedBudget)) : null,
          assignedSpecialist: item?.assignedSpecialist ?? null,
          // Force telecallerId to session for caller actors (B43, B68)
          telecallerId: isCallerActor ? ownId : (item?.telecallerId ?? ownId ?? null),
          telecallerName: isCallerActor ? ownName : (item?.telecallerName ?? ownName ?? null),
          telecallerEmail: isCallerActor ? ownEmail : (item?.telecallerEmail ?? ownEmail ?? null),
          lastContactDate: item?.lastContactDate ?? null,
          nextFollowUpDate: item?.nextFollowUpDate ?? null,
          notes: item?.notes ?? null,
          priority: item?.priority ?? 'Normal',
          createdAt: parsedCreated || new Date(),
        });
      }

      // Execute creates outside a single interactive transaction so a P2002 on one formatted phone
      // does NOT abort the PostgreSQL transaction (25P02) and roll back valid rows.
      const createdLeads: any[] = [];
      if (toCreate.length > 0) {
        for (let i = 0; i < toCreate.length; i += 10) {
          const chunk = toCreate.slice(i, i + 10);
          const settled = await Promise.all(
            chunk.map(async (data) => {
              try {
                const row = await prisma.gentleHairWigsLead.create({ data });
                return formatLead(row);
              } catch (e: any) {
                if (e?.code === 'P2002') return null;
                throw e;
              }
            })
          );
          for (const item of settled) {
            if (item) createdLeads.push(item);
          }
        }
      }

      if (createdLeads.length > 0) {
        try {
          await recordBatchCreatedLeadActivities({
            businessSlug: 'gentle-hair-wigs',
            leads: createdLeads.map((c) => ({
              id: c.id,
              telecallerId: c.telecallerId || ownId,
              status: c.status,
            })),
          });
        } catch (actErr) {
          console.warn('Batch Gentle activity tracking warning:', actErr);
        }
      }

      return NextResponse.json({
        success: true,
        count: createdLeads.length,
        leads: createdLeads,
      });
    }

    // Single lead creation
    const rawPhone = String(body.phone || '').trim();
    const phoneDigits = rawPhone.replace(/\D/g, '').slice(-10);

    if (phoneDigits.length >= 10) {
      const existing = await prisma.gentleHairWigsLead.findFirst({
        where: {
          businessId: { in: [canonicalBizId, '3', 'gentle-hair-wigs'] },
          phone: { endsWith: phoneDigits },
        },
        select: { id: true, clientName: true, phone: true, studioName: true, status: true, createdAt: true },
      });
      if (existing) {
        return NextResponse.json(
          {
            success: false,
            error: `This phone number (${rawPhone}) already exists in the CRM.`,
          },
          { status: 409 }
        );
      }
    }

    const parsedCreated = body.createdAt ? parseOptionalLeadDate(body.createdAt) : new Date();
    if (body.createdAt && !parsedCreated) {
      return NextResponse.json({ success: false, error: 'Invalid createdAt date.' }, { status: 400 });
    }

    const lead = await prisma.gentleHairWigsLead.create({
      data: {
        businessId: canonicalBizId,
        srNo: body.srNo ?? null,
        studioSlug: body.studioSlug || 'viman-nagar',
        studioName: body.studioName || 'Studio of Viman Nagar',
        clientName: String(body.clientName || '').trim() || "Don't know",
        phone: rawPhone,
        status: body.status || 'Interested',
        customStatusText: body.customStatusText ?? null,
        callCount: typeof body.callCount === 'number' && Number.isFinite(body.callCount) ? Math.max(0, Math.floor(body.callCount)) : 0,
        notesList: Array.isArray(body.notesList) ? body.notesList : [],
        city: body.city ?? null,
        source: body.source ?? null,
        stage: body.stage ?? null,
        hairLossConcern: body.hairLossConcern ?? null,
        interestCategory: body.interestCategory ?? null,
        estimatedBudget: body.estimatedBudget != null && Number.isFinite(Number(body.estimatedBudget)) ? Math.max(0, Number(body.estimatedBudget)) : null,
        assignedSpecialist: body.assignedSpecialist ?? null,
        // Never allow callers to spoof telecallerId (B43)
        telecallerId: isCallerActor ? ownId : (body.telecallerId ?? ownId ?? null),
        telecallerName: isCallerActor ? ownName : (body.telecallerName ?? ownName ?? null),
        telecallerEmail: isCallerActor ? ownEmail : (body.telecallerEmail ?? ownEmail ?? null),
        lastContactDate: body.lastContactDate ?? null,
        nextFollowUpDate: body.nextFollowUpDate ?? null,
        notes: body.notes ?? null,
        priority: body.priority ?? 'Normal',
        createdAt: parsedCreated || new Date(),
      },
    });

    try {
      await recordCrmLeadActivity({
        businessSlug: 'gentle-hair-wigs',
        memberId: lead.telecallerId,
        leadId: lead.id,
        isNewLead: true,
        hasCallTouch: isCallerActor && hasMeaningfulLeadCall(lead),
        actions: ['created'],
        statusAtTime: lead.status,
      });
    } catch (actErr) {
      console.warn('Gentle lead activity tracking warning:', actErr);
    }

    return NextResponse.json({
      success: true,
      lead: formatLead(lead),
    });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'A lead with this phone number already exists.' }, { status: 409 });
    }
    return serverErrorResponse(error, 'POST /api/gentle-hair-wigs/crm-leads', 'Failed to create CRM lead.');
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

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const { id, ...updates } = body;

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ success: false, error: 'Lead id is required' }, { status: 400 });
    }

    const existing = await prisma.gentleHairWigsLead.findFirst({
      where: { id, businessId: { in: [canonicalBizId, '3', 'gentle-hair-wigs'] } },
    });

    // Return 404 on missing lead — never resurrect deleted leads (B43)
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Lead not found.' }, { status: 404 });
    }

    // Callers can only edit their own leads (B43)
    if (isCallerActor && existing.telecallerId !== ownId) {
      return NextResponse.json({ success: false, error: 'Forbidden: Cannot edit another caller lead.' }, { status: 403 });
    }

    const data: any = {};
    if (updates.clientName !== undefined) data.clientName = String(updates.clientName || '').trim() || "Don't know";
    if (updates.phone !== undefined) data.phone = String(updates.phone || '').trim();
    if (updates.status !== undefined) data.status = updates.status;
    if (updates.customStatusText !== undefined) data.customStatusText = updates.customStatusText;
    if (updates.callCount !== undefined) {
      const parsedCalls = Number(updates.callCount);
      if (!Number.isFinite(parsedCalls) || parsedCalls < 0) {
        return NextResponse.json({ success: false, error: 'callCount must be a non-negative number.' }, { status: 400 });
      }
      data.callCount = Math.floor(parsedCalls);
    }
    if (updates.notesList !== undefined) data.notesList = Array.isArray(updates.notesList) ? updates.notesList : [];
    if (updates.notes !== undefined) data.notes = updates.notes;
    if (updates.studioSlug !== undefined) data.studioSlug = updates.studioSlug;
    if (updates.studioName !== undefined) data.studioName = updates.studioName;
    if (updates.nextFollowUpDate !== undefined) data.nextFollowUpDate = updates.nextFollowUpDate === '' ? null : updates.nextFollowUpDate;
    if (updates.lastContactDate !== undefined) data.lastContactDate = updates.lastContactDate === '' ? null : updates.lastContactDate;
    if (updates.priority !== undefined) data.priority = updates.priority;
    if (updates.city !== undefined) data.city = updates.city;
    if (updates.source !== undefined) data.source = updates.source;
    if (updates.stage !== undefined) data.stage = updates.stage;
    if (updates.hairLossConcern !== undefined) data.hairLossConcern = updates.hairLossConcern;
    if (updates.interestCategory !== undefined) data.interestCategory = updates.interestCategory;
    if (updates.estimatedBudget !== undefined) {
      if (updates.estimatedBudget === null || updates.estimatedBudget === '') {
        data.estimatedBudget = null;
      } else {
        const parsedBudget = Number(updates.estimatedBudget);
        if (!Number.isFinite(parsedBudget) || parsedBudget < 0) {
          return NextResponse.json({ success: false, error: 'estimatedBudget must be a non-negative number.' }, { status: 400 });
        }
        data.estimatedBudget = parsedBudget;
      }
    }
    if (!isCallerActor) {
      if (updates.telecallerId !== undefined) data.telecallerId = updates.telecallerId;
      if (updates.telecallerName !== undefined) data.telecallerName = updates.telecallerName;
      if (updates.telecallerEmail !== undefined) data.telecallerEmail = updates.telecallerEmail;
    }
    if (updates.createdAt !== undefined) {
      const dt = parseOptionalLeadDate(updates.createdAt);
      if (!dt) return NextResponse.json({ success: false, error: 'Invalid createdAt date.' }, { status: 400 });
      data.createdAt = dt;
    }

    const lead = await prisma.gentleHairWigsLead.update({
      where: { id },
      data,
    });

    if (isCallerActor) {
      const { actions, hasCallTouch } = detectPatchActivityActions(updates, existing);
      if (hasCallTouch) {
        try {
          await recordCrmLeadActivity({
            businessSlug: 'gentle-hair-wigs',
            memberId: lead.telecallerId || ownId,
            leadId: lead.id,
            isNewLead: false,
            hasCallTouch: true,
            actions,
            statusAtTime: lead.status,
          });
        } catch (actErr) {
          console.warn('Gentle patch activity tracking warning:', actErr);
        }
      }
    }

    return NextResponse.json({ success: true, lead: formatLead(lead) });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'Another lead already uses this phone number.' }, { status: 409 });
    }
    return serverErrorResponse(error, 'PATCH /api/gentle-hair-wigs/crm-leads', 'Failed to update CRM lead.');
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

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Lead id is required' }, { status: 400 });
    }

    const del = await prisma.gentleHairWigsLead.deleteMany({
      where: {
        id,
        businessId: { in: [canonicalBizId, '3', 'gentle-hair-wigs'] },
        ...(isCallerActor ? { telecallerId: ownId } : {}),
      },
    });
    if (del.count === 0) {
      return NextResponse.json({ success: false, error: 'Lead not found or not permitted.' }, { status: 404 });
    }

    await deleteLeadActivities('gentle-hair-wigs', id).catch(() => {});

    return NextResponse.json({ success: true, deletedId: id });
  } catch (error: unknown) {
    return serverErrorResponse(error, 'DELETE /api/gentle-hair-wigs/crm-leads', 'Failed to delete CRM lead.');
  }
}
