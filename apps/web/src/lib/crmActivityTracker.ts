import { prisma, resolveBusinessId } from '@homeseva/db';
import { getIstNowParts } from '@/businesses/adjs/attendanceUtils';

export type CrmBusinessSlug = 'adjs' | 'gentle-hair-wigs';
export type CrmActivityAction = 'created' | 'status' | 'note' | 'call' | 'edit';

export interface DailyWorkReportLeadItem {
  id: string;
  clientName: string;
  phone: string;
  secondaryLabel: string;
  city: string;
  status: string;
  reportStatus: string;
  callCount: number;
  notesList: string[];
  leadDate: string;
  isNewToday: boolean;
  touchedFromOldLead: boolean;
  actionsOnDate: CrmActivityAction[];
}

export interface DailyWorkReportSummary {
  addedCount: number;
  totalCallsCount: number;
  oldLeadsCalledCount: number;
  newLeadsCalledCount: number;
  statusCounts: Record<string, number>;
}

const CANONICAL_CRM_STATUSES = [
  'Interested',
  'Follow-up',
  'Negotiation',
  'Converted',
  'Not Picked',
  'Not Interested',
  'Not Selected',
] as const;

export function parseUtcMidnight(dateStr: string): Date {
  return new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
}

export function getIstDayUtcBounds(dateYmd: string): { start: Date; end: Date } {
  const clean = dateYmd.slice(0, 10);
  const start = new Date(`${clean}T00:00:00.000+05:30`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

export function formatUtcDateToIstYmd(dateInput: Date | string | null | undefined): string {
  if (!dateInput) return '';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  return getIstNowParts(d).dateYmd;
}

/**
 * Returns true if the current authenticated actor is a caller/operational staff member
 * (excludes Super Admin, Owner, Manager, Executive, Partner per Rule #2 so inspection edits don't inflate caller calls).
 */
export function isCallerActivityActor(params: {
  isSuperAdmin?: boolean | undefined;
  staffRole?: string | null | undefined;
}): boolean {
  if (params.isSuperAdmin) return false;
  const r = (params.staffRole || '').trim().toLowerCase();
  if (!r) return false;
  if (
    r.includes('own') ||
    r.includes('manag') ||
    r.includes('chief exec') ||
    r.includes('executive director') ||
    r === 'executive' ||
    r.includes('partner')
  ) {
    return false;
  }
  return true;
}

/**
 * Rule #1: A lead has meaningful call interaction when it has an active status (beyond Not Selected),
 * a non-zero callCount, or at least one non-empty note.
 */
export function hasMeaningfulLeadCall(input: {
  status?: string | null;
  callCount?: number | null;
  notesList?: unknown;
  notes?: string | null;
}): boolean {
  const statusClean = String(input.status || '').trim();
  if (statusClean && statusClean !== 'Not Selected') {
    return true;
  }
  if (typeof input.callCount === 'number' && input.callCount > 0) {
    return true;
  }
  if (typeof input.notes === 'string' && input.notes.trim().length > 0) {
    return true;
  }
  if (Array.isArray(input.notesList)) {
    return input.notesList.some((n) => typeof n === 'string' && n.trim().length > 0);
  }
  return false;
}

function normalizeNotesArray(rawNotes: unknown, fallbackNotes?: string | null): string[] {
  const arr: string[] = [];
  if (Array.isArray(rawNotes)) {
    for (const item of rawNotes) {
      if (typeof item === 'string' && item.trim()) {
        arr.push(item.trim());
      }
    }
  } else if (typeof rawNotes === 'string') {
    try {
      const parsed = JSON.parse(rawNotes);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) arr.push(item.trim());
        }
      }
    } catch {}
  }
  if (arr.length === 0 && typeof fallbackNotes === 'string' && fallbackNotes.trim()) {
    arr.push(fallbackNotes.trim());
  }
  return arr;
}

