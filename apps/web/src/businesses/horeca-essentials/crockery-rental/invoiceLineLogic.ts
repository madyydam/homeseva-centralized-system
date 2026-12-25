import type { Customer, CustomerItemRate, InvoiceLine, Item, ItemCategory, RentBasis } from './types';

export interface EditableInvoiceLine {
  id: string;
  description: string;
  particulars?: string | undefined;
  hsn_sac: string;
  quantity: number;
  rate: number;
  per: string;
  days: number;
  amount: number;
  type: 'rent' | 'transport' | 'damage' | 'late_fee' | 'discount';
  isCustom?: boolean | undefined;
  catalogItemId?: string | undefined;
  hasCustomerRate?: boolean | undefined;
  hasManualRateOverride?: boolean | undefined;
}

export interface CatalogRateLookupOptions {
  customerRates?: CustomerItemRate[] | undefined;
  customerId?: string | undefined;
}

export interface CustomLineInput {
  description: string;
  hsn_sac?: string | undefined;
  quantity?: number | undefined;
  rate?: number | undefined;
  per?: string | undefined;
  days?: number | undefined;
}

export interface InvoiceFinancialSummary {
  itemsTotal: number;
  subtotal: number;
  gstAmount: number;
  roundOff: number;
  grandTotal: number;
  balanceDue: number;
}

export const RENTAL_SAC_CODE = '997319';
export const TRANSPORT_SAC_CODE = '996511';

export const INVOICE_UNIT_OPTIONS = ['Nos', 'Set', 'Pcs', 'Pair', 'Dozen', 'Kg', 'Trip', 'Day', 'Ls'] as const;

export interface HsnTaxBreakdownRow {
  hsnSac: string;
  taxableValue: number;
  halfTaxRate: number;
  cgstAmount: number;
  sgstAmount: number;
  totalTaxAmount: number;
}

const TRANSPORT_LABEL_RX = /transport\s*&?\s*logistics|delivery charges|road transport|freight/i;

/**
 * Resolves the authoritative GST SAC code for an invoice line:
 * - Transport / Logistics Delivery Charges -> 996511 (Road transport of goods)
 * - Crockery / Event Equipment Rental -> 997319 (or explicit custom HSN/SAC if set)
 */
export function resolveLineHsnSac(
  line: Pick<InvoiceLine, 'hsn_sac' | 'type' | 'description' | 'particulars'>
): string {
  const rawHsn = typeof line.hsn_sac === 'string' ? line.hsn_sac.trim() : '';
  const text = `${line.description || ''} ${line.particulars || ''}`;
  const isTransport = line.type === 'transport' || TRANSPORT_LABEL_RX.test(text);

  if (isTransport) {
    return !rawHsn || rawHsn === RENTAL_SAC_CODE ? TRANSPORT_SAC_CODE : rawHsn;
  }
  return rawHsn || RENTAL_SAC_CODE;
}

/**
 * Groups invoice lines by resolved HSN/SAC code for GST summary tables.
 */
export function groupInvoiceTaxByHsn(
  lines: InvoiceLine[],
  taxRate: number = 18
): HsnTaxBreakdownRow[] {
  const halfTaxRate = (Number(taxRate) || 0) / 2;
  const byHsn = new Map<string, number>();

  for (const line of lines) {
    if (!line || line.type === 'tax') continue;
    const hsn = resolveLineHsnSac(line);
    const amount = Number(line.amount) || 0;
    byHsn.set(hsn, (byHsn.get(hsn) || 0) + amount);
  }

  const rows: HsnTaxBreakdownRow[] = [];
  for (const [hsnSac, rawTaxable] of byHsn.entries()) {
    const taxableValue = Math.round(rawTaxable * 100) / 100;
    const totalTaxAmount = taxRate > 0 ? Math.round(taxableValue * (Number(taxRate) / 100) * 100) / 100 : 0;
    const cgstAmount = totalTaxAmount > 0 ? Math.round((totalTaxAmount / 2) * 100) / 100 : 0;
    const sgstAmount = Math.round((totalTaxAmount - cgstAmount) * 100) / 100;
    rows.push({
      hsnSac,
      taxableValue,
      halfTaxRate,
      cgstAmount,
      sgstAmount,
      totalTaxAmount,
    });
  }

  return rows;
}

