import { NextRequest, NextResponse } from 'next/server';
import { resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { getIstNowParts } from '@/businesses/adjs/attendanceUtils';
import { buildDailyWorkReport, CrmBusinessSlug } from '@/lib/crmActivityTracker';
import { parseStrictYmdDate, serverErrorResponse } from '@/lib/apiSecurity';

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
  memberId: string;
  reviewerName: string;
  businessId: string;
}> {
  const requestedBiz = await resolveBusinessId(businessSlug);
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) {
    return {
      authorized: true,
      canApprove: true,
      memberId: saSession.sub,
      reviewerName: saSession.username || 'Super Admin',
      businessId: requestedBiz,
    };
  }

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) {
    return { authorized: false, canApprove: false, memberId: '', reviewerName: '', businessId: '' };
  }

  const staffBiz = await resolveBusinessId(staffSession.businessSlug);
  if (!requestedBiz || staffBiz !== requestedBiz) {
    return { authorized: false, canApprove: false, memberId: '', reviewerName: '', businessId: '' };
  }

  const roleLower = (staffSession.role || '').trim().toLowerCase();
  const canApprove =
    roleLower.includes('own') ||
    roleLower.includes('manag') ||
    roleLower.includes('chief exec') ||
    roleLower.includes('executive director') ||
    roleLower === 'executive' ||
    roleLower.includes('partner');

  return {
    authorized: true,
    canApprove,
    memberId: staffSession.memberId || staffSession.sub,
    reviewerName: staffSession.memberName || staffSession.username || staffSession.role,
    businessId: requestedBiz,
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
      const requestedMemberId = (searchParams.get('memberId') || '').trim();
      const rawDate = searchParams.get('date');
      const isHistory = searchParams.get('history') === 'true';
      const isAllSummary = searchParams.get('all') === 'true';
      const istToday = getIstNowParts().dateYmd;

      if (isAllSummary) {
        if (!actor.canApprove) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Only Owner or Manager can view all staff attendance.' },
            { status: 403 }
          );
        }
        const targetDate = rawDate ? parseStrictYmdDate(rawDate) : istToday;
        if (!targetDate) {
          return NextResponse.json({ success: false, error: 'Invalid date (YYYY-MM-DD).' }, { status: 400 });
        }
        const reports = await delegate.findMany({
          where: { reportDate: parseUtcMidnight(targetDate), businessId: actor.businessId },
        });
        return NextResponse.json({
          success: true,
          todayYmd: istToday,
          reports: reports.map(serializeDailyReport),
        });
      }

      const memberId = actor.canApprove ? requestedMemberId : actor.memberId;
      if (!memberId) {
        return NextResponse.json({ success: false, error: 'memberId is required' }, { status: 400 });
      }
      if (!actor.canApprove && requestedMemberId && requestedMemberId !== actor.memberId) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cannot access another staff member attendance.' },
          { status: 403 }
        );
      }

      if (isHistory) {
        const reports = await delegate.findMany({
          where: { memberId, businessId: actor.businessId },
          orderBy: { reportDate: 'desc' },
          take: 65,
        });
        return NextResponse.json({
          success: true,
          todayYmd: istToday,
          reports: reports.map(serializeDailyReport),
        });
      }

      const cleanDate = rawDate ? parseStrictYmdDate(rawDate) : null;
      if (!cleanDate) {
        return NextResponse.json({ success: false, error: 'Valid date (YYYY-MM-DD) is required' }, { status: 400 });
      }

      const report = await delegate.findFirst({
        where: { memberId, businessId: actor.businessId, reportDate: parseUtcMidnight(cleanDate) },
      });

      return NextResponse.json({
        success: true,
        todayYmd: istToday,
        report: report ? serializeDailyReport(report) : null,
      });
    } catch (err: unknown) {
      return serverErrorResponse(err, `${businessSlug}/daily-report GET`, 'Failed to load attendance report.');
    }
  }

  async function POST(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      const body = await req.json().catch(() => ({}));
      const action = typeof body?.action === 'string' ? body.action.trim() : '';
      const requestedMemberId = typeof body?.member_id === 'string' ? body.member_id.trim() : '';
      const memberName = typeof body?.member_name === 'string' ? body.member_name.trim() : '';
      const rawReportDate = body?.report_date;
      const punchIn = typeof body?.punch_in === 'string' ? body.punch_in.trim() : null;
      const punchOut = typeof body?.punch_out === 'string' ? body.punch_out.trim() : null;

      if (action === 'punch_in' || action === 'punch_out') {
        // Bind self-punches strictly to session memberId for non-approvers (B40)
        const targetMemberId = actor.canApprove && requestedMemberId ? requestedMemberId : actor.memberId;
        if (!targetMemberId) {
          return NextResponse.json({ success: false, error: 'member_id is required' }, { status: 400 });
        }
        const ist = getIstNowParts();
        const reportDateObj = parseUtcMidnight(ist.dateYmd);

        if (action === 'punch_in') {
          // Atomic punch-in guard: only set punchIn if null (B69)
          const existing = await delegate.findFirst({
            where: { memberId: targetMemberId, reportDate: reportDateObj },
          });
          if (existing) {
            if (existing.businessId !== actor.businessId) {
              return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
            }
            if (existing.punchIn) {
              return NextResponse.json({
                success: true,
                alreadyPunchedIn: true,
                todayYmd: ist.dateYmd,
                report: serializeDailyReport(existing),
              });
            }
            const upd = await delegate.updateMany({
              where: { id: existing.id, punchIn: null },
              data: {
                memberName: memberName || existing.memberName || actor.reviewerName || 'Staff Member',
                punchIn: ist.timeDisplay,
                businessId: actor.businessId,
                updatedAt: new Date(),
              },
            });
            const fresh = await delegate.findUnique({ where: { id: existing.id } });
            return NextResponse.json({
              success: true,
              alreadyPunchedIn: upd.count === 0,
              todayYmd: ist.dateYmd,
              report: serializeDailyReport(fresh),
            });
          }
          try {
            const created = await delegate.create({
              data: {
                businessId: actor.businessId,
                memberId: targetMemberId,
                memberName: memberName || actor.reviewerName || 'Staff Member',
                reportDate: reportDateObj,
                punchIn: ist.timeDisplay,
              },
            });
            return NextResponse.json({
              success: true,
              todayYmd: ist.dateYmd,
              report: serializeDailyReport(created),
            });
          } catch (createErr: any) {
            if (createErr?.code === 'P2002') {
              const concurrent = await delegate.findFirst({
                where: { memberId: targetMemberId, reportDate: reportDateObj },
              });
              if (concurrent) {
                return NextResponse.json({
                  success: true,
                  alreadyPunchedIn: true,
                  todayYmd: ist.dateYmd,
                  report: serializeDailyReport(concurrent),
                });
              }
            }
            throw createErr;
          }
        }

        // action === 'punch_out' (atomic immutability guard — B69)
        const existing = await delegate.findFirst({
          where: { memberId: targetMemberId, reportDate: reportDateObj },
        });
        if (!existing?.punchIn) {
          return NextResponse.json(
            { success: false, error: 'Please Punch In first before punching out today.' },
            { status: 400 }
          );
        }
        if (existing.businessId !== actor.businessId) {
          return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
        }
        if (existing.punchOut) {
          return NextResponse.json({
            success: true,
            alreadyPunchedOut: true,
            todayYmd: ist.dateYmd,
            report: serializeDailyReport(existing),
          });
        }
        await delegate.updateMany({
          where: { id: existing.id, punchOut: null },
          data: {
            memberName: memberName || existing.memberName,
            punchOut: ist.timeDisplay,
            updatedAt: new Date(),
          },
        });
        const saved = await delegate.findUnique({ where: { id: existing.id } });
        return NextResponse.json({
          success: true,
          todayYmd: ist.dateYmd,
          report: serializeDailyReport(saved),
        });
      }

      // Manual upsert requires Owner/Manager approval privileges (B40)
      if (!actor.canApprove) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only Owner or Manager can manually override attendance.' },
          { status: 403 }
        );
      }

      const cleanDate = parseStrictYmdDate(rawReportDate);
      if (!requestedMemberId || !cleanDate) {
        return NextResponse.json(
          { success: false, error: 'member_id and valid report_date (YYYY-MM-DD) are required' },
          { status: 400 }
        );
      }

      const reportDateObj = parseUtcMidnight(cleanDate);
      const existingManual = await delegate.findFirst({
        where: { memberId: requestedMemberId, reportDate: reportDateObj },
        select: { id: true, businessId: true },
      });
      if (existingManual && existingManual.businessId !== actor.businessId) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
      const saved = await delegate.upsert({
        where: { memberId_reportDate: { memberId: requestedMemberId, reportDate: reportDateObj } },
        update: {
          businessId: actor.businessId,
          memberName: memberName || 'Staff Member',
          punchIn: punchIn || null,
          punchOut: punchOut || null,
          updatedAt: new Date(),
        },
        create: {
          businessId: actor.businessId,
          memberId: requestedMemberId,
          memberName: memberName || 'Staff Member',
          reportDate: reportDateObj,
          punchIn: punchIn || null,
          punchOut: punchOut || null,
        },
      });

      return NextResponse.json({
        success: true,
        todayYmd: getIstNowParts().dateYmd,
        report: serializeDailyReport(saved),
      });
    } catch (err: unknown) {
      return serverErrorResponse(err, `${businessSlug}/daily-report POST`, 'Failed to save attendance report.');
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
      const requestedMemberId = (searchParams.get('memberId') || '').trim();
      const isAll = searchParams.get('all') === 'true';

      if (isAll && !actor.canApprove) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only Owner or Manager can list all leave applications.' },
          { status: 403 }
        );
      }

      if (!isAll) {
        if (!actor.canApprove && requestedMemberId && requestedMemberId !== actor.memberId) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cannot view another staff member leave applications.' },
            { status: 403 }
          );
        }
        const targetId = actor.canApprove ? requestedMemberId : actor.memberId;
        if (!targetId) {
          return NextResponse.json({ success: false, error: 'memberId or all=true is required' }, { status: 400 });
        }
        const rows = await delegate.findMany({
          where: { businessId: actor.businessId, memberId: targetId },
          orderBy: [{ leaveDate: 'desc' }, { createdAt: 'desc' }],
          take: 150,
        });
        return NextResponse.json({
          success: true,
          todayYmd: getIstNowParts().dateYmd,
          applications: rows.map((r: any) => serializeLeave(r, defaultRole)),
        });
      }

      const rows = await delegate.findMany({
        where: { businessId: actor.businessId },
        orderBy: [{ leaveDate: 'desc' }, { createdAt: 'desc' }],
        take: 150,
      });

      return NextResponse.json({
        success: true,
        todayYmd: getIstNowParts().dateYmd,
        applications: rows.map((r: any) => serializeLeave(r, defaultRole)),
      });
    } catch (err: unknown) {
      return serverErrorResponse(err, `${businessSlug}/leave GET`, 'Failed to load leave applications.');
    }
  }

  async function POST(req: NextRequest) {
    try {
      const actor = await getTenantActor(businessSlug);
      if (!actor.authorized) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      const body = await req.json().catch(() => ({}));
      const requestedMemberId = typeof body?.member_id === 'string' ? body.member_id.trim() : '';
      const targetMemberId = actor.canApprove && requestedMemberId ? requestedMemberId : actor.memberId;
      const memberName = typeof body?.member_name === 'string' ? body.member_name.trim() : actor.reviewerName;
      const memberRole = typeof body?.member_role === 'string' ? body.member_role.trim() : defaultRole;
      const cleanDate = parseStrictYmdDate(body?.leave_date);
      const cleanReason = typeof body?.reason === 'string' ? body.reason.trim() : '';

      if (!targetMemberId || !cleanDate || !cleanReason) {
        return NextResponse.json(
          { success: false, error: 'member_id, valid leave_date (YYYY-MM-DD), and reason are required' },
          { status: 400 }
        );
      }

      const leaveDateObj = parseUtcMidnight(cleanDate);
      const existing = await delegate.findFirst({
        where: { memberId: targetMemberId, leaveDate: leaveDateObj },
      });

      if (existing) {
        if (existing.businessId !== actor.businessId) {
          return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
        }
        // Conditional atomic update preventing resetting Accepted/Pending back to Pending (B69)
        const updated = await delegate.updateMany({
          where: { id: existing.id, businessId: actor.businessId, status: 'Not Accepted' },
          data: {
            memberName: memberName || existing.memberName || 'Staff Member',
            memberRole: memberRole || existing.memberRole || defaultRole,
            reason: cleanReason,
            status: 'Pending',
            reviewedBy: null,
            updatedAt: new Date(),
          },
        });
        if (updated.count === 0) {
          return NextResponse.json(
            {
              success: false,
              error: `Leave already applied for ${cleanDate} (${existing.status}).`,
            },
            { status: 409 }
          );
        }
        const fresh = await delegate.findUnique({ where: { id: existing.id } });
        return NextResponse.json({
          success: true,
          application: serializeLeave(fresh, defaultRole),
        });
      }

      try {
        const created = await delegate.create({
          data: {
            businessId: actor.businessId,
            memberId: targetMemberId,
            memberName: memberName || 'Staff Member',
            memberRole: memberRole || defaultRole,
            leaveDate: leaveDateObj,
            reason: cleanReason,
            status: 'Pending',
          },
        });
        return NextResponse.json({
          success: true,
          application: serializeLeave(created, defaultRole),
        });
      } catch (createErr: any) {
        if (createErr?.code === 'P2002') {
          return NextResponse.json(
            { success: false, error: `Leave already applied for ${cleanDate}.` },
            { status: 409 }
          );
        }
        throw createErr;
      }
    } catch (err: unknown) {
      return serverErrorResponse(err, `${businessSlug}/leave POST`, 'Failed to submit leave application.');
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

      const body = await req.json().catch(() => ({}));
      const id = typeof body?.id === 'string' ? body.id.trim() : '';
      const status = typeof body?.status === 'string' ? body.status.trim() : '';

      if (!id || !VALID_DECISIONS.has(status)) {
        return NextResponse.json(
          { success: false, error: 'Valid application id and status (Pending, Accepted, Not Accepted) are required.' },
          { status: 400 }
        );
      }

      // Strictly scope PATCH by businessId (B41)
      const res = await delegate.updateMany({
        where: { id, businessId: actor.businessId },
        data: {
          status,
          reviewedBy: actor.reviewerName || null,
          updatedAt: new Date(),
        },
      });
      if (res.count === 0) {
        return NextResponse.json({ success: false, error: 'Leave application not found.' }, { status: 404 });
      }

      const updated = await delegate.findUnique({ where: { id } });
      return NextResponse.json({
        success: true,
        application: serializeLeave(updated, defaultRole),
      });
    } catch (err: unknown) {
      return serverErrorResponse(err, `${businessSlug}/leave PATCH`, 'Failed to update leave application.');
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
      const requestedMemberId = (searchParams.get('memberId') || '').trim();
      const memberId = actor.canApprove ? requestedMemberId : actor.memberId;
      const rawDate = searchParams.get('date');
      const dateYmd = rawDate ? parseStrictYmdDate(rawDate) : getIstNowParts().dateYmd;

      if (!memberId) {
        return NextResponse.json({ success: false, error: 'memberId is required' }, { status: 400 });
      }
      if (!actor.canApprove && requestedMemberId && requestedMemberId !== actor.memberId) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cannot view another caller daily work report.' },
          { status: 403 }
        );
      }
      if (!dateYmd) {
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
    } catch (err: unknown) {
      return serverErrorResponse(err, `${businessSlug}/daily-work-report GET`, 'Failed to build daily work report.');
    }
  }

  return { GET };
}
