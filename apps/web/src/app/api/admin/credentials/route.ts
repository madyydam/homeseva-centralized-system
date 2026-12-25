import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusiness } from '@homeseva/db';
import { getCurrentSuperAdminSession } from '@/lib/authSession';
import { hashCredential } from '@/lib/crypto';
import { asNonEmptyString, asString, getClientIp, serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized: Super Admin access required' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const action = searchParams.get('action');

    const superAdminRow = await prisma.superAdminCredentials.findFirst({
      where: { id: 'primary' },
    });

    if (!superAdminRow) {
      return NextResponse.json({
        success: false,
        error: 'Super admin credentials table not found. Please execute seed script first.',
      }, { status: 503 });
    }

    const superAdminConfig = {
      username: superAdminRow.username,
      hasPassword: !!superAdminRow.passwordHash,
      hasPin4: !!superAdminRow.pin4Hash,
      hasPin8: !!superAdminRow.pin8Hash,
      lastUpdated: superAdminRow.updatedAt.toISOString(),
    };

    if (action === 'get-super-admin') {
      return NextResponse.json({ success: true, superAdmin: superAdminConfig });
    }

    const businesses = await prisma.business.findMany({
      orderBy: { name: 'asc' },
      include: {
        businessRoles: {
          orderBy: { roleId: 'asc' },
        },
      },
    });

    const seenSlugs = new Set<string>();
    const companies: any[] = [];
    for (const b of businesses) {
      if (b.slug === 'printbooth' && seenSlugs.has('adjs')) continue;
      if (b.slug === 'adjs' && seenSlugs.has('printbooth')) continue;
      if (seenSlugs.has(b.slug)) continue;

      seenSlugs.add(b.slug);

      const canonicalSlug = b.slug;
      const displayName = b.name;
      let subcompanies: any[] = [];

      if (b.slug === 'horeca-essentials') {
        subcompanies = [
          { slug: 'essentials-sales', name: 'Essentials Sales', subtitle: 'Commercial Kitchenware Supply', badge: 'Sales' },
          { slug: 'crockery-rental', name: 'Crockery Rental', subtitle: 'Banquet & Event Hire', badge: 'Rental' },
        ];
      }

      companies.push({
        businessId: b.id,
        businessSlug: canonicalSlug,
        businessName: displayName,
        subcompanies,
        roles: (b.businessRoles || []).map((r: any) => ({
          id: r.id,
          role: r.roleId,
          label: r.label || r.roleId,
          department: r.department || 'General',
          subcompanySlug: r.subcompanySlug || 'SHARED',
          hasPassword: !!(r.password && r.password.trim()),
          hasPin: !!(r.pin && r.pin.trim()),
          lastUpdated: r.updatedAt.toISOString(),
        })),
      });
    }

    return NextResponse.json({
      success: true,
      companies,
      superAdmin: superAdminConfig,
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'admin/credentials GET', 'Failed to fetch credentials.');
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

    // ───────────────────────────────────────────────────────────────────────────
    // ACTION 1: UPDATE SUPER ADMIN CREDENTIALS (supports partial updates & alias)
    // ───────────────────────────────────────────────────────────────────────────
    if (action === 'update-super-admin') {
      const nextUsername = asNonEmptyString(body?.newUsername ?? body?.username);
      const nextPassword = asString(body?.newPassword ?? body?.password);
      const nextPin4 = asNonEmptyString(body?.newPin4 ?? body?.pin4);
      const nextPin8 = asNonEmptyString(body?.newPin8 ?? body?.pin8);

      const existing = await prisma.superAdminCredentials.findUnique({
        where: { id: 'primary' },
      });

      if (!existing && (!nextUsername || !nextPassword.trim() || !nextPin4 || !nextPin8)) {
        return NextResponse.json(
          { success: false, error: 'All 4 fields (Username, Password, 4-digit PIN, 8-digit PIN) are mandatory on initial setup.' },
          { status: 400 }
        );
      }

      if (!nextUsername && !nextPassword && !nextPin4 && !nextPin8) {
        return NextResponse.json(
          { success: false, error: 'Provide at least one credential field to update.' },
          { status: 400 }
        );
      }

      if (nextUsername && nextUsername.length < 3) {
        return NextResponse.json(
          { success: false, error: 'Username must be at least 3 characters long.' },
          { status: 400 }
        );
      }
      if (nextPassword && nextPassword.length < 12) {
        return NextResponse.json(
          { success: false, error: 'Password must be at least 12 characters long.' },
          { status: 400 }
        );
      }
      if (nextPin4 && !/^\d{4}$/.test(nextPin4)) {
        return NextResponse.json(
          { success: false, error: 'Security PIN must be exactly 4 numeric digits.' },
          { status: 400 }
        );
      }
      if (nextPin8 && !/^\d{8}$/.test(nextPin8)) {
        return NextResponse.json(
          { success: false, error: 'Master PIN must be exactly 8 numeric digits.' },
          { status: 400 }
        );
      }

      const [passHash, pin4Hash, pin8Hash] = await Promise.all([
        nextPassword ? hashCredential(nextPassword) : Promise.resolve(undefined),
        nextPin4 ? hashCredential(nextPin4) : Promise.resolve(undefined),
        nextPin8 ? hashCredential(nextPin8) : Promise.resolve(undefined),
      ]);

      if (existing) {
        await prisma.superAdminCredentials.update({
          where: { id: 'primary' },
          data: {
            ...(nextUsername ? { username: nextUsername } : {}),
            ...(passHash ? { passwordHash: passHash } : {}),
            ...(pin4Hash ? { pin4Hash } : {}),
            ...(pin8Hash ? { pin8Hash } : {}),
            failedAttempts: 0,
            lockedUntil: null,
            tokenVersion: { increment: 1 },
            updatedAt: new Date(),
          },
        });
      } else {
        await prisma.superAdminCredentials.create({
          data: {
            id: 'primary',
            username: nextUsername,
            passwordHash: passHash!,
            pin4Hash: pin4Hash!,
            pin8Hash: pin8Hash!,
            failedAttempts: 0,
            lockedUntil: null,
            tokenVersion: 1,
            updatedAt: new Date(),
          },
        });
      }

      try {
        await prisma.auditLog.create({
          data: {
            actorType: 'SUPER_ADMIN',
            actorIdentifier: session.username || 'SUPER_ADMIN',
            action: 'super_admin.credentials_updated',
            ipAddress: getClientIp(req),
            userAgent: req.headers.get('user-agent') || 'Browser',
          },
        });
      } catch {}

      return NextResponse.json({
        success: true,
        requiresReauth: true,
        message: 'Super Admin credentials securely updated and hashed. Please sign in again.',
      });
    }

    // ───────────────────────────────────────────────────────────────────────────
    // ACTION 2: UPDATE SINGLE ROLE PASSWORD & PIN (preserves omitted PIN — B27)
    // ───────────────────────────────────────────────────────────────────────────
    if (action === 'update') {
      const businessSlug = asNonEmptyString(body?.businessSlug);
      const role = asNonEmptyString(body?.role);
      const newPassword = asString(body?.newPassword);
      const newPin = asNonEmptyString(body?.newPin);

      if (!businessSlug || !role || (!newPassword && !newPin)) {
        return NextResponse.json(
          { success: false, error: 'businessSlug, role, and at least one credential (newPassword or newPin) are required.' },
          { status: 400 }
        );
      }

      if (newPassword && newPassword.length < 8) {
        return NextResponse.json(
          { success: false, error: 'Role password must be at least 8 characters long.' },
          { status: 400 }
        );
      }
      if (newPin && !/^\d{4,6}$/.test(newPin)) {
        return NextResponse.json(
          { success: false, error: 'Role PIN must be 4 to 6 numeric digits.' },
          { status: 400 }
        );
      }

      const b = await resolveBusiness(businessSlug);
      if (!b) {
        return NextResponse.json({ success: false, error: 'Business not found.' }, { status: 404 });
      }

      const existingRole = await prisma.businessRole.findUnique({
        where: { businessId_roleId: { businessId: b.id, roleId: role } },
      });

      if (!existingRole && (!newPassword || !newPin)) {
        return NextResponse.json(
          { success: false, error: 'Both newPassword and newPin are required when creating a new role.' },
          { status: 400 }
        );
      }

      const passwordHash = newPassword ? await hashCredential(newPassword) : undefined;
      const pinHash = newPin ? await hashCredential(newPin) : undefined;

      if (existingRole) {
        await prisma.businessRole.update({
          where: { id: existingRole.id },
          data: {
            ...(passwordHash ? { password: passwordHash } : {}),
            ...(pinHash ? { pin: pinHash } : {}),
            updatedAt: new Date(),
            failedAttempts: 0,
            lockedUntil: null,
          },
        });
      } else {
        await prisma.businessRole.create({
          data: {
            businessId: b.id,
            roleId: role,
            label: role,
            password: passwordHash!,
            pin: pinHash!,
            failedAttempts: 0,
            lockedUntil: null,
          },
        });
      }

      try {
        await prisma.auditLog.create({
          data: {
            actorType: 'SUPER_ADMIN',
            actorIdentifier: session.username || 'SUPER_ADMIN',
            businessSlug: b.slug,
            action: 'role.credentials_updated',
            metadata: { role },
          },
        });
      } catch {}

      return NextResponse.json({
        success: true,
        message: `Credentials for "${role}" updated successfully.`,
        lastUpdated: new Date().toISOString(),
      });
    }

    // ───────────────────────────────────────────────────────────────────────────
    // ACTION 3: BATCH UPDATE ALL ROLES (transactional + preserves omitted PIN)
    // ───────────────────────────────────────────────────────────────────────────
    if (action === 'batch-update') {
      const businessSlug = asNonEmptyString(body?.businessSlug);
      const credentials = body?.credentials;

      if (!businessSlug || !Array.isArray(credentials)) {
        return NextResponse.json({ success: false, error: 'businessSlug and credentials array required.' }, { status: 400 });
      }

      const b = await resolveBusiness(businessSlug);
      if (!b) {
        return NextResponse.json({ success: false, error: 'Business not found.' }, { status: 404 });
      }

      const prepared: Array<{ role: string; label?: string; passwordHash?: string; pinHash?: string }> = [];
      for (const item of credentials) {
        const role = asNonEmptyString(item?.role);
        const password = asString(item?.password);
        const pin = asNonEmptyString(item?.pin);
        if (!role || (!password && !pin)) continue;
        if (password && password.length < 8) {
          return NextResponse.json(
            { success: false, error: `Password for role "${role}" must be at least 8 characters.` },
            { status: 400 }
          );
        }
        if (pin && !/^\d{4,6}$/.test(pin)) {
          return NextResponse.json(
            { success: false, error: `PIN for role "${role}" must be 4 to 6 digits.` },
            { status: 400 }
          );
        }
        const entry: { role: string; label?: string; passwordHash?: string; pinHash?: string } = { role };
        const label = asNonEmptyString(item?.label);
        if (label) entry.label = label;
        if (password) entry.passwordHash = await hashCredential(password);
        if (pin) entry.pinHash = await hashCredential(pin);
        prepared.push(entry);
      }

      await prisma.$transaction(async (tx) => {
        for (const item of prepared) {
          const existing = await tx.businessRole.findUnique({
            where: { businessId_roleId: { businessId: b.id, roleId: item.role } },
          });
          if (existing) {
            await tx.businessRole.update({
              where: { id: existing.id },
              data: {
                ...(item.passwordHash ? { password: item.passwordHash } : {}),
                ...(item.pinHash ? { pin: item.pinHash } : {}),
                updatedAt: new Date(),
                failedAttempts: 0,
                lockedUntil: null,
              },
            });
          } else {
            if (!item.passwordHash || !item.pinHash) {
              throw new Error(`MISSING_CREDS:${item.role}`);
            }
            await tx.businessRole.create({
              data: {
                businessId: b.id,
                roleId: item.role,
                label: item.label || item.role,
                password: item.passwordHash,
                pin: item.pinHash,
                failedAttempts: 0,
                lockedUntil: null,
              },
            });
          }
        }
      });

      try {
        await prisma.auditLog.create({
          data: {
            actorType: 'SUPER_ADMIN',
            actorIdentifier: session.username || 'SUPER_ADMIN',
            businessSlug: b.slug,
            action: 'role.credentials_batch_updated',
            metadata: { count: prepared.length },
          },
        });
      } catch {}

      return NextResponse.json({
        success: true,
        message: `Updated ${prepared.length} role credential(s) for ${b.slug}.`,
      });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    if (err instanceof Error && err.message.startsWith('MISSING_CREDS:')) {
      return NextResponse.json(
        { success: false, error: `Both password and PIN are required when creating role "${err.message.slice(14)}".` },
        { status: 400 }
      );
    }
    return serverErrorResponse(err, 'admin/credentials POST', 'Failed to update credentials.');
  }
}
