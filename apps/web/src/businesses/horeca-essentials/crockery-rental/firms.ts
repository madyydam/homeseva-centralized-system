export type InvoiceFirmId = 'someshwar' | 'homeseva';

export interface InvoiceFirmConfig {
  id: InvoiceFirmId;
  name: string;
  legalName: string;
  tagline?: string;
  addressLines: string[];
  gstin: string;
  stateName: string;
  stateCode: string;
  email?: string;
  phone?: string;
  bank: {
    accountHolder: string;
    bankName: string;
    accountNumber: string;
    branchAndIfsc: string;
  };
  signatureLabel: string;
  defaultInvoicePrefix: string;
  accentColor: string;
}

function resolveValidDate(dateInput?: Date | string): Date {
  if (dateInput instanceof Date) {
    return Number.isFinite(dateInput.getTime()) ? dateInput : new Date();
  }
  if (typeof dateInput === 'string' && dateInput.trim()) {
    const parsed = new Date(dateInput);
    if (Number.isFinite(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date();
}

/**
 * Computes Indian GST Financial Year (April 1 rollover):
 * - Apr 1, 2026 .. Mar 31, 2027 -> "2026-2027"
 * - Apr 1, 2027 .. Mar 31, 2028 -> "2027-2028"
 */
export function getHomesevaYearLabel(dateInput?: Date | string): string {
  const d = resolveValidDate(dateInput);
  const year = d.getFullYear();
  const month = d.getMonth(); // 0-indexed: 3 = April
  const startYear = month >= 3 ? year : year - 1;
  return `${startYear}-${startYear + 1}`;
}

/**
 * Returns compact FY label e.g. "26-27" (Apr 2026 - Mar 2027), auto-rolling on April 1.
 */
export function getHomesevaShortFy(dateInput?: Date | string): string {
  const d = resolveValidDate(dateInput);
  const year = d.getFullYear();
  const month = d.getMonth();
  const startYear = month >= 3 ? year : year - 1;
  return `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`;
}

const currentHomesevaYearLabel = getHomesevaYearLabel();
const currentHomesevaShortFy = getHomesevaShortFy();

export const INVOICE_FIRMS: Record<InvoiceFirmId, InvoiceFirmConfig> = {
  someshwar: {
    id: 'someshwar',
    name: 'Someshwar Enterprises',
    legalName: 'Someshwar Enterprises',
    tagline: 'Banquet Tableware & Buffet Hire Operations',
    addressLines: [
      '873,Shri Maruti shankar kadam,Hol',
      'Baramati, Pune-412306',
    ],
    gstin: '27CFMPK7012M1Z2',
    stateName: 'Maharashtra',
    stateCode: '27',
    bank: {
      accountHolder: 'SOMESHWAR ENTERPRISES',
      bankName: 'UNION BANK OF INDIA-0022',
      accountNumber: '324921010000022',
      branchAndIfsc: 'WANEWADI BRANCH & UBIN0932493',
    },
    signatureLabel: 'For Someshwar Enterprises',
    defaultInvoicePrefix: 'Inv no- ',
    accentColor: '#78B800',
  },
  homeseva: {
    id: 'homeseva',
    name: `Homeseva ${currentHomesevaYearLabel}`,
    legalName: `Homeseva ${currentHomesevaYearLabel}`,
    tagline: 'One call. Fix it all.',
    addressLines: [
      'Office No.1, Grandstand Trinity,',
      'Mumbai Pune Bypass Rd., Jijai Nagar,',
      'Near Chandani Chowk, Kothrud, Pune 411038',
    ],
    gstin: '27AAJFH4134K1Z8',
    stateName: 'Maharashtra',
    stateCode: '27',
    email: 'sales@homeseva.co.in',
    phone: '+91 98220 00000',
    bank: {
      accountHolder: 'HOMESEVA',
      bankName: 'YES BANK LTD - 0893',
      accountNumber: '000861900000893',
      branchAndIfsc: 'Prabhat Road & YESB0000008',
    },
    signatureLabel: `for Homeseva ${currentHomesevaYearLabel}`,
    defaultInvoicePrefix: `${currentHomesevaShortFy}/CCG/`,
    accentColor: '#2563eb',
  },
};

export function getFirmConfig(firmId: InvoiceFirmId, dateInput?: Date | string): InvoiceFirmConfig {
  if (firmId === 'someshwar') {
    return INVOICE_FIRMS.someshwar;
  }
  const yearLabel = getHomesevaYearLabel(dateInput);
  const shortFy = getHomesevaShortFy(dateInput);
  return {
    ...INVOICE_FIRMS.homeseva,
    name: `Homeseva ${yearLabel}`,
    legalName: `Homeseva ${yearLabel}`,
    signatureLabel: `for Homeseva ${yearLabel}`,
    defaultInvoicePrefix: `${shortFy}/CCG/`,
  };
}

/**
 * Formats an invoice date string ("YYYY-MM-DD" or ISO timestamp) to "DD/MM/YY"
 * without timezone drift across browser timezones.
 */
export function formatInvoiceShortDate(rawDate: string | undefined | null, fallback: string = ''): string {
  if (!rawDate) return fallback;
  const trimmed = rawDate.trim();
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    return `${ymdMatch[3]}/${ymdMatch[2]}/${ymdMatch[1]!.slice(-2)}`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isFinite(parsed.getTime())) return fallback;
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}
