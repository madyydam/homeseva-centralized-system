import type {
  Item,
  ItemCategory,
  RentBasis,
  StockMovement,
  StockMovementType,
  UserRole,
} from './types';

export interface CreateItemInput {
  id?: string | undefined;
  name: string;
  category: ItemCategory;
  pack_size: number;
  rent_per_day: number;
  rent_basis: RentBasis;
  replacement_cost: number;
  opening_quantity?: number | undefined;
  total_quantity?: number | undefined;
  active?: boolean | undefined;
  image?: string | undefined;
  low_stock_threshold?: number | undefined;
}

export interface CreateItemResult {
  item: Item;
  openingMovement: StockMovement | null;
}

export interface ApplyStockMovementParams {
  type: StockMovementType;
  quantity: number;
  reason: string;
  movementId?: string;
}

export type ApplyStockMovementResult =
  | { ok: true; item: Item; movement: StockMovement }
  | { ok: false; error: string };

export type ExcelMovementType = 'PURCHASE' | 'RETURN_BROKEN' | 'RETURN_MISSING' | 'ADJUSTMENT';

export interface ParsedStockExcelRow {
  rowNumber: number;
  name: string;
  quantity: number;
  type: ExcelMovementType;
  category?: ItemCategory;
  pack_size?: number;
  rent_per_day?: number;
  rent_basis?: RentBasis;
  replacement_cost?: number;
  low_stock_threshold?: number;
  reason?: string;
}

export interface ParseStockExcelResult {
  rows: ParsedStockExcelRow[];
  errors: string[];
}

export interface StockExcelImportResult {
  nextItems: Item[];
  upsertedItems: Item[];
  movements: StockMovement[];
  createdCount: number;
  updatedCount: number;
  errors: string[];
}

export interface StockDistributionPercents {
  pctGodown: number;
  pctRented: number;
  pctClean: number;
  pctLost: number;
}

const VALID_CATEGORIES: readonly ItemCategory[] = [
  'plates',
  'bowls',
  'glassware',
  'cups',
  'cutlery',
  'serving',
  'other',
];

function formatRoleLabel(role: UserRole | string): string {
  const clean = String(role || 'OWNER').trim();
  return clean ? clean.toUpperCase() : 'OWNER';
}

function normalizeCategory(raw: unknown): ItemCategory | undefined {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return undefined;
  if (VALID_CATEGORIES.includes(value as ItemCategory)) {
    return value as ItemCategory;
  }
  if (value.includes('cup') || value.includes('mug')) return 'cups';
  if (value.includes('serv')) return 'serving';
  if (value.includes('glass')) return 'glassware';
  if (value.includes('bowl')) return 'bowls';
  if (value.includes('cutler') || value.includes('spoon') || value.includes('fork')) return 'cutlery';
  if (value.includes('plate')) return 'plates';
  return 'other';
}

function getNormalizedField(row: Record<string, unknown>, candidates: string[]): unknown {
  const entries = Object.entries(row);
  for (const candidate of candidates) {
    for (const [key, val] of entries) {
      if (key.trim().toLowerCase() === candidate) {
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return val;
        }
      }
    }
  }
  return undefined;
}

/**
 * Pure item creation with optional Opening Quantity (defaults to 0).
 * Opening Qty === 0 -> openingMovement is null (no Stock Ledger entry).
 * Opening Qty > 0   -> openingMovement is created with type 'OPENING'.
 */
