import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { getIstNowParts } from '@/businesses/adjs/attendanceUtils';

export const dynamic = 'force-dynamic';

const VALID_DECISIONS = new Set(['Pending', 'Accepted', 'Not Accepted']);

async function getAuthorizedActor(): Promise<{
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

  const requestedBiz = await resolveBusinessId('adjs');
  const staffBiz = await resolveBusinessId(staffSession.businessSlug);
  if (staffBiz !== requestedBiz) {
    return { authorized: false, canApprove: false, reviewerName: '' };
  }

  const roleLower = (staffSession.role || '').trim().toLowerCase();
  const canApprove =
    roleLower.includes('own') || roleLower.includes('manag') || roleLower.includes('exec');

  return {
    authorized: true,
    canApprove,
    reviewerName: staffSession.memberName || staffSession.username || staffSession.role,
  };
}

function parseUtcMidnight(dateStr: string): Date {
  return new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
}

function serializeLeave(row: any) {
  return {
    id: String(row.id),
    member_id: row.memberId,
    member_name: row.memberName,
    member_role: row.memberRole || 'Coldcaller',
    leave_date: row.leaveDate.toISOString().slice(0, 10),
    reason: row.reason,
    status: row.status,
    reviewed_by: row.reviewedBy || null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

export async function GET(req: NextRequest) {
  try {
    const actor = await getAuthorizedActor();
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

    const rows = await prisma.printboothLeaveApplication.findMany({
      where: isAll ? {} : { memberId: memberId! },
      orderBy: [{ leaveDate: 'desc' }, { createdAt: 'desc' }],
      take: 150,
    });

    return NextResponse.json({
      success: true,
      todayYmd: getIstNowParts().dateYmd,
      applications: rows.map(serializeLeave),
    });
  } catch (err: any) {
    console.error('Error fetching leave applications:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getAuthorizedActor();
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
    const existing = await prisma.printboothLeaveApplication.findFirst({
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

    const canonicalBizId = await resolveBusinessId('adjs');
    const saved = await prisma.printboothLeaveApplication.upsert({
      where: {
        memberId_leaveDate: {
          memberId: String(member_id),
          leaveDate: leaveDateObj,
        },
      },
      update: {
        memberName: member_name || existing?.memberName || 'Staff Member',
        memberRole: member_role || existing?.memberRole || 'Coldcaller',
        reason: cleanReason,
        status: 'Pending',
        reviewedBy: null,
        updatedAt: new Date(),
      },
      create: {
        businessId: canonicalBizId,
        memberId: String(member_id),
        memberName: member_name || 'Staff Member',
        memberRole: member_role || 'Coldcaller',
        leaveDate: leaveDateObj,
        reason: cleanReason,
        status: 'Pending',
      },
    });

    return NextResponse.json({
      success: true,
      application: serializeLeave(saved),
    });
  } catch (err: any) {
    console.error('Error submitting leave application:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await getAuthorizedActor();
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

    const updated = await prisma.printboothLeaveApplication.update({
      where: { id: String(id) },
      data: {
        status: String(status),
        reviewedBy: actor.reviewerName || null,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json({
      success: true,
      application: serializeLeave(updated),
    });
  } catch (err: any) {
    console.error('Error updating leave application:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
