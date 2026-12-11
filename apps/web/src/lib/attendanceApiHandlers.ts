import { NextRequest, NextResponse } from 'next/server';
import { resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { getIstNowParts } from '@/businesses/adjs/attendanceUtils';
import { buildDailyWorkReport, CrmBusinessSlug } from '@/lib/crmActivityTracker';

const VALID_DECISIONS = new Set(['Pending', 'Accepted', 'Not Accepted']);

function parseUtcMidnight(dateStr: string): Date {
  return new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
}

function serializeDailyReport(r: any) {
  return {
    id: r.id,
    member_id: r.memberId,
    member_name: r.memberName,
    report_date: r.reportDate.toISOString().slice(0, 10),
    punch_in: r.punchIn,
    punch_out: r.punchOut,
    calls_made: r.callsMade,
    machines_sold: r.machinesSold,
    notes: r.notes,
    created_at: r.createdAt.toISOString(),
    updated_at: r.updatedAt.toISOString(),
  };
}

function serializeLeave(row: any, defaultRole: string) {
  return {
    id: String(row.id),
    member_id: row.memberId,
    member_name: row.memberName,
    member_role: row.memberRole || defaultRole,
    leave_date: row.leaveDate.toISOString().slice(0, 10),
    reason: row.reason,
    status: row.status,
    reviewed_by: row.reviewedBy || null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

async function getTenantActor(businessSlug: string): Promise<{
  authorized: boolean;
  canApprove: boolean;
  reviewerName: string;
}> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) {
    return {
      authorized: true,
      canApprove: true,
      reviewerName: saSession.username || 'Super Admin',
    };
  }

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) {
    return { authorized: false, canApprove: false, reviewerName: '' };
  }

  const [requestedBiz, staffBiz] = await Promise.all([
    resolveBusinessId(businessSlug),
    resolveBusinessId(staffSession.businessSlug),
  ]);

  if (!requestedBiz || staffBiz !== requestedBiz) {
    return { authorized: false, canApprove: false, reviewerName: '' };
  }

  const roleLower = (staffSession.role || '').trim().toLowerCase();
  const canApprove =
    roleLower.includes('own') ||
    roleLower.includes('manag') ||
    roleLower.includes('exec') ||
    roleLower.includes('partner');

  return {
    authorized: true,
    canApprove,
    reviewerName: staffSession.memberName || staffSession.username || staffSession.role,
  };
}

