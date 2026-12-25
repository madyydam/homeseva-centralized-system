import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { hashCredential, verifyCredential } from '@/lib/crypto';
import {
  asString,
  computeLockoutUpdate,
  getClientIp,
  serverErrorResponse,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const staffSession = await getCurrentStaffSession();
    if (!staffSession) {
      const saSession = await getCurrentSuperAdminSession();
      if (saSession?.isSuperAdmin) {
        return NextResponse.json(
          {
            success: false,
            error: 'Signed in as Super Admin. Use Super Admin Credentials to change the master password.',
          },
          { status: 403 }
        );
      }
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Please sign in first.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const currentPassword = asString(body?.currentPassword);
    const newPassword = asString(body?.newPassword);
    const confirmPassword = asString(body?.confirmPassword);

    if (!currentPassword || !newPassword.trim() || !confirmPassword) {
      return NextResponse.json(
        { success: false, error: 'Current password, new password, and confirm password are required.' },
        { status: 400 }
      );
    }

    if (newPassword.length < 8) {
      return NextResponse.json(
        { success: false, error: 'New password must be at least 8 characters long.' },
        { status: 400 }
      );
    }

    if (newPassword !== confirmPassword) {
      return NextResponse.json(
        { success: false, error: 'New password and confirm password do not match.' },
        { status: 400 }
      );
    }

    if (currentPassword === newPassword) {
      return NextResponse.json(
        { success: false, error: 'New password must be different from your current password.' },
        { status: 400 }
      );
    }

    const memberId = staffSession.memberId || staffSession.sub;
    const member = await prisma.roleMember.findUnique({
      where: { id: memberId },
    });

    if (!member || !member.isActive) {
      return NextResponse.json(
        { success: false, error: 'Member account not found or deactivated.' },
        { status: 404 }
      );
    }

    if (member.lockedUntil && new Date(member.lockedUntil).getTime() > Date.now()) {
      const remainingSeconds = Math.max(1, Math.ceil((new Date(member.lockedUntil).getTime() - Date.now()) / 1000));
      return NextResponse.json(
        {
          success: false,
          error: `Too many wrong password attempts. Please retry in ${remainingSeconds} second(s).`,
        },
        { status: 403 }
      );
    }

    const verify = await verifyCredential(currentPassword, member.password);
    if (!verify.isValid) {
      await prisma.$transaction(async (tx) => {
        const fresh = await tx.roleMember.findUnique({
          where: { id: member.id },
          select: { failedAttempts: true, lockedUntil: true },
        });
        const lockState = computeLockoutUpdate(fresh?.failedAttempts, fresh?.lockedUntil);
        if (lockState.expiredPriorLock) {
          await tx.roleMember.update({
            where: { id: member.id },
            data: { failedAttempts: 1, lockedUntil: null },
          });
        } else {
          const inc = await tx.roleMember.update({
            where: { id: member.id },
            data: { failedAttempts: { increment: 1 } },
            select: { failedAttempts: true },
          });
          if (inc.failedAttempts >= 5) {
            await tx.roleMember.update({
              where: { id: member.id },
              data: { lockedUntil: new Date(Date.now() + 60 * 1000) },
            });
          }
        }
      });

      return NextResponse.json(
        { success: false, error: 'Current (old) password is incorrect.' },
        { status: 401 }
      );
    }

    const newHash = await hashCredential(newPassword);
    // Increment tokenVersion to invalidate existing sessions after password change (B24)
    await prisma.roleMember.update({
      where: { id: member.id },
      data: {
        password: newHash,
        failedAttempts: 0,
        lockedUntil: null,
        tokenVersion: { increment: 1 },
      },
    });

    try {
      await prisma.auditLog.create({
        data: {
          actorType: 'STAFF',
          actorIdentifier: member.email,
          businessSlug: staffSession.businessSlug || 'horeca-essentials',
          action: 'member.password_reset',
          entityType: 'role_member',
          entityId: member.id,
          ipAddress: getClientIp(req),
          userAgent: req.headers.get('user-agent') || 'Browser',
        },
      });
    } catch {}

    return NextResponse.json({
      success: true,
      message: 'Password changed successfully. Existing sessions have been revoked; please sign in with your new password.',
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'role/reset-password', 'Failed to update password.');
  }
}
