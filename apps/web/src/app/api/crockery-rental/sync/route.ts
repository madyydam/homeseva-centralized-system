import { NextRequest, NextResponse } from 'next/server';
import { prisma, resolveBusinessId } from '@homeseva/db';
import { getCurrentSuperAdminSession, getCurrentStaffSession } from '@/lib/authSession';
import { serverErrorResponse } from '@/lib/apiSecurity';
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

type CrockeryCanonicalRole = 'owner' | 'manager' | 'accountant' | 'godown';

function normalizeServerCrockeryRole(rawRole?: string | null, isSuperAdmin = false): CrockeryCanonicalRole {
  if (isSuperAdmin) return 'owner';
  const r = String(rawRole || '').trim().toLowerCase();
  if (!r) return 'godown'; // Fail closed (B46)
  if (r.includes('super admin') || r.includes('super_admin') || r === 'owner' || r.startsWith('owner ')) {
    return 'owner';
  }
  if (r.includes('manager') || r === 'admin' || r.includes('director')) {
    return 'manager';
  }
  if (r.includes('billing') || r.includes('account') || r.includes('finance') || r.includes('invoic')) {
    return 'accountant';
  }
  // Fail closed to godown (lowest privilege operational role)
  return 'godown';
}

const ACTION_ALLOWED_ROLES: Record<string, CrockeryCanonicalRole[]> = {
  upsert_item: ['owner', 'manager', 'godown'],
  upsert_item_with_movement: ['owner', 'manager', 'godown'],
  delete_item: ['owner', 'manager'],
  batch_stock_import: ['owner', 'manager', 'godown'],
  upsert_customer: ['owner', 'manager', 'accountant'],
  delete_customer: ['owner', 'manager'],
  upsert_customer_rates: ['owner', 'manager'],
  upsert_booking: ['owner', 'manager', 'accountant'],
  dispatch_booking: ['owner', 'manager', 'godown'],
  return_booking: ['owner', 'manager', 'godown'],
  upsert_invoice: ['owner', 'manager', 'accountant'],
  delete_invoice: ['owner', 'manager'],
  record_payment: ['owner', 'manager', 'accountant'],
  add_stock_movement: ['owner', 'manager', 'godown'],
  update_profile: ['owner'],
  bulk_sync: ['owner', 'manager'],
  next_sequence: ['owner', 'manager', 'accountant', 'godown'],
};

async function getCrockeryActor(): Promise<{
  authorized: boolean;
  isSuperAdmin: boolean;
  role: CrockeryCanonicalRole;
  rawRole: string;
  actorName: string;
}> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) {
    return {
      authorized: true,
      isSuperAdmin: true,
      role: 'owner',
      rawRole: 'Super Admin',
      actorName: saSession.username || 'Super Admin',
    };
  }

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) {
    return { authorized: false, isSuperAdmin: false, role: 'godown', rawRole: '', actorName: '' };
  }

  const inVertical =
    staffSession.businessSlug === 'crockery-rental' ||
    (staffSession.businessSlug === 'horeca-essentials' && staffSession.subcompanySlug === 'crockery-rental');

  if (!inVertical) {
    return { authorized: false, isSuperAdmin: false, role: 'godown', rawRole: '', actorName: '' };
  }

  return {
    authorized: true,
    isSuperAdmin: false,
    role: normalizeServerCrockeryRole(staffSession.role, false),
    rawRole: staffSession.role || '',
    actorName: staffSession.memberName || staffSession.username || 'Staff',
  };
}

async function isAuthorized(): Promise<boolean> {
  return (await getCrockeryActor()).authorized;
}

async function isManagerOrOwnerAuthorized(): Promise<boolean> {
  const actor = await getCrockeryActor();
  return actor.authorized && (actor.isSuperAdmin || canManagerOrOwnerAccess(actor.rawRole));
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
    quantity: Number(l.quantity ?? 1),
    rate: Number(l.rate) || 0,
    per: l.per || 'Nos',
    days: Number(l.days ?? 1),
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
    customer_id: row.customerId || undefined,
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
    invoice_id: row.invoiceId || undefined,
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
    late_fee_multiplier: row.lateFeeMultiplier !== null && row.lateFeeMultiplier !== undefined && Number.isFinite(Number(row.lateFeeMultiplier)) ? Number(row.lateFeeMultiplier) : 1.0,
    min_advance_percent: row.minAdvancePercent !== null && row.minAdvancePercent !== undefined && Number.isFinite(Number(row.minAdvancePercent)) ? Number(row.minAdvancePercent) : 25,
  };
}

// GET: Authoritative fetch from PostgreSQL
export async function GET(req: NextRequest) {
  if (!(await isAuthorized())) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Active Crockery Rental session required' },
      { status: 401 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const ledgerLimit = Math.min(2000, Math.max(100, Number(searchParams.get('ledgerLimit')) || 500));
    const ledgerOffset = Math.max(0, Number(searchParams.get('ledgerOffset')) || 0);

    const canonicalBizId = await resolveBusinessId('horeca-essentials');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business workspace unavailable' }, { status: 404 });
    }
    const bizWhere = { in: [canonicalBizId, 'crockery-rental', 'horeca-essentials', '2'] };

    const [
      dbItems,
      dbCustomers,
      dbCustomerRates,
      dbBookings,
      dbLedger,
      ledgerTotal,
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
        skip: ledgerOffset,
        take: ledgerLimit,
      }),
      prisma.crockeryStockMovement.count({
        where: { businessId: bizWhere },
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
        ledgerTotal,
        ledgerTruncated: ledgerOffset + dbLedger.length < ledgerTotal,
        invoices: dbInvoices.map(formatInvoice),
        payments: dbPayments.map(formatPayment),
        packages: dbPackages.map(formatPackage),
        profile: formatProfile(dbProfile),
      },
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'GET /api/crockery-rental/sync', 'Failed to fetch from PostgreSQL.');
  }
}

function parseFiniteNonNegInt(val: unknown, fallback = 0): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) return null;
  return num;
}

