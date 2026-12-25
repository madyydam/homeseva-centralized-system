'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { InventoryProvider, useInventory } from './InventoryContext';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { AvailabilityView } from './components/AvailabilityView';
import { BookingsView } from './components/BookingsView';
import { InvoicesView } from './components/InvoicesView';
import { ItemsView } from './components/ItemsView';
import { CustomersView } from './components/CustomersView';
import { LedgerView } from './components/LedgerView';
import { CleaningView } from './components/CleaningView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';

import { DispatchModal } from './components/DispatchModal';
import { ReturnModal } from './components/ReturnModal';
import { InvoiceModal } from './components/InvoiceModal';
import { PaymentModal } from './components/PaymentModal';
import { NewBookingModal } from './components/NewBookingModal';

import { Booking, Invoice, UserRole } from './types';
import { BusinessDashboardProps } from '../../types';
import { logoutUser } from '@/lib/clientAuth';
import { APP_BUILD_VERSION } from '@/lib/appVersion';
import {
  LayoutDashboard,
  Calendar,
  ClipboardList,
  FileText,
  Package,
  Users,
  FileSpreadsheet,
  Droplets,
  TrendingUp,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  KeyRound,
  LogOut,
  ChevronUp,
  Eye,
  EyeOff,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useSidebarCollapse } from '@/hooks/useSidebarCollapse';

function normalizeCrockeryRole(raw?: string): UserRole {
  const val = (raw || '').trim().toLowerCase();
  if (!val) return 'godown'; // Fail closed (B46)
  if (val === 'owner' || val === 'super admin' || val === 'super_admin' || val === 'admin' || val === 'director') {
    return 'owner';
  }
  if (val === 'manager' || val.includes('manager')) {
    return 'manager';
  }
  if (val === 'godown' || val.includes('inventory') || val.includes('warehous')) {
    return 'godown';
  }
  if (val === 'accountant' || val.includes('billing') || val.includes('finance') || val.includes('invoic')) {
    return 'accountant';
  }
  if (val === 'counter' || val.includes('logistics') || val.includes('supervisor') || val.includes('rental')) {
    return 'counter';
  }
  return 'godown'; // Fail closed to lowest privilege (B46)
}

export function CrockeryRentalApp({ role: propRole }: BusinessDashboardProps = {}) {
  const normalizedRole = normalizeCrockeryRole(propRole);
  return (
    <InventoryProvider initialRole={normalizedRole}>
      <MainApp displayRole={propRole} />
    </InventoryProvider>
  );
}

const CLIENT_BUILD_ID = APP_BUILD_VERSION;