export async function recordCrmLeadActivity(params: {
  businessSlug: CrmBusinessSlug;
  memberId?: string | null | undefined;
  leadId: string;
  isNewLead?: boolean | undefined;
  hasCallTouch?: boolean | undefined;
  actions: CrmActivityAction[];
  statusAtTime?: string | null | undefined;
  activityDateYmd?: string | undefined;
}): Promise<void> {
  const cleanMemberId = (params.memberId || '').trim();
  const cleanLeadId = (params.leadId || '').trim();
  if (!cleanMemberId || !cleanLeadId) return;

  const dateYmd = params.activityDateYmd || getIstNowParts().dateYmd;
  const activityDate = parseUtcMidnight(dateYmd);

  // Atomic SQL upsert merging actions without read-modify-write lost updates (B69)
  const actionsJson = JSON.stringify(Array.from(new Set(params.actions)));
  const isNewLead = Boolean(params.isNewLead);
  const hasCallTouch = Boolean(params.hasCallTouch);
  const nextStatus = params.statusAtTime !== undefined && params.statusAtTime !== null ? String(params.statusAtTime) : null;

  await prisma.$executeRaw`
    INSERT INTO public.crm_lead_daily_activities
      (id, business_slug, member_id, lead_id, activity_date, is_new_lead, has_call_touch, actions, status_at_time, created_at, updated_at)
    VALUES
      (gen_random_uuid(), ${params.businessSlug}, ${cleanMemberId}, ${cleanLeadId}, ${activityDate}::date, ${isNewLead}, ${hasCallTouch}, ${actionsJson}::jsonb, ${nextStatus}, NOW(), NOW())
    ON CONFLICT (business_slug, member_id, lead_id, activity_date) DO UPDATE SET
      is_new_lead = public.crm_lead_daily_activities.is_new_lead OR EXCLUDED.is_new_lead,
      has_call_touch = public.crm_lead_daily_activities.has_call_touch OR EXCLUDED.has_call_touch,
      actions = (
        SELECT COALESCE(jsonb_agg(DISTINCT val), '[]'::jsonb)
        FROM (
          SELECT jsonb_array_elements_text(COALESCE(public.crm_lead_daily_activities.actions, '[]'::jsonb)) AS val
          UNION
          SELECT jsonb_array_elements_text(COALESCE(EXCLUDED.actions, '[]'::jsonb)) AS val
        ) merged
      ),
      status_at_time = COALESCE(EXCLUDED.status_at_time, public.crm_lead_daily_activities.status_at_time),
      updated_at = NOW();
  `;
}

export async function recordBatchCreatedLeadActivities(params: {
  businessSlug: CrmBusinessSlug;
  leads: Array<{ id: string; telecallerId?: string | null; status?: string | null }>;
  activityDateYmd?: string;
}): Promise<void> {
  const dateYmd = params.activityDateYmd || getIstNowParts().dateYmd;
  const activityDate = parseUtcMidnight(dateYmd);

  const rows = params.leads
    .filter((l) => Boolean(l.telecallerId && l.id))
    .map((l) => ({
      businessSlug: params.businessSlug,
      memberId: String(l.telecallerId).trim(),
      leadId: String(l.id).trim(),
      activityDate,
      isNewLead: true,
      // Rule #1: Bulk Excel imports count in Leads Added first, and only count as Called once touched
      hasCallTouch: false,
      actions: ['created'],
      statusAtTime: l.status || 'Interested',
    }));

  if (rows.length === 0) return;

  await prisma.crmLeadDailyActivity.createMany({
    data: rows,
    skipDuplicates: true,
  });
}

export async function deleteLeadActivities(businessSlug: CrmBusinessSlug, leadId: string): Promise<void> {
  if (!leadId) return;
  await prisma.crmLeadDailyActivity.deleteMany({
    where: { businessSlug, leadId },
  });
}

export function detectPatchActivityActions(
  updates: Record<string, any>,
  existing?: { status?: string | null; callCount?: number | null; notesList?: unknown; notes?: string | null } | null
): {
  actions: CrmActivityAction[];
  hasCallTouch: boolean;
} {
  const actions: CrmActivityAction[] = [];

  if (updates.status !== undefined) {
    if (!existing || String(updates.status) !== String(existing.status || '')) {
      actions.push('status');
    }
  }

  if (updates.notesList !== undefined || updates.notes !== undefined) {
    if (!existing) {
      actions.push('note');
    } else {
      const nextNotes = normalizeNotesArray(updates.notesList ?? existing.notesList, updates.notes ?? existing.notes);
      const prevNotes = normalizeNotesArray(existing.notesList, existing.notes);
      if (JSON.stringify(nextNotes) !== JSON.stringify(prevNotes)) {
        actions.push('note');
      }
    }
  }

  if (updates.callCount !== undefined) {
    if (!existing || Number(updates.callCount) !== Number(existing.callCount || 0)) {
      actions.push('call');
    }
  }

  const hasCallTouch = actions.length > 0;
  if (!hasCallTouch) {
    actions.push('edit');
  }
  return { actions, hasCallTouch };
}

