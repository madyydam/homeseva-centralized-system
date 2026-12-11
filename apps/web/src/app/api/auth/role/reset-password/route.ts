import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@homeseva/db';
import { getCurrentStaffSession, getCurrentSuperAdminSession } from '@/lib/authSession';
import { hashCredential, verifyCredential } from '@/lib/crypto';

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
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword.trim() : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword.trim() : '';
    const confirmPassword = typeof body?.confirmPassword === 'string' ? body.confirmPassword.trim() : '';

    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { success: false, error: 'Current (old) password and new password are required.' },
        { status: 400 }
      );
    }

    if (newPassword.length < 6) {
      return NextResponse.json(
        { success: false, error: 'New password must be at least 6 characters long.' },
        { status: 400 }
      );
    }

    if (confirmPassword && newPassword !== confirmPassword) {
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

    // Check account lockout
    if (member.lockedUntil) {
      const lockExpiry = new Date(member.lockedUntil).getTime();
      const now = Date.now();
      if (lockExpiry > now) {
        const remainingSeconds = Math.max(1, Math.ceil((lockExpiry - now) / 1000));
        return NextResponse.json(
          {
            success: false,
            error: `Too many wrong password attempts. Please retry in ${remainingSeconds} second(s).`,
          },
          { status: 403 }
        );
      }
    }

    const verify = await verifyCredential(currentPassword, member.password);
    if (!verify.isValid) {
      const newAttempts = (member.failedAttempts || 0) + 1;
      const updatePayload: Record<string, any> = { failedAttempts: newAttempts };
      if (newAttempts >= 5) {
        updatePayload.lockedUntil = new Date(Date.now() + 60 * 1000);
      }
      await prisma.roleMember.update({
        where: { id: member.id },
        data: updatePayload,
      });

      return NextResponse.json(
        { success: false, error: 'Current (old) password is incorrect.' },
        { status: 401 }
      );
    }

    const newHash = await hashCredential(newPassword);
    await prisma.roleMember.update({
      where: { id: member.id },
      data: {
        password: newHash,
        failedAttempts: 0,
        lockedUntil: null,
      },
    });

    // Audit log (best effort)
    try {
      await prisma.auditLog.create({
        data: {
          actorType: 'STAFF',
          actorIdentifier: member.email,
          businessSlug: staffSession.businessSlug || 'horeca-essentials',
          action: 'member.password_reset',
          entityType: 'role_member',
          entityId: member.id,
          ipAddress: req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || '127.0.0.1',
          userAgent: req.headers.get('user-agent') || 'Browser',
        },
      });
    } catch {}

    return NextResponse.json({
      success: true,
      message: 'Password changed successfully. Use your new password on next sign-in.',
    });
  } catch (err: any) {
    console.error('Role member reset-password error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update password.' },
      { status: 500 }
    );
  }
}
