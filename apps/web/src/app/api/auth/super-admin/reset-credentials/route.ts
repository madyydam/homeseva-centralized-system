import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@homeseva/db';
import {
  asNonEmptyString,
  asString,
  checkRateLimit,
  getClientIp,
  resetRateLimit,
  serverErrorResponse,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rlKey = `sa_reset:${ip}`;
    const rl = checkRateLimit(rlKey, 5, 10 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many credential reset attempts. Please retry in ${rl.retryAfterSeconds} second(s).`,
        },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const u = asNonEmptyString(body?.username);
    const currPass = asString(body?.currentPassword);
    const currP4 = asNonEmptyString(body?.currentPin4);
    const currP8 = asNonEmptyString(body?.currentPin8);
    const newPass = asString(body?.newPassword);
    const newP4 = asNonEmptyString(body?.newPin4);
    const newP8 = asNonEmptyString(body?.newPin8);

    if (!u || !currPass || !currP4 || !currP8) {
      return NextResponse.json(
        {
          success: false,
          error: 'All current master credentials (Username, Current Password, 4-digit PIN, and 8-digit Master Key) are required to verify authorization.',
        },
        { status: 400 }
      );
    }

    if (!newPass.trim() || !newP4 || !newP8) {
      return NextResponse.json(
        {
          success: false,
          error: 'Please provide all new credentials (New Password, New 4-digit PIN, and New 8-digit Master Key).',
        },
        { status: 400 }
      );
    }

    if (newPass.length < 12) {
      return NextResponse.json(
        { success: false, error: 'New password must be at least 12 characters long.' },
        { status: 400 }
      );
    }

    if (!/^\d{4}$/.test(newP4)) {
      return NextResponse.json(
        { success: false, error: 'New security PIN must be exactly 4 digits (numeric only).' },
        { status: 400 }
      );
    }

    if (!/^\d{8}$/.test(newP8)) {
      return NextResponse.json(
        { success: false, error: 'New master recovery key must be exactly 8 digits (numeric only).' },
        { status: 400 }
      );
    }

    const adminRecord = await prisma.superAdminCredentials.findFirst({
      where: { id: 'primary' },
    });

    if (!adminRecord) {
      return NextResponse.json(
        { success: false, error: 'Super Admin credentials record not initialized in database.' },
        { status: 503 }
      );
    }

    const isUserMatch = u.toLowerCase() === adminRecord.username.toLowerCase();
    const isPassMatch = await bcrypt.compare(currPass, adminRecord.passwordHash).catch(() => false);
    const isPin4Match = await bcrypt.compare(currP4, adminRecord.pin4Hash).catch(() => false);
    const isPin8Match = await bcrypt.compare(currP8, adminRecord.pin8Hash).catch(() => false);

    if (!isUserMatch || !isPassMatch || !isPin4Match || !isPin8Match) {
      await prisma.superAdminCredentials.updateMany({
        where: { id: 'primary' },
        data: { failedAttempts: { increment: 1 } },
      }).catch(() => {});

      return NextResponse.json(
        {
          success: false,
          error: 'Current credentials verification failed. One or more current security factors did not match.',
        },
        { status: 401 }
      );
    }

    const [newPasswordHash, newPin4Hash, newPin8Hash] = await Promise.all([
      bcrypt.hash(newPass, 10),
      bcrypt.hash(newP4, 10),
      bcrypt.hash(newP8, 10),
    ]);

    // Increment tokenVersion to immediately revoke all previously issued Super Admin sessions (B24)
    await prisma.superAdminCredentials.update({
      where: { id: 'primary' },
      data: {
        passwordHash: newPasswordHash,
        pin4Hash: newPin4Hash,
        pin8Hash: newPin8Hash,
        failedAttempts: 0,
        lockedUntil: null,
        tokenVersion: { increment: 1 },
        updatedAt: new Date(),
      },
    });
    resetRateLimit(rlKey);

    try {
      await prisma.auditLog.create({
        data: {
          actorType: 'SUPER_ADMIN',
          actorIdentifier: adminRecord.username,
          action: 'superadmin.reset_credentials',
          entityType: 'super_admin_credentials',
          entityId: adminRecord.id,
          ipAddress: ip,
          userAgent: req.headers.get('user-agent') || 'Browser',
        },
      });
    } catch {}

    return NextResponse.json({
      success: true,
      message: 'Master credentials updated successfully. All existing sessions have been invalidated; please sign in with your new credentials.',
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'super-admin/reset-credentials', 'Failed to reset credentials.');
  }
}
