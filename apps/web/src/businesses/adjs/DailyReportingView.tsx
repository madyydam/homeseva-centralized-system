'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { LogIn, LogOut, Clock, Calendar, CalendarOff, X, FileBarChart2 } from 'lucide-react';
import { DailyWorkReportModal } from './DailyWorkReportModal';
import {
  AttendanceDayStatus,
  DAILY_REPORTING_START_DATE,
  LeaveApplicationItem,
  LeaveApplicationStatus,
  RawDailyReportRow,
  buildAttendanceHistoryLogs,
  computeAttendanceSummary,
  evaluateAttendanceStatus,
  formatYmdToDmy,
  getIstNowParts,
  getWeekdayName,
} from './attendanceUtils';

interface DailyReportingViewProps {
  memberId: string;
  memberName: string;
  memberRole?: string | undefined;
  memberCreatedAt?: string | undefined;
  readOnly?: boolean | undefined;
  apiBasePath?: string | undefined;
  startDate?: string | undefined;
  defaultRoleLabel?: string | undefined;
  onReportUpdated?: (() => void) | undefined;
  onStatusChange?: ((status: AttendanceDayStatus | 'Not Punched') => void) | undefined;
}

const STATUS_BADGE_MAP: Record<AttendanceDayStatus, string> = {
  'Full Day': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Late: 'bg-amber-50 text-amber-800 border-amber-200',
  'Half Day': 'bg-orange-50 text-orange-800 border-orange-200',
  Leave: 'bg-rose-50 text-rose-700 border-rose-200',
  Working: 'bg-blue-50 text-blue-700 border-blue-200',
};

const LEAVE_DECISION_BADGE_MAP: Record<LeaveApplicationStatus, string> = {
  Pending: 'bg-amber-50 text-amber-800 border-amber-200',
  Accepted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Not Accepted': 'bg-rose-50 text-rose-700 border-rose-200',
};