/**
 * Customer Edit and Invoice Custom/Edit Product permissions apply to both Owner and Manager roles
 * (including DB role labels like "General Manager" or "Owner").
 */
export function canManagerOrOwnerAccess(role?: string | null): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  return (
    normalized === 'owner' ||
    normalized === 'manager' ||
    normalized === 'general manager' ||
    normalized === 'general_manager' ||
    normalized === 'super admin' ||
    normalized === 'super_admin' ||
    normalized === 'admin' ||
    normalized === 'director'
  );
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function computeLineAmount(quantity: number, rate: number, days: number): number {
  const safeQty = Number.isFinite(quantity) && quantity >= 0 ? quantity : 0;
  const safeRate = Number.isFinite(rate) && rate >= 0 ? rate : 0;
  const safeDays = Number.isFinite(days) && days >= 1 ? days : 1;
  return roundMoney(safeQty * safeRate * safeDays);
}

/**
 * Strips only legacy auto-generated quantity suffixes like "(100 pcs × ₹10/day)" or " 100nos @10per Nos X1day",
 * while preserving user-entered custom product parentheses such as "Dinner Plate (10 inch)" or "Bowl (250ml)".
 */
export function formatCleanInvoiceItemName(rawName: string): string {
  const text = (rawName || 'Item').trim();
  if (!text) return 'Item';
  return text
    .replace(/\s*\(\d+\s*(?:pcs|nos|sets?|×|x)[^)]*\)\s*$/i, '')
    .replace(/\s+\d+\s*nos\b\s*@.*$/i, '')
    .trim() || text;
}

export function filterCatalogItems(items: Item[], query: string, limit = 50): Item[] {
  const activeItems = items.filter((it) => it.active !== false);
  const q = query.trim().toLowerCase();
  const matched = !q
    ? activeItems
    : activeItems.filter((it) => {
        const nameMatch = it.name.toLowerCase().includes(q);
        const catMatch = it.category.toLowerCase().includes(q);
        return nameMatch || catMatch;
      });
  return matched.slice(0, limit);
}

export function filterSavedCustomers(customers: Customer[], query: string, limit = 30): Customer[] {
  const q = query.trim().toLowerCase();
  const matched = !q
    ? customers
    : customers.filter((c) => {
        return (
          (c.name || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.alt_phone || '').toLowerCase().includes(q) ||
          (c.gstin || '').toLowerCase().includes(q) ||
          (c.address || '').toLowerCase().includes(q) ||
          (c.shipping_address || '').toLowerCase().includes(q)
        );
      });
  return matched.slice(0, limit);
}

export function resolveCustomerRateForItem(
  customerRates: CustomerItemRate[],
  customerId: string | undefined,
  itemId: string
): { rate: number; hasCustomerRate: boolean } {
  if (!customerId || !itemId) {
    return { rate: 0, hasCustomerRate: false };
  }
  const match = customerRates.find((r) => r.customer_id === customerId && r.item_id === itemId);
  if (!match) {
    return { rate: 0, hasCustomerRate: false };
  }
  return { rate: Number(match.rate) || 0, hasCustomerRate: true };
}