function MainApp({ displayRole }: { displayRole?: string | undefined }) {
  const { role, bookings, invoices, generateInvoice, syncError } = useInventory();
  const { isSidebarCollapsed, toggleSidebar } = useSidebarCollapse();
  const [activeTab, setActiveTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('crockery_active_tab');
      if (saved) return saved;
    }
    return 'dashboard';
  });

  // Persist active tab to localStorage so refresh stays on same module
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('crockery_active_tab', activeTab);
    }
  }, [activeTab]);

  // Modals state (store IDs so modal snapshots never go stale — B60)
  const [showNewBooking, setShowNewBooking] = useState(false);
  const [dispatchBookingId, setDispatchBookingId] = useState<string | null>(null);
  const [returnBookingId, setReturnBookingId] = useState<string | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [autoDownloadInvoice, setAutoDownloadInvoice] = useState(false);
  const [paymentBookingId, setPaymentBookingId] = useState<string | null>(null);
  const [paymentInvoiceId, setPaymentInvoiceId] = useState<string | null>(null);

  const [bookingDetailId, setBookingDetailId] = useState<string | null>(null);

  const dispatchBookingTarget = useMemo(
    () => (dispatchBookingId ? bookings.find((b) => b.id === dispatchBookingId) || null : null),
    [dispatchBookingId, bookings]
  );
  const returnBookingTarget = useMemo(
    () => (returnBookingId ? bookings.find((b) => b.id === returnBookingId) || null : null),
    [returnBookingId, bookings]
  );
  const selectedInvoice = useMemo(
    () => (selectedInvoiceId ? invoices.find((i) => i.id === selectedInvoiceId) || null : null),
    [selectedInvoiceId, invoices]
  );
  const paymentBookingTarget = useMemo(
    () => (paymentBookingId ? bookings.find((b) => b.id === paymentBookingId) || null : null),
    [paymentBookingId, bookings]
  );
  const paymentInvoiceTarget = useMemo(
    () => (paymentInvoiceId ? invoices.find((i) => i.id === paymentInvoiceId) || null : null),
    [paymentInvoiceId, invoices]
  );
  const bookingDetailTarget = useMemo(
    () => (bookingDetailId ? bookings.find((b) => b.id === bookingDetailId) || null : null),
    [bookingDetailId, bookings]
  );

  // Account Tap Menu (Logout + Reset Password)
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [showMobileAccountMenu, setShowMobileAccountMenu] = useState(false);
  const [showResetPasswordModal, setShowResetPasswordModal] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showOldPw, setShowOldPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [isResettingPw, setIsResettingPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const mobileAccountMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (accountMenuRef.current && !accountMenuRef.current.contains(target)) {
        setShowAccountMenu(false);
      }
      if (mobileAccountMenuRef.current && !mobileAccountMenuRef.current.contains(target)) {
        setShowMobileAccountMenu(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setShowAccountMenu(false);
        setShowMobileAccountMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const roleBadgeLabel = displayRole
    ? `${role === 'owner' ? '👑 ' : role === 'manager' ? '💼 ' : role === 'godown' ? '📦 ' : role === 'accountant' ? '📊 ' : '📞 '}${displayRole}`
    : role === 'owner'
    ? '👑 Owner'
    : role === 'manager'
    ? '💼 Manager'
    : role === 'counter'
    ? '📞 Counter Staff'
    : role === 'godown'
    ? '📦 Godown Staff'
    : role === 'accountant'
    ? '📊 Accountant'
    : `${role}`;

  const roleEmoji = role === 'owner' ? '👑' : role === 'manager' ? '💼' : role === 'godown' ? '📦' : role === 'accountant' ? '📊' : '📞';

  const openResetPasswordModal = () => {
    setShowAccountMenu(false);
    setShowMobileAccountMenu(false);
    setOldPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowOldPw(false);
    setShowNewPw(false);
    setPwError(null);
    setPwSuccess(null);
    setShowResetPasswordModal(true);
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isResettingPw) return;
    setPwError(null);
    setPwSuccess(null);

    if (!oldPassword.trim() || !newPassword.trim()) {
      setPwError('Old password aur New password dono required hain.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setPwError('New password kam se kam 6 characters ka hona chahiye.');
      return;
    }
    if (confirmPassword.trim() !== newPassword.trim()) {
      setPwError('New password aur Confirm password match nahi kar rahe.');
      return;
    }
    if (oldPassword.trim() === newPassword.trim()) {
      setPwError('New password old password se alag hona chahiye.');
      return;
    }

    setIsResettingPw(true);
    try {
      const res = await fetch('/api/auth/role/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: oldPassword.trim(),
          newPassword: newPassword.trim(),
          confirmPassword: confirmPassword.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setPwError(json?.error || 'Password update nahi ho paaya.');
      } else {
        setPwSuccess(json?.message || 'Password successfully change ho gaya!');
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch (err: any) {
      setPwError(err?.message || 'Network error while resetting password.');
    } finally {
      setIsResettingPw(false);
    }
  };

  const overdueCount = useMemo(() => {
    return bookings.filter((b) => b.status === 'Overdue').length;
  }, [bookings]);

  // Auto-update popup: poll /api/version to detect new server builds immediately
  const [latestServerBuild, setLatestServerBuild] = useState<string | null>(null);
  const [dismissedBuild, setDismissedBuild] = useState<string | null>(null);
  const updateAvailable = Boolean(
    latestServerBuild &&
      latestServerBuild !== CLIENT_BUILD_ID &&
      latestServerBuild !== dismissedBuild
  );

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('_v')) {
        url.searchParams.delete('_v');
        window.history.replaceState({}, '', url.toString());
      }
    }

    const checkUpdate = async () => {
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const serverBuild = data?.buildId;
        if (serverBuild && serverBuild !== CLIENT_BUILD_ID) {
          setLatestServerBuild(serverBuild);
        } else if (serverBuild === CLIENT_BUILD_ID) {
          setLatestServerBuild(null);
        }
      } catch {}
    };
    checkUpdate();
    const interval = setInterval(checkUpdate, 60 * 1000); // check every 60s
    const onVisible = () => {
      if (!document.hidden) checkUpdate();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', checkUpdate);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', checkUpdate);
    };
  }, []);

  const handleApplyUpdate = async () => {
    try {
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
    } catch {}
    const url = new URL(window.location.href);
    url.searchParams.set('_v', latestServerBuild || String(Date.now()));
    window.location.replace(url.toString());
  };

  const navItems = useMemo(
    () => [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'availability', label: 'Availability', icon: Calendar },
      {
        id: 'bookings',
        label: 'Bookings & Quotes',
        icon: ClipboardList,
        badge: overdueCount > 0 ? `${overdueCount}` : undefined,
      },
      ...(role !== 'godown' ? [{ id: 'invoices', label: 'Invoices & Billing', icon: FileText }] : []),
      { id: 'items', label: 'Item Master & Stock', icon: Package },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'ledger', label: 'Stock Ledger', icon: FileSpreadsheet },
      { id: 'cleaning', label: 'Wash Station', icon: Droplets },
      ...(role !== 'godown' ? [{ id: 'reports', label: 'Reports', icon: TrendingUp }] : []),
      ...(role === 'owner' ? [{ id: 'settings', label: 'Settings', icon: Settings }] : []),
    ],
    [overdueCount, role]
  );

  // Redirect away from tabs restricted for the signed-in role
  useEffect(() => {
    if (!navItems.some((item) => item.id === activeTab)) {
      setActiveTab('dashboard');
    }
  }, [navItems, activeTab]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans">
      {/* Auto-Update Popup Toast */}
      {updateAvailable && (
        <div className="fixed top-4 right-4 z-[9999] flex items-center gap-3 rounded-2xl border border-amber-400 bg-slate-900 text-white px-4 py-3 shadow-2xl animate-in fade-in slide-in-from-top-3 duration-200">
          <div className="text-xs">
            <p className="font-black text-amber-400">🔄 New Update Available!</p>
            <p className="text-[11px] text-slate-300">A newer version is live. Click Update to refresh.</p>
          </div>
          <button
            onClick={handleApplyUpdate}
            className="shrink-0 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black transition active:scale-95 cursor-pointer"
          >
            Update Now
          </button>
          <button
            type="button"
            onClick={() => setDismissedBuild(latestServerBuild)}
            title="Dismiss"
            aria-label="Close update notification"
            className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {/* Top Header - Slim & Clean */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
      />

      {/* Main Workspace Body */}
      <div className="mx-auto flex w-full max-w-[1600px] flex-1 px-4 sm:px-6 py-4 gap-6">
        {/* Left Navigation Sidebar - Stays Dark */}
        <aside className={`${isSidebarCollapsed ? 'w-18' : 'w-56'} shrink-0 hidden md:block transition-all duration-200`}>
          <div className="sticky top-20 h-[calc(100vh-6rem)] flex flex-col justify-between rounded-2xl bg-slate-900 border border-slate-800 p-2.5 shadow-xl">
            {/* Top Navigation Items */}
            <div className="space-y-1 flex-1 overflow-y-auto pr-0.5">
              {/* Brand Header */}
              <div className="flex items-center justify-between px-2.5 py-2 mb-2 border-b border-slate-800/80">
                {!isSidebarCollapsed ? (
                  <>
                    <span className="text-[11px] font-extrabold text-slate-300 uppercase tracking-wider truncate">
                      Crockery Rental
                    </span>
                    <button
                      type="button"
                      onClick={toggleSidebar}
                      className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                      title="Collapse Sidebar"
                    >
                      <PanelLeftClose className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <div className="w-full flex items-center justify-center">
                    <button
                      type="button"
                      onClick={toggleSidebar}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                      title="Click to Expand Sidebar"
                    >
                      <PanelLeftOpen className="h-4 w-4 text-amber-400" />
                    </button>
                  </div>
                )}
              </div>

              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    title={isSidebarCollapsed ? item.label : undefined}
                    className={`group relative w-full flex items-center ${
                      isSidebarCollapsed ? 'justify-center p-2.5' : 'justify-between px-3 py-2'
                    } rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer overflow-hidden ${
                      isActive
                        ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-md shadow-amber-500/25 scale-[1.02]'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/90 hover:translate-x-1 hover:shadow-xs active:scale-98'
                    }`}
                  >
                    {!isSidebarCollapsed && (
                      <span
                        className={`absolute left-0 top-1/2 -translate-y-1/2 w-1 rounded-r transition-all duration-200 ${
                          isActive
                            ? 'h-4 bg-white opacity-100'
                            : 'h-0 bg-amber-400 opacity-0 group-hover:h-3 group-hover:opacity-100'
                        }`}
                      />
                    )}

                    <div className={`flex items-center ${isSidebarCollapsed ? 'justify-center' : 'gap-2.5 pl-1'}`}>
                      <Icon
                        className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                          isActive
                            ? 'text-white scale-110'
                            : 'text-slate-400 group-hover:text-amber-400 group-hover:scale-115'
                        }`}
                      />
                      {!isSidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </div>

                    {!isSidebarCollapsed && item.badge && (
                      <span className="rounded-full bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.5 shadow-xs group-hover:scale-110 transition-transform">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Bottom Role Pill Only — Tap for Reset Password & Logout */}
            <div ref={accountMenuRef} className="pt-2 mt-auto border-t border-slate-800/80 relative">
              {showAccountMenu && (
                <div
                  className={`absolute bottom-full mb-2 ${
                    isSidebarCollapsed ? 'left-0 w-44' : 'left-0 right-0'
                  } rounded-xl border border-slate-700/80 bg-slate-950 p-1.5 shadow-2xl z-50 space-y-1`}
                >
                  <button
                    type="button"
                    onClick={openResetPasswordModal}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-amber-400 transition cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span>Reset Password</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => logoutUser('crockery-rental')}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 transition cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5 shrink-0" />
                    <span>Logout</span>
                  </button>
                </div>
              )}

              {!isSidebarCollapsed ? (
                <button
                  type="button"
                  onClick={() => setShowAccountMenu((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 rounded-xl bg-slate-950/90 hover:bg-slate-800/90 border border-slate-800 px-3 py-2 text-xs font-bold text-amber-400 capitalize transition cursor-pointer"
                >
                  <span className="truncate">{roleBadgeLabel}</span>
                  <ChevronUp
                    className={`h-3.5 w-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                      showAccountMenu ? 'rotate-180 text-amber-400' : ''
                    }`}
                  />
                </button>
              ) : (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShowAccountMenu((v) => !v)}
                    title={roleBadgeLabel}
                    className="h-9 w-9 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 flex items-center justify-center text-sm cursor-pointer transition"
                  >
                    {roleEmoji}
                  </button>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Center Main Tabbed Content Area */}
        <main className="flex-1 min-w-0">
          {syncError && (
            <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-700">
              Database Sync Warning: {syncError}
            </div>
          )}
          {/* Mobile Tab Scroller + Compact Account Pill */}
          <div className="md:hidden flex items-center gap-2 pb-3 mb-4 border-b border-slate-200">
            <div className="flex-1 flex items-center gap-1.5 overflow-x-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition ${
                      isActive
                        ? 'bg-amber-600 text-white font-bold shadow-xs'
                        : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div ref={mobileAccountMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowMobileAccountMenu((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-amber-400 cursor-pointer"
              >
                <span>{roleBadgeLabel}</span>
              </button>
              {showMobileAccountMenu && (
                <div className="absolute right-0 mt-1.5 w-44 rounded-xl border border-slate-700 bg-slate-950 p-1.5 shadow-2xl z-50 space-y-1">
                  <button
                    type="button"
                    onClick={openResetPasswordModal}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-amber-400 cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                    <span>Reset Password</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => logoutUser('crockery-rental')}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Logout</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Active View Dispatcher */}
          {activeTab === 'dashboard' && (
            <DashboardView
              onDispatchClick={(b) => setDispatchBookingId(b.id)}
              onReturnClick={(b) => setReturnBookingId(b.id)}
              onNewBookingClick={() => setShowNewBooking(true)}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onViewBooking={(b) => {
                setBookingDetailId(b.id);
                setActiveTab('bookings');
              }}
            />
          )}

          {activeTab === 'availability' && (
            <AvailabilityView
              onBookItem={() => {
                setShowNewBooking(true);
              }}
            />
          )}

          {activeTab === 'bookings' && (
            <BookingsView
              initialSelectedBooking={bookingDetailTarget}
              onDispatch={(b) => setDispatchBookingId(b.id)}
              onReturn={(b) => setReturnBookingId(b.id)}
              onInvoice={(b) => {
                setAutoDownloadInvoice(false);
                const existing = invoices.find((inv) => inv.booking_id === b.id);
                if (existing) {
                  setSelectedInvoiceId(existing.id);
                } else {
                  const newInv = generateInvoice(b.id);
                  setSelectedInvoiceId(newInv.id);
                }
              }}
              onPayment={(b) => setPaymentBookingId(b.id)}
              onNewBooking={() => setShowNewBooking(true)}
            />
          )}

          {activeTab === 'invoices' && (
            <InvoicesView
              onSelectInvoice={(inv) => {
                setAutoDownloadInvoice(false);
                setSelectedInvoiceId(inv.id);
              }}
              onDownloadInvoice={(inv) => {
                setAutoDownloadInvoice(true);
                setSelectedInvoiceId(inv.id);
              }}
              onRecordPayment={(inv) => setPaymentInvoiceId(inv.id)}
            />
          )}

          {activeTab === 'items' && <ItemsView />}

          {activeTab === 'customers' && (
            <CustomersView
              onSelectInvoice={(inv) => {
                setAutoDownloadInvoice(false);
                setSelectedInvoiceId(inv.id);
              }}
            />
          )}

          {activeTab === 'ledger' && <LedgerView />}

          {activeTab === 'cleaning' && <CleaningView />}

          {activeTab === 'reports' && <ReportsView />}

          {activeTab === 'settings' && <SettingsView />}
        </main>
      </div>

      {/* Global Interactive Modals */}
      {showNewBooking && (
        <NewBookingModal
          onClose={() => setShowNewBooking(false)}
          onSuccess={() => {
            setShowNewBooking(false);
            setActiveTab('bookings');
          }}
        />
      )}

      {dispatchBookingTarget && (
        <DispatchModal
          booking={dispatchBookingTarget}
          onClose={() => setDispatchBookingId(null)}
        />
      )}

      {returnBookingTarget && (
        <ReturnModal
          booking={returnBookingTarget}
          onClose={() => setReturnBookingId(null)}
          onViewInvoice={(inv) => {
            setReturnBookingId(null);
            setSelectedInvoiceId(inv.id);
          }}
        />
      )}

      {selectedInvoice && (
        <InvoiceModal
          invoice={selectedInvoice}
          autoDownload={autoDownloadInvoice}
          onClose={() => {
            setSelectedInvoiceId(null);
            setAutoDownloadInvoice(false);
          }}
          onRecordPayment={(inv) => {
            setSelectedInvoiceId(null);
            setAutoDownloadInvoice(false);
            setPaymentInvoiceId(inv.id);
          }}
        />
      )}

      {(paymentBookingTarget || paymentInvoiceTarget) && (
        <PaymentModal
          booking={paymentBookingTarget || undefined}
          invoice={paymentInvoiceTarget || undefined}
          onClose={() => {
            setPaymentBookingId(null);
            setPaymentInvoiceId(null);
          }}
        />
      )}

      {/* Self-Service Reset Password Modal */}
      {showResetPasswordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-600 text-white">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">Reset Password</h3>
                  <p className="text-[11px] text-slate-500">
                    Account: <span className="font-bold text-slate-700">{roleBadgeLabel}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowResetPasswordModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleResetPasswordSubmit} className="p-5 space-y-4 text-xs">
              {pwError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 font-bold text-rose-600">
                  {pwError}
                </div>
              )}
              {pwSuccess && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 font-bold text-emerald-700 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{pwSuccess}</span>
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-600 block mb-1">
                  Old (Current) Password *
                </label>
                <div className="relative">
                  <input
                    type={showOldPw ? 'text' : 'password'}
                    required
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full rounded-xl border border-slate-300 bg-white pl-3 pr-9 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOldPw((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showOldPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-600 block mb-1">
                  New Password *
                </label>
                <div className="relative">
                  <input
                    type={showNewPw ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full rounded-xl border border-slate-300 bg-white pl-3 pr-9 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-600 block mb-1">
                  Confirm New Password *
                </label>
                <input
                  type={showNewPw ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowResetPasswordModal(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {pwSuccess ? 'Done' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isResettingPw}
                  className="rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-5 py-2 font-black text-white shadow-xs cursor-pointer"
                >
                  {isResettingPw ? 'Updating...' : 'Change Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default CrockeryRentalApp;
