import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentSuperAdminSession, getCurrentStaffSession } from '@/lib/authSession';
import {
  Item,
  Customer,
  CustomerItemRate,
  Booking,
  BookingItem,
  StockMovement,
  Invoice,
  InvoiceLine,
  Payment,
  PackageCombo,
  BusinessProfile,
} from '@/businesses/horeca-essentials/crockery-rental/types';
import { canManagerOrOwnerAccess } from '@/businesses/horeca-essentials/crockery-rental/invoiceLineLogic';
import { initialBusinessProfile } from '@/businesses/horeca-essentials/crockery-rental/mockData';

export const dynamic = 'force-dynamic';

async function isAuthorized(): Promise<boolean> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return true;

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) return false;

  // Crockery Rental access strictly limited to crockery-rental vertical members
  if (
    staffSession.businessSlug === 'crockery-rental' ||
    (staffSession.businessSlug === 'horeca-essentials' && staffSession.subcompanySlug === 'crockery-rental')
  ) {
    return true;
  }

  return false;
}

async function isManagerOrOwnerAuthorized(): Promise<boolean> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return true;

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) return false;

  const inVertical =
    staffSession.businessSlug === 'crockery-rental' ||
    (staffSession.businessSlug === 'horeca-essentials' && staffSession.subcompanySlug === 'crockery-rental');

  return inVertical && canManagerOrOwnerAccess(staffSession.role);
}

// Helper to format DB item to frontend Item
function formatItem(row: any): Item {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    pack_size: row.packSize ?? 1,
    rent_per_day: Number(row.rentPerDay) || 0,
    rent_basis: row.rentBasis ?? 'per_day',
    replacement_cost: Number(row.replacementCost) || 0,
    total_quantity: row.totalQuantity ?? 0,
    in_godown: row.inGodown ?? 0,
    out_on_rent: row.outOnRent ?? 0,
    in_cleaning: row.inCleaning ?? 0,
    written_off: row.writtenOff ?? 0,
    active: row.active ?? true,
    image: row.image || undefined,
    low_stock_threshold: row.lowStockThreshold ?? undefined,
  };
}

// Helper to format DB customer to frontend Customer
function formatCustomer(row: any): Customer {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone || '',
    alt_phone: row.altPhone || undefined,
    address: row.address || '',
    shipping_address: row.shippingAddress || undefined,
    gstin: row.gstin || undefined,
    tag: row.tag ?? 'regular',
    notes: row.notes || undefined,
    created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
  };
}

// Helper to format DB customer rate to frontend CustomerItemRate
function formatCustomerRate(row: any): CustomerItemRate {
  return {
    id: row.id,
    customer_id: row.customerId,
    item_id: row.itemId,
    rate: Number(row.rate) || 0,
    updated_at: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
  };
}

// Helper to format DB booking to frontend Booking
function formatBooking(row: any): Booking {
  const items: BookingItem[] = (row.items || []).map((bi: any) => ({
    id: bi.id,
    item_id: bi.itemId || `custom-${bi.id}`,
    is_custom: !bi.itemId,
    item_name: bi.itemName,
    category: bi.category,
    pack_size: bi.packSize ?? 1,
    quantity: bi.quantity ?? 1,
    dispatched_quantity: bi.dispatchedQuantity ?? 0,
    returned_good: bi.returnedGood ?? 0,
    returned_broken: bi.returnedBroken ?? 0,
    returned_missing: bi.returnedMissing ?? 0,
    rate_snapshot: Number(bi.rateSnapshot) || 0,
    rent_basis: bi.rentBasis ?? 'per_day',
    replacement_cost_snapshot: Number(bi.replacementCostSnapshot) || 0,
    damage_grade: bi.damageGrade || undefined,
  }));

  return {
    id: row.id,
    booking_number: row.bookingNumber,
    customer_id: row.customerId || '',
    customer_name: row.customerName,
    customer_phone: row.customerPhone,
    customer_address: row.customerAddress,
    event_type: row.eventType ?? 'Wedding',
    event_date: row.eventDate,
    delivery_date: row.deliveryDate,
    expected_return_date: row.expectedReturnDate,
    actual_return_date: row.actualReturnDate || undefined,
    venue_name: row.venueName,
    venue_address: row.venueAddress,
    contact_person: row.contactPerson || undefined,
    status: row.status,
    items,
    transport_charge: Number(row.transportCharge) || 0,
    discount: Number(row.discount) || 0,
    advance_paid: Number(row.advancePaid) || 0,
    security_deposit: Number(row.securityDeposit) || 0,
    damage_charge: Number(row.damageCharge) || 0,
    late_fee: Number(row.lateFee) || 0,
    notes: row.notes || undefined,
    created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    dispatched_at: row.dispatchedAt ? new Date(row.dispatchedAt).toISOString() : undefined,
    returned_at: row.returnedAt ? new Date(row.returnedAt).toISOString() : undefined,
    dispatched_by: row.dispatchedBy || undefined,
    vehicle_details: row.vehicleDetails || undefined,
    signature_dispatch: row.signatureDispatch || undefined,
    signature_return: row.signatureReturn || undefined,
  };
}

// Helper to format DB stock movement to frontend StockMovement
function formatStockMovement(row: any): StockMovement {
  return {
    id: row.id,
    item_id: row.itemId,
    item_name: row.itemName,
    type: row.type,
    quantity: row.quantity,
    bucket_from: row.bucketFrom || undefined,
    bucket_to: row.bucketTo || undefined,
    booking_id: row.bookingId || undefined,
    booking_number: row.bookingNumber || undefined,
    user: row.user || 'Staff',
    reason: row.reason || '',
    created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
  };
}

