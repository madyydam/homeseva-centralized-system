'use client';

import { useState, useEffect } from 'react';
import {
  FileSpreadsheet,
  CalendarRange,
  Clock,
  CheckCircle2,
  LogOut,
  Menu,
  X,
  Printer,
  PanelLeftClose,
  PanelLeftOpen,
  UserCheck,
} from 'lucide-react';
import { useSidebarCollapse } from '@/hooks/useSidebarCollapse';
import { BusinessDashboardProps } from '../types';
import { CrmView } from './CrmView';
import { DailyReportingView } from './DailyReportingView';
import { logoutUser } from '@/lib/clientAuth';

const COLD_CALLER_TABS = [
  {
    id: 'sheet',
    label: 'Monthly Leads Sheet',
    sub: 'Merchant inquiries & call notes',
    icon: FileSpreadsheet,
  },
  {
    id: 'annual',
    label: 'Annual 12-Month Sheets',
    sub: 'All months calling overview',
    icon: CalendarRange,
  },
  {
    id: 'follow-up',
    label: 'Scheduled Follow-ups',
    sub: 'Pending callback pipeline',
    icon: Clock,
  },
  {
    id: 'converted',
    label: 'Converted Machines (Sold)',
    sub: 'Closed kiosk sales',
    icon: CheckCircle2,
  },
  {
    id: 'daily-reporting',
    label: 'Daily Reporting',
    sub: 'Punch in & out attendance logs',
    icon: UserCheck,
  },
] as const;

