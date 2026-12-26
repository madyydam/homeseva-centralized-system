import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import {
  asNonEmptyString,
  getIstNowParts,
  parseStrictYmdDate,
  serverErrorResponse,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

interface EncodedReportMeta {
  punchInTime?: string | null;
  punchOutTime?: string | null;
  totalHours?: number;
  appointmentsBooked?: number;
  followUpsDue?: number;
  workSummary?: string;
  status?: string;
  isHoliday?: boolean;
}

const VALID_STATUSES = new Set(['PRESENT', 'HOLIDAY', 'LEAVE', 'HALF_DAY', 'ABSENT']);

async function getActor() {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) {
    return {
      authorized: true,
      canManage: true,
      memberId: saSession.sub,
      memberName: saSession.username || 'Super Admin',
    };
  }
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
    return {
      authorized: true,
      canManage,
      memberId: staffSession.memberId || staffSession.sub,
      memberName: staffSession.memberName || staffSession.username || 'Staff Member',
    };
  }
  return { authorized: false, canManage: false, memberId: '', memberName: '' };
}

function parseUtcMidnight(dateStr: string): Date {
  return new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
}

function decodeNotesMeta(notes: string | null | undefined): EncodedReportMeta {
  if (!notes) return {};
  try {
    const parsed = JSON.parse(notes);
    if (parsed && typeof parsed === 'object' && parsed.__meta === 1) {
      return parsed as EncodedReportMeta;
    }
  } catch {}
  return { workSummary: notes };
}

