import type { BookingItem, InvoiceLine } from './types';

/** Local copy of the existing money-rounding rule (kept dependency-free for tests). */
function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Item-wise breakage / missing item invoice lines.
 *
 * Pure, side-effect-free helpers shared by:
 * - Return flow auto-invoice (InventoryContext.buildAndSaveInvoice)
 * - Manual invoice creation (CreateInvoiceModal item-wise breakage rows)
 *
 * Totals must always match the legacy lump-sum arithmetic; when item-level
 * data is incomplete or cannot be reconciled exactly, callers fall back to
 * the legacy single-line behaviour.
 */

export type DamageGrade = 'broken' | 'chipped' | 'missing';

export interface DamageGradeOption {
  value: DamageGrade;
  label: string;
  multiplier: number;
}

export const DAMAGE_GRADE_OPTIONS: DamageGradeOption[] = [
  { value: 'broken', label: 'Broken (Full)', multiplier: 1 },
  { value: 'chipped', label: 'Chipped (50%)', multiplier: 0.5 },
  { value: 'missing', label: 'Missing (Full)', multiplier: 1 },
];

export interface DamageLineInput {
  itemId?: string | undefined;
  itemName: string;
  quantity: number;
  grade: DamageGrade;
  unitCost: number;
}

export interface DamageLinesResult {
  lines: InvoiceLine[];
  total: number;
}

export interface ReturnDamageLinesResult extends DamageLinesResult {
  mode: 'itemized' | 'fallback';
}

const DAMAGE_SAC_CODE = '997319';

function sanitizeQuantity(value: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed);
}

function sanitizeMoney(value: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return roundMoney(parsed);
}

function gradeMultiplier(grade: DamageGrade): number {
  return grade === 'chipped' ? 0.5 : 1;
}

function buildDamageDescription(grade: DamageGrade, itemName: string): string {
  if (grade === 'missing') return `Missing Item - ${itemName}`;
  if (grade === 'chipped') return `Breakage (Chipped) - ${itemName}`;
  return `Breakage (Broken) - ${itemName}`;
}

function sumLineAmounts(lines: InvoiceLine[]): number {
  return roundMoney(lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0));
}

export interface DamageRateLineInput {
  itemId?: string | undefined;
  itemName: string;
  quantity: number;
  grade: DamageGrade;
  rate: number;
}

function buildLinesFromFinalRates(
  inputs: DamageRateLineInput[],
  idPrefix: string
): DamageLinesResult {
  const lines: InvoiceLine[] = [];

  inputs.forEach((input, index) => {
    const quantity = sanitizeQuantity(input.quantity);
    const rate = sanitizeMoney(input.rate);
    if (quantity <= 0 || rate <= 0) return;

    const grade: DamageGrade =
      input.grade === 'chipped' || input.grade === 'missing' ? input.grade : 'broken';
    const amount = roundMoney(quantity * rate);
    if (amount <= 0) return;

    const itemName = (input.itemName || '').trim() || 'Rental Item';
    const description = buildDamageDescription(grade, itemName);

    lines.push({
      id: `${idPrefix}-damage-${index}-${input.itemId || 'custom'}`,
      description,
      particulars: description,
      hsn_sac: DAMAGE_SAC_CODE,
      quantity,
      rate,
      per: 'Nos',
      days: 1,
      amount,
      type: 'damage',
    });
  });

  return { lines, total: sumLineAmounts(lines) };
}

function applyDamageWaiver(
  lines: InvoiceLine[],
  total: number,
  waiverAmount: number,
  idPrefix: string
): DamageLinesResult {
  if (waiverAmount <= 0 || lines.length === 0) {
    return { lines, total };
  }

  if (waiverAmount >= total) {
    return { lines: [], total: 0 };
  }

  const waiverLineAmount = -waiverAmount;
  lines.push({
    id: `${idPrefix}-damage-waiver`,
    description: 'Breakage / Damage Waiver',
    particulars: 'Breakage / Damage Waiver',
    hsn_sac: DAMAGE_SAC_CODE,
    quantity: 1,
    rate: waiverLineAmount,
    per: 'Ls',
    days: 1,
    amount: waiverLineAmount,
    type: 'damage',
  });

  return { lines, total: sumLineAmounts(lines) };
}

/**
 * Builds one invoice line per damage row from replacement costs. The grade
 * multiplier (chipped = 50%) is applied here, so callers pass raw unit cost.
 */
export function buildDamageInvoiceLines(
  inputs: DamageLineInput[],
  options?: { idPrefix?: string | undefined; waiverAmount?: number | undefined }
): DamageLinesResult {
  const idPrefix = options?.idPrefix || `dmg-${Date.now()}`;
  const rateInputs: DamageRateLineInput[] = inputs.map((input) => ({
    itemId: input.itemId,
    itemName: input.itemName,
    quantity: input.quantity,
    grade: input.grade,
    rate: roundMoney(sanitizeMoney(input.unitCost) * gradeMultiplier(input.grade)),
  }));

  const built = buildLinesFromFinalRates(rateInputs, idPrefix);
  return applyDamageWaiver(
    built.lines,
    built.total,
    sanitizeMoney(options?.waiverAmount ?? 0),
    idPrefix
  );
}