export function ColdcallerDashboard({
  role = 'Coldcaller',
  memberId,
  memberName,
  memberEmail,
}: BusinessDashboardProps) {
  const [activeTab, setActiveTab] = useState<
    'sheet' | 'annual' | 'follow-up' | 'converted' | 'daily-reporting'
  >('sheet');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { isSidebarCollapsed, toggleSidebar } = useSidebarCollapse();

  // Dynamic Session Identity with authoritative server cookie hydration (B65)
  const [sessionResolved, setSessionResolved] = useState(Boolean(memberId));
  const [profile, setProfile] = useState({
    id: memberId || '',
    name: memberName || '',
    email: memberEmail || '',
    role: role || 'Coldcaller',
  });

  useEffect(() => {
    if (memberName || memberEmail || memberId) {
      setProfile((prev) => ({
        id: memberId || prev.id,
        name: memberName || prev.name,
        email: memberEmail || prev.email,
        role: role || prev.role,
      }));
      if (memberId) setSessionResolved(true);
    }

    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('homeseva_session_adjs') || localStorage.getItem('homeseva_session_printbooth') || localStorage.getItem('homeseva_current_user');
        if (stored) {
          const p = JSON.parse(stored);
          if (!p?.businessSlug || p.businessSlug === 'adjs' || p.businessSlug === 'printbooth' || p.businessSlug === '7') {
            setProfile((prev) => ({
              id: prev.id || p.memberId || '',
              name: prev.name || p.memberName || p.name || '',
              email: prev.email || p.email || '',
              role: prev.role || p.role || 'Coldcaller',
            }));
          }
        }
      } catch { }

      fetch('/api/auth/me')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && data.authenticated) {
            setProfile({
              id: data.memberId || memberId || '',
              name: data.memberName || memberName || data.username || 'Staff Member',
              email: data.email || memberEmail || '',
              role: data.role || role || 'Coldcaller',
            });
          }
        })
        .catch(() => { })
        .finally(() => setSessionResolved(true));
    }
  }, [memberId, memberName, memberEmail, role]);

  const initials = (profile.name || profile.role || 'CC')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || 'CC';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row text-slate-900 font-sans selection:bg-blue-600 selection:text-white">
      {/* Mobile Top Navigation */}
      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center space-x-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-200">
            <Printer className="h-4 w-4" />
          </div>
          <div>
            <span className="block text-xs font-black text-slate-900 leading-tight">ADJS · PRINTBOOTH™</span>
            <span className="block text-[10px] font-bold text-blue-700">Telecalling Desk</span>
          </div>
        </div>
        <button
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          className="p-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
        >
          {isMobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Dropdown Menu */}
      {isMobileMenuOpen && (
        <div className="md:hidden bg-white border-b border-slate-200 p-3 space-y-1 z-30">
          {COLD_CALLER_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setIsMobileMenuOpen(false);
                }}
                className={`w-full flex items-center space-x-2 px-3 py-2 rounded-xl text-xs font-bold transition ${isActive
                  ? 'bg-blue-50 text-blue-900 border border-blue-200'
                  : 'text-slate-600 hover:bg-slate-50'
                  }`}
              >
                <Icon className="h-4 w-4 text-blue-600" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          <div className="pt-2 border-t border-slate-100">
            <button
              onClick={() => logoutUser('adjs')}
              className="w-full flex items-center space-x-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
            >
              <LogOut className="h-4 w-4 text-slate-400" />
              <span>Sign Out / Exit</span>
            </button>
          </div>
        </div>
      )}

      {/* Desktop Dedicated Sidebar: Strictly Coldcalling Desk ONLY */}
      <aside
        className={`hidden md:flex bg-white border-r border-slate-200 flex-col justify-between shrink-0 h-screen sticky top-0 z-30 transition-all duration-200 ${isSidebarCollapsed ? 'w-18' : 'w-64'
          }`}
      >
        <div>
          {/* Header Brand */}
          <div className="h-16 flex items-center justify-between px-3.5 border-b border-slate-200">
            {!isSidebarCollapsed ? (
              <>
                <div className="flex items-center space-x-2.5 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-200">
                    <Printer className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="text-xs font-black text-slate-900 tracking-tight truncate">ADJS · PRINTBOOTH™</h1>
                    <p className="text-[10px] font-bold text-blue-700 truncate">Dedicated Calling Desk</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer shrink-0"
                  title="Collapse Sidebar"
                >
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </>
            ) : (
              <div className="w-full flex items-center justify-center">
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-200 hover:scale-105 transition-transform cursor-pointer"
                  title="Click to Expand Sidebar"
                >
                  <PanelLeftOpen className="h-4.5 w-4.5" />
                </button>
              </div>
            )}
          </div>

          {/* Navigation Items */}
          <div className="p-2.5 space-y-2">
            {!isSidebarCollapsed && (
              <span className="px-2.5 text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                Telecalling Workspaces
              </span>
            )}
            <nav className="space-y-1">
              {COLD_CALLER_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    title={isSidebarCollapsed ? `${tab.label} — ${tab.sub}` : undefined}
                    className={`w-full flex items-center rounded-xl transition ${isSidebarCollapsed ? 'justify-center p-2.5' : 'space-x-2.5 px-3 py-2.5 text-left'
                      } ${isActive
                        ? 'bg-blue-50/90 text-blue-900 border border-blue-200 shadow-2xs font-bold'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
                    {!isSidebarCollapsed && (
                      <span className="text-xs font-bold leading-tight truncate">{tab.label}</span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* User Session Footer */}
        <div className="p-2.5 border-t border-slate-200 bg-slate-50">
          {!isSidebarCollapsed ? (
            <>
              <div className="flex items-start space-x-2.5 mb-2 px-1">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 text-xs font-black text-white shrink-0 shadow-2xs mt-0.5">
                  {initials}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className="block text-xs font-bold text-slate-900 truncate leading-tight">
                    {profile.role}
                  </span>
                  <span className="block text-[11px] font-semibold text-slate-700 truncate leading-tight">
                    {profile.name || (profile.email ? profile.email.split('@')[0] : 'Unallocated Staff')}
                  </span>
                  {profile.email ? (
                    <span className="block text-[10px] text-blue-700 font-mono truncate leading-tight">
                      {profile.email}
                    </span>
                  ) : null}
                </div>
              </div>
              <button
                onClick={() => logoutUser('adjs')}
                className="w-full flex items-center justify-center space-x-1.5 rounded-lg border border-slate-200 bg-white py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition shadow-xs cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                <span>Sign Out / Exit</span>
              </button>
            </>
          ) : (
            <div className="flex flex-col items-center space-y-2">
              <div
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 text-xs font-black text-white shadow-2xs cursor-pointer"
                title={`${profile.role} • ${profile.name || profile.email}`}
              >
                {initials}
              </div>
              <button
                onClick={() => logoutUser('adjs')}
                className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shadow-2xs"
                title="Sign Out / Exit"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Calling Workspace Canvas */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50">
        {/* Body Canvas */}
        <div className="p-4 sm:p-6 w-full max-w-[1600px]">
      {!sessionResolved || !(profile.id || memberId) ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs font-semibold text-slate-500">
          Verifying caller session...
        </div>
      ) : (
      <>
      {activeTab === 'sheet' && (
        <CrmView
          telecallerId={profile.id || memberId}
          telecallerName={profile.name || memberName}
          telecallerEmail={profile.email || memberEmail}
          initialViewMode="month-sheet"
          initialStatusFilter="all"
        />
      )}

      {activeTab === 'annual' && (
        <CrmView
          telecallerId={profile.id || memberId}
          telecallerName={profile.name || memberName}
          telecallerEmail={profile.email || memberEmail}
          initialViewMode="month-selector"
          initialStatusFilter="all"
        />
      )}

      {activeTab === 'follow-up' && (
        <CrmView
          telecallerId={profile.id || memberId}
          telecallerName={profile.name || memberName}
          telecallerEmail={profile.email || memberEmail}
          initialViewMode="month-sheet"
          initialStatusFilter="followup"
        />
      )}

      {activeTab === 'converted' && (
        <CrmView
          telecallerId={profile.id || memberId}
          telecallerName={profile.name || memberName}
          telecallerEmail={profile.email || memberEmail}
          initialViewMode="month-sheet"
          initialStatusFilter="converted"
        />
      )}

      {activeTab === 'daily-reporting' && (
        <DailyReportingView
          memberId={profile.id || memberId || ''}
          memberName={profile.name || memberName || 'Staff Member'}
          memberRole={profile.role}
        />
      )}
      </>
      )}
    </div>
  </main>
    </div >
  );
}