function serializeReport(r: any) {
  const meta = decodeNotesMeta(r.notes);
  const rawStatus = String(meta.status || 'PRESENT').toUpperCase();
  const status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'PRESENT';
  return {
    id: r.id,
    staffId: r.telecallerId,
    staffName: r.telecallerName,
    branch: r.branch || 'viman-nagar',
    reportDate: r.reportDate.toISOString().slice(0, 10),
    punchInTime: meta.punchInTime ?? null,
    punchOutTime: meta.punchOutTime ?? null,
    totalHours: Number(meta.totalHours) || 0,
    callsMade: Number(r.callsMade) || 0,
    callsConnected: Number(r.callsConnected) || 0,
    appointmentsBooked: Number(meta.appointmentsBooked ?? r.interestedCount) || 0,
    convertedClients: Number(r.closedCount) || 0,
    followUpsDue: Number(meta.followUpsDue ?? r.callbackCount) || 0,
    workSummary: meta.workSummary || '',
    status,
    isHoliday: Boolean(meta.isHoliday || status === 'HOLIDAY'),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function GET(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }

    const { searchParams } = new URL(req.url);
    const branch = searchParams.get('branch') || 'viman-nagar';
    const rawDate = searchParams.get('date');
    const date = rawDate ? parseStrictYmdDate(rawDate) : getIstNowParts().dateYmd;
    if (!date) {
      return NextResponse.json({ success: false, error: 'Invalid date format (expected YYYY-MM-DD).' }, { status: 400 });
    }
    const allDates = searchParams.get('allDates') === 'true';
    const requestedStaffId = asNonEmptyString(searchParams.get('staffId'));

    const where: any = {
      businessId: { in: [canonicalBizId, 'gentle-hair-wigs', '3'] },
      ...(allDates ? {} : { reportDate: parseUtcMidnight(date) }),
      ...(branch !== 'all' ? { branch } : {}),
    };

    // Enforce self-scoping for non-manager staff (B40/B66)
    if (!actor.canManage) {
      where.telecallerId = actor.memberId;
    } else if (requestedStaffId) {
      where.telecallerId = requestedStaffId;
    }

    const dbRows = await prisma.telecallerDailyReport.findMany({
      where,
      orderBy: { reportDate: 'desc' },
      take: 500,
    });

    const reports = dbRows.map(serializeReport);

    return NextResponse.json({
      success: true,
      branch,
      date,
      count: reports.length,
      truncated: dbRows.length === 500,
      reports,
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'GET /api/gentle-hair-wigs/daily-reports', 'Failed to load daily reports.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getActor();
    if (!actor.authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const canonicalBizId = await resolveBusinessId('gentle-hair-wigs');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const branch = asNonEmptyString(body?.branch) || 'viman-nagar';
    const requestedStaffId = asNonEmptyString(body?.staffId);
    const staffId = actor.canManage && requestedStaffId ? requestedStaffId : actor.memberId;
    const staffName = actor.canManage
      ? (asNonEmptyString(body?.staffName) || actor.memberName)
      : actor.memberName;
    const reportDate = parseStrictYmdDate(body?.reportDate);

    if (!staffId || !reportDate) {
      return NextResponse.json(
        { success: false, error: 'Valid staffId and reportDate (YYYY-MM-DD) are required.' },
        { status: 400 }
      );
    }

    const rawStatusInput = asNonEmptyString(body?.status).toUpperCase();
    if (rawStatusInput && !VALID_STATUSES.has(rawStatusInput)) {
      return NextResponse.json(
        { success: false, error: `Invalid status "${rawStatusInput}".` },
        { status: 400 }
      );
    }
    const status = rawStatusInput || (body?.isHoliday ? 'HOLIDAY' : 'PRESENT');
    const isHoliday = Boolean(body?.isHoliday || status === 'HOLIDAY');

    const parseNonNegInt = (val: unknown, field: string): { ok: true; value: number } | { ok: false; error: string } => {
      if (val === undefined || val === null || val === '') return { ok: true, value: 0 };
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
        return { ok: false, error: `${field} must be a non-negative integer.` };
      }
      return { ok: true, value: n };
    };
    const rCallsMade = parseNonNegInt(body?.callsMade, 'callsMade');
    const rCallsConn = parseNonNegInt(body?.callsConnected, 'callsConnected');
    const rAppts = parseNonNegInt(body?.appointmentsBooked, 'appointmentsBooked');
    const rConv = parseNonNegInt(body?.convertedClients, 'convertedClients');
    const rFollow = parseNonNegInt(body?.followUpsDue, 'followUpsDue');
    const firstErr = [rCallsMade, rCallsConn, rAppts, rConv, rFollow].find((x) => !x.ok);
    if (firstErr && !firstErr.ok) {
      return NextResponse.json({ success: false, error: firstErr.error }, { status: 400 });
    }
    const rawHours = body?.totalHours === undefined || body?.totalHours === null || body?.totalHours === '' ? 0 : Number(body.totalHours);
    if (!Number.isFinite(rawHours) || rawHours < 0 || rawHours > 24) {
      return NextResponse.json({ success: false, error: 'totalHours must be between 0 and 24.' }, { status: 400 });
    }
    const callsMade = (rCallsMade as { ok: true; value: number }).value;
    const callsConnected = (rCallsConn as { ok: true; value: number }).value;
    const appointmentsBooked = (rAppts as { ok: true; value: number }).value;
    const convertedClients = (rConv as { ok: true; value: number }).value;
    const followUpsDue = (rFollow as { ok: true; value: number }).value;
    const totalHours = rawHours;
    const workSummary = typeof body?.workSummary === 'string' ? body.workSummary.slice(0, 4000) : '';
    const punchInTime = asNonEmptyString(body?.punchInTime) || null;
    const punchOutTime = asNonEmptyString(body?.punchOutTime) || null;

    const encodedNotes = JSON.stringify({
      __meta: 1,
      punchInTime,
      punchOutTime,
      totalHours,
      appointmentsBooked,
      followUpsDue,
      workSummary,
      status,
      isHoliday,
    });

    const reportDateObj = parseUtcMidnight(reportDate);
    const saved = await prisma.telecallerDailyReport.upsert({
      where: {
        businessId_telecallerId_reportDate: {
          businessId: canonicalBizId,
          telecallerId: staffId,
          reportDate: reportDateObj,
        },
      },
      create: {
        businessId: canonicalBizId,
        telecallerId: staffId,
        telecallerName: staffName,
        branch,
        reportDate: reportDateObj,
        callsMade,
        callsConnected,
        interestedCount: appointmentsBooked,
        callbackCount: followUpsDue,
        closedCount: convertedClients,
        notes: encodedNotes,
      },
      update: {
        telecallerName: staffName,
        branch,
        callsMade,
        callsConnected,
        interestedCount: appointmentsBooked,
        callbackCount: followUpsDue,
        closedCount: convertedClients,
        notes: encodedNotes,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Daily report persisted successfully.',
      report: serializeReport(saved),
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'POST /api/gentle-hair-wigs/daily-reports', 'Failed to save daily report.');
  }
}
