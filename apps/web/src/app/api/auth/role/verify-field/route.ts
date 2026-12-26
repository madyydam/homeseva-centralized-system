import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@homeseva/db';
import { verifyCredential } from '@/lib/crypto';
import {
  asNonEmptyString,
  asString,
  checkRateLimit,
  computeLockoutUpdate,
  getClientIp,
  serverErrorResponse,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

/**
 * Real-time Credential Field Verification for 3D Lock Animation.
 * Hardened (B17, B18):
 * - Empty stored PIN is NEVER treated as matched.
 * - Single-factor verification NEVER resets failedAttempts/lockedUntil.
 * - PIN probe requires supplying the matching password in the same request.
 * - Atomic lockout increments & expired-window reset.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`role_verify:${ip}`, 20, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          success: false,
          matched: false,
          locked: true,
          error: `Too many verification attempts. Retry in ${rl.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawSlug = asNonEmptyString(body?.businessSlug);
    const cleanRole = asNonEmptyString(body?.roleId);
    const cleanEmail = asNonEmptyString(body?.email).toLowerCase();
    const field = asNonEmptyString(body?.field);
    const rawValue = asString(body?.value);
    const passwordForPin = asString(body?.password);

    if (!rawSlug || !cleanRole || (field !== 'password' && field !== 'pin') || typeof body?.value !== 'string') {
      return NextResponse.json({ success: false, matched: false, error: 'Invalid input parameters.' }, { status: 400 });
    }

    const cleanVal = field === 'password' ? rawValue : rawValue.trim();
    if (!cleanVal) {
      return NextResponse.json({ success: true, matched: false });
    }

    if (!cleanEmail) {
      return NextResponse.json({
        success: false,
        matched: false,
        error: 'Please enter your registered staff email address first.',
      }, { status: 400 });
    }

    const lowerSlug = rawSlug.toLowerCase();
    const canonicalSlug = (lowerSlug === 'crockery-rental' || lowerSlug === 'essentials-sales')
      ? 'horeca-essentials'
      : ((lowerSlug === 'printbooth' || lowerSlug === '7') ? 'adjs' : (lowerSlug === '3' ? 'gentle-hair-wigs' : lowerSlug));

    const business = await prisma.business.findFirst({
      where: { slug: canonicalSlug, isActive: true },
      select: { id: true, slug: true, isActive: true },
    });

    if (!business || !business.isActive) {
      return NextResponse.json({ success: false, matched: false, error: 'Credential does not match.' }, { status: 401 });
    }

    const targetMember = await prisma.roleMember.findFirst({
      where: {
        businessId: business.id,
        roleId: cleanRole,
        email: cleanEmail,
        isActive: true,
      },
    });

    if (!targetMember) {
      return NextResponse.json({
        success: false,
        matched: false,
        error: 'Credential does not match.',
      }, { status: 401 });
    }

    if (targetMember.lockedUntil && new Date(targetMember.lockedUntil).getTime() > Date.now()) {
      const remainingMinutes = Math.ceil((new Date(targetMember.lockedUntil).getTime() - Date.now()) / (60 * 1000));
      return NextResponse.json({
        success: false,
        matched: false,
        locked: true,
        error: `Your account is locked due to 5 consecutive failed attempts. Retry in ${remainingMinutes}m.`,
      }, { status: 403 });
    }

    let matched = false;
    if (field === 'password') {
      const res = await verifyCredential(cleanVal, targetMember.password);
      matched = res.isValid;
    } else if (field === 'pin') {
      // Gate PIN verification behind password authentication & never treat empty stored PIN as matched
      if (!passwordForPin || !targetMember.pin || !targetMember.pin.trim()) {
        matched = false;
      } else {
        const passRes = await verifyCredential(passwordForPin, targetMember.password);
        if (passRes.isValid) {
          const pinRes = await verifyCredential(cleanVal, targetMember.pin);
          matched = pinRes.isValid;
        }
      }
    }

    if (!matched) {
      const updated = await prisma.$transaction(async (tx) => {
        const fresh = await tx.roleMember.findUnique({
          where: { id: targetMember.id },
          select: { failedAttempts: true, lockedUntil: true },
        });
        const lockState = computeLockoutUpdate(fresh?.failedAttempts, fresh?.lockedUntil);
        if (lockState.expiredPriorLock) {
          return tx.roleMember.update({
            where: { id: targetMember.id },
            data: { failedAttempts: 1, lockedUntil: null },
            select: { failedAttempts: true },
          });
        }
        const inc = await tx.roleMember.update({
          where: { id: targetMember.id },
          data: { failedAttempts: { increment: 1 } },
          select: { failedAttempts: true },
        });
        if (inc.failedAttempts >= 5) {
          await tx.roleMember.update({
            where: { id: targetMember.id },
            data: { lockedUntil: new Date(Date.now() + 60 * 1000) },
          });
        }
        return inc;
      });

      const remaining = 5 - updated.failedAttempts;
      const warningMsg = remaining > 0 && remaining <= 3
        ? ` (${remaining} attempt(s) remaining before 1-minute lock)`
        : '';

      return NextResponse.json({
        success: false,
        matched: false,
        error: `Credential does not match.${warningMsg}`,
      }, { status: 401 });
    }

    // Never reset lockout on single-factor verify-field checks.
    return NextResponse.json({
      success: true,
      matched: true,
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'role/verify-field', 'An unexpected verification error occurred. Please try again.');
  }
}
