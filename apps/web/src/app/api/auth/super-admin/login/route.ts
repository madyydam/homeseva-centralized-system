import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { prisma } from '@homeseva/db';
import { signSession, SUPER_ADMIN_COOKIE, ONE_MONTH_SESSION_SECONDS } from '../../../../../lib/authSession';
import {
  asNonEmptyString,
  asString,
  checkRateLimit,
  getClientIp,
  isHttpsRequest,
  resetRateLimit,
  serverErrorResponse,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const body = await req.json().catch(() => ({}));
    const u = asNonEmptyString(body?.username);
    const p = asString(body?.password);
    const p4 = asNonEmptyString(body?.pin4);
    const p8 = asNonEmptyString(body?.pin8);

    const rlKey = `sa_login:${ip}`;
    const rl = checkRateLimit(rlKey, 5, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: `Too many login attempts from this IP. Please retry in ${rl.retryAfterSeconds} second(s).` },
        { status: 429 }
      );
    }

    if (!u || !p || !p4 || !p8) {
      return NextResponse.json(
        { success: false, error: 'All 4 verification credentials (Username, Password, 4-digit PIN, 8-digit PIN) are required.' },
        { status: 400 }
      );
    }

    const adminRecord = await prisma.superAdminCredentials.findFirst({
      where: { id: 'primary' },
    });

    if (!adminRecord) {
      console.error('super_admin_credentials record not found in PostgreSQL');
      return NextResponse.json(
        { success: false, error: 'Super Admin credentials not initialized in database. Please run seed script first.' },
        { status: 503 }
      );
    }

    const expectedUsername = adminRecord.username;
    const isUserMatch = u.toLowerCase() === expectedUsername.toLowerCase();
    const isPassMatch = await bcrypt.compare(p, adminRecord.passwordHash).catch(() => false);
    const isPin4Match = await bcrypt.compare(p4, adminRecord.pin4Hash).catch(() => false);
    const isPin8Match = await bcrypt.compare(p8, adminRecord.pin8Hash).catch(() => false);

    if (!isUserMatch || !isPassMatch || !isPin4Match || !isPin8Match) {
      // Atomic failedAttempts increment without globally DoS-locking the primary Super Admin account
      // (per-IP rate limit blocks brute-force while keeping legitimate admin logins usable).
      await prisma.superAdminCredentials.updateMany({
        where: { id: 'primary' },
        data: { failedAttempts: { increment: 1 } },
      }).catch(() => {});

      return NextResponse.json(
        { success: false, error: 'Authentication failed. One or more factors did not match.' },
        { status: 401 }
      );
    }

    // Success! Reset failed attempts and IP limiter
    resetRateLimit(rlKey);
    await prisma.superAdminCredentials.update({
      where: { id: 'primary' },
      data: { failedAttempts: 0, lockedUntil: null },
    });

    // Sign session token and set HTTP-only cookie (30-day lifetime)
    const token = await signSession({
      sub: expectedUsername,
      role: 'SUPER_ADMIN',
      isSuperAdmin: true,
      tv: adminRecord.tokenVersion ?? 0,
    }, ONE_MONTH_SESSION_SECONDS);

    const isHttps = isHttpsRequest(req);
    const cookieOptions = {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax' as const,
      path: '/',
      maxAge: ONE_MONTH_SESSION_SECONDS,
    };

    cookies().set(SUPER_ADMIN_COOKIE, token, cookieOptions);

    const res = NextResponse.json({
      success: true,
      message: 'Master authentication successful. Session active.',
    });
    res.cookies.set(SUPER_ADMIN_COOKIE, token, cookieOptions);
    return res;
  } catch (err: unknown) {
    return serverErrorResponse(err, 'super-admin/login', 'Authentication failed due to a server error.');
  }
}
