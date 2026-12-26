export type AttendanceDayStatus = 'Full Day' | 'Late' | 'Half Day' | 'Leave' | 'Working';
export type LeaveApplicationStatus = 'Pending' | 'Accepted' | 'Not Accepted';

export interface LeaveApplicationItem {
  id: string;
  member_id: string;
  member_name: string;
  member_role: string;
  leave_date: string; // YYYY-MM-DD
  reason: string;
  status: LeaveApplicationStatus;
  reviewed_by?: string | null | undefined;
  created_at: string;
  updated_at?: string | undefined;
}

// Launch date of Printbooth Daily Reporting module; auto-Leave starts no earlier than this date.
export const DAILY_REPORTING_START_DATE = '2026-12-08';

// Shift rules (10:00 AM to 7:00 PM IST):
// - On-time punch-in: <= 10:15 AM
// - Late punch-in: 10:16 AM - 11:00 AM
// - Half Day: punch-in after 11:00 AM OR punch-out before 6:45 PM
const ON_TIME_CUTOFF_MIN = 10 * 60 + 15; // 10:15 AM
const LATE_CUTOFF_MIN = 11 * 60; // 11:00 AM
const EARLY_OUT_CUTOFF_MIN = 18 * 60 + 45; // 6:45 PM

export interface IstClockParts {
  dateYmd: string;
  timeDisplay: string;
  minutesFromMidnight: number;
}

export interface RawDailyReportRow {
  id?: string;
  member_id: string;
  member_name: string;
  report_date: string;
  punch_in: string | null;
  punch_out: string | null;
}

export interface AttendanceLogRow {
  id: string;
  date: string; // YYYY-MM-DD
  dateDisplay: string; // DD/MM/YYYY
  day: string; // Monday..Sunday
  punchIn: string | null;
  punchOut: string | null;
  totalTime: string;
  status: AttendanceDayStatus;
  isAutoLeave: boolean;
}

/**
 * Returns the current date (YYYY-MM-DD), 12-hour formatted time (hh:mm AM/PM),
 * and minutes from midnight in Asia/Kolkata (IST).
 */
export function getIstNowParts(now: Date = new Date()): IstClockParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const year = map.year || '2026';
  const month = map.month || '12';
  const day = map.day || '08';
  const hour24 = Number(map.hour ?? 0) % 24;
  const minute = Number(map.minute ?? 0);

  const ampm = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  const timeDisplay = `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${ampm}`;

  return {
    dateYmd: `${year}-${month}-${day}`,
    timeDisplay,
    minutesFromMidnight: hour24 * 60 + minute,
  };
}

/**
 * Parses "10:15 AM", "06:45 PM", or "18:45" into minutes since midnight (0..1439).
 */
export function parseTimeToMinutes(timeStr?: string | null): number | null {
  if (!timeStr || !timeStr.trim()) return null;
  const clean = timeStr.trim();

  const m12 = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (m12 && m12[1] && m12[2] && m12[3]) {
    let h = parseInt(m12[1], 10);
    const min = parseInt(m12[2], 10);
    const ampm = m12[3].toUpperCase();
    if (ampm === 'PM' && h < 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;
    return h * 60 + min;
  }

  const m24 = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m24 && m24[1] && m24[2]) {
    const h = parseInt(m24[1], 10);
    const min = parseInt(m24[2], 10);
    if (h >= 0 && h < 24 && min >= 0 && min < 60) {
      return h * 60 + min;
    }
  }

  return null;
}

export function computeDurationLabel(punchIn?: string | null, punchOut?: string | null): string {
  const inMin = parseTimeToMinutes(punchIn);
  const outMin = parseTimeToMinutes(punchOut);
  if (inMin === null || outMin === null) return '—';
  let diff = outMin - inMin;
  if (diff < 0) diff += 24 * 60;
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  return `${hrs}h ${mins}m`;
}

export function evaluateAttendanceStatus(
  punchIn?: string | null,
  punchOut?: string | null,
  isToday: boolean = false
): AttendanceDayStatus {
  const inMin = parseTimeToMinutes(punchIn);
  const outMin = parseTimeToMinutes(punchOut);

  if (inMin === null) {
    return 'Leave';
  }

  // Punch in after 11:00 AM OR punch out before 6:45 PM => Half Day
  if (inMin > LATE_CUTOFF_MIN) {
    return 'Half Day';
  }
  if (outMin !== null && outMin < EARLY_OUT_CUTOFF_MIN) {
    return 'Half Day';
  }

  // Forgot to punch out on a previous day => Half Day (incomplete shift)
  if (outMin === null && !isToday) {
    return 'Half Day';
  }

  // Punch in after 10:15 AM (up to 11:00 AM) => Late
  if (inMin > ON_TIME_CUTOFF_MIN) {
    return 'Late';
  }

  // Active shift today (<= 10:15 AM punch-in, waiting for punch-out >= 6:45 PM)
  if (outMin === null && isToday) {
    return 'Working';
  }

  return 'Full Day';
}

