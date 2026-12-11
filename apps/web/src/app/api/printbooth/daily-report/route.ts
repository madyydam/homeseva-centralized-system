import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { getIstNowParts } from '@/businesses/adjs/attendanceUtils';

export const dynamic = 'force-dynamic';

async function isAuthorized(): Promise<boolean> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return true;

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) return false;

  const [targetBiz, staffBiz] = await Promise.all([
    resolveBusinessId('adjs'),
    resolveBusinessId(staffSession.businessSlug),
  ]);
  return Boolean(targetBiz && staffBiz === targetBiz);
}

function parseUtcMidnight(dateStr: string): Date {
  const clean = dateStr.slice(0, 10);
  return new Date(`${clean}T00:00:00.000Z`);
}

function serializeReport(r: any) {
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

export async function GET(req: NextRequest) {
  try {
    const authorized = await isAuthorized();
    if (!authorized) {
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
      const reports = await prisma.printboothDailyReport.findMany({
        where: { reportDate: parseUtcMidnight(targetDate) },
      });
      return NextResponse.json({
        success: true,
        todayYmd: istToday,
        reports: reports.map(serializeReport),
      });
    }

    if (!memberId) {
      return NextResponse.json({ success: false, error: 'memberId is required' }, { status: 400 });
    }

    if (isHistory) {
      const reports = await prisma.printboothDailyReport.findMany({
        where: { memberId },
        orderBy: { reportDate: 'desc' },
        take: 65,
      });

      return NextResponse.json({
        success: true,
        todayYmd: istToday,
        reports: reports.map(serializeReport),
      });
    }

    if (!date) {
      return NextResponse.json({ success: false, error: 'date is required' }, { status: 400 });
    }

    const report = await prisma.printboothDailyReport.findFirst({
      where: {
        memberId,
        reportDate: parseUtcMidnight(date),
      },
    });

    if (!report) {
      return NextResponse.json({ success: true, todayYmd: istToday, report: null });
    }

    return NextResponse.json({
      success: true,
      todayYmd: istToday,
      report: serializeReport(report),
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authorized = await isAuthorized();
    if (!authorized) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const {
      action,
      member_id,
      member_name,
      report_date,
      punch_in,
      punch_out,
      calls_made,
      machines_sold,
      notes,
    } = body;

    // Server-authoritative IST Punch In / Punch Out actions
    if (action === 'punch_in' || action === 'punch_out') {
      if (!member_id) {
        return NextResponse.json({ success: false, error: 'member_id is required' }, { status: 400 });
      }
      const ist = getIstNowParts();
      const reportDateObj = parseUtcMidnight(ist.dateYmd);
      const existing = await prisma.printboothDailyReport.findFirst({
        where: { memberId: member_id, reportDate: reportDateObj },
      });

      if (action === 'punch_in') {
        if (existing?.punchIn) {
          return NextResponse.json({
            success: true,
            alreadyPunchedIn: true,
            todayYmd: ist.dateYmd,
            report: serializeReport(existing),
          });
        }
        const saved = await prisma.printboothDailyReport.upsert({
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
        return NextResponse.json({ success: true, todayYmd: ist.dateYmd, report: serializeReport(saved) });
      }

      // action === 'punch_out'
      if (!existing?.punchIn) {
        return NextResponse.json(
          { success: false, error: 'Please Punch In first before punching out today.' },
          { status: 400 }
        );
      }
      const saved = await prisma.printboothDailyReport.update({
        where: { id: existing.id },
        data: {
          memberName: member_name || existing.memberName,
          punchOut: ist.timeDisplay,
          updatedAt: new Date(),
        },
      });
      return NextResponse.json({ success: true, todayYmd: ist.dateYmd, report: serializeReport(saved) });
    }

    if (!member_id || !report_date) {
      return NextResponse.json(
        {
          success: false,
          error: 'member_id and report_date are required',
        },
        { status: 400 }
      );
    }

    const reportDateObj = parseUtcMidnight(report_date);

    const report = await prisma.printboothDailyReport.upsert({
      where: {
        memberId_reportDate: {
          memberId: member_id,
          reportDate: reportDateObj,
        },
      },
      update: {
        memberName: member_name || 'Staff Member',
        punchIn: punch_in || null,
        punchOut: punch_out || null,
        callsMade: Number(calls_made) || 0,
        machinesSold: Number(machines_sold) || 0,
        notes: notes || '',
        updatedAt: new Date(),
      },
      create: {
        memberId: member_id,
        memberName: member_name || 'Staff Member',
        reportDate: reportDateObj,
        punchIn: punch_in || null,
        punchOut: punch_out || null,
        callsMade: Number(calls_made) || 0,
        machinesSold: Number(machines_sold) || 0,
        notes: notes || '',
      },
    });

    return NextResponse.json({
      success: true,
      todayYmd: getIstNowParts().dateYmd,
      report: serializeReport(report),
    });
  } catch (err: any) {
    console.error('Error in printbooth daily report POST:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