export function createDailyReportHandlers(config: {
  businessSlug: string;
  delegate: any;
}) {
  const { businessSlug, delegate } = config;

  async function GET(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      const { searchParams } = new URL(req.url);
      const memberId = searchParams.get('memberId');
      const date = searchParams.get('date');
      const isHistory = searchParams.get('history') === 'true';
      const isAllSummary = searchParams.get('all') === 'true';
      const istToday = getIstNowParts().dateYmd;

      if (isAllSummary) {
        const targetDate = date || istToday;
        const reports = await delegate.findMany({
          where: { reportDate: parseUtcMidnight(targetDate) },
        });
        return NextResponse.json({
          success: true,
          todayYmd: istToday,
          reports: reports.map(serializeDailyReport),
        });
      }

      if (!memberId) {
        return NextResponse.json({ success: false, error: 'memberId is required' }, { status: 400 });
      }

      if (isHistory) {
        const reports = await delegate.findMany({
          where: { memberId },
          orderBy: { reportDate: 'desc' },
          take: 65,
        });
        return NextResponse.json({
          success: true,
          todayYmd: istToday,
          reports: reports.map(serializeDailyReport),
        });
      }

      if (!date) {
        return NextResponse.json({ success: false, error: 'date is required' }, { status: 400 });
      }

      const report = await delegate.findFirst({
        where: { memberId, reportDate: parseUtcMidnight(date) },
      });

      return NextResponse.json({
        success: true,
        todayYmd: istToday,
        report: report ? serializeDailyReport(report) : null,
      });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  async function POST(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      const body = await req.json();
      const { action, member_id, member_name, report_date, punch_in, punch_out } = body;

      if (action === 'punch_in' || action === 'punch_out') {
        if (!member_id) {
          return NextResponse.json({ success: false, error: 'member_id is required' }, { status: 400 });
        }
        const ist = getIstNowParts();
        const reportDateObj = parseUtcMidnight(ist.dateYmd);
        const existing = await delegate.findFirst({
          where: { memberId: member_id, reportDate: reportDateObj },
        });

        if (action === 'punch_in') {
          if (existing?.punchIn) {
            return NextResponse.json({
              success: true,
              alreadyPunchedIn: true,
              todayYmd: ist.dateYmd,
              report: serializeDailyReport(existing),
            });
          }
          const saved = await delegate.upsert({
            where: { memberId_reportDate: { memberId: member_id, reportDate: reportDateObj } },
            update: {
              memberName: member_name || existing?.memberName || 'Staff Member',
              punchIn: ist.timeDisplay,
              updatedAt: new Date(),
            },
            create: {
              memberId: member_id,
              memberName: member_name || 'Staff Member',
              reportDate: reportDateObj,
              punchIn: ist.timeDisplay,
            },
          });
          return NextResponse.json({
            success: true,
            todayYmd: ist.dateYmd,
            report: serializeDailyReport(saved),
          });
        }

        if (!existing?.punchIn) {
          return NextResponse.json(
            { success: false, error: 'Please Punch In first before punching out today.' },
            { status: 400 }
          );
        }

        const saved = await delegate.update({
          where: { id: existing.id },
          data: {
            memberName: member_name || existing.memberName,
            punchOut: ist.timeDisplay,
            updatedAt: new Date(),
          },
        });
        return NextResponse.json({
          success: true,
          todayYmd: ist.dateYmd,
          report: serializeDailyReport(saved),
        });
      }

      if (!member_id || !report_date) {
        return NextResponse.json(
          { success: false, error: 'member_id and report_date are required' },
          { status: 400 }
        );
      }

      const reportDateObj = parseUtcMidnight(report_date);
      const saved = await delegate.upsert({
        where: { memberId_reportDate: { memberId: member_id, reportDate: reportDateObj } },
        update: {
          memberName: member_name || 'Staff Member',
          punchIn: punch_in || null,
          punchOut: punch_out || null,
          updatedAt: new Date(),
        },
        create: {
          memberId: member_id,
          memberName: member_name || 'Staff Member',
          reportDate: reportDateObj,
          punchIn: punch_in || null,
          punchOut: punch_out || null,
        },
      });

      return NextResponse.json({
        success: true,
        todayYmd: getIstNowParts().dateYmd,
        report: serializeDailyReport(saved),
      });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  return { GET, POST };
}

export function createLeaveApplicationHandlers(config: {
  businessSlug: string;
  delegate: any;
  defaultRole: string;
}) {
  const { businessSlug, delegate, defaultRole } = config;

  async function GET(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      const { searchParams } = new URL(req.url);
      const memberId = searchParams.get('memberId');
      const isAll = searchParams.get('all') === 'true';

      if (!isAll && !memberId) {
        return NextResponse.json(
          { success: false, error: 'memberId or all=true is required' },
          { status: 400 }
        );
      }

      const rows = await delegate.findMany({
        where: isAll ? {} : { memberId: memberId! },
        orderBy: [{ leaveDate: 'desc' }, { createdAt: 'desc' }],
        take: 150,
      });

      return NextResponse.json({
        success: true,
        todayYmd: getIstNowParts().dateYmd,
        applications: rows.map((r: any) => serializeLeave(r, defaultRole)),
      });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  async function POST(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      const body = await req.json();
      const { member_id, member_name, member_role, leave_date, reason } = body;
      const cleanDate = String(leave_date || '').trim().slice(0, 10);
      const cleanReason = String(reason || '').trim();

      if (!member_id || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !cleanReason) {
        return NextResponse.json(
          { success: false, error: 'member_id, valid leave_date (YYYY-MM-DD), and reason are required' },
          { status: 400 }
        );
      }

      const leaveDateObj = parseUtcMidnight(cleanDate);
      const existing = await delegate.findFirst({
        where: { memberId: String(member_id), leaveDate: leaveDateObj },
      });

      if (existing && existing.status !== 'Not Accepted') {
        return NextResponse.json(
          {
            success: false,
            error: `Leave already applied for ${cleanDate} (${existing.status}).`,
          },
          { status: 409 }
        );
      }

      const canonicalBizId = await resolveBusinessId(businessSlug);
      const saved = await delegate.upsert({
        where: {
          memberId_leaveDate: { memberId: String(member_id), leaveDate: leaveDateObj },
        },
        update: {
          memberName: member_name || existing?.memberName || 'Staff Member',
          memberRole: member_role || existing?.memberRole || defaultRole,
          reason: cleanReason,
          status: 'Pending',
          reviewedBy: null,
          updatedAt: new Date(),
        },
        create: {
          businessId: canonicalBizId,
          memberId: String(member_id),
          memberName: member_name || 'Staff Member',
          memberRole: member_role || defaultRole,
          leaveDate: leaveDateObj,
          reason: cleanReason,
          status: 'Pending',
        },
      });

      return NextResponse.json({
        success: true,
        application: serializeLeave(saved, defaultRole),
      });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  async function PATCH(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }
      if (!actor.canApprove) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only Owner or Manager can update leave status.' },
          { status: 403 }
        );
      }

      const body = await req.json();
      const { id, status } = body;

      if (!id || !VALID_DECISIONS.has(String(status))) {
        return NextResponse.json(
          { success: false, error: 'Valid application id and status (Pending, Accepted, Not Accepted) are required.' },
          { status: 400 }
        );
      }

      const updated = await delegate.update({
        where: { id: String(id) },
        data: {
          status: String(status),
          reviewedBy: actor.reviewerName || null,
          updatedAt: new Date(),
        },
      });

      return NextResponse.json({
        success: true,
        application: serializeLeave(updated, defaultRole),
      });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  return { GET, POST, PATCH };
}

export function createDailyWorkReportHandlers(businessSlug: CrmBusinessSlug) {
  async function GET(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      const { searchParams } = new URL(req.url);
      const memberId = (searchParams.get('memberId') || '').trim();
      const dateYmd = (searchParams.get('date') || getIstNowParts().dateYmd).trim().slice(0, 10);

      if (!memberId) {
        return NextResponse.json({ success: false, error: 'memberId is required' }, { status: 400 });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
        return NextResponse.json({ success: false, error: 'Valid YYYY-MM-DD date is required' }, { status: 400 });
      }

      const report = await buildDailyWorkReport({
        businessSlug,
        memberId,
        dateYmd,
      });

      return NextResponse.json({
        success: true,
        ...report,
      });
    } catch (err: any) {
      console.error('Error building daily work report:', err);
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  return { GET };
}
