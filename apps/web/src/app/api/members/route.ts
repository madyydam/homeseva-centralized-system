import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusiness } from '@homeseva/db';
import { getCurrentSuperAdminSession } from '@/lib/authSession';
import { sendMemberWelcomeCredentialsEmail } from '@/lib/email';
import { hashCredential } from '@/lib/crypto';
import { asNonEmptyString, asString, serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized: Super Admin access required' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    let businessId = asNonEmptyString(searchParams.get('businessId'));
    const businessSlug = asNonEmptyString(searchParams.get('businessSlug'));
    const roleId = asNonEmptyString(searchParams.get('roleId'));
    const subcompany = asNonEmptyString(searchParams.get('subcompany') || searchParams.get('subcompanySlug'));

    if (!businessId && businessSlug) {
      const biz = await resolveBusiness(businessSlug);
      if (!biz?.id) {
        return NextResponse.json({ success: false, error: 'Business workspace not found.' }, { status: 404 });
      }
      businessId = biz.id;
    }

    const members = await prisma.roleMember.findMany({
      where: {
        ...(businessId ? { businessId } : {}),
        ...(roleId ? { roleId } : {}),
        ...(subcompany && subcompany !== 'ALL' ? { subcompanySlug: subcompany } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });

    const sanitizedMembers = members.map((m: any) => ({
      id: m.id,
      business_id: m.businessId,
      role_id: m.roleId,
      subcompany_slug: m.subcompanySlug || 'SHARED',
      name: m.name,
      email: m.email,
      is_active: m.isActive,
      created_at: m.createdAt.toISOString(),
      updated_at: m.updatedAt.toISOString(),
      hasPassword: !!(m.password && m.password.trim()),
      hasPin: !!(m.pin && m.pin.trim()),
      password: '••••••••',
      pin: '••••',
    }));

    return NextResponse.json({ success: true, members: sanitizedMembers });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'api/members GET', 'Failed to fetch members.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized: Super Admin access required' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const action = asNonEmptyString(body?.action);

    // ── Resend onboarding notice (never emails encrypted placeholder or fakes success — B33) ──
    if (action === 'resend_email') {
      const targetId = asNonEmptyString(body?.member_id || body?.id);
      if (!targetId) {
        return NextResponse.json({ success: false, error: 'Member ID is required to resend email' }, { status: 400 });
      }

      const m = await prisma.roleMember.findUnique({ where: { id: targetId } });
      if (!m) {
        return NextResponse.json({ success: false, error: 'Member not found' }, { status: 404 });
      }

      const b = await prisma.business.findUnique({
        where: { id: m.businessId },
        select: { name: true, slug: true },
      });

      const mailRes = await sendMemberWelcomeCredentialsEmail({
        to: m.email,
        memberName: m.name,
        companyName: asNonEmptyString(body?.company_name) || b?.name || 'HomeSeva Business',
        subcompany: asNonEmptyString(body?.subcompany) || undefined,
        role: m.roleId,
        email: m.email,
        businessSlug: b?.slug || 'adjs',
        isReminderOnly: true,
      });

      if (!mailRes.success) {
        return NextResponse.json({
          success: false,
          emailDispatched: false,
          emailError: mailRes.error || 'Failed to dispatch email',
          error: `Failed to dispatch email: ${mailRes.error || 'SMTP error'}`,
        }, { status: 502 });
      }

      return NextResponse.json({
        success: true,
        emailDispatched: true,
        message: `Access reminder email sent to ${m.email}.`,
      });
    }

    // ── Standard Member Creation ──
    const businessIdRaw = asNonEmptyString(body?.business_id);
    const roleId = asNonEmptyString(body?.role_id);
    const cleanName = asNonEmptyString(body?.name);
    const cleanEmail = asNonEmptyString(body?.email).toLowerCase();
    const rawPassword = asString(body?.password);
    const cleanPin = asNonEmptyString(body?.pin);
    const subcompany = asNonEmptyString(body?.subcompany);
    const companyName = asNonEmptyString(body?.company_name);

    if (!businessIdRaw || !roleId || !cleanName || !cleanEmail || !rawPassword.trim() || !cleanPin) {
      return NextResponse.json({
        success: false,
        error: 'All fields are required: business_id, role_id, name, email, password, pin',
      }, { status: 400 });
    }
    if (rawPassword.length < 8) {
      return NextResponse.json({ success: false, error: 'Password must be at least 8 characters long.' }, { status: 400 });
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      return NextResponse.json({ success: false, error: 'PIN must be 4 to 6 numeric digits.' }, { status: 400 });
    }

    const biz = await resolveBusiness(businessIdRaw);
    if (!biz) {
      return NextResponse.json({ success: false, error: 'Business workspace not found.' }, { status: 404 });
    }

    const [passwordHash, pinHash] = await Promise.all([
      hashCredential(rawPassword),
      hashCredential(cleanPin),
    ]);
    const targetSubcompany = asNonEmptyString(body?.subcompany_slug || subcompany) || 'SHARED';

    const newMember = await prisma.roleMember.create({
      data: {
        businessId: biz.id,
        roleId,
        subcompanySlug: targetSubcompany,
        name: cleanName,
        email: cleanEmail,
        password: passwordHash,
        pin: pinHash,
        isActive: true,
      },
    });

    let emailDispatched = false;
    let emailError: string | null = null;
    try {
      const mailRes = await sendMemberWelcomeCredentialsEmail({
        to: cleanEmail,
        memberName: cleanName,
        companyName: companyName || biz.name || 'HomeSeva Business',
        subcompany: subcompany || undefined,
        role: roleId,
        email: cleanEmail,
        businessSlug: biz.slug,
        passwordHint: 'Set by administrator — please change after your first sign-in.',
        isReminderOnly: false,
      });
      emailDispatched = mailRes.success;
      if (!mailRes.success) emailError = mailRes.error || 'Failed to dispatch email';
    } catch (mailErr) {
      console.error('SMTP automated dispatch exception:', mailErr);
      emailError = 'SMTP dispatch failed';
    }

    return NextResponse.json({
      success: true,
      member: {
        id: newMember.id,
        business_id: newMember.businessId,
        role_id: newMember.roleId,
        subcompany_slug: newMember.subcompanySlug || 'SHARED',
        name: newMember.name,
        email: newMember.email,
        is_active: newMember.isActive,
        created_at: newMember.createdAt.toISOString(),
        updated_at: newMember.updatedAt.toISOString(),
        password: '••••••••',
        pin: '••••',
      },
      emailDispatched,
      emailError,
      message: emailDispatched
        ? `Member "${cleanName}" allotted and onboarding email sent to ${cleanEmail}.`
        : `Member allotted to database. (Email notice: ${emailError || 'pending'})`,
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'A member with this email already exists for this role.' }, { status: 409 });
    }
    return serverErrorResponse(err, 'api/members POST', 'Failed to process member request.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized: Super Admin access required' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const id = asNonEmptyString(body?.id);
    if (!id) {
      return NextResponse.json({ success: false, error: 'Member id is required' }, { status: 400 });
    }

    const updatePayload: Record<string, any> = { updatedAt: new Date() };
    let revokeSessions = false;
    let credentialChanged = false;

    if (body?.name !== undefined) {
      const cleanName = asNonEmptyString(body.name);
      if (!cleanName) return NextResponse.json({ success: false, error: 'Name cannot be empty.' }, { status: 400 });
      updatePayload.name = cleanName;
    }
    if (body?.email !== undefined) {
      const cleanEmail = asNonEmptyString(body.email).toLowerCase();
      if (!cleanEmail) return NextResponse.json({ success: false, error: 'Email cannot be empty.' }, { status: 400 });
      updatePayload.email = cleanEmail;
    }
    if (body?.password !== undefined && body.password !== '' && body.password !== '••••••••') {
      if (typeof body.password !== 'string' || !body.password.trim()) {
        return NextResponse.json({ success: false, error: 'Password cannot be whitespace only.' }, { status: 400 });
      }
      if (body.password.length < 8) {
        return NextResponse.json({ success: false, error: 'Password must be at least 8 characters long.' }, { status: 400 });
      }
      updatePayload.password = await hashCredential(body.password);
      revokeSessions = true;
      credentialChanged = true;
    }
    if (body?.pin !== undefined && body.pin !== '' && body.pin !== '••••') {
      const cleanPin = asNonEmptyString(body.pin);
      if (!/^\d{4,6}$/.test(cleanPin)) {
        return NextResponse.json({ success: false, error: 'PIN must be 4 to 6 numeric digits.' }, { status: 400 });
      }
      updatePayload.pin = await hashCredential(cleanPin);
      revokeSessions = true;
      credentialChanged = true;
    }
    if (body?.is_active !== undefined) {
      if (typeof body.is_active !== 'boolean') {
        return NextResponse.json({ success: false, error: 'is_active must be boolean.' }, { status: 400 });
      }
      updatePayload.isActive = body.is_active;
      if (!body.is_active) revokeSessions = true;
    }
    if (revokeSessions) {
      updatePayload.tokenVersion = { increment: 1 };
    }

    const data = await prisma.roleMember.update({
      where: { id },
      data: updatePayload,
    });

    let emailDispatched = false;
    let emailError: string | null = null;
    if (data.isActive && (body?.resendCredentials === true || credentialChanged)) {
      try {
        const biz = await prisma.business.findUnique({
          where: { id: data.businessId },
          select: { name: true, slug: true },
        });
        const mailRes = await sendMemberWelcomeCredentialsEmail({
          to: data.email,
          memberName: data.name,
          companyName: asNonEmptyString(body?.company_name) || biz?.name || 'HomeSeva Business',
          subcompany: asNonEmptyString(body?.subcompany) || undefined,
          role: data.roleId,
          email: data.email,
          businessSlug: biz?.slug || 'adjs',
          isReminderOnly: true,
        });
        emailDispatched = mailRes.success;
        if (!mailRes.success) emailError = mailRes.error || null;
      } catch {
        emailError = 'SMTP dispatch failed';
      }
    }

    return NextResponse.json({
      success: true,
      member: {
        id: data.id,
        business_id: data.businessId,
        role_id: data.roleId,
        name: data.name,
        email: data.email,
        is_active: data.isActive,
        created_at: data.createdAt.toISOString(),
        updated_at: data.updatedAt.toISOString(),
        password: '••••••••',
        pin: '••••',
      },
      emailDispatched,
      emailError,
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return NextResponse.json({ success: false, error: 'A member with this email already exists for this role.' }, { status: 409 });
    }
    if (err?.code === 'P2025') {
      return NextResponse.json({ success: false, error: 'Member not found.' }, { status: 404 });
    }
    return serverErrorResponse(err, 'api/members PATCH', 'Failed to update member.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized: Super Admin access required' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = asNonEmptyString(searchParams.get('id'));

    if (!id) {
      return NextResponse.json({ success: false, error: 'Member id is required' }, { status: 400 });
    }

    await prisma.roleMember.delete({ where: { id } });

    return NextResponse.json({ success: true, message: 'Member deleted successfully' });
  } catch (err: any) {
    if (err?.code === 'P2025') {
      return NextResponse.json({ success: false, error: 'Member not found.' }, { status: 404 });
    }
    return serverErrorResponse(err, 'api/members DELETE', 'Failed to delete member.');
  }
}
