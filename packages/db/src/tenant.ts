import { prisma } from './client';

/**
 * Isolated Business Database Access Layer (ADR-001, BF-1, BF-6)
 * Guarantees that every query is strictly scoped to a single businessId.
 * No business can read, update, or delete data belonging to another business.
 */
export interface BusinessTenantContext {
  businessId: string;
  businessSlug: string;
}

export class IsolatedBusinessDatabase {
  readonly businessId: string;
  readonly businessSlug: string;

  constructor(context: BusinessTenantContext) {
    if (!context.businessId || !context.businessId.trim()) {
      throw new Error('[Security Exception] Non-empty businessId is mandatory for isolated database access.');
    }
    this.businessId = context.businessId.trim();
    this.businessSlug = (context.businessSlug || context.businessId).trim();
  }

  /**
   * Returns a scoped prisma client interface where businessId is strictly bound.
   */
  async getBusinessRecord() {
    return prisma.business.findFirst({
      where: {
        OR: [
          { id: this.businessId },
          { slug: this.businessSlug },
        ],
      },
    });
  }

  async getEmployees() {
    return prisma.employee.findMany({
      where: { businessId: this.businessId },
      include: { user: true },
    });
  }

  async getFinanceEntries() {
    return prisma.financeEntry.findMany({
      where: { businessId: this.businessId },
      orderBy: { entryDate: 'desc' },
    });
  }