function parseFiniteNonNegNum(val: unknown, fallback = 0): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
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
      ...(item.low_stock_threshold === undefined ? {} : { lowStockThreshold }),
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

  const id = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : `mov-${crypto.randomUUID()}`;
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

function buildBookingUpsertData(booking: any, canonicalBizId: string) {
  if (!booking || typeof booking !== 'object') {
    return { ok: false as const, error: 'Invalid booking payload' };
  }
  const id = typeof booking.id === 'string' ? booking.id.trim() : '';
  const bookingNumber = typeof booking.booking_number === 'string' ? booking.booking_number.trim() : '';
  const customerName = typeof booking.customer_name === 'string' ? booking.customer_name.trim() : '';
  if (!id || !bookingNumber || !customerName) {
    return { ok: false as const, error: 'Booking id, booking_number, and customer_name are required.' };
  }
  if (!Array.isArray(booking.items)) {
    return { ok: false as const, error: 'Booking items must be an array.' };
  }

  const transportCharge = parseFiniteNonNegNum(booking.transport_charge, 0);
  const discount = parseFiniteNonNegNum(booking.discount, 0);
  const advancePaid = parseFiniteNonNegNum(booking.advance_paid, 0);
  const securityDeposit = parseFiniteNonNegNum(booking.security_deposit, 0);
  const damageCharge = parseFiniteNonNegNum(booking.damage_charge, 0);
  const lateFee = parseFiniteNonNegNum(booking.late_fee, 0);
  if (
    transportCharge === null ||
    discount === null ||
    advancePaid === null ||
    securityDeposit === null ||
    damageCharge === null ||
    lateFee === null
  ) {
    return { ok: false as const, error: 'Booking monetary amounts must be valid non-negative numbers.' };
  }

  const parseOptDate = (val: unknown) => {
    if (!val) return null;
    const d = new Date(String(val));
    return Number.isNaN(d.getTime()) ? null : d;
  };

  return {
    ok: true as const,
    id,
    data: {
      bookingNumber,
      customerId: booking.customer_id || null,
      customerName,
      customerPhone: String(booking.customer_phone || ''),
      customerAddress: String(booking.customer_address || ''),
      eventType: String(booking.event_type || 'Wedding'),
      eventDate: String(booking.event_date || ''),
      deliveryDate: String(booking.delivery_date || ''),
      expectedReturnDate: String(booking.expected_return_date || ''),
      actualReturnDate: booking.actual_return_date ? String(booking.actual_return_date) : null,
      venueName: String(booking.venue_name || ''),
      venueAddress: String(booking.venue_address || ''),
      contactPerson: booking.contact_person ? String(booking.contact_person) : null,
      status: String(booking.status || 'Quotation'),
      transportCharge,
      discount,
      advancePaid,
      securityDeposit,
      damageCharge,
      lateFee,
      notes: booking.notes ? String(booking.notes) : null,
      dispatchedAt: parseOptDate(booking.dispatched_at),
      returnedAt: parseOptDate(booking.returned_at),
      dispatchedBy: booking.dispatched_by ? String(booking.dispatched_by) : null,
      vehicleDetails: booking.vehicle_details ? String(booking.vehicle_details) : null,
      signatureDispatch: booking.signature_dispatch ? String(booking.signature_dispatch) : null,
      signatureReturn: booking.signature_return ? String(booking.signature_return) : null,
    },
    businessId: canonicalBizId,
    items: booking.items,
  };
}

const ALLOWED_BIZ_ALIASES = (canonicalBizId: string) => [canonicalBizId, 'crockery-rental', 'horeca-essentials', '2'];

function assertOwned(existing: { businessId: string } | null | undefined, canonicalBizId: string): boolean {
  if (!existing) return true;
  return ALLOWED_BIZ_ALIASES(canonicalBizId).includes(existing.businessId);
}

