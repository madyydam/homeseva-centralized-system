import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma, resolveBusiness, getIsolatedBusinessDb } from '@homeseva/db';
import { getCurrentSuperAdminSession } from '@/lib/authSession';
import { serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

interface BusinessStats {
  id: string;
  name: string;
  category: string;
  slug: string;
  lastBackup: string;
  status: 'HEALTHY' | 'PENDING' | 'EXPORT_ON_DEMAND';
  size: string;
  sha256: string;
  schemaVersion: string;
  recordsCount: number;
}

const BUSINESS_CATEGORIES: Record<string, string> = {
  'prefab-construction': 'Civil & Modular Sites',
  'horeca-essentials': 'Essentials Sales & Crockery Rental',
  'gentle-hair-wigs': 'Hair Wigs & Aesthetics',
  'ecolab-distribution': 'Hygiene & Chemical Solutions',
  'hs-coworking': 'Flexible Desks & Workspaces',
  'first-mover-advantage': 'App SaaS Platform',
  'adjs': 'Smart Self-Service Printing Kiosks',
  'printbooth': 'Smart Self-Service Printing Kiosks',
  'dvr-enterprise': 'Commercial Trading & Supplies',
  'nda-services': 'Security & Facility Care',
  'hs-real-estate': 'Property Leasing & Assets',
};

async function buildTenantSnapshotJson(business: { id: string; slug: string; name: string }) {
  const isolated = getIsolatedBusinessDb(business.id, business.slug);
  const pkg = await isolated.exportIsolatedBackupPackage();
  const payload = {
    metadata: {
      system: 'HomeSeva Multi-Tenant Enterprise ERP',
      businessId: business.id,
      businessName: business.name,
      businessSlug: business.slug,
      exportedAt: pkg.timestamp,
      schemaVersion: pkg.backupVersion,
      credentialsExported: false,
    },
    data: pkg.data,
  };
  const jsonStr = JSON.stringify(payload, null, 2);
  const sha256 = crypto.createHash('sha256').update(jsonStr, 'utf8').digest('hex');
  return { jsonStr, sha256, bytes: Buffer.byteLength(jsonStr, 'utf8') };
}

export async function GET(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session || !session.isSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Super Admin access required' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const downloadSlug = searchParams.get('download');

    if (downloadSlug) {
      const business = await resolveBusiness(downloadSlug);
      if (!business) {
        return NextResponse.json(
          { success: false, error: `Business '${downloadSlug}' not found` },
          { status: 404 }
        );
      }

      const { jsonStr, sha256, bytes } = await buildTenantSnapshotJson(business);

      return new NextResponse(jsonStr, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="homeseva_backup_${business.slug}_${new Date().toISOString().slice(0, 10)}.json"`,
          'X-Backup-SHA256': sha256,
          'X-Backup-Size-Bytes': String(bytes),
          'Cache-Control': 'no-store',
        },
      });
    }

    const businesses = await prisma.business.findMany({
      orderBy: { createdAt: 'asc' },
    });

    const stats: BusinessStats[] = await Promise.all(
      businesses.map(async (b) => {
        let recordCount = 0;
        const bizIds =
          b.slug === 'adjs' || b.slug === 'printbooth'
            ? [b.id, 'adjs', 'printbooth', '7']
            : b.slug === 'gentle-hair-wigs'
              ? [b.id, 'gentle-hair-wigs', '3']
              : b.slug === 'crockery-rental' || b.slug === 'horeca-essentials'
                ? [b.id, 'crockery-rental', 'horeca-essentials', '2']
                : [b.id];

        if (b.slug === 'adjs' || b.slug === 'printbooth') {
          const [leads, orders, tickets] = await Promise.all([
            prisma.printboothLead.count({ where: { businessId: { in: bizIds } } }),
            prisma.printboothMachineOrder.count({ where: { businessId: { in: bizIds } } }),
            prisma.printboothSupportTicket.count({ where: { businessId: { in: bizIds } } }),
          ]);
          recordCount = leads + orders + tickets;
        } else if (b.slug === 'gentle-hair-wigs') {
          const [leads, orders, appointments, inventory, invoices] = await Promise.all([
            prisma.gentleHairWigsLead.count({ where: { businessId: { in: bizIds } } }),
            prisma.gentleHairWigsOrder.count({ where: { businessId: { in: bizIds } } }),
            prisma.gentleHairWigsAppointment.count({ where: { businessId: { in: bizIds } } }),
            prisma.gentleHairWigsInventoryItem.count({ where: { businessId: { in: bizIds } } }),
            prisma.gentleHairWigsInvoice.count({ where: { businessId: { in: bizIds } } }),
          ]);
          recordCount = leads + orders + appointments + inventory + invoices;
        } else if (b.slug === 'crockery-rental' || b.slug === 'horeca-essentials') {
          const [items, customers, bookings, invoices, payments] = await Promise.all([
            prisma.crockeryItem.count({ where: { businessId: { in: bizIds } } }),
            prisma.crockeryCustomer.count({ where: { businessId: { in: bizIds } } }),
            prisma.crockeryBooking.count({ where: { businessId: { in: bizIds } } }),
            prisma.crockeryInvoice.count({ where: { businessId: { in: bizIds } } }),
            prisma.crockeryPayment.count({ where: { businessId: { in: bizIds } } }),
          ]);
          recordCount = items + customers + bookings + invoices + payments;
        } else {
          const [ws, roles, members] = await Promise.all([
            prisma.businessWorkspaceData.count({ where: { businessId: b.id } }),
            prisma.businessRole.count({ where: { businessId: b.id } }),
            prisma.roleMember.count({ where: { businessId: b.id } }),
          ]);
          recordCount = ws + roles + members;
        }

        const latestPackage = await prisma.backupPackage.findFirst({
          where: { businessId: b.id, status: 'COMPLETED' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true, checksum: true, fileSizeBytes: true, schemaVersion: true },
        });

        const estimatedKb = Math.max(12, Math.round(recordCount * 2.5 + 45));
        const sizeLabel = latestPackage?.fileSizeBytes
          ? `${(Number(latestPackage.fileSizeBytes) / 1024).toFixed(1)} KB`
          : `~${estimatedKb > 1024 ? `${(estimatedKb / 1024).toFixed(1)} MB` : `${estimatedKb} KB`}`;

        return {
          id: b.id,
          name: b.name,
          slug: b.slug,
          category: BUSINESS_CATEGORIES[b.slug] || 'Enterprise Workspace',
          lastBackup: latestPackage ? latestPackage.createdAt.toISOString() : 'Never (Export On Demand)',
          status: latestPackage ? ('HEALTHY' as const) : ('EXPORT_ON_DEMAND' as const),
          size: sizeLabel,
          sha256: latestPackage?.checksum
            ? `${latestPackage.checksum.slice(0, 8)}...${latestPackage.checksum.slice(-8)}`
            : 'Pending export',
          schemaVersion: latestPackage?.schemaVersion || '2.0.0',
          recordsCount: recordCount,
        };
      })
    );

    return NextResponse.json({
      success: true,
      stats,
      totalBusinesses: businesses.length,
      serverTime: new Date().toISOString(),
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'admin/backup GET', 'Failed to fetch backup stats.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session || !session.isSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Super Admin access required' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const businessIds = body?.businessIds;

    if (businessIds !== undefined && (!Array.isArray(businessIds) || businessIds.some((id) => typeof id !== 'string' || !id.trim()))) {
      return NextResponse.json({ success: false, error: 'businessIds must be an array of non-empty strings.' }, { status: 400 });
    }

    const where = Array.isArray(businessIds) && businessIds.length > 0 ? { id: { in: businessIds } } : {};
    const targetBusinesses = await prisma.business.findMany({ where });

    if (targetBusinesses.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No matching businesses found to backup' },
        { status: 400 }
      );
    }

    const job = await prisma.backupJob.create({
      data: {
        status: 'RUNNING',
        triggeredBy: session.sub || 'SUPER_ADMIN',
        startedAt: new Date(),
      },
    });

    const results = [];
    let failedCount = 0;
    for (const b of targetBusinesses) {
      try {
        const { sha256, bytes } = await buildTenantSnapshotJson(b);
        await prisma.backupPackage.create({
          data: {
            jobId: job.id,
            businessId: b.id,
            businessName: b.name,
            status: 'COMPLETED',
            checksum: sha256,
            fileSizeBytes: BigInt(bytes),
            schemaVersion: '2.0.0',
          },
        });
        results.push({
          businessId: b.id,
          businessSlug: b.slug,
          businessName: b.name,
          status: 'COMPLETED',
          checksum: sha256,
          sizeBytes: bytes,
          downloadUrl: `/api/admin/backup?download=${encodeURIComponent(b.slug)}`,
          timestamp: new Date().toISOString(),
        });
      } catch (pkgErr) {
        failedCount += 1;
        console.error(`[admin/backup POST] failed for ${b.slug}:`, pkgErr);
        await prisma.backupPackage.create({
          data: {
            jobId: job.id,
            businessId: b.id,
            businessName: b.name,
            status: 'FAILED',
            schemaVersion: '2.0.0',
          },
        }).catch(() => {});
        results.push({
          businessId: b.id,
          businessSlug: b.slug,
          businessName: b.name,
          status: 'FAILED',
          error: 'Export failed for this tenant.',
        });
      }
    }

    const finalJobStatus = failedCount === 0 ? 'COMPLETED' : failedCount === targetBusinesses.length ? 'FAILED' : 'PARTIAL';
    await prisma.backupJob.update({
      where: { id: job.id },
      data: { status: finalJobStatus, completedAt: new Date() },
    });

    return NextResponse.json({
      success: failedCount < targetBusinesses.length,
      jobId: job.id,
      status: finalJobStatus,
      message: `Snapshot verification finished (${targetBusinesses.length - failedCount}/${targetBusinesses.length} succeeded).`,
      packages: results,
    }, { status: failedCount === targetBusinesses.length ? 500 : 200 });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'admin/backup POST', 'Failed to generate backup snapshots.');
  }
}