  async getAuditLogs(limit = 100) {
    return prisma.auditLog.findMany({
      where: { businessId: this.businessId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async getTabs() {
    return prisma.tab.findMany({
      where: { businessId: this.businessId, isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async getMonthlySummaries(year?: number) {
    return prisma.monthlySummary.findMany({
      where: {
        businessId: this.businessId,
        ...(year ? { year } : {}),
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  // ─── Gentle Hair Wigs Isolated Operations ───────────────────────────────────

  async getGentleLeads(options?: { studioSlug?: string }) {
    return prisma.gentleHairWigsLead.findMany({
      where: {
        businessId: this.businessId,
        ...(options?.studioSlug ? { studioSlug: options.studioSlug } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async upsertGentleLead(lead: {
    id?: string;
    srNo?: number;
    studioSlug: string;
    studioName: string;
    clientName: string;
    phone: string;
    status: string;
    customStatusText?: string | null;
    callCount?: number;
    notesList?: string[];
    city?: string | null;
    source?: string | null;
    stage?: string | null;
    hairLossConcern?: string | null;
    interestCategory?: string | null;
    estimatedBudget?: number | null;
    assignedSpecialist?: string | null;
    lastContactDate?: string | null;
    nextFollowUpDate?: string | null;
    notes?: string | null;
    priority?: string | null;
    createdAt?: Date | string;
  }) {
    let parsedCreatedAt: Date | undefined;
    if (lead.createdAt) {
      const dt = new Date(lead.createdAt);
      if (Number.isNaN(dt.getTime())) {
        throw new Error('[Validation Error] Invalid createdAt date supplied to upsertGentleLead.');
      }
      parsedCreatedAt = dt;
    }

    const data = {
      businessId: this.businessId,
      studioSlug: lead.studioSlug,
      studioName: lead.studioName,
      clientName: lead.clientName,
      phone: lead.phone,
      status: lead.status,
      customStatusText: lead.customStatusText ?? null,
      callCount: lead.callCount ?? 0,
      notesList: lead.notesList ?? [],
      city: lead.city ?? null,
      source: lead.source ?? null,
      stage: lead.stage ?? null,
      hairLossConcern: lead.hairLossConcern ?? null,
      interestCategory: lead.interestCategory ?? null,
      estimatedBudget: lead.estimatedBudget != null ? lead.estimatedBudget : null,
      assignedSpecialist: lead.assignedSpecialist ?? null,
      lastContactDate: lead.lastContactDate ?? null,
      nextFollowUpDate: lead.nextFollowUpDate ?? null,
      notes: lead.notes ?? null,
      priority: lead.priority ?? 'Normal',
      ...(parsedCreatedAt ? { createdAt: parsedCreatedAt, leadDate: parsedCreatedAt } : {}),
    };

    if (lead.id && !lead.id.startsWith('temp_')) {
      const existing = await prisma.gentleHairWigsLead.findUnique({
        where: { id: lead.id },
        select: { id: true, businessId: true },
      });
      if (existing) {
        if (existing.businessId !== this.businessId) {
          throw new Error('[Security Exception] Cross-tenant lead overwrite denied.');
        }
        return prisma.gentleHairWigsLead.update({
          where: { id: lead.id },
          data,
        });
      }
      return prisma.gentleHairWigsLead.create({
        data: { id: lead.id, ...data },
      });
    }

    return prisma.gentleHairWigsLead.create({
      data,
    });
  }

  async deleteGentleLead(id: string) {
    return prisma.gentleHairWigsLead.deleteMany({
      where: {
        id,
        businessId: this.businessId,
      },
    });
  }

  async getGentleStudios() {
    return prisma.gentleHairWigsStudio.findMany({
      where: { businessId: this.businessId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async upsertGentleStudio(studio: { slug: string; name: string; shortName: string; address?: string | null; isCustom?: boolean }) {
    return prisma.gentleHairWigsStudio.upsert({
      where: {
        businessId_slug: {
          businessId: this.businessId,
          slug: studio.slug,
        },
      },
      update: {
        name: studio.name,
        shortName: studio.shortName,
        address: studio.address ?? null,
        isCustom: studio.isCustom ?? false,
      },
      create: {
        businessId: this.businessId,
        slug: studio.slug,
        name: studio.name,
        shortName: studio.shortName,
        address: studio.address ?? null,
        isCustom: studio.isCustom ?? false,
      },
    });
  }

  /**
   * Exports an isolated database backup package containing ONLY this business's data.
   */
  async exportIsolatedBackupPackage() {
    const bizWhere = { businessId: this.businessId };
    const [
      business,
      employees,
      finance,
      audit,
      tabs,
      monthly,
      businessRoles,
      roleMembers,
      roleTabAccess,
      workspaceData,
      gentleLeads,
      gentleOrders,
      gentleMeasurements,
      gentleAppointments,
      gentleInventory,
      gentleInvoices,
      gentleStudios,
      gentleFinanceTransactions,
      gentleAssets,
      gentleDailyTasks,
      gentleCallLogs,
      gentleDailyReports,
      gentleLeaveApplications,
      telecallerDailyReports,
      printboothLeads,
      printboothMachineOrders,
      printboothSupportTickets,
      printboothDailyReports,
      printboothLeaveApplications,
      crockeryItems,
      crockeryCustomers,
      crockeryCustomerRates,
      crockeryBookings,
      crockeryInvoices,
      crockeryPayments,
      crockeryStockMovements,
      crockeryPackageCombos,
      crockeryBusinessProfile,
    ] = await Promise.all([
      this.getBusinessRecord(),
      this.getEmployees(),
      this.getFinanceEntries(),
      this.getAuditLogs(1000),
      this.getTabs(),
      this.getMonthlySummaries(),
      prisma.businessRole.findMany({ where: bizWhere, select: { id: true, businessId: true, roleId: true, label: true, description: true, department: true, isActive: true, subcompanySlug: true, createdAt: true, updatedAt: true } }),
      prisma.roleMember.findMany({ where: bizWhere, select: { id: true, businessId: true, roleId: true, name: true, email: true, isActive: true, subcompanySlug: true, createdAt: true, updatedAt: true } }),
      prisma.roleTabAccess.findMany({ where: bizWhere }),
      prisma.businessWorkspaceData.findMany({ where: bizWhere }),
      prisma.gentleHairWigsLead.findMany({ where: bizWhere }),
      prisma.gentleHairWigsOrder.findMany({ where: bizWhere }),
      prisma.gentleHairWigsMeasurement.findMany({ where: bizWhere }),
      prisma.gentleHairWigsAppointment.findMany({ where: bizWhere }),
      prisma.gentleHairWigsInventoryItem.findMany({ where: bizWhere }),
      prisma.gentleHairWigsInvoice.findMany({ where: bizWhere }),
      prisma.gentleHairWigsStudio.findMany({ where: bizWhere }),
      prisma.gentleHairWigsFinanceTransaction.findMany({ where: bizWhere }),
      prisma.gentleHairWigsAsset.findMany({ where: bizWhere }),
      prisma.gentleHairWigsDailyTask.findMany({ where: bizWhere }),
      prisma.gentleHairWigsCallLog.findMany({ where: bizWhere }),
      prisma.gentleDailyReport.findMany({ where: bizWhere }),
      prisma.gentleLeaveApplication.findMany({ where: bizWhere }),
      prisma.telecallerDailyReport.findMany({ where: bizWhere }),
      prisma.printboothLead.findMany({ where: bizWhere }),
      prisma.printboothMachineOrder.findMany({ where: bizWhere }),
      prisma.printboothSupportTicket.findMany({ where: bizWhere }),
      prisma.printboothDailyReport.findMany({ where: bizWhere }),
      prisma.printboothLeaveApplication.findMany({ where: bizWhere }),
      prisma.crockeryItem.findMany({ where: bizWhere }),
      prisma.crockeryCustomer.findMany({ where: bizWhere }),
      prisma.crockeryCustomerRate.findMany({ where: bizWhere }),
      prisma.crockeryBooking.findMany({ where: bizWhere, include: { items: true } }),
      prisma.crockeryInvoice.findMany({ where: bizWhere, include: { lines: true } }),
      prisma.crockeryPayment.findMany({ where: bizWhere }),
      prisma.crockeryStockMovement.findMany({ where: bizWhere }),
      prisma.crockeryPackageCombo.findMany({ where: bizWhere }),
      prisma.crockeryBusinessProfile.findMany({ where: bizWhere }),
    ]);

    return {
      backupVersion: '2.0.0',
      timestamp: new Date().toISOString(),
      businessId: this.businessId,
      businessSlug: this.businessSlug,
      isolatedScope: true,
      data: {
        business,
        employees,
        finance,
        audit,
        tabs,
        monthly,
        businessRoles,
        roleMembers,
        roleTabAccess,
        workspaceData,
        gentleLeads,
        gentleOrders,
        gentleMeasurements,
        gentleAppointments,
        gentleInventory,
        gentleInvoices,
        gentleStudios,
        gentleFinanceTransactions,
        gentleAssets,
        gentleDailyTasks,
        gentleCallLogs,
        gentleDailyReports,
        gentleLeaveApplications,
        telecallerDailyReports,
        printboothLeads,
        printboothMachineOrders,
        printboothSupportTickets,
        printboothDailyReports,
        printboothLeaveApplications,
        crockeryItems,
        crockeryCustomers,
        crockeryCustomerRates,
        crockeryBookings,
        crockeryInvoices,
        crockeryPayments,
        crockeryStockMovements,
        crockeryPackageCombos,
        crockeryBusinessProfile,
      },
    };
  }
}

/**
 * Factory to instantiate an isolated database client for a specific business.
 */
export function getIsolatedBusinessDb(businessId: string, businessSlug = businessId): IsolatedBusinessDatabase {
  return new IsolatedBusinessDatabase({ businessId, businessSlug });
}