export function createItemWithOpeningStock(
  input: CreateItemInput,
  role: UserRole | string,
  now: number = Date.now()
): CreateItemResult {
  const rawOpening = input.opening_quantity ?? input.total_quantity ?? 0;
  const parsedOpening = Number(rawOpening);
  const openingQty = Number.isFinite(parsedOpening) ? Math.max(0, Math.floor(parsedOpening)) : 0;

  const packParsed = Number(input.pack_size);
  const packSize = Number.isFinite(packParsed) ? Math.max(1, Math.floor(packParsed)) : 1;

  const rentParsed = Number(input.rent_per_day);
  const rentPerDay = Number.isFinite(rentParsed) ? Math.max(0, rentParsed) : 0;

  const costParsed = Number(input.replacement_cost);
  const replacementCost = Number.isFinite(costParsed) ? Math.max(0, costParsed) : 0;

  const threshold =
    input.low_stock_threshold !== undefined && Number.isFinite(Number(input.low_stock_threshold))
      ? Math.max(0, Math.floor(Number(input.low_stock_threshold)))
      : Math.max(10, Math.round(openingQty * 0.2));

  const itemId = input.id && input.id.trim() ? input.id.trim() : `item-${now}`;
  const cleanName = input.name.trim();

  const item: Item = {
    id: itemId,
    name: cleanName,
    category: input.category,
    pack_size: packSize,
    rent_per_day: rentPerDay,
    rent_basis: input.rent_basis || 'per_day',
    replacement_cost: replacementCost,
    total_quantity: openingQty,
    in_godown: openingQty,
    out_on_rent: 0,
    in_cleaning: 0,
    written_off: 0,
    active: input.active !== false,
    low_stock_threshold: threshold,
    ...(input.image ? { image: input.image } : {}),
  };

  const openingMovement: StockMovement | null =
    openingQty > 0
      ? {
          id: `mov-${now}`,
          item_id: item.id,
          item_name: item.name,
          type: 'OPENING',
          quantity: openingQty,
          bucket_from: 'External / Opening',
          bucket_to: 'In godown',
          user: formatRoleLabel(role),
          reason: 'Opening stock recorded on item creation',
          created_at: new Date(now).toISOString(),
        }
      : null;

  return { item, openingMovement };
}

/**
 * Pure stock movement reducer for Ledger manual entries and Excel imports.
 * Preserves invariant: in_godown + out_on_rent + in_cleaning === total_quantity.
 */
export function applyStockMovement(
  item: Item,
  params: ApplyStockMovementParams,
  role: UserRole | string,
  now: number = Date.now()
): ApplyStockMovementResult {
  const parsedQty = Number(params.quantity);
  if (!Number.isFinite(parsedQty)) {
    return { ok: false, error: 'Quantity must be a valid number.' };
  }
  const intQty = Math.trunc(parsedQty);
  const cleanReason =
    params.reason && params.reason.trim()
      ? params.reason.trim()
      : `Stock movement (${params.type})`;
  const movId = params.movementId && params.movementId.trim() ? params.movementId.trim() : `mov-${now}`;

  if (params.type === 'PURCHASE' || params.type === 'AUDIT_CORRECTION') {
    const qty = Math.abs(intQty);
    if (qty <= 0) {
      return { ok: false, error: 'Quantity must be greater than 0.' };
    }
    const nextItem: Item = {
      ...item,
      in_godown: item.in_godown + qty,
      total_quantity: item.total_quantity + qty,
    };
    const movement: StockMovement = {
      id: movId,
      item_id: item.id,
      item_name: item.name,
      type: params.type,
      quantity: qty,
      bucket_from: params.type === 'PURCHASE' ? 'Vendor / Purchase' : 'Audit',
      bucket_to: 'In godown',
      user: formatRoleLabel(role),
      reason: cleanReason,
      created_at: new Date(now).toISOString(),
    };
    return { ok: true, item: nextItem, movement };
  }

  if (params.type === 'RETURN_BROKEN' || params.type === 'RETURN_MISSING') {
    const qty = Math.abs(intQty);
    if (qty <= 0) {
      return { ok: false, error: 'Quantity must be greater than 0.' };
    }
    if (qty > item.in_godown) {
      return {
        ok: false,
        error: `Cannot write off ${qty} pcs of "${item.name}": only ${item.in_godown} pcs available in godown.`,
      };
    }
    const nextItem: Item = {
      ...item,
      in_godown: item.in_godown - qty,
      total_quantity: Math.max(0, item.total_quantity - qty),
      written_off: item.written_off + qty,
    };
    const movement: StockMovement = {
      id: movId,
      item_id: item.id,
      item_name: item.name,
      type: params.type,
      quantity: qty,
      bucket_from: 'In godown',
      bucket_to: 'Written off',
      user: formatRoleLabel(role),
      reason: cleanReason,
      created_at: new Date(now).toISOString(),
    };
    return { ok: true, item: nextItem, movement };
  }

  if (params.type === 'ADJUSTMENT') {
    const delta = intQty;
    if (delta === 0) {
      return { ok: false, error: 'Adjustment quantity cannot be 0.' };
    }
    const nextGodown = Math.max(0, item.in_godown + delta);
    const appliedDelta = nextGodown - item.in_godown;
    if (appliedDelta === 0) {
      return {
        ok: false,
        error: `No stock available in godown to deduct for "${item.name}".`,
      };
    }
    const nextTotal = Math.max(0, item.total_quantity + appliedDelta);
    const nextItem: Item = {
      ...item,
      in_godown: nextGodown,
      total_quantity: nextTotal,
    };
    const movement: StockMovement = {
      id: movId,
      item_id: item.id,
      item_name: item.name,
      type: 'ADJUSTMENT',
      quantity: Math.abs(appliedDelta),
      bucket_from: appliedDelta < 0 ? 'In godown' : 'Adjustment',
      bucket_to: appliedDelta < 0 ? 'Adjustment' : 'In godown',
      user: formatRoleLabel(role),
      reason: cleanReason,
      created_at: new Date(now).toISOString(),
    };
    return { ok: true, item: nextItem, movement };
  }

  return { ok: false, error: `Unsupported stock movement type: ${params.type}` };
}