// POST: Direct mutations into PostgreSQL
export async function POST(req: NextRequest) {
  const actor = await getCrockeryActor();
  if (!actor.authorized) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Active Crockery Rental session required' },
      { status: 401 }
    );
  }

  try {
    const canonicalBizId = await resolveBusinessId('horeca-essentials');
    if (!canonicalBizId) {
      return NextResponse.json({ success: false, error: 'Business workspace unavailable' }, { status: 404 });
    }
    const bizWhere = { in: ALLOWED_BIZ_ALIASES(canonicalBizId) };
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || typeof body.action !== 'string' || !body.action.trim()) {
      return NextResponse.json({ success: false, error: 'Missing or invalid action' }, { status: 400 });
    }
    const { action, payload } = body;
    if (payload === undefined || payload === null || typeof payload !== 'object') {
      return NextResponse.json({ success: false, error: 'Missing or invalid payload' }, { status: 400 });
    }

    // Explicit default-deny RBAC action matrix (B03, B37)
    const allowedRoles = ACTION_ALLOWED_ROLES[action];
    if (!allowedRoles) {
      return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    }
    if (!actor.isSuperAdmin && !allowedRoles.includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: `Forbidden: Role "${actor.rawRole || actor.role}" cannot perform "${action}".` },
        { status: 403 }
      );
    }

    switch (action) {
      // 0. Atomic server-side sequence generator per firm+FY+kind (B55)
      case 'next_sequence': {
        const scopeKey = typeof payload.scopeKey === 'string' ? payload.scopeKey.trim().slice(0, 80) : '';
        const rawMinStart = payload.minStart === undefined || payload.minStart === null ? 1 : Number(payload.minStart);
        const minStart = Number.isFinite(rawMinStart) && rawMinStart >= 1 ? Math.floor(rawMinStart) : 1;
        if (!scopeKey) {
          return NextResponse.json({ success: false, error: 'scopeKey is required' }, { status: 400 });
        }
        const rows = await prisma.$queryRaw<Array<{ last_value: number }>>`
          INSERT INTO public.crockery_sequences (business_id, scope_key, last_value, updated_at)
          VALUES (${canonicalBizId}, ${scopeKey}, ${minStart}, NOW())
          ON CONFLICT (business_id, scope_key) DO UPDATE SET
            last_value = GREATEST(public.crockery_sequences.last_value + 1, ${minStart}),
            updated_at = NOW()
          RETURNING last_value;
        `;
        const nextVal = rows[0]?.last_value ?? minStart;
        return NextResponse.json({ success: true, value: nextVal });
      }

      // 1. Upsert / Add Item (enforces stock bucket conservation — B03/B47)
      case 'upsert_item': {
        const built = buildItemUpsertData(payload, canonicalBizId);
        if (!built.ok) {
          return NextResponse.json({ success: false, error: built.error }, { status: 400 });
        }
        const bucketSum = built.create.inGodown + built.create.outOnRent + built.create.inCleaning + built.create.writtenOff;
        if (bucketSum !== built.create.totalQuantity) {
          return NextResponse.json(
            {
              success: false,
              error: `Stock conservation failed for "${built.create.name}": buckets sum (${bucketSum}) != total_quantity (${built.create.totalQuantity}).`,
            },
            { status: 400 }
          );
        }
        const saved = await prisma.$transaction(async (tx) => {
          const existing = await tx.crockeryItem.findUnique({ where: { id: built.id }, select: { businessId: true } });
          if (!assertOwned(existing, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');
          return tx.crockeryItem.upsert({
            where: { id: built.id },
            create: built.create,
            update: built.update,
          });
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
        const bucketSum =
          builtItem.create.inGodown +
          builtItem.create.outOnRent +
          builtItem.create.inCleaning +
          builtItem.create.writtenOff;
        if (bucketSum !== builtItem.create.totalQuantity) {
          return NextResponse.json(
            {
              success: false,
              error: `Stock conservation failed for "${builtItem.create.name}": buckets sum (${bucketSum}) != total_quantity (${builtItem.create.totalQuantity}).`,
            },
            { status: 400 }
          );
        }
        const builtMovement = movement ? buildMovementCreateData(movement, canonicalBizId) : null;
        if (builtMovement && !builtMovement.ok) {
          return NextResponse.json({ success: false, error: builtMovement.error }, { status: 400 });
        }

        const result = await prisma.$transaction(async (tx) => {
          const existingItem = await tx.crockeryItem.findUnique({ where: { id: builtItem.id }, select: { businessId: true } });
          if (!assertOwned(existingItem, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');
          const savedItem = await tx.crockeryItem.upsert({
            where: { id: builtItem.id },
            create: builtItem.create,
            update: builtItem.update,
          });
          let savedMovement: any = null;
          if (builtMovement && builtMovement.ok) {
            const existingMov = await tx.crockeryStockMovement.findUnique({ where: { id: builtMovement.id }, select: { businessId: true } });
            if (!assertOwned(existingMov, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');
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

      // 1b. Delete Item (Owner/Manager only via matrix, FK-safe)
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
          where: { itemId: id, businessId: bizWhere },
        });
        if (bookingRefCount > 0) {
          return NextResponse.json(
            { success: false, error: 'Cannot delete this item because it is referenced in existing bookings.' },
            { status: 409 }
          );
        }

        await prisma.$transaction(async (tx) => {
          await tx.crockeryStockMovement.deleteMany({
            where: { itemId: id, businessId: bizWhere },
          });
          await tx.crockeryItem.deleteMany({
            where: { id, businessId: bizWhere },
          });
        });

        return NextResponse.json({ success: true, deletedId: id });
      }

      // 1c. Batch Stock Import (Transactional + conservation checks — B03, B36)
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
          const sum = built.create.inGodown + built.create.outOnRent + built.create.inCleaning + built.create.writtenOff;
          if (sum !== built.create.totalQuantity) {
            return NextResponse.json(
              {
                success: false,
                error: `Stock conservation failed for "${built.create.name}": buckets sum (${sum}) != total_quantity (${built.create.totalQuantity}).`,
              },
              { status: 400 }
            );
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
            const itemIds = builtItems.map((bi) => bi.id);
            if (itemIds.length > 0) {
              const existingItems = await tx.crockeryItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, businessId: true } });
              if (existingItems.some((e) => !assertOwned(e, canonicalBizId))) throw new Error('FORBIDDEN_TENANT');
            }
            await runInChunks(builtItems, 20, (bi) =>
              tx.crockeryItem.upsert({
                where: { id: bi.id },
                create: bi.create,
                update: bi.update,
              })
            );
            const movIds = builtMovements.map((bm) => bm.id);
            if (movIds.length > 0) {
              const existingMovs = await tx.crockeryStockMovement.findMany({ where: { id: { in: movIds } }, select: { id: true, businessId: true } });
              if (existingMovs.some((e) => !assertOwned(e, canonicalBizId))) throw new Error('FORBIDDEN_TENANT');
            }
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

        const saved = await prisma.$transaction(async (tx) => {
          const existing = await tx.crockeryCustomer.findUnique({ where: { id: builtCust.id }, select: { businessId: true } });
          if (!assertOwned(existing, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');
          return tx.crockeryCustomer.upsert({
            where: { id: builtCust.id },
            create: builtCust.create,
            update: builtCust.update,
          });
        });
        return NextResponse.json({ success: true, customer: formatCustomer(saved) });
      }

      // 2a. Delete Customer
      case 'delete_customer': {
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
          where: { customerId: id, businessId: bizWhere },
        });
        if (bookingRefCount > 0) {
          return NextResponse.json(
            { success: false, error: 'Cannot delete this customer because they have existing bookings.' },
            { status: 409 }
          );
        }

        await prisma.$transaction(async (tx) => {
          await tx.crockeryCustomerRate.deleteMany({
            where: { customerId: id, businessId: bizWhere },
          });
          await tx.crockeryCustomer.deleteMany({
            where: { id, businessId: bizWhere },
          });
        });

        return NextResponse.json({ success: true, deletedId: id });
      }

      // 2b. Upsert Customer-Wise Rate Card
      case 'upsert_customer_rates': {
        const customerId = typeof payload?.customerId === 'string' ? payload.customerId.trim() : '';
        const mode: 'replace' | 'merge' = payload?.mode === 'merge' ? 'merge' : 'replace';
        const rawRates = Array.isArray(payload?.rates) ? payload.rates : [];

        if (!customerId) {
          return NextResponse.json({ success: false, error: 'customerId is required' }, { status: 400 });
        }

        const existingCustomer = await prisma.crockeryCustomer.findFirst({
          where: { id: customerId, businessId: bizWhere },
          select: { id: true },
        });
        if (!existingCustomer) {
          return NextResponse.json({ success: false, error: 'Customer not found for this business.' }, { status: 404 });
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
        if (itemIds.length > 0) {
          const validItems = await prisma.crockeryItem.findMany({
            where: { id: { in: itemIds }, businessId: bizWhere },
            select: { id: true },
          });
          if (validItems.length !== itemIds.length) {
            return NextResponse.json(
              { success: false, error: 'One or more item IDs do not belong to this business.' },
              { status: 403 }
            );
          }
        }
        const savedRates = await prisma.$transaction(
          async (tx) => {
            if (mode === 'replace') {
              await tx.crockeryCustomerRate.deleteMany({
                where: itemIds.length === 0
                  ? { customerId, businessId: bizWhere }
                  : { customerId, businessId: bizWhere, itemId: { notIn: itemIds } },
              });
            }

            await runInChunks(rateEntries, 25, ([itemId, rate]) =>
              tx.crockeryCustomerRate.upsert({
                where: { customerItemRateUnique: { customerId, itemId } },
                create: {
                  id: `rate-${customerId}-${itemId}`,
                  businessId: canonicalBizId,
                  customerId,
                  itemId,
                  rate,
                },
                update: { rate },
              })
            );

            return tx.crockeryCustomerRate.findMany({ where: { customerId, businessId: bizWhere } });
          },
          { maxWait: 5000, timeout: 20000 }
        );

        return NextResponse.json({ success: true, customerRates: savedRates.map(formatCustomerRate) });
      }

      // 3. Upsert Booking (validated + includes customerId on update + tenant check — B36, B49)
      case 'upsert_booking': {
        const builtBooking = buildBookingUpsertData(payload, canonicalBizId);
        if (!builtBooking.ok) {
          return NextResponse.json({ success: false, error: builtBooking.error }, { status: 400 });
        }

        const savedBooking = await prisma.$transaction(async (tx) => {
          const existing = await tx.crockeryBooking.findUnique({ where: { id: builtBooking.id }, select: { businessId: true } });
          if (!assertOwned(existing, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');

          if (builtBooking.data.customerId) {
            const cust = await tx.crockeryCustomer.findFirst({
              where: { id: builtBooking.data.customerId, businessId: bizWhere },
              select: { id: true },
            });
            if (!cust) throw new Error('CUSTOMER_NOT_FOUND');
          }

          const catalogItemIds: string[] = Array.from(
            new Set<string>(
              builtBooking.items
                .filter((bi: any) => !bi.is_custom && bi.item_id && !String(bi.item_id).startsWith('custom-'))
                .map((bi: any) => String(bi.item_id))
            )
          );
          if (catalogItemIds.length > 0) {
            const ownedItems = await tx.crockeryItem.findMany({
              where: { id: { in: catalogItemIds }, businessId: bizWhere },
              select: { id: true },
            });
            if (ownedItems.length !== catalogItemIds.length) throw new Error('FORBIDDEN_TENANT');
          }

          const biIds = builtBooking.items
            .map((bi: any) => (typeof bi.id === 'string' && bi.id.trim() ? bi.id.trim() : null))
            .filter((x: string | null): x is string => Boolean(x));
          if (biIds.length > 0) {
            const exBi = await tx.crockeryBookingItem.findMany({
              where: { id: { in: biIds } },
              select: { businessId: true },
            });
            if (exBi.some((e) => !assertOwned(e, canonicalBizId))) throw new Error('FORBIDDEN_TENANT');
          }

          const b = await tx.crockeryBooking.upsert({
            where: { id: builtBooking.id },
            create: {
              id: builtBooking.id,
              businessId: canonicalBizId,
              ...builtBooking.data,
            },
            update: builtBooking.data,
          });

          await tx.crockeryBookingItem.deleteMany({
            where: { bookingId: builtBooking.id, businessId: bizWhere },
          });

          if (builtBooking.items.length > 0) {
            await tx.crockeryBookingItem.createMany({
              data: builtBooking.items.map((bi: any, idx: number) => {
                const isCustomLine = Boolean(bi.is_custom || !bi.item_id || String(bi.item_id).startsWith('custom-'));
                return {
                  id: bi.id || `${builtBooking.id}-${isCustomLine ? `custom-${idx}` : bi.item_id}`,
                  businessId: canonicalBizId,
                  bookingId: builtBooking.id,
                  itemId: isCustomLine ? null : String(bi.item_id),
                  itemName: String(bi.item_name || 'Item'),
                  category: String(bi.category || 'other'),
                  packSize: Math.max(1, Math.floor(Number(bi.pack_size) || 1)),
                  quantity: Math.max(0, Math.floor(Number(bi.quantity) || 0)),
                  dispatchedQuantity: Math.max(0, Math.floor(Number(bi.dispatched_quantity) || 0)),
                  returnedGood: Math.max(0, Math.floor(Number(bi.returned_good) || 0)),
                  returnedBroken: Math.max(0, Math.floor(Number(bi.returned_broken) || 0)),
                  returnedMissing: Math.max(0, Math.floor(Number(bi.returned_missing) || 0)),
                  rateSnapshot: Math.max(0, Number(bi.rate_snapshot) || 0),
                  rentBasis: bi.rent_basis === 'per_event' ? 'per_event' : 'per_day',
                  replacementCostSnapshot: Math.max(0, Number(bi.replacement_cost_snapshot) || 0),
                  damageGrade: bi.damage_grade || null,
                };
              }),
            });
          }

          return b;
        });

        return NextResponse.json({ success: true, bookingId: savedBooking.id });
      }

      // 3a. Atomic Dispatch Booking (status guard + stock availability check — B47)
      case 'dispatch_booking': {
        const bookingId = typeof payload.bookingId === 'string' ? payload.bookingId.trim() : '';
        const lines: Array<{ bookingItemId: string; dispatchQty: number }> = Array.isArray(payload.lines) ? payload.lines : [];
        const vehicleDetails = typeof payload.vehicleDetails === 'string' ? payload.vehicleDetails.trim() : '';
        const signatureDispatch = typeof payload.signatureDispatch === 'string' ? payload.signatureDispatch : null;
        if (!bookingId || lines.length === 0) {
          return NextResponse.json({ success: false, error: 'bookingId and lines are required.' }, { status: 400 });
        }

        const result = await prisma.$transaction(async (tx) => {
          const booking = await tx.crockeryBooking.findFirst({
            where: { id: bookingId, businessId: bizWhere },
            include: { items: true },
          });
          if (!booking) throw new Error('BOOKING_NOT_FOUND');
          if (booking.status !== 'Confirmed' && booking.status !== 'Quotation' && booking.status !== 'Enquiry') {
            throw new Error(`INVALID_STATUS:Cannot dispatch booking in status "${booking.status}".`);
          }

          const seenLineIds = new Set<string>();
          for (const line of lines) {
            const lineId = typeof line?.bookingItemId === 'string' ? line.bookingItemId.trim() : '';
            if (!lineId || seenLineIds.has(lineId)) {
              throw new Error('INVALID_QTY:Duplicate or missing bookingItemId in dispatch payload.');
            }
            seenLineIds.add(lineId);
            const rawQty = Number(line.dispatchQty);
            if (!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 0) {
              throw new Error('INVALID_QTY:Dispatch quantity must be a non-negative integer.');
            }
            const qty = rawQty;
            const bi = booking.items.find((x) => x.id === lineId);
            if (!bi) throw new Error(`LINE_NOT_FOUND:${lineId}`);

            if (bi.itemId && qty > 0) {
              const dec = await tx.crockeryItem.updateMany({
                where: { id: bi.itemId, businessId: bizWhere, inGodown: { gte: qty } },
                data: { inGodown: { decrement: qty }, outOnRent: { increment: qty } },
              });
              if (dec.count === 0) {
                throw new Error(`INSUFFICIENT_STOCK:${bi.itemName}`);
              }
              await tx.crockeryStockMovement.create({
                data: {
                  id: `mov-${crypto.randomUUID()}`,
                  businessId: canonicalBizId,
                  itemId: bi.itemId,
                  itemName: bi.itemName,
                  type: 'DISPATCH',
                  quantity: qty,
                  bucketFrom: 'in_godown',
                  bucketTo: 'out_on_rent',
                  bookingId: booking.id,
                  bookingNumber: booking.bookingNumber,
                  user: actor.actorName,
                  reason: `Dispatched to ${booking.venueName}`,
                },
              });
            }

            await tx.crockeryBookingItem.update({
              where: { id: bi.id },
              data: { dispatchedQuantity: qty },
            });
          }

          const updated = await tx.crockeryBooking.update({
            where: { id: booking.id },
            data: {
              status: 'Dispatched',
              dispatchedAt: new Date(),
              dispatchedBy: actor.actorName,
              vehicleDetails: vehicleDetails || booking.vehicleDetails,
              signatureDispatch: signatureDispatch || booking.signatureDispatch,
            },
            include: { items: true },
          });
          return updated;
        });

        return NextResponse.json({ success: true, booking: formatBooking(result) });
      }

      // 3b. Atomic Return Booking (status guard + stock conservation — B47)
      case 'return_booking': {
        const bookingId = typeof payload.bookingId === 'string' ? payload.bookingId.trim() : '';
        const lines: Array<{ bookingItemId: string; good: number; broken: number; missing: number; damageGrade?: string | null }> = Array.isArray(payload.lines) ? payload.lines : [];
        const actualReturnDate = typeof payload.actualReturnDate === 'string' ? payload.actualReturnDate.trim() : '';
        const damageCharge = parseFiniteNonNegNum(payload.damageCharge, 0);
        const lateFee = parseFiniteNonNegNum(payload.lateFee, 0);
        const signatureReturn = typeof payload.signatureReturn === 'string' ? payload.signatureReturn : null;
        const returnNotes = typeof payload.notes === 'string' ? payload.notes : null;
        if (!bookingId || lines.length === 0) {
          return NextResponse.json({ success: false, error: 'bookingId and lines are required.' }, { status: 400 });
        }
        if (damageCharge === null || lateFee === null) {
          return NextResponse.json({ success: false, error: 'damageCharge and lateFee must be valid non-negative numbers.' }, { status: 400 });
        }

        const result = await prisma.$transaction(async (tx) => {
          const booking = await tx.crockeryBooking.findFirst({
            where: { id: bookingId, businessId: bizWhere },
            include: { items: true },
          });
          if (!booking) throw new Error('BOOKING_NOT_FOUND');
          if (booking.status !== 'Dispatched' && booking.status !== 'Overdue') {
            throw new Error(`INVALID_STATUS:Cannot return booking in status "${booking.status}".`);
          }

          const seenLineIds = new Set<string>();
          for (const line of lines) {
            const lineId = typeof line?.bookingItemId === 'string' ? line.bookingItemId.trim() : '';
            if (!lineId || seenLineIds.has(lineId)) {
              throw new Error('INVALID_QTY:Duplicate or missing bookingItemId in return payload.');
            }
            seenLineIds.add(lineId);
            const rawGood = Number(line.good);
            const rawBroken = Number(line.broken);
            const rawMissing = Number(line.missing);
            if (
              !Number.isFinite(rawGood) || !Number.isInteger(rawGood) || rawGood < 0 ||
              !Number.isFinite(rawBroken) || !Number.isInteger(rawBroken) || rawBroken < 0 ||
              !Number.isFinite(rawMissing) || !Number.isInteger(rawMissing) || rawMissing < 0
            ) {
              throw new Error('INVALID_QTY:Return counts (good, broken, missing) must be non-negative integers.');
            }
            const good = rawGood;
            const broken = rawBroken;
            const missing = rawMissing;
            const totalBack = good + broken + missing;
            const bi = booking.items.find((x) => x.id === lineId);
            if (!bi) throw new Error(`LINE_NOT_FOUND:${lineId}`);

            const maxExpected = bi.dispatchedQuantity;
            if (totalBack !== maxExpected) {
              throw new Error(`RETURN_EXCEEDS_DISPATCH:Return total (${totalBack}) for "${bi.itemName}" must equal dispatched quantity (${maxExpected}).`);
            }

            if (bi.itemId && totalBack > 0) {
              const dec = await tx.crockeryItem.updateMany({
                where: { id: bi.itemId, businessId: bizWhere, outOnRent: { gte: totalBack } },
                data: {
                  outOnRent: { decrement: totalBack },
                  inCleaning: { increment: good },
                  writtenOff: { increment: broken + missing },
                },
              });
              if (dec.count === 0) throw new Error(`INSUFFICIENT_OUT_STOCK:${bi.itemName}`);
              if (good > 0) {
                await tx.crockeryStockMovement.create({
                  data: {
                    id: `mov-${crypto.randomUUID()}`,
                    businessId: canonicalBizId,
                    itemId: bi.itemId,
                    itemName: bi.itemName,
                    type: 'RETURN_GOOD',
                    quantity: good,
                    bucketFrom: 'out_on_rent',
                    bucketTo: 'in_cleaning',
                    bookingId: booking.id,
                    bookingNumber: booking.bookingNumber,
                    user: actor.actorName,
                    reason: 'Returned in good condition',
                  },
                });
              }
              if (broken > 0) {
                await tx.crockeryStockMovement.create({
                  data: {
                    id: `mov-${crypto.randomUUID()}`,
                    businessId: canonicalBizId,
                    itemId: bi.itemId,
                    itemName: bi.itemName,
                    type: 'RETURN_BROKEN',
                    quantity: broken,
                    bucketFrom: 'out_on_rent',
                    bucketTo: 'written_off',
                    bookingId: booking.id,
                    bookingNumber: booking.bookingNumber,
                    user: actor.actorName,
                    reason: 'Returned broken',
                  },
                });
              }
              if (missing > 0) {
                await tx.crockeryStockMovement.create({
                  data: {
                    id: `mov-${crypto.randomUUID()}`,
                    businessId: canonicalBizId,
                    itemId: bi.itemId,
                    itemName: bi.itemName,
                    type: 'RETURN_MISSING',
                    quantity: missing,
                    bucketFrom: 'out_on_rent',
                    bucketTo: 'written_off',
                    bookingId: booking.id,
                    bookingNumber: booking.bookingNumber,
                    user: actor.actorName,
                    reason: 'Reported missing on return',
                  },
                });
              }
            }

            await tx.crockeryBookingItem.update({
              where: { id: bi.id },
              data: {
                returnedGood: good,
                returnedBroken: broken,
                returnedMissing: missing,
                ...(line.damageGrade ? { damageGrade: line.damageGrade } : {}),
              },
            });
          }

          return tx.crockeryBooking.update({
            where: { id: booking.id },
            data: {
              status: 'Returned',
              actualReturnDate: actualReturnDate || booking.actualReturnDate,
              returnedAt: new Date(),
              damageCharge,
              lateFee,
              signatureReturn: signatureReturn || booking.signatureReturn,
              ...(returnNotes !== null ? { notes: returnNotes } : {}),
            },
            include: { items: true },
          });
        });

        return NextResponse.json({ success: true, booking: formatBooking(result) });
      }

      // 4. Upsert Invoice (Decimal qty/days + customerId + tenant check — B36, B49, B59)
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
          const existingInv = await tx.crockeryInvoice.findUnique({ where: { id: cleanId }, select: { businessId: true } });
          if (!assertOwned(existingInv, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');

          const validBooking =
            inv.booking_id && !inv.booking_id.startsWith('direct-')
              ? await tx.crockeryBooking.findFirst({
                  where: { id: inv.booking_id, businessId: bizWhere },
                  select: { id: true },
                })
              : null;
          const resolvedBookingId = validBooking ? validBooking.id : null;

          const resolvedCustomerId = typeof inv.customer_id === 'string' && inv.customer_id.trim() ? inv.customer_id.trim() : null;
          if (resolvedCustomerId) {
            const cust = await tx.crockeryCustomer.findFirst({
              where: { id: resolvedCustomerId, businessId: bizWhere },
              select: { id: true },
            });
            if (!cust) throw new Error('CUSTOMER_NOT_FOUND');
          }

          const lineIds = Array.isArray(inv.lines)
            ? inv.lines.map((l) => (typeof l.id === 'string' && l.id.trim() ? l.id.trim() : null)).filter((x): x is string => Boolean(x))
            : [];
          if (lineIds.length > 0) {
            const exLines = await tx.crockeryInvoiceLine.findMany({
              where: { id: { in: lineIds } },
              select: { businessId: true },
            });
            if (exLines.some((e) => !assertOwned(e, canonicalBizId))) throw new Error('FORBIDDEN_TENANT');
          }

          const invData = {
            firm: inv.firm || 'someshwar',
            invoiceNumber: cleanInvNumber,
            financialYear: cleanFinancialYear,
            bookingId: resolvedBookingId,
            bookingNumber: inv.booking_number || 'DIRECT',
            customerId: resolvedCustomerId,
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
            rentAmount: Math.max(0, Number(inv.rent_amount) || 0),
            transportCharge: Math.max(0, Number(inv.transport_charge) || 0),
            damageAmount: Math.max(0, Number(inv.damage_amount) || 0),
            lateFee: Math.max(0, Number(inv.late_fee) || 0),
            discount: Math.max(0, Number(inv.discount) || 0),
            roundOff: Number.isFinite(Number(inv.round_off)) ? Number(inv.round_off) : 0,
            taxAmount: Math.max(0, Number(inv.tax_amount) || 0),
            taxRate: Math.max(0, Number(inv.tax_rate) || 0),
            totalAmount: Math.max(0, Number(inv.total_amount) || 0),
            advancePaid: Math.max(0, Number(inv.advance_paid) || 0),
            balanceDue: Math.max(0, Number(inv.balance_due) || 0),
            status: inv.status || 'draft',
            issuedAt: safeIssuedAt,
            issuedBy: inv.issued_by || actor.actorName || 'Billing Staff',
            remarks: inv.remarks || null,
          };

          const i = await tx.crockeryInvoice.upsert({
            where: { id: cleanId },
            create: { id: cleanId, businessId: canonicalBizId, ...invData },
            update: invData,
          });

          await tx.crockeryInvoiceLine.deleteMany({
            where: { invoiceId: cleanId, businessId: bizWhere },
          });

          if (Array.isArray(inv.lines) && inv.lines.length > 0) {
            await tx.crockeryInvoiceLine.createMany({
              data: inv.lines.map((l, index) => {
                const parsedQty = Number(l.quantity);
                const safeQty = Number.isFinite(parsedQty) && parsedQty >= 0 ? Math.round(parsedQty * 100) / 100 : 1;
                const parsedDays = Number(l.days);
                const safeDays = Number.isFinite(parsedDays) && parsedDays > 0 ? Math.round(parsedDays * 100) / 100 : 1;
                return {
                  id: l.id || `il-${cleanId}-${index}`,
                  businessId: canonicalBizId,
                  invoiceId: cleanId,
                  description: String(l.description || 'Item'),
                  particulars: l.particulars || null,
                  hsnSac: l.hsn_sac || '997319',
                  quantity: safeQty,
                  rate: Math.max(0, Number(l.rate) || 0),
                  per: l.per || 'Nos',
                  days: safeDays,
                  amount: Math.max(0, Number(l.amount) || 0),
                  type: l.type || 'rent',
                };
              }),
            });
          }

          return i;
        });

        return NextResponse.json({ success: true, invoiceId: savedInvoice.id });
      }

      // 4b. Delete Invoice
      case 'delete_invoice': {
        const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
        if (!id) {
          return NextResponse.json({ success: false, error: 'Missing invoice id' }, { status: 400 });
        }
        await prisma.crockeryInvoice.deleteMany({
          where: { id, businessId: bizWhere },
        });
        return NextResponse.json({ success: true, deletedId: id });
      }

      // 5. Record Payment (persists invoiceId — B02 + tenant ownership check — B36)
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
        const paymentId = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `pay-${crypto.randomUUID()}`;

        const saved = await prisma.$transaction(async (tx) => {
          const existingPay = await tx.crockeryPayment.findUnique({ where: { id: paymentId }, select: { businessId: true } });
          if (!assertOwned(existingPay, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');

          const hasExplicitBooking = Boolean(p.booking_id && !p.booking_id.startsWith('direct-'));
          const validBooking = hasExplicitBooking
            ? await tx.crockeryBooking.findFirst({
                where: { id: p.booking_id, businessId: bizWhere },
                select: { id: true },
              })
            : null;
          if (hasExplicitBooking && !validBooking) {
            throw new Error('BOOKING_NOT_FOUND');
          }

          const hasExplicitInvoice = Boolean(p.invoice_id && typeof p.invoice_id === 'string' && p.invoice_id.trim());
          const validInvoice = hasExplicitInvoice
            ? await tx.crockeryInvoice.findFirst({
                where: { id: p.invoice_id!.trim(), businessId: bizWhere },
                select: { id: true },
              })
            : null;
          if (hasExplicitInvoice && !validInvoice) {
            throw new Error('INVOICE_NOT_FOUND');
          }

          const paymentData = {
            businessId: canonicalBizId,
            bookingId: validBooking ? validBooking.id : null,
            invoiceId: validInvoice ? validInvoice.id : null,
            bookingNumber: p.booking_number || 'DIRECT',
            customerId: p.customer_id || null,
            customerName: cleanCustomerName,
            amount: Math.round(cleanAmount * 100) / 100,
            method: p.method || 'UPI',
            reference: p.reference || null,
            notes: p.notes || null,
            date: p.date || new Date().toISOString(),
            receivedBy: p.received_by || actor.actorName || 'Staff',
            direction,
          };

          return tx.crockeryPayment.upsert({
            where: { id: paymentId },
            create: { id: paymentId, ...paymentData },
            update: paymentData,
          });
        });

        return NextResponse.json({ success: true, payment: formatPayment(saved) });
      }

      // 6. Record Stock Movement (Ledger)
      case 'add_stock_movement': {
        const built = buildMovementCreateData(payload, canonicalBizId);
        if (!built.ok) {
          return NextResponse.json({ success: false, error: built.error }, { status: 400 });
        }
        const saved = await prisma.$transaction(async (tx) => {
          const existing = await tx.crockeryStockMovement.findUnique({ where: { id: built.id }, select: { businessId: true } });
          if (!assertOwned(existing, canonicalBizId)) throw new Error('FORBIDDEN_TENANT');
          return tx.crockeryStockMovement.upsert({
            where: { id: built.id },
            create: built.data,
            update: built.data,
          });
        });
        return NextResponse.json({ success: true, movement: formatStockMovement(saved) });
      }

      // 7. Update Business Profile (owner only via matrix — B03, preserves 0 with ?? — B54)
      case 'update_profile': {
        const prof: BusinessProfile = payload;
        const prepDays = parseFiniteNonNegInt(prof.default_prep_days, 0);
        const returnBufDays = parseFiniteNonNegInt(prof.return_buffer_days, 1);
        const lateMult = parseFiniteNonNegNum(prof.late_fee_multiplier, 1.0);
        const minAdvPct = parseFiniteNonNegNum(prof.min_advance_percent, 25);
        if (prepDays === null || returnBufDays === null || lateMult === null || minAdvPct === null || minAdvPct > 100) {
          return NextResponse.json(
            { success: false, error: 'Profile numeric settings must be valid non-negative numbers (min_advance_percent <= 100).' },
            { status: 400 }
          );
        }

        const saved = await prisma.crockeryBusinessProfile.upsert({
          where: { businessId: canonicalBizId },
          create: {
            businessId: canonicalBizId,
            name: String(prof.name || initialBusinessProfile.name),
            tagline: String(prof.tagline || ''),
            phone: String(prof.phone || ''),
            altPhone: String(prof.alt_phone || ''),
            email: String(prof.email || ''),
            address: String(prof.address || ''),
            gstin: String(prof.gstin || ''),
            upiId: String(prof.upi_id || ''),
            bankName: String(prof.bank_name || ''),
            accountNumber: String(prof.account_number || ''),
            ifsc: String(prof.ifsc || ''),
            termsConditions: String(prof.terms_conditions || initialBusinessProfile.terms_conditions),
            defaultPrepDays: prepDays,
            returnBufferDays: returnBufDays,
            cleaningStageEnabled: prof.cleaning_stage_enabled !== false,
            lateFeeMultiplier: lateMult,
            minAdvancePercent: minAdvPct,
          },
          update: {
            name: String(prof.name || initialBusinessProfile.name),
            tagline: String(prof.tagline || ''),
            phone: String(prof.phone || ''),
            altPhone: String(prof.alt_phone || ''),
            email: String(prof.email || ''),
            address: String(prof.address || ''),
            gstin: String(prof.gstin || ''),
            upiId: String(prof.upi_id || ''),
            bankName: String(prof.bank_name || ''),
            accountNumber: String(prof.account_number || ''),
            ifsc: String(prof.ifsc || ''),
            termsConditions: String(prof.terms_conditions || initialBusinessProfile.terms_conditions),
            defaultPrepDays: prepDays,
            returnBufferDays: returnBufDays,
            cleaningStageEnabled: prof.cleaning_stage_enabled !== false,
            lateFeeMultiplier: lateMult,
            minAdvancePercent: minAdvPct,
          },
        });
        return NextResponse.json({ success: true, profile: formatProfile(saved) });
      }

      // 8. Bulk Sync / State Save (owner/manager only + ownership check)
      case 'bulk_sync': {
        const { items, customers } = payload;

        const builtItems: Extract<ReturnType<typeof buildItemUpsertData>, { ok: true }>[] = [];
        if (Array.isArray(items) && items.length > 0) {
          for (const item of items) {
            const built = buildItemUpsertData(item, canonicalBizId);
            if (!built.ok) {
              return NextResponse.json({ success: false, error: built.error }, { status: 400 });
            }
            const bucketSum = built.create.inGodown + built.create.outOnRent + built.create.inCleaning + built.create.writtenOff;
            if (bucketSum !== built.create.totalQuantity) {
              return NextResponse.json(
                {
                  success: false,
                  error: `Stock conservation failed for "${built.create.name}": buckets sum (${bucketSum}) != total_quantity (${built.create.totalQuantity}).`,
                },
                { status: 400 }
              );
            }
            builtItems.push(built);
          }
        }

        const builtCustomers: NonNullable<ReturnType<typeof buildCustomerUpsertData>>[] = [];
        if (Array.isArray(customers) && customers.length > 0) {
          for (const customer of customers) {
            const builtCust = buildCustomerUpsertData(customer, canonicalBizId);
            if (builtCust) builtCustomers.push(builtCust);
          }
        }

        await prisma.$transaction(
          async (tx) => {
            if (builtItems.length > 0) {
              const exItems = await tx.crockeryItem.findMany({ where: { id: { in: builtItems.map((i) => i.id) } }, select: { businessId: true } });
              if (exItems.some((e) => !assertOwned(e, canonicalBizId))) throw new Error('FORBIDDEN_TENANT');
            }
            if (builtCustomers.length > 0) {
              const exCusts = await tx.crockeryCustomer.findMany({ where: { id: { in: builtCustomers.map((c) => c.id) } }, select: { businessId: true } });
              if (exCusts.some((e) => !assertOwned(e, canonicalBizId))) throw new Error('FORBIDDEN_TENANT');
            }
            await runInChunks(builtItems, 20, (bi) =>
              tx.crockeryItem.upsert({ where: { id: bi.id }, create: bi.create, update: bi.update })
            );
            await runInChunks(builtCustomers, 20, (bc) =>
              tx.crockeryCustomer.upsert({ where: { id: bc.id }, create: bc.create, update: bc.update })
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
    if (err instanceof Error) {
      if (err.message === 'FORBIDDEN_TENANT') {
        return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant record access denied.' }, { status: 403 });
      }
      if (err.message === 'BOOKING_NOT_FOUND') {
        return NextResponse.json({ success: false, error: 'Booking not found.' }, { status: 404 });
      }
      if (err.message === 'INVOICE_NOT_FOUND') {
        return NextResponse.json({ success: false, error: 'Invoice not found for this business.' }, { status: 404 });
      }
      if (err.message === 'CUSTOMER_NOT_FOUND') {
        return NextResponse.json({ success: false, error: 'Customer not found for this business.' }, { status: 404 });
      }
      if (err.message.startsWith('INVALID_STATUS:') || err.message.startsWith('INVALID_QTY:') || err.message.startsWith('LINE_NOT_FOUND:') || err.message.startsWith('RETURN_EXCEEDS_DISPATCH:')) {
        return NextResponse.json({ success: false, error: err.message.split(':').slice(1).join(':') }, { status: 400 });
      }
      if (err.message.startsWith('INSUFFICIENT_STOCK:')) {
        return NextResponse.json({ success: false, error: `Insufficient godown stock for "${err.message.slice(19)}".` }, { status: 409 });
      }
      if (err.message.startsWith('INSUFFICIENT_OUT_STOCK:')) {
        return NextResponse.json({ success: false, error: `Out-on-rent stock mismatch for "${err.message.slice(23)}".` }, { status: 409 });
      }
    }
    if (err?.code === 'P2002') {
      return NextResponse.json(
        { success: false, error: 'Duplicate record: an entry with this invoice or booking number already exists.' },
        { status: 409 }
      );
    }
    return serverErrorResponse(err, 'POST /api/crockery-rental/sync', 'Database write error.');
  }
}
