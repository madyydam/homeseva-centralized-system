'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  LayoutDashboard,
  UtensilsCrossed,
  Boxes,
  Receipt,
  Plus,
  LogOut,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  Calendar,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useSidebarCollapse } from '@/hooks/useSidebarCollapse';
import { BusinessDashboardProps } from '../types';
import { horecaEssentialsConfig } from './config';
import { horecaEssentialsDb } from './db';
import {
  EssentialsSaleItem,
  HorecaStockItem,
  HorecaEssentialsData,
} from './types';
import { logoutUser } from '@/lib/clientAuth';

export default function HorecaEssentialsDashboard({
  division = 'essentials-sales',
  role = 'Wholesale Sales Executive',
}: BusinessDashboardProps) {
  const { isSidebarCollapsed, toggleSidebar } = useSidebarCollapse();

  const [activeTab, setActiveTab] = useState<'overview' | 'sales' | 'stock'>('overview');
  const [data, setData] = useState<HorecaEssentialsData>({
    salesOrders: [],
    rentalBookings: [],
    stockItems: [],
  });

  const refreshData = () => {
    setData({ ...horecaEssentialsDb.getData() });
  };

  useEffect(() => {
    refreshData();
    const unsub = horecaEssentialsDb.subscribe(refreshData);
    return () => unsub();
  }, []);

  // Modals state
  const [showSaleModal, setShowSaleModal] = useState(false);
  const [showStockModal, setShowStockModal] = useState(false);

  // Form states: Sale
  const [saleClient, setSaleClient] = useState('');
  const [salePhone, setSalePhone] = useState('');
  const [saleItems, setSaleItems] = useState('Stainless Steel Commercial Cookware Set + Buffet Chafers');
  const [saleSubtotal, setSaleSubtotal] = useState('48000');

  // Form states: Stock
  const [stockName, setStockName] = useState('');
  const [stockSku, setStockSku] = useState('');
  const [stockQty, setStockQty] = useState('200');
  const [stockRate, setStockRate] = useState('250');

  const totalWholesaleRevenue = data.salesOrders.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);
  const totalRentalRevenue = data.rentalBookings.reduce((sum, r) => sum + (Number(r.rentalCharges) || 0), 0);
  const activeRentalBookings = data.rentalBookings.filter((r) => r.status === 'Booked' || r.status === 'Dispatched').length;

  const handleCreateSale = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleClient.trim()) return;
    const sub = Math.max(0, Number(saleSubtotal) || 0);
    const gst = Math.round(sub * 0.18);
    const uid =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().slice(0, 8).toUpperCase()
        : String(Date.now()).slice(-6);
    const newSale: EssentialsSaleItem = {
      id: `HRC-SAL-${uid}`,
      orderNumber: `HRC/SAL/${new Date().getFullYear()}/${uid}`,
      clientName: saleClient.trim(),
      phone: salePhone.trim(),
      itemsSummary: saleItems.trim(),
      subtotal: sub,
      gstAmount: gst,
      totalAmount: sub + gst,
      paymentStatus: 'Paid',
      orderDate: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
    };
    horecaEssentialsDb.addSaleOrder(newSale);
    refreshData();
    setShowSaleModal(false);
    setSaleClient('');
    setSalePhone('');
  };

  const handleCreateStock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockName.trim()) return;
    const uid =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().slice(0, 8).toUpperCase()
        : String(Date.now()).slice(-6);
    const newStock: HorecaStockItem = {
      id: `STK-${uid}`,
      sku: stockSku || `SKU-${uid}`,
      name: stockName.trim(),
      division: division === 'crockery-rental' ? 'crockery-rental' : 'essentials-sales',
      totalUnits: Math.max(0, Number(stockQty) || 0),
      availableUnits: Math.max(0, Number(stockQty) || 0),
      ratePerUnit: Math.max(0, Number(stockRate) || 0),
      unit: 'Units',
    };
    horecaEssentialsDb.addStockItem(newStock);
    refreshData();
    setShowStockModal(false);
    setStockName('');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row text-slate-900 font-sans selection:bg-emerald-600 selection:text-white">
      {/* Sidebar */}
      <aside
        className={`w-full ${
          isSidebarCollapsed ? 'md:w-18' : 'md:w-64'
        } bg-white border-r border-slate-200 flex flex-col justify-between shrink-0 md:h-screen md:sticky md:top-0 z-30 transition-all duration-200`}
      >
        <div>
          <div className="h-16 flex items-center justify-between px-3.5 border-b border-slate-200">
            {!isSidebarCollapsed ? (
              <>
                <div className="flex items-center space-x-2.5 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
                    <UtensilsCrossed className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="text-xs font-black text-slate-900 truncate">HORECA Essentials</h1>
                    <p className="text-[10px] font-semibold text-emerald-700 truncate">
                      Essentials Sales
                    </p>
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
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm hover:scale-105 transition-transform cursor-pointer"
                  title="Click to Expand Sidebar"
                >
                  <PanelLeftOpen className="h-4.5 w-4.5" />
                </button>
              </div>
            )}
          </div>

          <div className="p-2.5 space-y-4">

            <div>
              {!isSidebarCollapsed && (
                <span className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1.5">
                  Practice Modules
                </span>
              )}
              <nav className="space-y-1">
                <button
                  onClick={() => setActiveTab('overview')}
                  title={isSidebarCollapsed ? 'Overview' : undefined}
                  className={`w-full flex items-center rounded-xl transition ${
                    isSidebarCollapsed ? 'justify-center p-2.5' : 'space-x-2.5 px-3 py-2 text-xs font-semibold'
                  } ${
                    activeTab === 'overview'
                      ? 'bg-emerald-50 text-emerald-900 border border-emerald-200/80 font-bold shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <LayoutDashboard className="h-4 w-4 text-emerald-600 shrink-0" />
                  {!isSidebarCollapsed && <span>Overview</span>}
                </button>
                <button
                  onClick={() => setActiveTab('sales')}
                  title={isSidebarCollapsed ? `B2B Wholesale Sales (${data.salesOrders.length})` : undefined}
                  className={`w-full flex items-center rounded-xl transition ${
                    isSidebarCollapsed ? 'justify-center p-2.5 relative' : 'space-x-2.5 px-3 py-2 text-xs font-semibold'
                  } ${
                    activeTab === 'sales'
                      ? 'bg-emerald-50 text-emerald-900 border border-emerald-200/80 font-bold shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Receipt className="h-4 w-4 text-emerald-600 shrink-0" />
                  {!isSidebarCollapsed ? (
                    <>
                      <span>B2B Wholesale Sales</span>
                      <span className="ml-auto rounded-full bg-emerald-100 text-emerald-800 px-1.5 text-[10px] font-mono font-bold">
                        {data.salesOrders.length}
                      </span>
                    </>
                  ) : (
                    data.salesOrders.length > 0 && (
                      <span className="absolute top-1 right-1 flex h-2 w-2">
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                      </span>
                    )
                  )}
                </button>

                <button
                  onClick={() => setActiveTab('stock')}
                  title={isSidebarCollapsed ? `Inventory Catalog (${data.stockItems.length})` : undefined}
                  className={`w-full flex items-center rounded-xl transition ${
                    isSidebarCollapsed ? 'justify-center p-2.5 relative' : 'space-x-2.5 px-3 py-2 text-xs font-semibold'
                  } ${
                    activeTab === 'stock'
                      ? 'bg-emerald-50 text-emerald-900 border border-emerald-200/80 font-bold shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Boxes className="h-4 w-4 text-emerald-600 shrink-0" />
                  {!isSidebarCollapsed ? (
                    <>
                      <span>Inventory Catalog</span>
                      <span className="ml-auto rounded-full bg-slate-100 text-slate-700 px-1.5 text-[10px] font-mono font-bold">
                        {data.stockItems.length}
                      </span>
                    </>
                  ) : (
                    data.stockItems.length > 0 && (
                      <span className="absolute top-1 right-1 flex h-2 w-2">
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-slate-500" />
                      </span>
                    )
                  )}
                </button>
              </nav>
            </div>
          </div>
        </div>

        <div className="p-2.5 border-t border-slate-200 bg-slate-50">
          {!isSidebarCollapsed ? (
            <>
              <div className="flex items-center space-x-2.5 mb-2 px-1">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-xs font-black text-white shrink-0 shadow-2xs">
                  HE
                </div>
                <div className="min-w-0 flex-1">
                  <span className="block text-xs font-bold text-slate-900 truncate leading-tight">HORECA Officer</span>
                  <span className="block text-[10px] text-emerald-700 font-semibold truncate leading-tight">{role}</span>
                </div>
              </div>
              <button
                onClick={() => logoutUser('horeca-essentials')}
                className="w-full flex items-center justify-center space-x-1.5 rounded-lg border border-slate-200 bg-white py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition shadow-xs cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                <span>Switch Division / Exit</span>
              </button>
            </>
          ) : (
            <div className="flex flex-col items-center space-y-2">
              <div
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-xs font-black text-white shrink-0 shadow-2xs"
                title={`HORECA Essentials (${role})`}
              >
                HE
              </div>
              <button
                onClick={() => logoutUser('horeca-essentials')}
                className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 transition shadow-2xs cursor-pointer"
                title="Switch Division / Exit"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div>
            <span className="text-sm font-extrabold text-slate-900">HORECA Essentials</span>
            <p className="text-[11px] text-slate-500 font-medium">
              Active: Essentials Sales · Isolated DB
            </p>
          </div>
          <button
            onClick={() => setShowSaleModal(true)}
            className="inline-flex items-center space-x-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Wholesale Sale</span>
          </button>
        </header>

        <div className="p-6 space-y-6 max-w-7xl">
          {/* SALES TABLE */}
          {(activeTab === 'overview' || activeTab === 'sales') && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">B2B Wholesale Sales Invoices</h3>
                  <p className="text-xs text-slate-500">Commercial kitchen equipment and dining ware sales</p>
                </div>
                <button onClick={() => setShowSaleModal(true)} className="text-xs font-bold text-emerald-700 hover:text-emerald-800">
                  + New Sale
                </button>
              </div>

              {data.salesOrders.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center">
                  <Receipt className="mx-auto h-8 w-8 text-slate-300" />
                  <h4 className="mt-2 text-xs font-bold text-slate-700">No wholesale orders recorded</h4>
                  <p className="mt-1 text-[11px] text-slate-400">Enter your first B2B hospitality sales invoice.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-bold border-y border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3">Order #</th>
                        <th className="py-2.5 px-3">Client / Hotel</th>
                        <th className="py-2.5 px-3">Items Summary</th>
                        <th className="py-2.5 px-3 font-mono">Total with GST</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-semibold text-slate-700">
                      {data.salesOrders.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50/70 transition">
                          <td className="py-3 px-3 font-mono font-bold text-emerald-700">{s.orderNumber}</td>
                          <td className="py-3 px-3">
                            <span className="font-bold text-slate-900 block">{s.clientName}</span>
                            <span className="text-[10px] text-slate-400 font-mono">{s.phone}</span>
                          </td>
                          <td className="py-3 px-3 text-slate-700 max-w-[220px] truncate">{s.itemsSummary}</td>
                          <td className="py-3 px-3 font-mono font-bold text-slate-900">
                            ₹ {s.totalAmount.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3">
                            <span className="rounded bg-emerald-50 text-emerald-800 px-2 py-0.5 text-[10px] font-bold border border-emerald-200">
                              {s.paymentStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

        </div>
      </main>

      {/* Modal: Sale */}
      {showSaleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 text-slate-900">
            <h3 className="text-base font-extrabold text-slate-900 mb-3">Record B2B Wholesale Sale</h3>
            <form onSubmit={handleCreateSale} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Hotel / Client Name *</label>
                <input
                  type="text"
                  value={saleClient}
                  onChange={(e) => setSaleClient(e.target.value)}
                  placeholder="e.g. Radisson Blu Banquets"
                  required
                  className="w-full rounded-xl border border-slate-300 p-2.5 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Phone</label>
                <input
                  type="tel"
                  value={salePhone}
                  onChange={(e) => setSalePhone(e.target.value)}
                  placeholder="+91..."
                  className="w-full rounded-xl border border-slate-300 p-2.5 focus:border-emerald-500 focus:outline-none font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Items Description</label>
                <input
                  type="text"
                  value={saleItems}
                  onChange={(e) => setSaleItems(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2.5 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Subtotal Amount (₹)</label>
                <input
                  type="number"
                  value={saleSubtotal}
                  onChange={(e) => setSaleSubtotal(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2.5 focus:border-emerald-500 focus:outline-none font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowSaleModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-bold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 font-bold text-white shadow-sm"
                >
                  Save Sale Order
                </button>
              </div>
            </form>
          </div>
        </div>
      )}


    </div>
  );
}