export function DailyReportingView({
  memberId,
  memberName,
  memberRole,
  memberCreatedAt,
  readOnly = false,
  apiBasePath = '/api/printbooth',
  startDate = DAILY_REPORTING_START_DATE,
  defaultRoleLabel = 'Coldcaller',
  onReportUpdated,
  onStatusChange,
}: DailyReportingViewProps) {
  const [reports, setReports] = useState<RawDailyReportRow[]>([]);
  const [leaveApps, setLeaveApps] = useState<LeaveApplicationItem[]>([]);
  const [todayYmd, setTodayYmd] = useState<string>(() => getIstNowParts().dateYmd);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isPunching, setIsPunching] = useState<'punch_in' | 'punch_out' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Minimal Apply Leave Modal State (Select Date + Reason + Submit)
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveDate, setLeaveDate] = useState<string>(() => getIstNowParts().dateYmd);
  const [leaveReason, setLeaveReason] = useState<string>('');
  const [leaveError, setLeaveError] = useState<string>('');
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false);

  // Clock Summary Modal State
  const [showSummaryModal, setShowSummaryModal] = useState(false);

  // Daily Work / Call Report Modal State (auto-opens on Punch Out & via log row Report icon)
  const [reportModalDate, setReportModalDate] = useState<string | null>(null);
  const [reportTriggeredByPunchOut, setReportTriggeredByPunchOut] = useState(false);

  const fetchHistory = useCallback(async (signal?: AbortSignal) => {
    if (!memberId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    try {
      const [repRes, leaveRes] = await Promise.all([
        fetch(
          `${apiBasePath}/daily-report?memberId=${encodeURIComponent(memberId)}&history=true`,
          { cache: 'no-store', ...(signal ? { signal } : {}) }
        ),
        fetch(
          `${apiBasePath}/leave-applications?memberId=${encodeURIComponent(memberId)}`,
          { cache: 'no-store', ...(signal ? { signal } : {}) }
        ),
      ]);

      const [repData, leaveData] = await Promise.all([
        repRes.json().catch(() => null),
        leaveRes.json().catch(() => null),
      ]);

      if (signal?.aborted) return;

      if (repRes.ok && repData?.success) {
        if (repData.todayYmd) setTodayYmd(repData.todayYmd);
        if (Array.isArray(repData.reports)) setReports(repData.reports);
      } else {
        setErrorMsg(repData?.error || 'Failed to load attendance logs');
      }

      if (leaveRes.ok && leaveData?.success && Array.isArray(leaveData.applications)) {
        setLeaveApps(leaveData.applications);
      }
    } catch {
      if (!signal?.aborted) {
        setErrorMsg('Network error loading attendance logs');
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, [memberId, apiBasePath]);

  useEffect(() => {
    const controller = new AbortController();
    fetchHistory(controller.signal);
    return () => controller.abort();
  }, [fetchHistory]);

  // Ensure next-day IST rollover resets Punch In / Punch Out automatically even if tab stayed open
  useEffect(() => {
    const checkDayRollover = () => {
      const currentIstYmd = getIstNowParts().dateYmd;
      if (currentIstYmd !== todayYmd) {
        setTodayYmd(currentIstYmd);
        fetchHistory();
      }
    };
    const interval = setInterval(checkDayRollover, 30000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkDayRollover();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [todayYmd, fetchHistory]);

  const handlePunch = async (action: 'punch_in' | 'punch_out') => {
    if (!memberId || readOnly || isPunching) return;
    setIsPunching(action);
    setErrorMsg('');
    try {
      const res = await fetch(`${apiBasePath}/daily-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          member_id: memberId,
          member_name: memberName || 'Staff Member',
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setErrorMsg(data.error || 'Failed to record punch');
        return;
      }
      const targetYmd = data.todayYmd || todayYmd;
      if (data.todayYmd) setTodayYmd(data.todayYmd);
      if (data.report) {
        setReports((prev) => {
          const rest = prev.filter((r) => r.report_date !== data.report.report_date);
          return [data.report, ...rest];
        });
      } else {
        await fetchHistory();
      }
      onReportUpdated?.();
      if (action === 'punch_out') {
        setReportTriggeredByPunchOut(true);
        setReportModalDate(targetYmd);
      }
    } catch {
      setErrorMsg('Network error saving punch');
    } finally {
      setIsPunching(null);
    }
  };

  const handleLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberId || isSubmittingLeave) return;
    const cleanReason = leaveReason.trim();
    if (!leaveDate || !cleanReason) {
      setLeaveError('Please select a date and enter reason.');
      return;
    }
    setIsSubmittingLeave(true);
    setLeaveError('');
    try {
      const res = await fetch(`${apiBasePath}/leave-applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          member_id: memberId,
          member_name: memberName || 'Staff Member',
          member_role: memberRole || defaultRoleLabel,
          leave_date: leaveDate,
          reason: cleanReason,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setLeaveError(data.error || 'Failed to submit leave application');
        return;
      }
      if (data.application) {
        setLeaveApps((prev) => {
          const rest = prev.filter((a) => a.id !== data.application.id && a.leave_date !== data.application.leave_date);
          return [data.application, ...rest];
        });
      }
      setShowLeaveModal(false);
      setLeaveReason('');
      setLeaveDate(todayYmd);
      onReportUpdated?.();
    } catch {
      setLeaveError('Network error submitting leave');
    } finally {
      setIsSubmittingLeave(false);
    }
  };

  const todayRecord = useMemo(
    () => reports.find((r) => r.report_date === todayYmd) || null,
    [reports, todayYmd]
  );

  const acceptedLeaveDates = useMemo(
    () => new Set(leaveApps.filter((a) => a.status === 'Accepted').map((a) => a.leave_date)),
    [leaveApps]
  );

  const logs = useMemo(
    () => buildAttendanceHistoryLogs(reports, memberCreatedAt, todayYmd, acceptedLeaveDates, startDate),
    [reports, memberCreatedAt, todayYmd, acceptedLeaveDates, startDate]
  );

  const summary = useMemo(() => computeAttendanceSummary(logs), [logs]);

  useEffect(() => {
    if (!onStatusChange) return;
    if (todayRecord?.punch_in) {
      onStatusChange(evaluateAttendanceStatus(todayRecord.punch_in, todayRecord.punch_out, true));
    } else if (acceptedLeaveDates.has(todayYmd)) {
      onStatusChange('Leave');
    } else {
      onStatusChange('Not Punched');
    }
  }, [todayRecord, acceptedLeaveDates, todayYmd, onStatusChange]);

  const hasPunchedIn = Boolean(todayRecord?.punch_in);
  const hasPunchedOut = Boolean(todayRecord?.punch_out);

  return (
    <div className="space-y-4 font-sans">
      {/* Top Bar: Punch In, Punch Out & Apply Leave (Staff) OR Summary Header (Owner Inspection) */}
      {!readOnly ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={hasPunchedIn || isPunching !== null || !memberId}
              onClick={() => handlePunch('punch_in')}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-extrabold transition shadow-xs cursor-pointer ${
                hasPunchedIn
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-default'
                  : 'bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50'
              }`}
            >
              <LogIn className="h-4 w-4 shrink-0" />
              <span>
                {isPunching === 'punch_in'
                  ? 'Punching In...'
                  : hasPunchedIn
                  ? `Punched In (${todayRecord?.punch_in})`
                  : 'Punch In'}
              </span>
            </button>

            <button
              type="button"
              disabled={!hasPunchedIn || isPunching !== null || !memberId}
              onClick={() => handlePunch('punch_out')}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-extrabold transition shadow-xs cursor-pointer ${
                hasPunchedOut
                  ? 'bg-slate-900 hover:bg-slate-800 text-white'
                  : hasPunchedIn
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              }`}
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>
                {isPunching === 'punch_out'
                  ? 'Punching Out...'
                  : hasPunchedOut
                  ? `Punched Out (${todayRecord?.punch_out})`
                  : 'Punch Out'}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!memberId}
              onClick={() => {
                setLeaveDate(todayYmd);
                setLeaveReason('');
                setLeaveError('');
                setShowLeaveModal(true);
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-4 py-3 text-xs font-extrabold text-amber-900 transition shadow-2xs cursor-pointer"
            >
              <CalendarOff className="h-4 w-4 text-amber-700 shrink-0" />
              <span>Apply Leave</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSummaryModal(true)}
              title="Attendance Summary"
              aria-label="Attendance Summary"
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 p-3 text-slate-700 hover:text-blue-700 transition shadow-2xs cursor-pointer"
            >
              <Clock className="h-4 w-4 shrink-0" />
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 border border-blue-200 text-blue-700 font-black text-xs">
              <Clock className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-black text-slate-900">{memberName}</h3>
                {memberRole && (
                  <span className="rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-extrabold text-blue-800">
                    {memberRole}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                Shift: 10:00 AM – 7:00 PM · Late &gt; 10:15 AM · Half Day &gt; 11:00 AM or Out &lt; 6:45 PM
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowSummaryModal(true)}
            title="Attendance Summary"
            aria-label="Attendance Summary"
            className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 p-2.5 text-slate-700 hover:text-blue-700 transition shadow-2xs cursor-pointer"
          >
            <Clock className="h-4 w-4 shrink-0" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Attendance Logs List Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-extrabold text-[10.5px]">
              <tr>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Day</th>
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4">Punch In</th>
                <th className="py-3 px-4">Punch Out</th>
                <th className="py-3 px-4 text-right">Status</th>
                <th className="py-3 px-4 text-center">Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400 font-semibold">
                    Loading attendance logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    <Calendar className="mx-auto h-7 w-7 text-slate-300 mb-1.5" />
                    <p className="font-bold text-slate-600">No attendance logs yet</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {readOnly
                        ? 'Staff member has not punched in today yet.'
                        : 'Click Punch In above to start today’s log.'}
                    </p>
                  </td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.id} className="hover:bg-blue-50/25 transition">
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {row.dateDisplay}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-slate-700 whitespace-nowrap">
                      {row.day}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">
                      {row.totalTime}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-semibold text-slate-700 whitespace-nowrap">
                      {row.punchIn || '—'}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-semibold text-slate-700 whitespace-nowrap">
                      {row.punchOut || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-extrabold ${
                          STATUS_BADGE_MAP[row.status]
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setReportTriggeredByPunchOut(false);
                          setReportModalDate(row.date);
                        }}
                        title={`View Daily Work Report (${row.dateDisplay})`}
                        aria-label={`View report for ${row.dateDisplay}`}
                        className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 p-1.5 text-slate-600 hover:text-blue-700 transition cursor-pointer"
                      >
                        <FileBarChart2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Applied Leaves Status List (Shown when applications exist) */}
      {leaveApps.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-800">
              Leave Applications ({leaveApps.length})
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/70 border-b border-slate-100 text-slate-500 uppercase tracking-wider font-extrabold text-[10px]">
                <tr>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Day</th>
                  <th className="py-2.5 px-4">Reason</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {leaveApps.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {formatYmdToDmy(app.leave_date)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {getWeekdayName(app.leave_date)}
                    </td>
                    <td className="py-3 px-4 text-slate-800 font-semibold break-words max-w-md">
                      {app.reason}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-extrabold ${
                          LEAVE_DECISION_BADGE_MAP[app.status]
                        }`}
                      >
                        {app.status === 'Accepted' ? 'Accepted' : app.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Minimal Apply Leave Modal: Select Date + Reason + Submit */}
      {showLeaveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <h3 className="text-sm font-black text-slate-900">Apply Leave</h3>
              <button
                type="button"
                onClick={() => setShowLeaveModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleLeaveSubmit} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider text-[10.5px] mb-1">
                  Select Date *
                </label>
                <input
                  type="date"
                  required
                  value={leaveDate}
                  onChange={(e) => setLeaveDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider text-[10.5px] mb-1">
                  Reason *
                </label>
                <textarea
                  required
                  rows={3}
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Enter reason for leave..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
                />
              </div>

              {leaveError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700">
                  {leaveError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowLeaveModal(false)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-bold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingLeave}
                  className="rounded-xl bg-blue-600 hover:bg-blue-700 px-5 py-2 font-bold text-white shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingLeave ? 'Submitting...' : 'Submit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attendance Summary Modal (Clock Icon Button) */}
      {showSummaryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-blue-600" />
                <h3 className="text-sm font-black text-slate-900">Attendance Summary</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSummaryModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                  <span className="block text-[10px] font-black uppercase tracking-wider text-emerald-700">
                    Days Worked
                  </span>
                  <span className="block text-2xl font-black font-mono text-emerald-900 mt-1">
                    {summary.workedDays}
                  </span>
                  <span className="block text-[10px] font-semibold text-emerald-700 mt-0.5">
                    Full: {summary.fullDays}
                    {summary.lateShiftDays > 0 ? ` · Late: ${summary.lateShiftDays}` : ''} · Half:{' '}
                    {summary.halfDays}
                    {summary.workingDays > 0 ? ` · Active: ${summary.workingDays}` : ''}
                  </span>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                  <span className="block text-[10px] font-black uppercase tracking-wider text-amber-800">
                    Late Days
                  </span>
                  <span className="block text-2xl font-black font-mono text-amber-900 mt-1">
                    {summary.lateDays}
                  </span>
                  <span className="block text-[10px] font-semibold text-amber-700 mt-0.5">
                    After 10:15 AM
                  </span>
                </div>

                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5">
                  <span className="block text-[10px] font-black uppercase tracking-wider text-rose-700">
                    Leave Days
                  </span>
                  <span className="block text-2xl font-black font-mono text-rose-900 mt-1">
                    {summary.leaveDays}
                  </span>
                  <span className="block text-[10px] font-semibold text-rose-700 mt-0.5">
                    Approved &amp; Missed
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <span className="block text-[10px] font-black uppercase tracking-wider text-slate-600">
                    Total Days
                  </span>
                  <span className="block text-2xl font-black font-mono text-slate-900 mt-1">
                    {summary.totalDays}
                  </span>
                  <span className="block text-[10px] font-semibold text-slate-500 mt-0.5">
                    Logged Period
                  </span>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setShowSummaryModal(false)}
                  className="rounded-xl bg-slate-900 hover:bg-slate-800 px-4 py-2 text-xs font-bold text-white transition cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Daily Work & Call Report Modal (Auto-opened on Punch Out & clickable per log row) */}
      {reportModalDate && (
        <DailyWorkReportModal
          isOpen={Boolean(reportModalDate)}
          onClose={() => {
            setReportModalDate(null);
            setReportTriggeredByPunchOut(false);
          }}
          apiBasePath={apiBasePath}
          memberId={memberId}
          memberName={memberName}
          memberRole={memberRole || defaultRoleLabel}
          reportDate={reportModalDate}
          punchIn={logs.find((r) => r.date === reportModalDate)?.punchIn}
          punchOut={logs.find((r) => r.date === reportModalDate)?.punchOut}
          triggeredByPunchOut={reportTriggeredByPunchOut}
        />
      )}
    </div>
  );
}
