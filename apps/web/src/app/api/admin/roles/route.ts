import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusiness } from '@homeseva/db';
import { getCurrentSuperAdminSession } from '@/lib/authSession';
import { hashCredential } from '@/lib/crypto';
import { asNonEmptyString, asString, serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const businessSlug = asNonEmptyString(searchParams.get('businessSlug'));

    let resolvedId: string | undefined;
    if (businessSlug) {
      const b = await resolveBusiness(businessSlug);
      if (!b) {
        return NextResponse.json({ success: false, error: 'Business not found.' }, { status: 404 });
      }
      resolvedId = b.id;
    }

    const roles = await prisma.businessRole.findMany({
      ...(resolvedId ? { where: { businessId: resolvedId } } : {}),
      include: {
        business: {
          select: { id: true, name: true, slug: true },
        },
      },
      orderBy: { roleId: 'asc' },
    });

    const sanitizedRoles = roles.map((r) => ({
      id: r.id,
      role_id: r.roleId,
      label: r.label,
      description: r.description,
      department: r.department,
      is_active: r.isActive,
      created_at: r.createdAt.toISOString(),
      updated_at: r.updatedAt.toISOString(),
      businesses: r.business,
      hasPassword: !!(r.password && r.password.trim()),
      hasPin: !!(r.pin && r.pin.trim()),
      password: '••••••••',
      pin: '••••',
    }));

    return NextResponse.json({ success: true, roles: sanitizedRoles });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'admin/roles GET', 'Failed to fetch roles.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const action = asNonEmptyString(body?.action);

    if (action === 'create-role') {
      const businessSlug = asNonEmptyString(body?.businessSlug);
      const roleId = asNonEmptyString(body?.roleId);
      const label = asNonEmptyString(body?.label);
      const description = asNonEmptyString(body?.description);
      const department = asNonEmptyString(body?.department);
      const password = asString(body?.password);
      const pin = asNonEmptyString(body?.pin);

      if (!businessSlug || !roleId || !password.trim() || !pin) {
        return NextResponse.json(
          { success: false, error: 'businessSlug, roleId, password, and a 4-6 digit PIN are required.' },
          { status: 400 }
        );
      }
      if (password.length < 8) {
        return NextResponse.json(
          { success: false, error: 'Role password must be at least 8 characters long.' },
          { status: 400 }
        );
      }
      if (!/^\d{4,6}$/.test(pin)) {
        return NextResponse.json(
          { success: false, error: 'Role PIN must be 4 to 6 numeric digits.' },
          { status: 400 }
        );
      }

      const b = await resolveBusiness(businessSlug);
      if (!b) {
        return NextResponse.json({ success: false, error: 'Business not found.' }, { status: 404 });
      }

      const [passwordHash, pinHash] = await Promise.all([
        hashCredential(password),
        hashCredential(pin),
      ]);

      const newRole = await prisma.businessRole.create({
        data: {
          businessId: b.id,
          roleId,
          label: label || roleId,
          description,
          department: department || 'General',
          password: passwordHash,
          pin: pinHash,
          isActive: true,
        },
      });

      try {
        await prisma.auditLog.create({
          data: {
            actorType: 'SUPER_ADMIN',
            actorIdentifier: session.username || 'SUPER_ADMIN',
            businessSlug: b.slug,
            action: 'role.created',
            entityType: 'role',
            entityId: newRole.id,
            metadata: { roleId, department: department || 'General' },
          },
        });
      } catch {}

      return NextResponse.json({
        success: true,
        role: {
          id: newRole.id,
          role_id: newRole.roleId,
          label: newRole.label,
          description: newRole.description,
          department: newRole.department,
          is_active: newRole.isActive,
          password: '••••••••',
          pin: '••••',
        },
      });
    }

    if (action === 'delete-role') {
      const id = asNonEmptyString(body?.id);
      if (!id) {
        return NextResponse.json({ success: false, error: 'Role ID is required.' }, { status: 400 });
      }

      const role = await prisma.businessRole.findUnique({ where: { id } });
      if (!role) {
        return NextResponse.json({ success: false, error: 'Role not found.' }, { status: 404 });
      }

      const assignedCount = await prisma.roleMember.count({
        where: { businessId: role.businessId, roleId: role.roleId },
      });
      if (assignedCount > 0) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot delete role "${role.roleId}": ${assignedCount} member(s) are still assigned to it. Reassign or remove members first.`,
          },
          { status: 409 }
        );
      }

      await prisma.businessRole.delete({ where: { id } });

      return NextResponse.json({ success: true, message: 'Role deleted successfully.' });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'admin/roles POST', 'Failed to update role.');
  }
}
