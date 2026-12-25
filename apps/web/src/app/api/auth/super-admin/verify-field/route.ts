import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@homeseva/db';
import {
  asNonEmptyString,
  asString,
  checkRateLimit,
  getClientIp,
  serverErrorResponse,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

const ALLOWED_FIELDS = new Set(['username', 'password', 'pin4', 'pin8']);

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`sa_verify:${ip}`, 15, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          success: false,
          matched: false,
          locked: true,
          error: `Too many verification attempts. Please retry in ${rl.retryAfterSeconds} second(s).`,
        },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const field = asNonEmptyString(body?.field);
    const rawValue = asString(body?.value);

    if (!ALLOWED_FIELDS.has(field) || typeof body?.value !== 'string') {
      return NextResponse.json({ success: false, matched: false, error: 'Invalid input' }, { status: 400 });
    }

    const cleanVal = field === 'password' ? rawValue : rawValue.trim();
    if (!cleanVal) {
      return NextResponse.json({ success: true, matched: false });
    }

    const adminRecord = await prisma.superAdminCredentials.findFirst({
      where: { id: 'primary' },
    });

    if (!adminRecord) {
      return NextResponse.json({
        success: false,
        matched: false,
        error: 'Database not initialized. Super Admin credentials not found.',
      }, { status: 503 });
    }

    // Check lockout status — return 403 when locked (never mutate global lock on unauthenticated probes)
    if (adminRecord.lockedUntil) {
      const lockExpiry = new Date(adminRecord.lockedUntil).getTime();
      const now = Date.now();
      if (lockExpiry > now) {
        const remainingMinutes = Math.ceil((lockExpiry - now) / (60 * 1000));
        return NextResponse.json({
          success: false,
          matched: false,
          locked: true,
          error: `Account is locked due to consecutive failed attempts. Please retry in ${remainingMinutes} minute(s).`,
        }, { status: 403 });
      }
    }

    let matched = false;
    if (field === 'username') {
      matched = cleanVal.toLowerCase() === adminRecord.username.trim().toLowerCase();
    } else if (field === 'password') {
      matched = await bcrypt.compare(cleanVal, adminRecord.passwordHash).catch(() => false);
    } else if (field === 'pin4') {
      matched = await bcrypt.compare(cleanVal, adminRecord.pin4Hash).catch(() => false);
    } else if (field === 'pin8') {
      matched = await bcrypt.compare(cleanVal, adminRecord.pin8Hash).catch(() => false);
    }

    // Never reset failedAttempts/lockedUntil on a single-factor probe, and never globally lock
    // the primary account from unauthenticated per-field probes (per-IP rate limit handles abuse).
    if (!matched) {
      return NextResponse.json({
        success: true,
        matched: false,
        error: 'Credential does not match.',
      });
    }

    return NextResponse.json({ success: true, matched: true });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'super-admin/verify-field', 'Verification failed. Please try again.');
  }
}
