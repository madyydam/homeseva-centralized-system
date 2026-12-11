'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { ArrowLeft, CalendarCheck, ChevronRight, FileText, RefreshCw, Users } from 'lucide-react';
import { DailyReportingView } from './DailyReportingView';
import {
  AttendanceDayStatus,
  DAILY_REPORTING_START_DATE,
  LeaveApplicationItem,
  LeaveApplicationStatus,
  RawDailyReportRow,
  evaluateAttendanceStatus,
  formatYmdToDmy,
  getIstNowParts,
  getWeekdayName,
  isOwnerOrExecutiveRole,
} from './attendanceUtils';

export interface CompanyStaffMember {
  id: string;
  role_id: string;
  name: string;
  email: string;
  created_at?: string | undefined;
}

interface OwnerAttendanceViewProps {
  members: CompanyStaffMember[];
  isLoadingMembers?: boolean;
  membersError?: string;
  onRetryMembers?: () => void;
  apiBasePath?: string;
  startDate?: string;
}

const SUMMARY_BADGE_MAP: Record<AttendanceDayStatus | 'Not Punched', string> = {
  'Full Day': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Late: 'bg-amber-50 text-amber-800 border-amber-200',
  'Half Day': 'bg-orange-50 text-orange-800 border-orange-200',
  Leave: 'bg-rose-50 text-rose-700 border-rose-200',
  Working: 'bg-blue-50 text-blue-700 border-blue-200',
  'Not Punched': 'bg-slate-100 text-slate-600 border-slate-200',
};

const LEAVE_DECISION_STYLE_MAP: Record<LeaveApplicationStatus, string> = {
  Pending: 'bg-amber-50 text-amber-800 border-amber-200',
  Accepted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Not Accepted': 'bg-rose-50 text-rose-700 border-rose-200',
};