export function aggregateDailyWorkReport(params: {
  activityEntries: Array<{
    leadId: string;
    isNewLead: boolean;
    hasCallTouch: boolean;
    actions: CrmActivityAction[];
    statusAtTime?: string | null;
  }>;
  liveLeadsById: Map<string, any>;
  businessSlug: CrmBusinessSlug;
}): { summary: DailyWorkReportSummary; leads: DailyWorkReportLeadItem[] } {
  const statusCounts: Record<string, number> = {};
  for (const s of CANONICAL_CRM_STATUSES) {
    statusCounts[s] = 0;
  }

  let addedCount = 0;
  let totalCallsCount = 0;
  let oldLeadsCalledCount = 0;
  let newLeadsCalledCount = 0;
  const leads: DailyWorkReportLeadItem[] = [];

  for (const entry of params.activityEntries) {
    const raw = params.liveLeadsById.get(entry.leadId);
    if (!raw) continue;

    const liveStatus = String(raw.status || 'Not Selected');
    // Rule #3: Use that day's status snapshot if recorded, falling back to live CRM status
    const reportStatus = String(entry.statusAtTime || liveStatus || 'Not Selected');
    const isNewToday = Boolean(entry.isNewLead);
    const hasCallTouch = Boolean(entry.hasCallTouch);
    const touchedFromOldLead = hasCallTouch && !isNewToday;

    if (isNewToday) addedCount++;
    if (hasCallTouch) {
      totalCallsCount++;
      if (isNewToday) newLeadsCalledCount++;
      else oldLeadsCalledCount++;
    }

    // Status-wise breakdown for worked/added leads on that date
    statusCounts[reportStatus] = (statusCounts[reportStatus] || 0) + 1;

    const createdDateStr =
      raw.createdAt instanceof Date
        ? formatUtcDateToIstYmd(raw.createdAt)
        : String(raw.createdAt || '').slice(0, 10);

    const leadDateDisplay =
      params.businessSlug === 'adjs'
        ? String(raw.leadDate || createdDateStr || '')
        : raw.leadDate instanceof Date
        ? formatUtcDateToIstYmd(raw.leadDate)
        : String(raw.leadDate || createdDateStr || '').slice(0, 10);

    leads.push({
      id: String(raw.id),
      clientName: String(raw.clientName || "Don't know"),
      phone: String(raw.phone || ''),
      secondaryLabel:
        params.businessSlug === 'adjs'
          ? String(raw.shopName || raw.locationCategory || '')
          : String(raw.studioName || ''),
      city: String(raw.city || raw.installationCity || ''),
      status: liveStatus,
      reportStatus,
      callCount: Number(raw.callCount || 0),
      notesList: normalizeNotesArray(raw.notesList, raw.notes),
      leadDate: leadDateDisplay,
      isNewToday,
      touchedFromOldLead,
      actionsOnDate: entry.actions,
    });
  }

  return {
    summary: {
      addedCount,
      totalCallsCount,
      oldLeadsCalledCount,
      newLeadsCalledCount,
      statusCounts,
    },
    leads,
  };
}

export async function buildDailyWorkReport(params: {
  businessSlug: CrmBusinessSlug;
  memberId: string;
  dateYmd: string;
}) {
  const cleanMemberId = params.memberId.trim();
  const cleanDate = params.dateYmd.slice(0, 10);
  const activityDate = parseUtcMidnight(cleanDate);
  const { start, end } = getIstDayUtcBounds(cleanDate);

  const activityRows = await prisma.crmLeadDailyActivity.findMany({
    where: {
      businessSlug: params.businessSlug,
      memberId: cleanMemberId,
      activityDate,
    },
    orderBy: { updatedAt: 'desc' },
  });

  // Tenant-scoped lead lookup (B42)
  const canonicalBizId = await resolveBusinessId(params.businessSlug);
  const bizAliases = params.businessSlug === 'adjs'
    ? [canonicalBizId, 'adjs', 'printbooth', '7']
    : [canonicalBizId, 'gentle-hair-wigs', '3'];

  // Back-check leads created in IST on cleanDate by this caller (e.g., created prior to rollout today)
  const fallbackCreatedRows =
    params.businessSlug === 'adjs'
      ? await prisma.printboothLead.findMany({
          where: {
            businessId: { in: bizAliases },
            telecallerId: cleanMemberId,
            createdAt: { gte: start, lt: end },
          },
        })
      : await prisma.gentleHairWigsLead.findMany({
          where: {
            businessId: { in: bizAliases },
            telecallerId: cleanMemberId,
            createdAt: { gte: start, lt: end },
          },
        });

  const entryMap = new Map<
    string,
    {
      leadId: string;
      isNewLead: boolean;
      hasCallTouch: boolean;
      actions: CrmActivityAction[];
      statusAtTime?: string | null;
    }
  >();

  for (const row of activityRows) {
    entryMap.set(row.leadId, {
      leadId: row.leadId,
      isNewLead: row.isNewLead,
      hasCallTouch: row.hasCallTouch,
      actions: Array.isArray(row.actions) ? (row.actions as CrmActivityAction[]) : [],
      statusAtTime: row.statusAtTime,
    });
  }

  for (const fb of fallbackCreatedRows) {
    if (!entryMap.has(fb.id)) {
      entryMap.set(fb.id, {
        leadId: fb.id,
        isNewLead: true,
        hasCallTouch: hasMeaningfulLeadCall(fb),
        actions: ['created'],
        statusAtTime: fb.status,
      });
    }
  }

  const allLeadIds = Array.from(entryMap.keys());
  const liveLeads =
    allLeadIds.length === 0
      ? []
      : params.businessSlug === 'adjs'
      ? await prisma.printboothLead.findMany({
          where: { businessId: { in: bizAliases }, id: { in: allLeadIds } },
        })
      : await prisma.gentleHairWigsLead.findMany({
          where: { businessId: { in: bizAliases }, id: { in: allLeadIds } },
        });

  const liveLeadsById = new Map<string, any>();
  for (const lead of liveLeads) {
    liveLeadsById.set(String(lead.id), lead);
  }

  const aggregated = aggregateDailyWorkReport({
    activityEntries: Array.from(entryMap.values()),
    liveLeadsById,
    businessSlug: params.businessSlug,
  });

  return {
    dateYmd: cleanDate,
    ...aggregated,
  };
}