/**
 * Same as buildDamageInvoiceLines, but `rate` is already the final per-unit
 * invoice rate. Used by the manual invoice rows where staff can edit the rate.
 */
export function buildDamageInvoiceLinesFromRates(
  inputs: DamageRateLineInput[],
  options?: { idPrefix?: string | undefined; waiverAmount?: number | undefined }
): DamageLinesResult {
  const idPrefix = options?.idPrefix || `dmg-${Date.now()}`;
  const built = buildLinesFromFinalRates(inputs, idPrefix);
  return applyDamageWaiver(
    built.lines,
    built.total,
    sanitizeMoney(options?.waiverAmount ?? 0),
    idPrefix
  );
}

function buildFallbackResult(damageCharge: number, waiverAmount: number): ReturnDamageLinesResult {
  const charge = roundMoney(Math.max(0, Number(damageCharge) || 0));
  const waiver = roundMoney(Math.max(0, Number(waiverAmount) || 0));
  return {
    mode: 'fallback',
    lines: [],
    total: Math.max(0, roundMoney(charge - waiver)),
  };
}

/**
 * Return-flow version: reads per-item breakage captured by ReturnModal and
 * itemizes only when the amount reconciles exactly with booking.damage_charge.
 * Any missing detail or rounding mismatch returns `mode: 'fallback'` so the
 * caller can keep the legacy single-line invoice unchanged.
 */
export function buildReturnDamageInvoiceLines(
  bookingItems: BookingItem[],
  damageCharge: number,
  waiverAmount: number,
  idPrefix: string
): ReturnDamageLinesResult {
  const charge = roundMoney(Math.max(0, Number(damageCharge) || 0));
  const waiver = roundMoney(Math.max(0, Number(waiverAmount) || 0));

  if (charge <= 0) {
    return { mode: 'itemized', lines: [], total: 0 };
  }

  const inputs: DamageLineInput[] = [];
  let rawGross = 0;

  for (const item of bookingItems) {
    const unitCost = Math.max(0, Number(item.replacement_cost_snapshot) || 0);
    if (unitCost <= 0) continue;

    const broken = Math.max(0, Math.round(Number(item.returned_broken) || 0));
    const missing = Math.max(0, Math.round(Number(item.returned_missing) || 0));
    if (broken + missing <= 0) continue;

    const grade: DamageGrade = item.damage_grade === 'chipped' ? 'chipped' : 'broken';
    const multiplier = gradeMultiplier(grade);
    rawGross += broken * unitCost * multiplier + missing * unitCost;

    if (broken > 0) {
      inputs.push({
        itemId: item.item_id,
        itemName: item.item_name,
        quantity: broken,
        grade,
        unitCost,
      });
    }
    if (missing > 0) {
      inputs.push({
        itemId: item.item_id,
        itemName: item.item_name,
        quantity: missing,
        grade: 'missing',
        unitCost,
      });
    }
  }

  if (inputs.length === 0) {
    return buildFallbackResult(charge, waiver);
  }

  if (Math.abs(roundMoney(rawGross) - charge) > 0.009) {
    return buildFallbackResult(charge, waiver);
  }

  const netDamage = Math.max(0, roundMoney(charge - waiver));
  if (netDamage <= 0) {
    return { mode: 'itemized', lines: [], total: 0 };
  }

  const built = buildDamageInvoiceLines(inputs, { idPrefix });
  if (built.lines.length === 0 || Math.abs(built.total - charge) > 0.009) {
    return buildFallbackResult(charge, waiver);
  }

  if (waiver > 0) {
    const waiverLineAmount = roundMoney(netDamage - built.total);
    if (waiverLineAmount < -0.009) {
      built.lines.push({
        id: `${idPrefix}-damage-waiver`,
        description: 'Breakage / Damage Waiver',
        particulars: 'Breakage / Damage Waiver',
        hsn_sac: DAMAGE_SAC_CODE,
        quantity: 1,
        rate: waiverLineAmount,
        per: 'Ls',
        days: 1,
        amount: waiverLineAmount,
        type: 'damage',
      });
      built.total = sumLineAmounts(built.lines);
    } else if (waiverLineAmount > 0.009) {
      return buildFallbackResult(charge, waiver);
    }
  }

  if (Math.abs(built.total - netDamage) > 0.009) {
    return buildFallbackResult(charge, waiver);
  }

  return {
    mode: 'itemized',
    lines: built.lines,
    total: netDamage,
  };
}