// Helper to format DB invoice to frontend Invoice
function formatInvoice(row: any): Invoice {
  const lines: InvoiceLine[] = (row.lines || []).map((l: any) => ({
    id: l.id,
    description: l.description,
    particulars: l.particulars || undefined,
    hsn_sac: l.hsnSac || '997319',
    quantity: l.quantity ?? 1,
    rate: Number(l.rate) || 0,
    per: l.per || 'Nos',
    days: l.days ?? 1,
    amount: Number(l.amount) || 0,
    type: l.type ?? 'rent',
  }));

  return {
    id: row.id,
    firm: (row.firm as any) || 'someshwar',
    invoice_number: row.invoiceNumber,
    financial_year: row.financialYear ?? '2026-27',
    booking_id: row.bookingId || `direct-${row.id}`,
    booking_number: row.bookingNumber || 'DIRECT',
    customer_name: row.customerName,
    customer_phone: row.customerPhone,
    customer_address: row.customerAddress,
    customer_gstin: row.customerGstin || undefined,
    consignee_name: row.consigneeName || undefined,
    consignee_address: row.consigneeAddress || undefined,
    consignee_gstin: row.consigneeGstin || undefined,
    delivery_note: row.deliveryNote || undefined,
    dispatch_doc_no: row.dispatchDocNo || undefined,
    delivery_date: row.deliveryDate,
    return_date: row.returnDate,
    event_date: row.eventDate || undefined,
    rent_days: row.rentDays ?? 1,
    rent_amount: Number(row.rentAmount) || 0,
    transport_charge: Number(row.transportCharge) || 0,
    damage_amount: Number(row.damageAmount) || 0,
    late_fee: Number(row.lateFee) || 0,
    discount: Number(row.discount) || 0,
    round_off: Number(row.roundOff) || 0,
    tax_amount: Number(row.taxAmount) || 0,
    tax_rate: Number(row.taxRate) || 0,
    total_amount: Number(row.totalAmount) || 0,
    advance_paid: Number(row.advancePaid) || 0,
    balance_due: Number(row.balanceDue) || 0,
    status: row.status ?? 'draft',
    issued_at: row.issuedAt ? new Date(row.issuedAt).toISOString() : new Date().toISOString(),
    issued_by: row.issuedBy ?? 'Billing Staff',
    remarks: row.remarks || undefined,
    lines,
  };
}

// Helper to format DB payment to frontend Payment
function formatPayment(row: any): Payment {
  return {
    id: row.id,
    booking_id: row.bookingId || `direct-${row.id}`,
    booking_number: row.bookingNumber || 'DIRECT',
    customer_id: row.customerId || '',
    customer_name: row.customerName,
    amount: Number(row.amount) || 0,
    method: row.method ?? 'UPI',
    reference: row.reference || undefined,
    notes: row.notes || undefined,
    date: row.date,
    received_by: row.receivedBy ?? 'Staff',
    direction: row.direction ?? 'received',
  };
}

// Helper to format DB package combo
function formatPackage(row: any): PackageCombo {
  let items: any[] = [];
  if (Array.isArray(row.itemsJson)) {
    items = row.itemsJson;
  } else if (typeof row.itemsJson === 'string') {
    try {
      items = JSON.parse(row.itemsJson);
    } catch {}
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    suggested_guests: row.suggestedGuests ?? 100,
    items,
  };
}

// Helper to format DB profile
function formatProfile(row: any): BusinessProfile {
  if (!row) return initialBusinessProfile;
  return {
    name: row.name || initialBusinessProfile.name,
    tagline: row.tagline || initialBusinessProfile.tagline,
    phone: row.phone || initialBusinessProfile.phone,
    alt_phone: row.altPhone || '',
    email: row.email || initialBusinessProfile.email,
    address: row.address || initialBusinessProfile.address,
    gstin: row.gstin || '',
    upi_id: row.upiId || '',
    bank_name: row.bankName || '',
    account_number: row.accountNumber || '',
    ifsc: row.ifsc || '',
    terms_conditions: row.termsConditions || initialBusinessProfile.terms_conditions,
    default_prep_days: row.defaultPrepDays ?? 0,
    return_buffer_days: row.returnBufferDays ?? 1,
    cleaning_stage_enabled: row.cleaningStageEnabled ?? true,
    late_fee_multiplier: Number(row.lateFeeMultiplier) || 1.0,
    min_advance_percent: Number(row.minAdvancePercent) || 25,
  };
}