export function formatYmdToDmy(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
}

export function getWeekdayName(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(d);
}

export interface AttendanceSummary {
  totalDays: number;
  workedDays: number;
  fullDays: number;
  lateShiftDays: number;
  halfDays: number;
  workingDays: number;
  lateDays: number;
  leaveDays: number;
}

/**
 * Computes attendance summary counters from generated history logs:
 * - Full Day / Late / Working contribute 1 worked day; Half Day contributes 0.5; Leave contributes 0.
 * - Late Days counts every worked row whose punch-in was strictly after 10:15 AM (including >11:00 AM Half Days).
 */
export function computeAttendanceSummary(logs: AttendanceLogRow[]): AttendanceSummary {
  let workedDays = 0;
  let fullDays = 0;
  let lateShiftDays = 0;
  let halfDays = 0;
  let workingDays = 0;
  let lateDays = 0;
  let leaveDays = 0;

  for (const row of logs) {
    if (row.status === 'Leave') {
      leaveDays++;
      continue;
    }

    const inMin = parseTimeToMinutes(row.punchIn);
    if (inMin !== null && inMin > ON_TIME_CUTOFF_MIN) {
      lateDays++;
    }

    if (row.status === 'Full Day') {
      fullDays++;
      workedDays += 1;
    } else if (row.status === 'Late') {
      lateShiftDays++;
      workedDays += 1;
    } else if (row.status === 'Half Day') {
      halfDays++;
      workedDays += 0.5;
    } else if (row.status === 'Working') {
      workingDays++;
      workedDays += 1;
    }
  }

  return {
    totalDays: logs.length,
    workedDays: Number(workedDays.toFixed(1)),
    fullDays,
    lateShiftDays,
    halfDays,
    workingDays,
    lateDays,
    leaveDays,
  };
}

function addDaysYmd(ymd: string, delta: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * Builds complete attendance log rows (newest first), automatically filling
 * any past calendar days with missing punches between startDate and yesterday as 'Leave',
 * and marking today as 'Leave' if an Accepted leave application exists with no punch.
 */
export function isOwnerOrExecutiveRole(roleId?: string | null): boolean {
  const r = (roleId || '').trim().toLowerCase();
  return (
    r.includes('own') ||
    r.includes('chief exec') ||
    r.includes('executive director') ||
    r === 'executive' ||
    r.includes('partner')
  );
}

export function buildAttendanceHistoryLogs(
  reports: RawDailyReportRow[],
  memberCreatedAtIso?: string,
  todayYmd: string = getIstNowParts().dateYmd,
  acceptedLeaveDates?: Set<string>,
  minStartDate: string = DAILY_REPORTING_START_DATE
): AttendanceLogRow[] {
  const byDate = new Map<string, RawDailyReportRow>();
  let earliestReportYmd = '';
  for (const r of reports) {
    if (r.report_date) {
      byDate.set(r.report_date, r);
      if (!earliestReportYmd || r.report_date < earliestReportYmd) {
        earliestReportYmd = r.report_date;
      }
    }
  }

  const createdYmd = memberCreatedAtIso ? memberCreatedAtIso.slice(0, 10) : todayYmd;
  let startYmd = createdYmd > minStartDate ? createdYmd : minStartDate;
  if (earliestReportYmd && earliestReportYmd < startYmd) {
    startYmd = earliestReportYmd;
  }
  const minWindowStart = addDaysYmd(todayYmd, -60);
  if (startYmd < minWindowStart) {
    startYmd = minWindowStart;
  }

  const rows: AttendanceLogRow[] = [];
  const cursorLimit = 62;
  let cursor = todayYmd;
  let guard = 0;

  while (cursor >= startYmd && guard < cursorLimit) {
    guard++;
    const rec = byDate.get(cursor);
    const isToday = cursor === todayYmd;

    if (rec) {
      rows.push({
        id: rec.id || `log-${cursor}`,
        date: cursor,
        dateDisplay: formatYmdToDmy(cursor),
        day: getWeekdayName(cursor),
        punchIn: rec.punch_in || null,
        punchOut: rec.punch_out || null,
        totalTime: computeDurationLabel(rec.punch_in, rec.punch_out),
        status: evaluateAttendanceStatus(rec.punch_in, rec.punch_out, isToday),
        isAutoLeave: false,
      });
    } else if (!isToday || acceptedLeaveDates?.has(cursor)) {
      rows.push({
        id: `leave-${cursor}`,
        date: cursor,
        dateDisplay: formatYmdToDmy(cursor),
        day: getWeekdayName(cursor),
        punchIn: null,
        punchOut: null,
        totalTime: '—',
        status: 'Leave',
        isAutoLeave: !acceptedLeaveDates?.has(cursor),
      });
    }

    cursor = addDaysYmd(cursor, -1);
  }

  return rows;
}