export function buildLineFromCatalogItem(
  catalogItem: Item,
  rentDays: number,
  idSuffix?: string | undefined,
  rateOptions?: CatalogRateLookupOptions | undefined
): EditableInvoiceLine {
  const qty = catalogItem.pack_size && catalogItem.pack_size > 0 ? catalogItem.pack_size : 1;
  const resolved = rateOptions?.customerRates
    ? resolveCustomerRateForItem(rateOptions.customerRates, rateOptions.customerId, catalogItem.id)
    : { rate: Number(catalogItem.rent_per_day) || 0, hasCustomerRate: false };
  const days = catalogItem.rent_basis === 'per_event' ? 1 : Math.max(1, Number(rentDays) || 1);
  return {
    id: idSuffix || `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    description: catalogItem.name,
    particulars: catalogItem.name,
    hsn_sac: '997319',
    quantity: qty,
    rate: resolved.rate,
    per: 'Nos',
    days,
    amount: computeLineAmount(qty, resolved.rate, days),
    type: 'rent',
    isCustom: false,
    catalogItemId: catalogItem.id,
    hasCustomerRate: resolved.hasCustomerRate,
  };
}

export function buildCustomInvoiceLine(
  input: CustomLineInput,
  defaultRentDays: number,
  idSuffix?: string | undefined
): EditableInvoiceLine {
  const description = (input.description || '').trim() || 'Custom Rental Item';
  const qty = input.quantity !== undefined && Number.isFinite(input.quantity) && input.quantity >= 0 ? input.quantity : 1;
  const rate = input.rate !== undefined && Number.isFinite(input.rate) && input.rate >= 0 ? input.rate : 0;
  const days = input.days !== undefined && Number.isFinite(input.days) && input.days >= 1 ? input.days : Math.max(1, Number(defaultRentDays) || 1);
  const per = (input.per || 'Nos').trim() || 'Nos';
  const hsn = (input.hsn_sac || '997319').trim() || '997319';

  return {
    id: idSuffix || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    description,
    particulars: description,
    hsn_sac: hsn,
    quantity: qty,
    rate,
    per,
    days,
    amount: computeLineAmount(qty, rate, days),
    type: 'rent',
    isCustom: true,
    catalogItemId: undefined,
  };
}

export function applyLineUpdates(
  existing: EditableInvoiceLine,
  updates: Partial<EditableInvoiceLine>
): EditableInvoiceLine {
  const next: EditableInvoiceLine = {
    ...existing,
    ...updates,
  };

  if (updates.description !== undefined) {
    next.particulars = updates.description;
    // If a catalog item's name is manually edited without selecting a catalog item, mark as custom-edited
    if (updates.isCustom === undefined && existing.catalogItemId && updates.catalogItemId === undefined) {
      next.isCustom = true;
    }
  }
  if (updates.rate !== undefined && updates.hasManualRateOverride === undefined) {
    next.hasManualRateOverride = true;
  }

  const q = Number.isFinite(Number(next.quantity)) && Number(next.quantity) >= 0 ? Number(next.quantity) : 0;
  const r = Number.isFinite(Number(next.rate)) && Number(next.rate) >= 0 ? Number(next.rate) : 0;
  const d = Number.isFinite(Number(next.days)) && Number(next.days) >= 1 ? Number(next.days) : 1;

  next.quantity = q;
  next.rate = r;
  next.days = d;
  next.amount = computeLineAmount(q, r, d);
  return next;
}

export function swapLineWithCatalogItem(
  existing: EditableInvoiceLine,
  catalogItem: Item,
  defaultRentDays: number,
  rateOptions?: CatalogRateLookupOptions | undefined
): EditableInvoiceLine {
  const resolved = rateOptions?.customerRates
    ? resolveCustomerRateForItem(rateOptions.customerRates, rateOptions.customerId, catalogItem.id)
    : { rate: Number(catalogItem.rent_per_day) || 0, hasCustomerRate: false };
  const qty = existing.quantity > 0 ? existing.quantity : (catalogItem.pack_size || 1);
  const days = catalogItem.rent_basis === 'per_event' ? 1 : Math.max(1, existing.days || defaultRentDays || 1);
  return {
    ...existing,
    description: catalogItem.name,
    particulars: catalogItem.name,
    rate: resolved.rate,
    quantity: qty,
    days,
    amount: computeLineAmount(qty, resolved.rate, days),
    isCustom: false,
    catalogItemId: catalogItem.id,
    hasCustomerRate: resolved.hasCustomerRate,
    hasManualRateOverride: false,
  };
}

export function reapplyCustomerRatesToLines(
  lines: EditableInvoiceLine[],
  customerRates: CustomerItemRate[],
  customerId: string | undefined
): EditableInvoiceLine[] {
  return lines.map((line) => {
    if (line.isCustom || line.hasManualRateOverride || !line.catalogItemId) return line;
    const resolved = resolveCustomerRateForItem(customerRates, customerId, line.catalogItemId);
    return {
      ...line,
      rate: resolved.rate,
      hasCustomerRate: resolved.hasCustomerRate,
      amount: computeLineAmount(line.quantity, resolved.rate, line.days),
    };
  });
}

export function calculateInvoiceFinancials(params: {
  lineItems: Pick<EditableInvoiceLine, 'amount'>[];
  transportCharge: number;
  lateFee: number;
  damageAmount: number;
  discountAmount: number;
  taxRate: number;
  advancePaid: number;
}): InvoiceFinancialSummary {
  const itemsTotal = roundMoney(
    params.lineItems.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0)
  );
  const transport = Math.max(0, Number(params.transportCharge) || 0);
  const late = Math.max(0, Number(params.lateFee) || 0);
  const damage = Math.max(0, Number(params.damageAmount) || 0);
  const discount = Math.max(0, Number(params.discountAmount) || 0);
  const taxRate = Math.max(0, Number(params.taxRate) || 0);
  const advance = Math.max(0, Number(params.advancePaid) || 0);

  const subtotal = Math.max(0, roundMoney(itemsTotal + transport + late + damage - discount));
  const gstAmount = taxRate > 0 ? roundMoney((subtotal * taxRate) / 100) : 0;
  const rawTotal = subtotal + gstAmount;
  const grandTotal = Math.round(rawTotal);
  const roundOff = roundMoney(grandTotal - rawTotal);
  const balanceDue = Math.max(0, roundMoney(grandTotal - advance));

  return {
    itemsTotal,
    subtotal,
    gstAmount,
    roundOff,
    grandTotal,
    balanceDue,
  };
}

export function toPersistedInvoiceLines(lines: EditableInvoiceLine[]): InvoiceLine[] {
  return lines.map((li) => ({
    id: li.id,
    description: li.description.trim(),
    particulars: (li.particulars || li.description).trim(),
    hsn_sac: (li.hsn_sac || '997319').trim() || '997319',
    quantity: Math.max(0, Number(li.quantity) || 0),
    rate: Math.max(0, Number(li.rate) || 0),
    per: (li.per || 'Nos').trim() || 'Nos',
    days: Math.max(1, Number(li.days) || 1),
    amount: roundMoney(Number(li.amount) || 0),
    type: li.type,
  }));
}

// ---------------------------------------------------------------------------
// Rate Card Diff & Customer Duplicate Safeguards
// ---------------------------------------------------------------------------

export interface RateCardDiffEntry {
  itemId: string;
  itemName: string;
  oldRate?: number | undefined;
  newRate?: number | undefined;
}

export interface RateCardDiffSummary {
  added: RateCardDiffEntry[];
  modified: RateCardDiffEntry[];
  removed: RateCardDiffEntry[];
  unchangedCount: number;
}

/**
 * Computes the exact Added / Modified / Removed diff before saving a full (replace-mode) Customer Rate Card.
 */
export function computeRateCardDiff(
  existingRates: CustomerItemRate[],
  customerId: string,
  nextRates: { itemId: string; rate: number }[],
  catalogItems: Item[]
): RateCardDiffSummary {
  const itemNameMap = new Map<string, string>(catalogItems.map((it) => [it.id, it.name]));
  const existingMap = new Map<string, number>();
  for (const r of existingRates) {
    if (r.customer_id === customerId) {
      existingMap.set(r.item_id, roundMoney(Number(r.rate) || 0));
    }
  }

  const nextMap = new Map<string, number>();
  for (const entry of nextRates) {
    if (!entry.itemId) continue;
    nextMap.set(entry.itemId, roundMoney(Math.max(0, Number(entry.rate) || 0)));
  }

  const added: RateCardDiffEntry[] = [];
  const modified: RateCardDiffEntry[] = [];
  const removed: RateCardDiffEntry[] = [];
  let unchangedCount = 0;

  for (const [itemId, newRate] of nextMap.entries()) {
    const itemName = itemNameMap.get(itemId) || itemId;
    if (!existingMap.has(itemId)) {
      added.push({ itemId, itemName, newRate });
    } else {
      const oldRate = existingMap.get(itemId)!;
      if (oldRate !== newRate) {
        modified.push({ itemId, itemName, oldRate, newRate });
      } else {
        unchangedCount++;
      }
    }
  }

  for (const [itemId, oldRate] of existingMap.entries()) {
    if (!nextMap.has(itemId)) {
      removed.push({ itemId, itemName: itemNameMap.get(itemId) || itemId, oldRate });
    }
  }

  return { added, modified, removed, unchangedCount };
}

/**
 * Computes exact Added vs Overwritten entries when merging rates from an Invoice or Booking back to a Customer Rate Card.
 */
export function computeMergeRateDiff(
  existingRates: CustomerItemRate[],
  customerId: string | undefined,
  candidateRates: { itemId: string; itemName?: string | undefined; rate: number }[],
  catalogItems: Item[]
): { added: RateCardDiffEntry[]; modified: RateCardDiffEntry[]; effectiveRates: { itemId: string; rate: number }[] } {
  if (!customerId) {
    return { added: [], modified: [], effectiveRates: [] };
  }
  const itemNameMap = new Map<string, string>(catalogItems.map((it) => [it.id, it.name]));
  const existingMap = new Map<string, number>();
  for (const r of existingRates) {
    if (r.customer_id === customerId) {
      existingMap.set(r.item_id, roundMoney(Number(r.rate) || 0));
    }
  }

  const deduped = new Map<string, { itemName: string; rate: number }>();
  for (const cand of candidateRates) {
    if (!cand.itemId || !Number.isFinite(Number(cand.rate)) || Number(cand.rate) < 0) continue;
    deduped.set(cand.itemId, {
      itemName: cand.itemName || itemNameMap.get(cand.itemId) || cand.itemId,
      rate: roundMoney(Number(cand.rate)),
    });
  }

  const added: RateCardDiffEntry[] = [];
  const modified: RateCardDiffEntry[] = [];
  const effectiveRates: { itemId: string; rate: number }[] = [];

  for (const [itemId, { itemName, rate: newRate }] of deduped.entries()) {
    if (!existingMap.has(itemId)) {
      added.push({ itemId, itemName, newRate });
      effectiveRates.push({ itemId, rate: newRate });
    } else {
      const oldRate = existingMap.get(itemId)!;
      if (oldRate !== newRate) {
        modified.push({ itemId, itemName, oldRate, newRate });
        effectiveRates.push({ itemId, rate: newRate });
      }
    }
  }

  return { added, modified, effectiveRates };
}

export function findCustomerDuplicateWarning(
  customers: Customer[],
  excludeCustomerId: string | undefined,
  name: string,
  phone: string
): string | null {
  const cleanName = name.trim().toLowerCase();
  const cleanDigits = phone.replace(/\D/g, '');

  for (const c of customers) {
    if (excludeCustomerId && c.id === excludeCustomerId) continue;
    const otherDigits = (c.phone || '').replace(/\D/g, '');
    if (cleanDigits.length >= 6 && otherDigits === cleanDigits) {
      return `Phone "${c.phone}" already belongs to saved customer "${c.name}".`;
    }
    if (cleanName && c.name.trim().toLowerCase() === cleanName) {
      return `Another customer named "${c.name}" (${c.phone}) already exists.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Booking Line Builders, Search, Custom Products & Customer-Rate Sync Helpers
// ---------------------------------------------------------------------------

export interface EditableBookingLine {
  lineId: string;
  itemId: string; // Real catalog Item.id, or "custom-..." for custom items
  itemName: string;
  category: ItemCategory;
  packSize: number;
  quantity: number;
  unitRate: number;
  rentBasis: RentBasis;
  replacementCostSnapshot: number;
  isCustom: boolean;
  hasCustomerRate: boolean;
  hasManualRateOverride: boolean;
}

export function buildBookingLineFromCatalog(
  catalogItem: Item,
  rateOptions?: CatalogRateLookupOptions | undefined,
  quantity?: number | undefined,
  lineId?: string | undefined
): EditableBookingLine {
  const resolved = rateOptions?.customerRates
    ? resolveCustomerRateForItem(rateOptions.customerRates, rateOptions.customerId, catalogItem.id)
    : { rate: Number(catalogItem.rent_per_day) || 0, hasCustomerRate: false };

  const defaultQty = catalogItem.pack_size > 0 ? catalogItem.pack_size * 4 : 50;
  const qty = quantity !== undefined && Number.isFinite(quantity) && quantity >= 1 ? Math.round(quantity) : defaultQty;

  return {
    lineId: lineId || `bl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    itemId: catalogItem.id,
    itemName: catalogItem.name,
    category: catalogItem.category || 'other',
    packSize: Math.max(1, catalogItem.pack_size || 1),
    quantity: qty,
    unitRate: resolved.rate,
    rentBasis: catalogItem.rent_basis || 'per_day',
    replacementCostSnapshot: Number(catalogItem.replacement_cost) || 0,
    isCustom: false,
    hasCustomerRate: resolved.hasCustomerRate,
    hasManualRateOverride: false,
  };
}

export function buildCustomBookingLine(input: {
  itemName: string;
  category?: ItemCategory | undefined;
  packSize?: number | undefined;
  quantity?: number | undefined;
  unitRate?: number | undefined;
  rentBasis?: RentBasis | undefined;
}): EditableBookingLine {
  const uid = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    lineId: `bl-${uid}`,
    itemId: uid,
    itemName: input.itemName.trim() || 'Custom Item',
    category: input.category || 'other',
    packSize: Math.max(1, Math.round(Number(input.packSize) || 1)),
    quantity: Math.max(1, Math.round(Number(input.quantity) || 1)),
    unitRate: roundMoney(Math.max(0, Number(input.unitRate) || 0)),
    rentBasis: input.rentBasis === 'per_event' ? 'per_event' : 'per_day',
    replacementCostSnapshot: 0,
    isCustom: true,
    hasCustomerRate: false,
    hasManualRateOverride: true,
  };
}

export function applyBookingLineUpdates(
  line: EditableBookingLine,
  updates: Partial<Pick<EditableBookingLine, 'itemName' | 'quantity' | 'unitRate' | 'rentBasis' | 'hasManualRateOverride'>>
): EditableBookingLine {
  const nextQty =
    updates.quantity !== undefined
      ? Math.max(1, Math.round(Number(updates.quantity) || 1))
      : line.quantity;
  const nextRate =
    updates.unitRate !== undefined
      ? roundMoney(Math.max(0, Number(updates.unitRate) || 0))
      : line.unitRate;
  const manualOverride =
    updates.hasManualRateOverride !== undefined
      ? updates.hasManualRateOverride
      : updates.unitRate !== undefined
      ? true
      : line.hasManualRateOverride;

  return {
    ...line,
    ...updates,
    quantity: nextQty,
    unitRate: nextRate,
    hasManualRateOverride: manualOverride,
  };
}

export function swapBookingLineWithCatalog(
  existing: EditableBookingLine,
  catalogItem: Item,
  rateOptions?: CatalogRateLookupOptions | undefined
): EditableBookingLine {
  const resolved = rateOptions?.customerRates
    ? resolveCustomerRateForItem(rateOptions.customerRates, rateOptions.customerId, catalogItem.id)
    : { rate: Number(catalogItem.rent_per_day) || 0, hasCustomerRate: false };

  return {
    ...existing,
    itemId: catalogItem.id,
    itemName: catalogItem.name,
    category: catalogItem.category || 'other',
    packSize: Math.max(1, catalogItem.pack_size || 1),
    quantity: existing.quantity > 0 ? existing.quantity : (catalogItem.pack_size || 1),
    unitRate: resolved.rate,
    rentBasis: catalogItem.rent_basis || 'per_day',
    replacementCostSnapshot: Number(catalogItem.replacement_cost) || 0,
    isCustom: false,
    hasCustomerRate: resolved.hasCustomerRate,
    hasManualRateOverride: false,
  };
}

export function reapplyCustomerRatesToBookingLines(
  lines: EditableBookingLine[],
  customerRates: CustomerItemRate[],
  customerId: string | undefined
): EditableBookingLine[] {
  return lines.map((line) => {
    if (line.isCustom || line.hasManualRateOverride) return line;
    const resolved = resolveCustomerRateForItem(customerRates, customerId, line.itemId);
    return {
      ...line,
      unitRate: resolved.rate,
      hasCustomerRate: resolved.hasCustomerRate,
    };
  });
}