// GET: Authoritative fetch from PostgreSQL
export async function GET() {
  if (!(await isAuthorized())) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Active Crockery Rental session required' },
      { status: 401 }
    );
  }

  try {
    const canonicalBizId = await resolveBusinessId('horeca-essentials');
    const bizWhere = { in: [canonicalBizId, 'crockery-rental', 'horeca-essentials', '2'] };

    const [
      dbItems,
      dbCustomers,
      dbCustomerRates,
      dbBookings,
      dbLedger,
      dbInvoices,
      dbPayments,
      dbPackages,
      dbProfile,
    ] = await Promise.all([
      prisma.crockeryItem.findMany({
        where: { businessId: bizWhere },
        orderBy: { name: 'asc' },
      }),
      prisma.crockeryCustomer.findMany({
        where: { businessId: bizWhere },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.crockeryCustomerRate.findMany({
        where: { businessId: bizWhere },
      }),
      prisma.crockeryBooking.findMany({
        where: { businessId: bizWhere },
        include: { items: true },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.crockeryStockMovement.findMany({
        where: { businessId: bizWhere },
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
      prisma.crockeryInvoice.findMany({
        where: { businessId: bizWhere },
        include: { lines: true },
        orderBy: { issuedAt: 'desc' },
      }),
      prisma.crockeryPayment.findMany({
        where: { businessId: bizWhere },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.crockeryPackageCombo.findMany({
        where: { businessId: bizWhere },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.crockeryBusinessProfile.findFirst({
        where: { businessId: bizWhere },
      }),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        items: dbItems.map(formatItem),
        customers: dbCustomers.map(formatCustomer),
        customerRates: dbCustomerRates.map(formatCustomerRate),
        bookings: dbBookings.map(formatBooking),
        ledger: dbLedger.map(formatStockMovement),
        invoices: dbInvoices.map(formatInvoice),
        payments: dbPayments.map(formatPayment),
        packages: dbPackages.map(formatPackage),
        profile: formatProfile(dbProfile),
      },
    });
  } catch (err: any) {
    console.error('Error in GET /api/crockery-rental/sync:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch from PostgreSQL' },
      { status: 500 }
    );
  }
}

function parseFiniteNonNegInt(val: unknown, fallback = 0): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.floor(num));
}

function parseFiniteNonNegNum(val: unknown, fallback = 0): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, num);
}

function buildItemUpsertData(item: any, canonicalBizId: string) {
  if (!item || typeof item !== 'object') {
    return { ok: false as const, error: 'Invalid item payload' };
  }
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const category = typeof item.category === 'string' ? item.category.trim() : '';
  if (!id || !name || !category) {
    return { ok: false as const, error: 'Item id, name, and category are required' };
  }

  const packSize = parseFiniteNonNegInt(item.pack_size, 1);
  const rentPerDay = parseFiniteNonNegNum(item.rent_per_day, 0);
  const replacementCost = parseFiniteNonNegNum(item.replacement_cost, 0);
  const totalQuantity = parseFiniteNonNegInt(item.total_quantity, 0);
  const inGodown = parseFiniteNonNegInt(item.in_godown, totalQuantity ?? 0);
  const outOnRent = parseFiniteNonNegInt(item.out_on_rent, 0);
  const inCleaning = parseFiniteNonNegInt(item.in_cleaning, 0);
  const writtenOff = parseFiniteNonNegInt(item.written_off, 0);
  const lowStockThreshold =
    item.low_stock_threshold === undefined || item.low_stock_threshold === null
      ? 50
      : parseFiniteNonNegInt(item.low_stock_threshold, 50);

  if (
    packSize === null ||
    rentPerDay === null ||
    replacementCost === null ||
    totalQuantity === null ||
    inGodown === null ||
    outOnRent === null ||
    inCleaning === null ||
    writtenOff === null ||
    lowStockThreshold === null
  ) {
    return { ok: false as const, error: `Invalid numeric field for item "${name}"` };
  }

  const safePackSize = Math.max(1, packSize);
  const rentBasis = typeof item.rent_basis === 'string' && item.rent_basis ? item.rent_basis : 'per_day';
  const active = item.active !== false;
  const image = typeof item.image === 'string' && item.image ? item.image : null;

  return {
    ok: true as const,
    id,
    create: {
      id,
      businessId: canonicalBizId,
      name,
      category,
      packSize: safePackSize,
      rentPerDay,
      rentBasis,
      replacementCost,
      totalQuantity,
      inGodown,
      outOnRent,
      inCleaning,
      writtenOff,
      active,
      image,
      lowStockThreshold,
    },
    update: {
      name,
      category,
      packSize: safePackSize,
      rentPerDay,
      rentBasis,
      replacementCost,
      totalQuantity,
      inGodown,
      outOnRent,
      inCleaning,
      writtenOff,
      active,
      image,
      lowStockThreshold: item.low_stock_threshold === undefined ? undefined : (item.low_stock_threshold ?? null),
    },
  };
}

function buildMovementCreateData(m: any, canonicalBizId: string) {
  if (!m || typeof m !== 'object') {
    return { ok: false as const, error: 'Invalid stock movement payload' };
  }
  const itemId = typeof m.item_id === 'string' ? m.item_id.trim() : '';
  const itemName = typeof m.item_name === 'string' ? m.item_name.trim() : '';
  const type = typeof m.type === 'string' ? m.type.trim() : '';
  const qty = parseFiniteNonNegInt(m.quantity, -1);

  if (!itemId || !itemName || !type || qty === null || qty < 0) {
    return { ok: false as const, error: 'Stock movement requires valid item_id, item_name, type, and non-negative quantity' };
  }

  const id = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : `mov-${Date.now()}`;
  const createdAt = m.created_at ? new Date(m.created_at) : new Date();
  const safeCreatedAt = isNaN(createdAt.getTime()) ? new Date() : createdAt;

  return {
    ok: true as const,
    id,
    data: {
      id,
      businessId: canonicalBizId,
      itemId,
      itemName,
      type,
      quantity: qty,
      bucketFrom: m.bucket_from || null,
      bucketTo: m.bucket_to || null,
      bookingId: m.booking_id || null,
      bookingNumber: m.booking_number || null,
      user: m.user || 'Staff',
      reason: m.reason || '',
      createdAt: safeCreatedAt,
    },
  };
}

function buildCustomerUpsertData(customer: any, canonicalBizId: string) {
  const trimmedName = String(customer?.name || '').trim();
  const trimmedPhone = String(customer?.phone || '').trim();
  if (!customer?.id || !trimmedName) {
    return null;
  }
  const validTags = ['regular', 'caterer', 'blacklisted', 'vip'];
  const normalizedTag = validTags.includes(String(customer.tag || '').toLowerCase())
    ? String(customer.tag).toLowerCase()
    : 'regular';
  const trimmedAddress = String(customer.address || '').trim();
  const trimmedShippingAddress = String(customer.shipping_address || '').trim() || null;
  const trimmedAltPhone = String(customer.alt_phone || '').trim() || null;
  const trimmedGstin = String(customer.gstin || '').trim().toUpperCase() || null;
  const trimmedNotes = String(customer.notes || '').trim() || null;

  return {
    id: String(customer.id).trim(),
    create: {
      id: String(customer.id).trim(),
      businessId: canonicalBizId,
      name: trimmedName,
      phone: trimmedPhone,
      altPhone: trimmedAltPhone,
      address: trimmedAddress,
      shippingAddress: trimmedShippingAddress,
      gstin: trimmedGstin,
      tag: normalizedTag,
      notes: trimmedNotes,
    },
    update: {
      name: trimmedName,
      phone: trimmedPhone,
      altPhone: trimmedAltPhone,
      address: trimmedAddress,
      shippingAddress: trimmedShippingAddress,
      gstin: trimmedGstin,
      tag: normalizedTag,
      notes: trimmedNotes,
    },
  };
}

async function runInChunks<T>(items: T[], chunkSize: number, worker: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += chunkSize) {
    await Promise.all(items.slice(i, i + chunkSize).map(worker));
  }
}

// POST: Direct mutations into PostgreSQL
export async function POST(req: NextRequest) {
  if (!(await isAuthorized())) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Active Crockery Rental session required' },
      { status: 401 }
    );
  }

  try {
    const canonicalBizId = await resolveBusinessId('horeca-essentials');
    const bizWhere = { in: [canonicalBizId, 'crockery-rental', 'horeca-essentials', '2'] };
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || typeof body.action !== 'string' || !body.action.trim()) {
      return NextResponse.json({ success: false, error: 'Missing or invalid action' }, { status: 400 });
    }
    const { action, payload } = body;
    if (payload === undefined || payload === null || typeof payload !== 'object') {
      return NextResponse.json({ success: false, error: 'Missing or invalid payload' }, { status: 400 });
    }

    switch (action) {
      // 1. Upsert / Add Item
      case 'upsert_item': {
        const built = buildItemUpsertData(payload, canonicalBizId);
        if (!built.ok) {
          return NextResponse.json({ success: false, error: built.error }, { status: 400 });
        }
        const saved = await prisma.crockeryItem.upsert({
          where: { id: built.id },
          create: built.create,
          update: built.update,
        });
        return NextResponse.json({ success: true, item: formatItem(saved) });
      }

      // 1a. Atomic Upsert Item + Optional Stock Movement (Opening / Manual Stock Entry)
      case 'upsert_item_with_movement': {
        const { item, movement } = payload as { item?: Item; movement?: StockMovement | null };
        const builtItem = buildItemUpsertData(item, canonicalBizId);
        if (!builtItem.ok) {
          return NextResponse.json({ success: false, error: builtItem.error }, { status: 400 });
        }
        const builtMovement = movement ? buildMovementCreateData(movement, canonicalBizId) : null;
        if (builtMovement && !builtMovement.ok) {
          return NextResponse.json({ success: false, error: builtMovement.error }, { status: 400 });
        }

        const result = await prisma.$transaction(async (tx) => {
          const savedItem = await tx.crockeryItem.upsert({
            where: { id: builtItem.id },
            create: builtItem.create,
            update: builtItem.update,
          });
          let savedMovement: any = null;
          if (builtMovement && builtMovement.ok) {
            savedMovement = await tx.crockeryStockMovement.upsert({
              where: { id: builtMovement.id },
              create: builtMovement.data,
              update: builtMovement.data,
            });
          }
          return { savedItem, savedMovement };
        });

        return NextResponse.json({
          success: true,
          item: formatItem(result.savedItem),
          movement: result.savedMovement ? formatStockMovement(result.savedMovement) : null,
        });
      }

      // 1b. Delete Item (FK-safe: blocks if referenced by bookings, cleans up ledger movements in transaction)
      case 'delete_item': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) {
          return NextResponse.json({ success: false, error: 'Missing item id' }, { status: 400 });
        }

        const existingItem = await prisma.crockeryItem.findFirst({
          where: { id, businessId: bizWhere },
          select: { id: true },
        });
        if (!existingItem) {
          return NextResponse.json({ success: true, deletedId: id });
        }

        const bookingRefCount = await prisma.crockeryBookingItem.count({
          where: { itemId: id },
        });
        if (bookingRefCount > 0) {
          return NextResponse.json(
            {
              success: false,
              error: 'Cannot delete this item because it is referenced in existing bookings.',
            },
            { status: 409 }
          );
        }

        await prisma.$transaction(async (tx) => {
          await tx.crockeryStockMovement.deleteMany({
            where: { itemId: id },
          });
          await tx.crockeryItem.deleteMany({
            where: { id, businessId: bizWhere },
          });
        });

        return NextResponse.json({ success: true, deletedId: id });
      }

      // 1c. Batch Stock Import (Transactional: upserts items first, then records movements)
      case 'batch_stock_import': {
        const rawItems = Array.isArray(payload.items) ? payload.items : [];
        const rawMovements = Array.isArray(payload.movements) ? payload.movements : [];
        if (rawItems.length === 0 && rawMovements.length === 0) {
          return NextResponse.json(
            { success: false, error: 'batch_stock_import requires at least one item or movement' },
            { status: 400 }
          );
        }

        const builtItems: Extract<ReturnType<typeof buildItemUpsertData>, { ok: true }>[] = [];
        for (const it of rawItems) {
          const built = buildItemUpsertData(it, canonicalBizId);
          if (!built.ok) {
            return NextResponse.json({ success: false, error: built.error }, { status: 400 });
          }
          builtItems.push(built);
        }

        const builtMovements: Extract<ReturnType<typeof buildMovementCreateData>, { ok: true }>[] = [];
        for (const mv of rawMovements) {
          const built = buildMovementCreateData(mv, canonicalBizId);
          if (!built.ok) {
            return NextResponse.json({ success: false, error: built.error }, { status: 400 });
          }
          builtMovements.push(built);
        }

        await prisma.$transaction(
          async (tx) => {
            await runInChunks(builtItems, 20, (bi) =>
              tx.crockeryItem.upsert({
                where: { id: bi.id },
                create: bi.create,
                update: bi.update,
              })
            );
            await runInChunks(builtMovements, 20, (bm) =>
              tx.crockeryStockMovement.upsert({
                where: { id: bm.id },
                create: bm.data,
                update: bm.data,
              })
            );
          },
          { maxWait: 5000, timeout: 20000 }
        );

        return NextResponse.json({
          success: true,
          itemCount: builtItems.length,
          movementCount: builtMovements.length,
        });
      }

      // 2. Upsert Customer
      case 'upsert_customer': {
        const builtCust = buildCustomerUpsertData(payload, canonicalBizId);
        if (!builtCust) {
          return NextResponse.json(
            { success: false, error: 'Customer id and name are required' },
            { status: 400 }
          );
        }

        const saved = await prisma.crockeryCustomer.upsert({
          where: { id: builtCust.id },
          create: builtCust.create,
          update: builtCust.update,
        });
        return NextResponse.json({ success: true, customer: formatCustomer(saved) });
      }

      // 2a. Delete Customer (Owner & Manager only, FK-safe: blocks if referenced in bookings)
      case 'delete_customer': {
        if (!(await isManagerOrOwnerAuthorized())) {
          return NextResponse.json(
            { success: false, error: 'Only Owner or Manager can delete customers.' },
            { status: 403 }
          );
        }

        const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
        if (!id) {
          return NextResponse.json({ success: false, error: 'Missing customer id' }, { status: 400 });
        }

        const existingCustomer = await prisma.crockeryCustomer.findFirst({
          where: { id, businessId: bizWhere },
          select: { id: true },
        });
        if (!existingCustomer) {
          return NextResponse.json({ success: true, deletedId: id });
        }

        const bookingRefCount = await prisma.crockeryBooking.count({
          where: { customerId: id },
        });
        if (bookingRefCount > 0) {
          return NextResponse.json(
            {
              success: false,
              error: 'Cannot delete this customer because they have existing bookings.',
            },
            { status: 409 }
          );
        }

        await prisma.$transaction(async (tx) => {
          await tx.crockeryCustomerRate.deleteMany({
            where: { customerId: id },
          });
          await tx.crockeryCustomer.deleteMany({
            where: { id, businessId: bizWhere },
          });
        });

        return NextResponse.json({ success: true, deletedId: id });
      }

      // 2b. Upsert Customer-Wise Rate Card (Owner & Manager only)
      case 'upsert_customer_rates': {
        if (!(await isManagerOrOwnerAuthorized())) {
          return NextResponse.json(
            { success: false, error: 'Only Owner or Manager can edit customer rate cards.' },
            { status: 403 }
          );
        }

        const customerId = typeof payload?.customerId === 'string' ? payload.customerId.trim() : '';
        const mode: 'replace' | 'merge' = payload?.mode === 'merge' ? 'merge' : 'replace';
        const rawRates = Array.isArray(payload?.rates) ? payload.rates : [];

        if (!customerId) {
          return NextResponse.json(
            { success: false, error: 'customerId is required' },
            { status: 400 }
          );
        }

        const existingCustomer = await prisma.crockeryCustomer.findFirst({
          where: { id: customerId, businessId: { in: [canonicalBizId, 'crockery-rental', 'horeca-essentials', '2'] } },
          select: { id: true },
        });
        if (!existingCustomer) {
          return NextResponse.json(
            { success: false, error: 'Customer not found for this business.' },
            { status: 404 }
          );
        }

        const cleanMap = new Map<string, number>();
        for (const r of rawRates) {
          const itemId = typeof r?.itemId === 'string' ? r.itemId.trim() : '';
          const parsedRate = Number(r?.rate);
          if (!itemId || !Number.isFinite(parsedRate) || parsedRate < 0) {
            return NextResponse.json(
              { success: false, error: 'Each rate entry requires a valid itemId and non-negative rate.' },
              { status: 400 }
            );
          }
          cleanMap.set(itemId, Math.round(parsedRate * 100) / 100);
        }

        const itemIds = Array.from(cleanMap.keys());
        const rateEntries = Array.from(cleanMap.entries());
        const savedRates = await prisma.$transaction(
          async (tx) => {
            if (mode === 'replace') {
              if (itemIds.length === 0) {
                await tx.crockeryCustomerRate.deleteMany({
                  where: { customerId },
                });
              } else {
                await tx.crockeryCustomerRate.deleteMany({
                  where: { customerId, itemId: { notIn: itemIds } },
                });
              }
            }

            await runInChunks(rateEntries, 25, ([itemId, rate]) =>
              tx.crockeryCustomerRate.upsert({
                where: {
                  customerItemRateUnique: {
                    customerId,
                    itemId,
                  },
                },
                create: {
                  id: `rate-${customerId}-${itemId}`,
                  businessId: canonicalBizId,
                  customerId,
                  itemId,
                  rate,
                },
                update: {
                  rate,
                },
              })
            );

            return tx.crockeryCustomerRate.findMany({
              where: { customerId },
            });
          },
          { maxWait: 5000, timeout: 20000 }
        );

        return NextResponse.json({
          success: true,
          customerRates: savedRates.map(formatCustomerRate),
        });
      }

      // 3. Upsert Booking (including line items atomically)
      case 'upsert_booking': {
        const booking: Booking = payload;

        const savedBooking = await prisma.$transaction(async (tx) => {
          const b = await tx.crockeryBooking.upsert({
            where: { id: booking.id },
            create: {
              id: booking.id,
              businessId: canonicalBizId,
              bookingNumber: booking.booking_number,
              customerId: booking.customer_id || null,
              customerName: booking.customer_name,
              customerPhone: booking.customer_phone || '',
              customerAddress: booking.customer_address || '',
              eventType: booking.event_type,
              eventDate: booking.event_date,
              deliveryDate: booking.delivery_date,
              expectedReturnDate: booking.expected_return_date,
              actualReturnDate: booking.actual_return_date || null,
              venueName: booking.venue_name,
              venueAddress: booking.venue_address || '',
              contactPerson: booking.contact_person || null,
              status: booking.status,
              transportCharge: booking.transport_charge || 0,
              discount: booking.discount || 0,
              advancePaid: booking.advance_paid || 0,
              securityDeposit: booking.security_deposit || 0,
              damageCharge: booking.damage_charge || 0,
              lateFee: booking.late_fee || 0,
              notes: booking.notes || null,
              dispatchedAt: booking.dispatched_at ? new Date(booking.dispatched_at) : null,
              returnedAt: booking.returned_at ? new Date(booking.returned_at) : null,
              dispatchedBy: booking.dispatched_by || null,
              vehicleDetails: booking.vehicle_details || null,
              signatureDispatch: booking.signature_dispatch || null,
              signatureReturn: booking.signature_return || null,
            },
            update: {
              customerName: booking.customer_name,
              customerPhone: booking.customer_phone || '',
              customerAddress: booking.customer_address || '',
              eventType: booking.event_type,
              eventDate: booking.event_date,
              deliveryDate: booking.delivery_date,
              expectedReturnDate: booking.expected_return_date,
              actualReturnDate: booking.actual_return_date || null,
              venueName: booking.venue_name,
              venueAddress: booking.venue_address || '',
              contactPerson: booking.contact_person || null,
              status: booking.status,
              transportCharge: booking.transport_charge,
              discount: booking.discount,
              advancePaid: booking.advance_paid,
              securityDeposit: booking.security_deposit,
              damageCharge: booking.damage_charge,
              lateFee: booking.late_fee,
              notes: booking.notes || null,
              dispatchedAt: booking.dispatched_at ? new Date(booking.dispatched_at) : null,
              returnedAt: booking.returned_at ? new Date(booking.returned_at) : null,
              dispatchedBy: booking.dispatched_by || null,
              vehicleDetails: booking.vehicle_details || null,
              signatureDispatch: booking.signature_dispatch || null,
              signatureReturn: booking.signature_return || null,
            },
          });

          // Sync booking items: delete existing lines and re-insert atomically
          await tx.crockeryBookingItem.deleteMany({
            where: { bookingId: booking.id },
          });

          if (Array.isArray(booking.items) && booking.items.length > 0) {
            await tx.crockeryBookingItem.createMany({
              data: booking.items.map((bi, idx) => {
                const isCustomLine = Boolean(bi.is_custom || !bi.item_id || bi.item_id.startsWith('custom-'));
                return {
                  id: bi.id || `${booking.id}-${isCustomLine ? `custom-${idx}` : bi.item_id}`,
                  businessId: canonicalBizId,
                  bookingId: booking.id,
                  itemId: isCustomLine ? null : bi.item_id,
                  itemName: bi.item_name,
                category: bi.category,
                packSize: bi.pack_size || 1,
                quantity: bi.quantity || 1,
                dispatchedQuantity: bi.dispatched_quantity || 0,
                returnedGood: bi.returned_good || 0,
                returnedBroken: bi.returned_broken || 0,
                returnedMissing: bi.returned_missing || 0,
                rateSnapshot: bi.rate_snapshot || 0,
                rentBasis: bi.rent_basis || 'per_day',
                replacementCostSnapshot: bi.replacement_cost_snapshot || 0,
                damageGrade: bi.damage_grade || null,
                };
              }),
            });
          }

          return b;
        });

        return NextResponse.json({ success: true, bookingId: savedBooking.id });
      }

      // 4. Upsert Invoice (including invoice lines atomically)
      case 'upsert_invoice': {
        const inv: Invoice = payload;
        const cleanId = typeof inv.id === 'string' ? inv.id.trim() : '';
        const cleanInvNumber = typeof inv.invoice_number === 'string' ? inv.invoice_number.trim() : '';
        const cleanCustomerName = typeof inv.customer_name === 'string' ? inv.customer_name.trim() : '';
        if (!cleanId || !cleanInvNumber || !cleanCustomerName) {
          return NextResponse.json(
            { success: false, error: 'Invoice id, invoice_number, and customer_name are required.' },
            { status: 400 }
          );
        }
        const safeRentDays = Math.max(1, Math.round(Number(inv.rent_days) || 1));
        const parsedIssuedAt = inv.issued_at ? new Date(inv.issued_at) : new Date();
        const safeIssuedAt = Number.isNaN(parsedIssuedAt.getTime()) ? new Date() : parsedIssuedAt;
        const cleanFinancialYear =
          typeof inv.financial_year === 'string' && inv.financial_year.trim()
            ? inv.financial_year.trim()
            : '2026-27';
        const savedInvoice = await prisma.$transaction(async (tx) => {
          const validBooking =
            inv.booking_id && !inv.booking_id.startsWith('direct-')
              ? await tx.crockeryBooking.findUnique({
                  where: { id: inv.booking_id },
                  select: { id: true },
                })
              : null;
          const resolvedBookingId = validBooking ? validBooking.id : null;

          const i = await tx.crockeryInvoice.upsert({
            where: { id: cleanId },
            create: {
              id: cleanId,
              businessId: canonicalBizId,
              firm: inv.firm || 'someshwar',
              invoiceNumber: cleanInvNumber,
              financialYear: cleanFinancialYear,
              bookingId: resolvedBookingId,
              bookingNumber: inv.booking_number || 'DIRECT',
              customerName: cleanCustomerName,
              customerPhone: inv.customer_phone || '',
              customerAddress: inv.customer_address || '',
              customerGstin: inv.customer_gstin || null,
              consigneeName: inv.consignee_name || null,
              consigneeAddress: inv.consignee_address || null,
              consigneeGstin: inv.consignee_gstin || null,
              deliveryNote: inv.delivery_note || null,
              dispatchDocNo: inv.dispatch_doc_no || null,
              deliveryDate: inv.delivery_date || '',
              returnDate: inv.return_date || '',
              eventDate: inv.event_date || null,
              rentDays: safeRentDays,
              rentAmount: Number(inv.rent_amount) || 0,
              transportCharge: Number(inv.transport_charge) || 0,
              damageAmount: Number(inv.damage_amount) || 0,
              lateFee: Number(inv.late_fee) || 0,
              discount: Number(inv.discount) || 0,
              roundOff: Number(inv.round_off) || 0,
              taxAmount: Number(inv.tax_amount) || 0,
              taxRate: Number(inv.tax_rate) || 0,
              totalAmount: Number(inv.total_amount) || 0,
              advancePaid: Number(inv.advance_paid) || 0,
              balanceDue: Number(inv.balance_due) || 0,
              status: inv.status || 'draft',
              issuedAt: safeIssuedAt,
              issuedBy: inv.issued_by || 'Billing Staff',
              remarks: inv.remarks || null,
            },
            update: {
              firm: inv.firm || 'someshwar',
              invoiceNumber: cleanInvNumber,
              financialYear: cleanFinancialYear,
              bookingId: resolvedBookingId,
              bookingNumber: inv.booking_number || 'DIRECT',
              customerName: cleanCustomerName,
              customerPhone: inv.customer_phone || '',
              customerAddress: inv.customer_address || '',
              customerGstin: inv.customer_gstin || null,
              consigneeName: inv.consignee_name || null,
              consigneeAddress: inv.consignee_address || null,
              consigneeGstin: inv.consignee_gstin || null,
              deliveryNote: inv.delivery_note || null,
              dispatchDocNo: inv.dispatch_doc_no || null,
              deliveryDate: inv.delivery_date || '',
              returnDate: inv.return_date || '',
              eventDate: inv.event_date || null,
              rentDays: safeRentDays,
              rentAmount: Number(inv.rent_amount) || 0,
              transportCharge: Number(inv.transport_charge) || 0,
              damageAmount: Number(inv.damage_amount) || 0,
              lateFee: Number(inv.late_fee) || 0,
              discount: Number(inv.discount) || 0,
              roundOff: Number(inv.round_off) || 0,
              taxAmount: Number(inv.tax_amount) || 0,
              taxRate: Number(inv.tax_rate) || 0,
              totalAmount: Number(inv.total_amount) || 0,
              advancePaid: Number(inv.advance_paid) || 0,
              balanceDue: Number(inv.balance_due) || 0,
              status: inv.status || 'draft',
              issuedAt: safeIssuedAt,
              issuedBy: inv.issued_by || 'Billing Staff',
              remarks: inv.remarks || null,
            },
          });

          // Sync lines atomically
          await tx.crockeryInvoiceLine.deleteMany({
            where: { invoiceId: cleanId },
          });

          if (Array.isArray(inv.lines) && inv.lines.length > 0) {
            await tx.crockeryInvoiceLine.createMany({
              data: inv.lines.map((l, index) => ({
                id: l.id || `il-${cleanId}-${index}`,
                businessId: canonicalBizId,
                invoiceId: cleanId,
                description: l.description,
                particulars: l.particulars || null,
                hsnSac: l.hsn_sac || '997319',
                quantity: Math.max(1, Math.round(Number(l.quantity) || 1)),
                rate: Number(l.rate) || 0,
                per: l.per || 'Nos',
                days: Math.max(1, Math.round(Number(l.days) || 1)),
                amount: Number(l.amount) || 0,
                type: l.type || 'rent',
              })),
            });
          }

          return i;
        });

        return NextResponse.json({ success: true, invoiceId: savedInvoice.id });
      }

      // 4b. Delete Invoice (Owner & Manager only, scoped across all legacy businessId aliases)
      case 'delete_invoice': {
        if (!(await isManagerOrOwnerAuthorized())) {
          return NextResponse.json(
            { success: false, error: 'Only Owner or Manager can delete invoices.' },
            { status: 403 }
          );
        }
        const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
        if (!id) {
          return NextResponse.json({ success: false, error: 'Missing invoice id' }, { status: 400 });
        }
        await prisma.crockeryInvoice.deleteMany({
          where: { id, businessId: bizWhere },
        });
        return NextResponse.json({ success: true, deletedId: id });
      }

      // 5. Record Payment
      case 'record_payment': {
        const p: Payment = payload;
        const cleanCustomerName = typeof p.customer_name === 'string' ? p.customer_name.trim() : '';
        const cleanAmount = Number(p.amount);
        const direction = p.direction === 'refund' ? 'refund' : 'received';
        if (!cleanCustomerName || !Number.isFinite(cleanAmount) || cleanAmount <= 0) {
          return NextResponse.json(
            { success: false, error: 'Payment requires valid customer_name and positive amount.' },
            { status: 400 }
          );
        }
        const paymentId = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `pay-${Date.now()}`;
        const validBooking =
          p.booking_id && !p.booking_id.startsWith('direct-')
            ? await prisma.crockeryBooking.findUnique({
                where: { id: p.booking_id },
                select: { id: true },
              })
            : null;
        const paymentData = {
          businessId: canonicalBizId,
          bookingId: validBooking ? validBooking.id : null,
          bookingNumber: p.booking_number || 'DIRECT',
          customerId: p.customer_id || null,
          customerName: cleanCustomerName,
          amount: Math.round(cleanAmount * 100) / 100,
          method: p.method || 'UPI',
          reference: p.reference || null,
          notes: p.notes || null,
          date: p.date || new Date().toISOString(),
          receivedBy: p.received_by || 'Staff',
          direction,
        };
        const saved = await prisma.crockeryPayment.upsert({
          where: { id: paymentId },
          create: { id: paymentId, ...paymentData },
          update: paymentData,
        });
        return NextResponse.json({ success: true, payment: formatPayment(saved) });
      }

      // 6. Record Stock Movement (Ledger)
      case 'add_stock_movement': {
        const built = buildMovementCreateData(payload, canonicalBizId);
        if (!built.ok) {
          return NextResponse.json({ success: false, error: built.error }, { status: 400 });
        }
        const saved = await prisma.crockeryStockMovement.upsert({
          where: { id: built.id },
          create: built.data,
          update: built.data,
        });
        return NextResponse.json({ success: true, movement: formatStockMovement(saved) });
      }

      // 7. Update Business Profile
      case 'update_profile': {
        const prof: BusinessProfile = payload;
        const saved = await prisma.crockeryBusinessProfile.upsert({
          where: { businessId: canonicalBizId },
          create: {
            businessId: canonicalBizId,
            name: prof.name,
            tagline: prof.tagline,
            phone: prof.phone,
            altPhone: prof.alt_phone || '',
            email: prof.email,
            address: prof.address,
            gstin: prof.gstin || '',
            upiId: prof.upi_id || '',
            bankName: prof.bank_name || '',
            accountNumber: prof.account_number || '',
            ifsc: prof.ifsc || '',
            termsConditions: prof.terms_conditions,
            defaultPrepDays: prof.default_prep_days || 0,
            returnBufferDays: prof.return_buffer_days || 1,
            cleaningStageEnabled: prof.cleaning_stage_enabled !== false,
            lateFeeMultiplier: prof.late_fee_multiplier || 1.0,
            minAdvancePercent: prof.min_advance_percent || 25,
          },
          update: {
            name: prof.name,
            tagline: prof.tagline,
            phone: prof.phone,
            altPhone: prof.alt_phone || '',
            email: prof.email,
            address: prof.address,
            gstin: prof.gstin || '',
            upiId: prof.upi_id || '',
            bankName: prof.bank_name || '',
            accountNumber: prof.account_number || '',
            ifsc: prof.ifsc || '',
            termsConditions: prof.terms_conditions,
            defaultPrepDays: prof.default_prep_days,
            returnBufferDays: prof.return_buffer_days,
            cleaningStageEnabled: prof.cleaning_stage_enabled,
            lateFeeMultiplier: prof.late_fee_multiplier,
            minAdvancePercent: prof.min_advance_percent,
          },
        });
        return NextResponse.json({ success: true, profile: formatProfile(saved) });
      }

      // 8. Bulk Sync / State Save
      case 'bulk_sync': {
        const { items, customers } = payload;

        const builtItems: Extract<ReturnType<typeof buildItemUpsertData>, { ok: true }>[] = [];
        if (Array.isArray(items) && items.length > 0) {
          for (const item of items) {
            const built = buildItemUpsertData(item, canonicalBizId);
            if (!built.ok) {
              return NextResponse.json({ success: false, error: built.error }, { status: 400 });
            }
            builtItems.push(built);
          }
        }

        const builtCustomers: NonNullable<ReturnType<typeof buildCustomerUpsertData>>[] = [];
        if (Array.isArray(customers) && customers.length > 0) {
          for (const customer of customers) {
            const builtCust = buildCustomerUpsertData(customer, canonicalBizId);
            if (builtCust) {
              builtCustomers.push(builtCust);
            }
          }
        }

        await prisma.$transaction(
          async (tx) => {
            await runInChunks(builtItems, 20, (bi) =>
              tx.crockeryItem.upsert({
                where: { id: bi.id },
                create: bi.create,
                update: bi.update,
              })
            );

            await runInChunks(builtCustomers, 20, (bc) =>
              tx.crockeryCustomer.upsert({
                where: { id: bc.id },
                create: bc.create,
                update: bc.update,
              })
            );
          },
          { maxWait: 5000, timeout: 20000 }
        );

        return NextResponse.json({ success: true, message: 'Bulk sync completed' });
      }

      default:
        return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    }
  } catch (err: any) {
    console.error('Error in POST /api/crockery-rental/sync:', err);
    if (err?.code === 'P2002') {
      return NextResponse.json(
        { success: false, error: 'Duplicate record: an entry with this invoice or booking number already exists.' },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Database write error' },
      { status: 500 }
    );
  }
}
