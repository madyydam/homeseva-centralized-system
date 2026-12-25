import { NextRequest, NextResponse } from 'next/server';

// ─── Request / Protocol Helpers ──────────────────────────────────────────────

export function isHttpsRequest(req: NextRequest): boolean {
  if (req.nextUrl.protocol === 'https:') return true;
  const forwardedProto = req.headers.get('x-forwarded-proto') || '';
  const firstProto = forwardedProto.split(',')[0]?.trim().toLowerCase();
  return firstProto === 'https';
}

export function getClientIp(req: NextRequest): string {
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const xff = req.headers.get('x-forwarded-for') || '';
  const first = xff.split(',')[0]?.trim();
  return first || '127.0.0.1';
}

// ─── Safe Error Sanitization (B33, B73) ──────────────────────────────────────

export function sanitizeServerError(err: unknown, context: string, fallback = 'An internal server error occurred.'): string {
  console.error(`[${context}]`, err);
  return fallback;
}

export function serverErrorResponse(err: unknown, context: string, fallback = 'An internal server error occurred.', status = 500) {
  const msg = sanitizeServerError(err, context, fallback);
  return NextResponse.json({ success: false, error: msg }, { status });
}

// ─── Bounded In-Memory Rate Limiter (B16, B19) ───────────────────────────────

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKETS = 10_000;

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [k, b] of rateBuckets.entries()) {
      if (b.resetAt <= now) rateBuckets.delete(k);
    }
    if (rateBuckets.size > MAX_RATE_BUCKETS) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey) rateBuckets.delete(oldestKey);
    }
  }

  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  existing.count += 1;
  if (existing.count > maxRequests) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function resetRateLimit(key: string): void {
  rateBuckets.delete(key);
}

// ─── Strict Validation Helpers ───────────────────────────────────────────────

export function asNonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function asRawOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function parseStrictYmdDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return trimmed;
}

export function parsePositiveMoney(value: unknown, allowZero = true): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isFinite(num)) return null;
  if (allowZero ? num < 0 : num <= 0) return null;
  return Math.round(num * 100) / 100;
}

export function parseFiniteInt(value: unknown, min = 0, max = 1_000_000_000): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isFinite(num) || !Number.isInteger(num)) return null;
  if (num < min || num > max) return null;
  return num;
}

// ─── IST Date Utilities (B71) ────────────────────────────────────────────────

export function getIstNowParts(reference: Date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(reference);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') === '24' ? '00' : get('hour');
  const minute = get('minute');
  const second = get('second');
  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    dateYmd: `${year}-${month}-${day}`,
    yearMonth: `${year}-${month}`,
    timeHm: `${hour}:${minute}`,
    timeHms: `${hour}:${minute}:${second}`,
  };
}

// ─── Role Normalization & Authorization Guards ───────────────────────────────

export function normalizeRoleList(roles: string[]): string[] {
  return roles.map((r) => r.trim().toLowerCase());
}

export function hasAllowedRole(role: string | null | undefined, allowedRoles: string[]): boolean {
  if (!role || typeof role !== 'string') return false;
  const norm = role.trim().toLowerCase();
  if (!norm) return false;
  return normalizeRoleList(allowedRoles).includes(norm);
}

// ─── Atomic Lockout Increment Helper (B18) ───────────────────────────────────

export function computeLockoutUpdate(
  existingFailedAttempts: number | null | undefined,
  existingLockedUntil: Date | string | null | undefined,
  maxAttempts = 5,
  lockDurationMs = 60 * 1000
): { expiredPriorLock: boolean; nextAttempts: number; nextLockedUntil: Date | null } {
  const now = Date.now();
  const expiredPriorLock = Boolean(
    existingLockedUntil && new Date(existingLockedUntil).getTime() <= now
  );
  const nextAttempts = expiredPriorLock ? 1 : (existingFailedAttempts || 0) + 1;
  const nextLockedUntil = nextAttempts >= maxAttempts ? new Date(now + lockDurationMs) : null;
  return { expiredPriorLock, nextAttempts, nextLockedUntil };
}

// ─── URL Validation Helpers (B45, B78) ───────────────────────────────────────

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeGoogleSheetsUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && u.hostname === 'docs.google.com' && u.pathname.startsWith('/spreadsheets/');
  } catch {
    return false;
  }
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