export function OwnerAttendanceView({
  members,
  isLoadingMembers = false,
  membersError = '',
  onRetryMembers,
  apiBasePath = '/api/printbooth',
  startDate = DAILY_REPORTING_START_DATE,
}: OwnerAttendanceViewProps) {
  const [selectedMember, setSelectedMember] = useState<CompanyStaffMember | null>(null);
  const [showLeaveApplications, setShowLeaveApplications] = useState<boolean>(false);
  const [todayReports, setTodayReports] = useState<RawDailyReportRow[]>([]);
  const [leaveApps, setLeaveApps] = useState<LeaveApplicationItem[]>([]);
  const [updatingLeaveId, setUpdatingLeaveId] = useState<string | null>(null);
  const [leaveError, setLeaveError] = useState<string>('');
  const [overviewError, setOverviewError] = useState<string>('');
  const [isLoadingOverview, setIsLoadingOverview] = useState<boolean>(true);
  const [todayYmd, setTodayYmd] = useState<string>(() => getIstNowParts().dateYmd);

  // Owners/Executives do not mark daily shift attendance — only operational staff & callers
  const staffMembers = useMemo(
    () => members.filter((m) => !isOwnerOrExecutiveRole(m.role_id)),
    [members]
  );

  const staffMemberIds = useMemo(
    () => new Set(staffMembers.map((m) => m.id)),
    [staffMembers]
  );

  const visibleLeaveApps = useMemo(
    () => leaveApps.filter((a) => !isOwnerOrExecutiveRole(a.member_role) && (staffMemberIds.size === 0 || staffMemberIds.has(a.member_id))),
    [leaveApps, staffMemberIds]
  );

  const loadAttendanceOverview = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingOverview(true);
    setOverviewError('');
    try {
      const [repRes, leaveRes] = await Promise.all([
        fetch(`${apiBasePath}/daily-report?all=true`, { cache: 'no-store', ...(signal ? { signal } : {}) }),
        fetch(`${apiBasePath}/leave-applications?all=true`, { cache: 'no-store', ...(signal ? { signal } : {}) }),
      ]);
      const [repData, leaveData] = await Promise.all([
        repRes.json().catch(() => null),
        leaveRes.json().catch(() => null),
      ]);

      if (signal?.aborted) return;

      if (repRes.ok && repData?.success) {
        if (repData.todayYmd) setTodayYmd(repData.todayYmd);
        if (Array.isArray(repData.reports)) setTodayReports(repData.reports);
      } else {
        setOverviewError(repData?.error || 'Failed to load daily attendance status');
      }

      if (leaveRes.ok && leaveData?.success && Array.isArray(leaveData.applications)) {
        setLeaveApps(leaveData.applications);
      } else if (!leaveRes.ok) {
        setOverviewError((prev) => prev || leaveData?.error || 'Failed to load leave applications');
      }
    } catch {
      if (!signal?.aborted) {
        setOverviewError('Network error loading attendance overview');
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoadingOverview(false);
      }
    }
  }, [apiBasePath]);

  useEffect(() => {
    const controller = new AbortController();
    loadAttendanceOverview(controller.signal);
    return () => controller.abort();
  }, [loadAttendanceOverview]);

  const handleDecisionChange = async (appId: string, nextStatus: LeaveApplicationStatus) => {
    setUpdatingLeaveId(appId);
    setLeaveError('');
    try {
      const res = await fetch(`${apiBasePath}/leave-applications`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: appId, status: nextStatus }),
      });
      const data = await res.json();
      if (!data.success) {
        setLeaveError(data.error || 'Failed to update leave status');
        return;
      }
      if (data.application) {
        setLeaveApps((prev) =>
          prev.map((a) => (a.id === appId ? data.application : a))
        );
      }
    } catch {
      setLeaveError('Network error updating leave status');
    } finally {
      setUpdatingLeaveId(null);
    }
  };

  const pendingLeaveCount = useMemo(
    () => visibleLeaveApps.filter((a) => a.status === 'Pending').length,
    [visibleLeaveApps]
  );

  const todayReportByMember = useMemo(() => {
    const map = new Map<string, RawDailyReportRow>();
    for (const r of todayReports) {
      map.set(r.member_id, r);
    }
    return map;
  }, [todayReports]);

  const approvedLeaveTodaySet = useMemo(() => {
    const set = new Set<string>();
    for (const a of visibleLeaveApps) {
      if (a.leave_date === todayYmd && a.status === 'Accepted') {
        set.add(a.member_id);
      }
    }
    return set;
  }, [visibleLeaveApps, todayYmd]);

  // 1. Leave Applications History View (Accept / Not Accepted dropdown)
  if (showLeaveApplications) {
    return (
      <div className="space-y-4 font-sans">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setShowLeaveApplications(false);
                loadAttendanceOverview();
              }}
              className="inline-flex items-center space-x-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-700 transition cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-slate-500" />
              <span>Back to Attendance</span>
            </button>
            <div>
              <h2 className="text-sm font-black text-slate-900">Leave Applications History</h2>
              <p className="text-[11px] text-slate-500 font-medium">
                Review staff leave requests with Accept or Not Accepted
              </p>
            </div>
          </div>

          <span className="text-xs font-mono font-bold text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1 rounded-full">
            {visibleLeaveApps.length} Total · {pendingLeaveCount} Pending
          </span>
        </div>

        {leaveError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700">
            {leaveError}
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-extrabold text-[10.5px]">
                <tr>
                  <th className="py-3 px-4">Staff Name &amp; Role</th>
                  <th className="py-3 px-4">Leave Date</th>
                  <th className="py-3 px-4">Day</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Applied On</th>
                  <th className="py-3 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {visibleLeaveApps.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      <FileText className="mx-auto h-7 w-7 text-slate-300 mb-1.5" />
                      <p className="font-bold text-slate-600">No leave applications yet</p>
                    </td>
                  </tr>
                ) : (
                  visibleLeaveApps.map((app) => (
                    <tr key={app.id} className="hover:bg-blue-50/20 transition">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="block font-black text-slate-900">{app.member_name}</span>
                        <span className="inline-block mt-0.5 rounded bg-blue-50 border border-blue-200 px-1.5 py-0.2 text-[10px] font-bold text-blue-800">
                          {app.member_role}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatYmdToDmy(app.leave_date)}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                        {getWeekdayName(app.leave_date)}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-800 max-w-md break-words">
                        {app.reason}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatYmdToDmy(app.created_at.slice(0, 10))}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <select
                          value={app.status}
                          disabled={updatingLeaveId === app.id}
                          onChange={(e) =>
                            handleDecisionChange(app.id, e.target.value as LeaveApplicationStatus)
                          }
                          aria-label={`Leave status for ${app.member_name}`}
                          className={`rounded-xl border px-2.5 py-1.5 text-xs font-extrabold cursor-pointer focus:outline-none transition disabled:opacity-50 ${
                            LEAVE_DECISION_STYLE_MAP[app.status]
                          }`}
                        >
                          <option value="Pending">Pending</option>
                          <option value="Accepted">Accept</option>
                          <option value="Not Accepted">Not Accepted</option>
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // 2. Individual Member Logs Inspection
  if (selectedMember) {
    return (
      <div className="space-y-4 font-sans">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
          <button
            type="button"
            onClick={() => {
              setSelectedMember(null);
              loadAttendanceOverview();
            }}
            className="inline-flex items-center space-x-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-700 transition cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-slate-500" />
            <span>Back to All Staff</span>
          </button>

          <span className="text-xs font-mono font-bold text-slate-500">
            Attendance Logs · {todayYmd}
          </span>
        </div>

        <DailyReportingView
          key={selectedMember.id}
          memberId={selectedMember.id}
          memberName={selectedMember.name}
          memberRole={selectedMember.role_id}
          memberCreatedAt={selectedMember.created_at}
          apiBasePath={apiBasePath}
          startDate={startDate}
          readOnly
        />
      </div>
    );
  }

  // 3. Company Staff & Roles Directory + Leave Applications Button
  return (
    <div className="space-y-5 font-sans">
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center space-x-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 border border-blue-200 text-blue-700">
            <CalendarCheck className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900 tracking-tight">
              Company Attendance &amp; Daily Logs
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tap any team member &amp; role to inspect their punch-in, punch-out, hours, and daily status logs.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <span className="text-xs font-mono font-bold text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl">
            {staffMembers.length} Staff Member{staffMembers.length === 1 ? '' : 's'}
          </span>
          <button
            type="button"
            onClick={() => {
              onRetryMembers?.();
              loadAttendanceOverview();
            }}
            disabled={isLoadingOverview || isLoadingMembers}
            title="Refresh attendance & leaves"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition shadow-2xs cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-slate-500 ${isLoadingOverview || isLoadingMembers ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowLeaveApplications(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-3.5 py-2 text-xs font-extrabold text-amber-900 transition shadow-2xs cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>Leave Applications</span>
            {pendingLeaveCount > 0 && (
              <span className="rounded-full bg-amber-600 text-white px-1.5 py-0.2 text-[10px] font-mono font-black">
                {pendingLeaveCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {(membersError || overviewError) && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700">
          <span>{membersError || overviewError}</span>
          <button
            type="button"
            onClick={() => {
              onRetryMembers?.();
              loadAttendanceOverview();
            }}
            className="shrink-0 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-extrabold text-rose-800 hover:bg-rose-100 transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {isLoadingMembers && staffMembers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs font-semibold text-slate-500">
          Loading staff attendance directory...
        </div>
      ) : staffMembers.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center">
          <Users className="h-8 w-8 text-slate-400 mx-auto mb-2" />
          <h4 className="text-sm font-bold text-slate-800">No Staff Members Found</h4>
          <p className="text-xs text-slate-500 mt-1">
            Allot non-owner staff members in Super Admin to view their attendance logs here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {staffMembers.map((member) => {
            const rec = todayReportByMember.get(member.id);
            const hasApprovedLeaveToday = approvedLeaveTodaySet.has(member.id);
            const todayStatus: AttendanceDayStatus | 'Not Punched' = rec?.punch_in
              ? evaluateAttendanceStatus(rec.punch_in, rec.punch_out, true)
              : hasApprovedLeaveToday
              ? 'Leave'
              : 'Not Punched';
            const initials =
              (member.name || member.role_id || 'ST')
                .trim()
                .split(/\s+/)
                .map((w) => w[0])
                .filter(Boolean)
                .slice(0, 2)
                .join('')
                .toUpperCase() || 'ST';

            return (
              <div
                key={member.id}
                onClick={() => setSelectedMember(member)}
                className="group bg-white border border-slate-200/90 hover:border-blue-400 rounded-2xl p-5 shadow-xs hover:shadow-md transition-all duration-150 cursor-pointer flex flex-col justify-between"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center space-x-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-sm font-black text-white shadow-xs group-hover:scale-105 transition-transform">
                      {initials}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-black text-slate-900 truncate group-hover:text-blue-800 transition-colors">
                        {member.name}
                      </h3>
                      <span className="inline-block mt-0.5 rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-extrabold text-blue-800">
                        {member.role_id}
                      </span>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 rounded-lg border px-2 py-0.5 text-[10px] font-extrabold ${
                      SUMMARY_BADGE_MAP[todayStatus]
                    }`}
                  >
                    {todayStatus}
                  </span>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-blue-700 group-hover:text-blue-900">
                  <span>
                    {rec?.punch_in
                      ? `In: ${rec.punch_in}${rec.punch_out ? ` · Out: ${rec.punch_out}` : ''}`
                      : hasApprovedLeaveToday
                      ? 'Approved Leave Today'
                      : 'View Attendance Logs'}
                  </span>
                  <ChevronRight className="h-4 w-4 group-hover:translate-x-1 transition-transform" />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