function parseExcelMovementType(rawType: unknown): ExcelMovementType | null {
  if (rawType === undefined || rawType === null) return 'PURCHASE';
  const normalized = String(rawType).trim().toLowerCase();
  if (!normalized) return 'PURCHASE';

  if (
    normalized === 'purchase' ||
    normalized === 'stock in' ||
    normalized === 'stock_in' ||
    normalized === 'in' ||
    normalized === 'add' ||
    normalized === 'new stock'
  ) {
    return 'PURCHASE';
  }
  if (
    normalized === 'breakage' ||
    normalized === 'broken' ||
    normalized === 'damaged' ||
    normalized === 'damage' ||
    normalized === 'return_broken' ||
    normalized === 'broken / damaged'
  ) {
    return 'RETURN_BROKEN';
  }
  if (
    normalized === 'missing' ||
    normalized === 'lost' ||
    normalized === 'return_missing' ||
    normalized === 'missing / lost'
  ) {
    return 'RETURN_MISSING';
  }
  if (
    normalized === 'adjustment' ||
    normalized === 'adjust' ||
    normalized === 'adj' ||
    normalized === 'correction' ||
    normalized === 'audit'
  ) {
    return 'ADJUSTMENT';
  }

  return null;
}

/**
 * Parses flexible spreadsheet rows for Stock Ledger Excel Import.
 * Supports Purchase (default), Breakage, Missing, and Adjustment, plus optional Category & Pack (no price/rate fields).
 */
