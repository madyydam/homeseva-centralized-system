import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@homeseva/db';
import { signSession, USER_SESSION_COOKIE, ONE_MONTH_SESSION_SECONDS } from '@/lib/authSession';
import { verifyCredential, hashCredential } from '@/lib/crypto';
import {
  asNonEmptyString,
  asString,
  checkRateLimit,
  computeLockoutUpdate,
  getClientIp,
  isHttpsRequest,
  resetRateLimit,
  serverErrorResponse,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

async function recordMemberFailure(memberId: string) {
  await prisma.$transaction(async (tx) => {
    const fresh = await tx.roleMember.findUnique({
      where: { id: memberId },
      select: { failedAttempts: true, lockedUntil: true },
    });
    const lockState = computeLockoutUpdate(fresh?.failedAttempts, fresh?.lockedUntil);
    if (lockState.expiredPriorLock) {
      await tx.roleMember.update({
        where: { id: memberId },
        data: { failedAttempts: 1, lockedUntil: null },
      });
    } else {
      const inc = await tx.roleMember.update({
        where: { id: memberId },
        data: { failedAttempts: { increment: 1 } },
        select: { failedAttempts: true },
      });
      if (inc.failedAttempts >= 5) {
        await tx.roleMember.update({
          where: { id: memberId },
          data: { lockedUntil: new Date(Date.now() + 60 * 1000) },
        });
      }
    }
  });
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`member_login:${ip}`, 15, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: `Too many login attempts. Please retry in ${rl.retryAfterSeconds} second(s).` },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawSlug = asNonEmptyString(body?.businessSlug).toLowerCase();
    const slug = (rawSlug === 'crockery-rental' || rawSlug === 'essentials-sales')
      ? 'horeca-essentials'
      : ((rawSlug === 'printbooth' || rawSlug === '7')
        ? 'adjs'
        : ((rawSlug === 'gentle' || rawSlug === '3') ? 'gentle-hair-wigs' : rawSlug));
    const rId = asNonEmptyString(body?.roleId);
    const em = asNonEmptyString(body?.email).toLowerCase();
    const pw = asString(body?.password);
    const p = asNonEmptyString(body?.pin);

    if (!slug) {
      return NextResponse.json({ success: false, error: 'Business workspace identifier is required.' }, { status: 400 });
    }
    if (!rId) {
      return NextResponse.json({ success: false, error: 'Please select your role.' }, { status: 400 });
    }
    if (!em) {
      return NextResponse.json({ success: false, error: 'Please enter your registered email address.' }, { status: 400 });
    }
    if (!pw) {
      return NextResponse.json({ success: false, error: 'Please enter your password.' }, { status: 400 });
    }

    // 1. Resolve business
    const business = await prisma.business.findFirst({
      where: { slug, isActive: true },
      select: { id: true, slug: true, name: true, isActive: true },
    });

    if (!business || !business.isActive) {
      return NextResponse.json({ success: false, error: 'Invalid credentials.' }, { status: 401 });
    }

    // 2. Query member strictly by businessId, roleId, and email (uniform 401 to prevent enumeration — B29)
    const targetMember = await prisma.roleMember.findFirst({
      where: {
        businessId: business.id,
        roleId: rId,
        email: em,
        isActive: true,
      },
    });

    if (!targetMember) {
      return NextResponse.json({ success: false, error: 'Invalid credentials.' }, { status: 401 });
    }

    // 3. Check lockout status
    if (targetMember.lockedUntil && new Date(targetMember.lockedUntil).getTime() > Date.now()) {
      const remainingSeconds = Math.max(1, Math.ceil((new Date(targetMember.lockedUntil).getTime() - Date.now()) / 1000));
      const timeMsg = remainingSeconds >= 60
        ? `${Math.ceil(remainingSeconds / 60)} minute(s)`
        : `${remainingSeconds} second(s)`;
      return NextResponse.json({
        success: false,
        error: `Account locked after 5 failed attempts. Please retry in ${timeMsg}.`,
      }, { status: 403 });
    }

    // 4. Verify password first (uniform failure message — never leak which factor failed — B29)
    const passCheck = await verifyCredential(pw, targetMember.password);
    const isPinRequired = !!(targetMember.pin && targetMember.pin.trim());
    const pinCheck = isPinRequired && p
      ? await verifyCredential(p, targetMember.pin)
      : { isValid: !isPinRequired, needsRehash: false };

    if (!passCheck.isValid || !pinCheck.isValid) {
      await recordMemberFailure(targetMember.id);
      return NextResponse.json({ success: false, error: 'Invalid credentials.' }, { status: 401 });
    }

    // Success! Reset failed attempts and auto-upgrade legacy plaintext hashes
    resetRateLimit(`member_login:${ip}`);
    const resetPayload: Record<string, any> = { failedAttempts: 0, lockedUntil: null };
    if (passCheck.needsRehash) {
      resetPayload.password = await hashCredential(pw);
    }
    if (isPinRequired && p && pinCheck.needsRehash) {
      resetPayload.pin = await hashCredential(p);
    }
    await prisma.roleMember.update({
      where: { id: targetMember.id },
      data: resetPayload,
    });

    const LIFETIME_SECONDS = ONE_MONTH_SESSION_SECONDS;
    const token = await signSession({
      sub: targetMember.id,
      role: targetMember.roleId,
      businessSlug: slug,
      subcompanySlug: targetMember.subcompanySlug || 'SHARED',
      isSuperAdmin: false,
      username: targetMember.name,
      memberId: targetMember.id,
      memberName: targetMember.name,
      email: targetMember.email,
      tv: targetMember.tokenVersion ?? 0,
    }, LIFETIME_SECONDS);

    const isHttps = isHttpsRequest(req);
    const cookieOptions = {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax' as const,
      path: '/',
      maxAge: LIFETIME_SECONDS,
    };

    cookies().set(USER_SESSION_COOKIE, token, cookieOptions);

    try {
      await prisma.auditLog.create({
        data: {
          actorType: 'STAFF',
          actorIdentifier: targetMember.email,
          businessSlug: slug,
          action: 'member.login',
          entityType: 'role_member',
          entityId: targetMember.id,
          ipAddress: ip,
          userAgent: req.headers.get('user-agent') || 'Browser',
        },
      });
    } catch {}

    const response = NextResponse.json({
      success: true,
      message: 'Authentication successful',
      businessSlug: slug,
      role: targetMember.roleId,
      memberId: targetMember.id,
      memberName: targetMember.name,
      email: targetMember.email,
      memberCreatedAt: targetMember.createdAt.toISOString(),
    });

    response.cookies.set(USER_SESSION_COOKIE, token, cookieOptions);
    response.cookies.set('homeseva_last_slug', slug, {
      httpOnly: false,
      secure: isHttps,
      sameSite: 'lax',
      path: '/',
      maxAge: LIFETIME_SECONDS,
    });
    return response;
  } catch (err: unknown) {
    return serverErrorResponse(err, 'auth/member-login', 'Authentication failed due to a server error.');
  }
}
