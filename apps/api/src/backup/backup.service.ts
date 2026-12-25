import { Injectable, BadRequestException } from '@nestjs/common';
import { prisma } from '@homeseva/db';

@Injectable()
export class BackupService {
  async listPackages() {
    const businesses = await prisma.business.findMany({
      where: { isActive: true },
      select: { id: true, name: true, slug: true },
    });

    // Batched query (avoids N+1 findFirst per business — B34)
    const packages = await prisma.backupPackage.findMany({
      where: { businessId: { in: businesses.map((b) => b.id) } },
      orderBy: { createdAt: 'desc' },
      distinct: ['businessId'],
      select: {
        id: true,
        businessId: true,
        status: true,
        createdAt: true,
        fileSizeBytes: true,
      },
    });
    const latestByBiz = new Map(packages.map((p) => [p.businessId, p]));

    return businesses.map((biz) => ({
      business: biz,
      lastBackup: latestByBiz.get(biz.id) ?? null,
    }));
  }

  async triggerBackup(businessIds: string[], triggeredBy: string) {
    if (!Array.isArray(businessIds) || businessIds.length === 0) {
      throw new BadRequestException('businessIds must be a non-empty array');
    }
    const uniqueIds = Array.from(new Set(businessIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new BadRequestException('No valid businessIds supplied');
    }
    const validBusinesses = await prisma.business.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, name: true },
    });
    if (validBusinesses.length !== uniqueIds.length) {
      throw new BadRequestException('One or more businessIds do not exist');
    }

    return prisma.backupJob.create({
      data: {
        triggeredBy,
        status: 'PENDING',
        packages: {
          create: validBusinesses.map((biz) => ({
            businessId: biz.id,
            businessName: biz.name,
            status: 'PENDING',
            schemaVersion: '2.0.0',
          })),
        },
      },
      include: { packages: true },
    });
  }

  async getJobStatus(jobId: string) {
    return prisma.backupJob.findUnique({
      where: { id: jobId },
      include: { packages: true },
    });
  }
}