export function parseStockExcelRows(rawRows: Record<string, unknown>[]): ParseStockExcelResult {
  const rows: ParsedStockExcelRow[] = [];
  const errors: string[] = [];

  rawRows.forEach((raw, index) => {
    const rowNumber = index + 2;
    const hasAnyValue = Object.values(raw).some(
      (v) => v !== undefined && v !== null && String(v).trim() !== ''
    );
    if (!hasAnyValue) return;

    const rawName = getNormalizedField(raw, [
      'item name',
      'item_name',
      'name',
      'title',
      'item',
      'product',
      'product name',
    ]);
    const name = rawName !== undefined ? String(rawName).trim() : '';
    if (!name) {
      errors.push(`Row ${rowNumber}: Item Name is required.`);
      return;
    }

    const rawType = getNormalizedField(raw, [
      'type',
      'movement type',
      'movement_type',
      'action',
      'transaction type',
    ]);
    const movementType = parseExcelMovementType(rawType);
    if (!movementType) {
      errors.push(
        `Row ${rowNumber} (${name}): Unrecognized Type "${String(rawType)}". Use Purchase, Breakage, Missing, or Adjustment.`
      );
      return;
    }

    const rawQty = getNormalizedField(raw, [
      'quantity',
      'qty',
      'total quantity',
      'total_quantity',
      'stock',
      'opening quantity',
      'pieces',
      'pcs',
    ]);
    const parsedQty = rawQty !== undefined ? Number(rawQty) : NaN;
    if (!Number.isFinite(parsedQty)) {
      errors.push(`Row ${rowNumber} (${name}): Quantity is required and must be a valid number.`);
      return;
    }
    const intQty = Math.trunc(parsedQty);
    if (movementType === 'ADJUSTMENT') {
      if (intQty === 0) {
        errors.push(`Row ${rowNumber} (${name}): Adjustment Quantity cannot be 0.`);
        return;
      }
    } else if (intQty <= 0) {
      errors.push(`Row ${rowNumber} (${name}): Quantity must be greater than 0.`);
      return;
    }

    const rawCat = getNormalizedField(raw, ['category', 'cat']);
    const category = normalizeCategory(rawCat);

    const rawPack = getNormalizedField(raw, ['pack', 'pack size', 'pack_size', 'pack unit']);
    const parsedPack = rawPack !== undefined ? Number(rawPack) : undefined;

    const rawBasis = getNormalizedField(raw, ['rent basis', 'rent_basis', 'basis']);
    const rentBasis: RentBasis | undefined =
      rawBasis !== undefined
        ? String(rawBasis).toLowerCase().includes('event')
          ? 'per_event'
          : 'per_day'
        : undefined;

    const rawThreshold = getNormalizedField(raw, [
      'low stock alert threshold',
      'low stock threshold',
      'low_stock_threshold',
      'threshold',
    ]);
    const parsedThreshold = rawThreshold !== undefined ? Number(rawThreshold) : undefined;

    const rawReason = getNormalizedField(raw, ['reason', 'note', 'notes', 'remarks']);
    const reason = rawReason !== undefined ? String(rawReason).trim() : undefined;

    const parsedRow: ParsedStockExcelRow = {
      rowNumber,
      name,
      quantity: intQty,
      type: movementType,
      ...(category ? { category } : {}),
      ...(parsedPack !== undefined && Number.isFinite(parsedPack) && parsedPack >= 1
        ? { pack_size: Math.floor(parsedPack) }
        : {}),
      ...(rentBasis ? { rent_basis: rentBasis } : {}),
      ...(parsedThreshold !== undefined && Number.isFinite(parsedThreshold) && parsedThreshold >= 0
        ? { low_stock_threshold: Math.floor(parsedThreshold) }
        : {}),
      ...(reason ? { reason } : {}),
    };

    rows.push(parsedRow);
  });

  return { rows, errors };
}

/**
 * Processes parsed Excel stock rows sequentially against existingItems.
 * - Matches case-insensitively by trimmed item name (including items created earlier in the same batch).
 * - Auto-creates missing items using optional Rate, Category, Pack (defaults: plates, pack 25, rate 10).
 * - Updates existing items' stock & appends Stock Ledger movement entries.
 */
export function processStockExcelImport(
  existingItems: Item[],
  parsedRows: ParsedStockExcelRow[],
  role: UserRole | string,
  now: number = Date.now()
): StockExcelImportResult {
  const workingItems: Item[] = existingItems.map((i) => ({ ...i }));
  const upsertedMap = new Map<string, Item>();
  const createdIds = new Set<string>();
  const updatedIds = new Set<string>();
  const movements: StockMovement[] = [];
  const errors: string[] = [];

  parsedRows.forEach((row, idx) => {
    const targetName = row.name.trim().toLowerCase();
    const existingIdx = workingItems.findIndex((i) => i.name.trim().toLowerCase() === targetName);
    const rowTime = now + idx;
    const movId = `mov-${now}-${idx}`;
    const reason =
      row.reason && row.reason.trim()
        ? row.reason.trim()
        : `Excel stock import (${row.type})`;

    if (existingIdx === -1) {
      if (row.type === 'RETURN_BROKEN' || row.type === 'RETURN_MISSING') {
        errors.push(
          `Row ${row.rowNumber} (${row.name}): Cannot record ${
            row.type === 'RETURN_BROKEN' ? 'Breakage' : 'Missing'
          } for an item that does not exist in Item Master.`
        );
        return;
      }
      if (row.type === 'ADJUSTMENT' && row.quantity < 0) {
        errors.push(
          `Row ${row.rowNumber} (${row.name}): Cannot apply negative adjustment to a non-existent item.`
        );
        return;
      }

      const created = createItemWithOpeningStock(
        {
          id: `item-${now}-${idx}`,
          name: row.name.trim(),
          category: row.category ?? 'plates',
          pack_size: row.pack_size ?? 25,
          rent_per_day: 0,
          rent_basis: row.rent_basis ?? 'per_day',
          replacement_cost: 0,
          opening_quantity: 0,
          low_stock_threshold:
            row.low_stock_threshold ?? Math.max(10, Math.round(Math.abs(row.quantity) * 0.2)),
        },
        role,
        rowTime
      );

      const applied = applyStockMovement(
        created.item,
        {
          type: row.type,
          quantity: row.quantity,
          reason,
          movementId: movId,
        },
        role,
        rowTime
      );

      if (!applied.ok) {
        errors.push(`Row ${row.rowNumber} (${row.name}): ${applied.error}`);
        return;
      }

      workingItems.push(applied.item);
      createdIds.add(applied.item.id);
      upsertedMap.set(applied.item.id, applied.item);
      movements.push(applied.movement);
      return;
    }

    const currentItem = workingItems[existingIdx];
    if (!currentItem) return;

    const applied = applyStockMovement(
      currentItem,
      {
        type: row.type,
        quantity: row.quantity,
        reason,
        movementId: movId,
      },
      role,
      rowTime
    );

    if (!applied.ok) {
      errors.push(`Row ${row.rowNumber} (${row.name}): ${applied.error}`);
      return;
    }

    workingItems[existingIdx] = applied.item;
    upsertedMap.set(applied.item.id, applied.item);
    if (!createdIds.has(applied.item.id)) {
      updatedIds.add(applied.item.id);
    }
    movements.push(applied.movement);
  });

  return {
    nextItems: workingItems,
    upsertedItems: Array.from(upsertedMap.values()),
    movements,
    createdCount: createdIds.size,
    updatedCount: updatedIds.size,
    errors,
  };
}

/**
 * Computes stock distribution percentages for Item Master card progress bar.
 * When total_quantity === 0 and written_off === 0, all segments are 0 (no false 100% red bar).
 */
export function computeStockDistributionPercents(item: Pick<Item, 'total_quantity' | 'in_godown' | 'out_on_rent' | 'in_cleaning' | 'written_off'>): StockDistributionPercents {
  const denominator = Math.max(0, item.total_quantity) + Math.max(0, item.written_off);
  if (denominator <= 0) {
    return { pctGodown: 0, pctRented: 0, pctClean: 0, pctLost: 0 };
  }

  const pctGodown = Math.min(100, Math.round((Math.max(0, item.in_godown) / denominator) * 100));
  const pctRented = Math.min(100 - pctGodown, Math.round((Math.max(0, item.out_on_rent) / denominator) * 100));
  const pctClean = Math.min(
    100 - pctGodown - pctRented,
    Math.round((Math.max(0, item.in_cleaning) / denominator) * 100)
  );
  const pctLost =
    item.written_off > 0 ? Math.max(0, 100 - pctGodown - pctRented - pctClean) : 0;

  return { pctGodown, pctRented, pctClean, pctLost };
}
