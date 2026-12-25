import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useInventory } from '../InventoryContext';
import { Invoice, InvoiceFirm } from '../types';
import { getFirmConfig } from '../firms';
import { SomeshwarInvoiceTemplate } from './SomeshwarInvoiceTemplate';
import { HomesevaInvoiceTemplate } from './HomesevaInvoiceTemplate';
import {
  FileText,
  Download,
  X,
  CreditCard,
  Trash2,
} from 'lucide-react';

interface InvoiceModalProps {
  invoice: Invoice;
  onClose: () => void;
  onRecordPayment?: (invoice: Invoice) => void;
  autoDownload?: boolean;
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  invoice,
  onClose,
  onRecordPayment,
  autoDownload = false,
}) => {
  const { updateInvoice, deleteInvoice, role } = useInventory();
  const canDelete = role === 'owner' || role === 'manager' || (role as string) === 'General Manager' || (role as string) === 'general_manager';
  const [currentFirm, setCurrentFirm] = useState<InvoiceFirm>(invoice.firm || 'someshwar');
  const [zoomPercent] = useState<number>(100);
  const [mounted, setMounted] = useState<boolean>(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setCurrentFirm(invoice.firm || 'someshwar');
  }, [invoice.id, invoice.firm]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  useEffect(() => {
    if (!mounted || !autoDownload) return;
    let rafId2 = 0;
    const rafId1 = requestAnimationFrame(() => {
      rafId2 = requestAnimationFrame(() => {
        window.print();
      });
    });
    return () => {
      cancelAnimationFrame(rafId1);
      if (rafId2) cancelAnimationFrame(rafId2);
    };
  }, [mounted, autoDownload, invoice.id]);

  const activeFirmConfig = getFirmConfig(currentFirm, invoice.issued_at || new Date());

  const handleSwitchFirm = (newFirm: InvoiceFirm) => {
    setCurrentFirm(newFirm);
    if (updateInvoice) {
      updateInvoice(invoice.id, { firm: newFirm });
    }
  };

  const handleDownloadPDF = () => {
    // Triggers print / Save as PDF via isolated body-level print portal (1:1 multi-page A4)
    window.print();
  };

  const handleShareWhatsApp = () => {
    const phone = (invoice.customer_phone || '').replace(/\D/g, '');
    const cleanPhone = phone.length === 10 ? `91${phone}` : phone;
    const text = encodeURIComponent(
      `Hello ${invoice.customer_name},\n\n` +
        `Here is your official Tax & Rental Invoice from *${activeFirmConfig.name}*:\n\n` +
        `• Invoice No: *#${invoice.invoice_number}*\n` +
        `• Invoice Date: *${new Date(invoice.issued_at).toLocaleDateString('en-IN')}*\n` +
        `• Total Amount: *₹${invoice.total_amount.toLocaleString('en-IN')}*\n` +
        `• Advance Received: *₹${(invoice.advance_paid || 0).toLocaleString('en-IN')}*\n` +
        `• *NET BALANCE DUE: ₹${invoice.balance_due.toLocaleString('en-IN')}*\n\n` +
        `Bank Transfer Details:\n` +
        `A/c Name: ${activeFirmConfig.bank.accountHolder}\n` +
        `Bank: ${activeFirmConfig.bank.bankName}\n` +
        `A/c No: ${activeFirmConfig.bank.accountNumber}\n` +
        `IFSC: ${activeFirmConfig.bank.branchAndIfsc}\n\n` +
        `Thank you for your business!`
    );
    window.open(`https://wa.me/${cleanPhone}?text=${text}`, '_blank');
  };

  return (
    <div
      data-invoice-modal="true"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 backdrop-blur-xs p-2 sm:p-4 overflow-hidden"
    >
      {/* Explicit Print Portal CSS: hides app shell in print and renders invoice directly on body for exact 1:1 A4 & clean multi-page pagination */}
      <style>{`
        #invoice-print-portal {
          display: none;
        }
        @media print {
          @page {
            size: A4 portrait;
            margin: 5mm;
          }
          html, body {
            height: auto !important;
            overflow: visible !important;
            background: white !important;
            color: black !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          body > :not(#invoice-print-portal) {
            display: none !important;
          }
          #invoice-print-portal {
            display: block !important;
            position: static !important;
            width: 100% !important;
            background: white !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #invoice-print-portal thead {
            display: table-header-group;
          }
          #invoice-print-portal tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          #invoice-print-portal .print-keep-together {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>

      <div className="relative w-full max-w-5xl h-[94vh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
        {/* Sticky Top Action Bar (HIDDEN ON PRINT) */}
        <div className="no-print print:hidden flex-shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 sm:px-6 py-3 z-20">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-600 text-white shadow-xs">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-foreground">
                  Tax Invoice #{invoice.invoice_number}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${
                    invoice.status === 'paid'
                      ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                      : 'bg-amber-500/10 text-amber-600 border border-amber-500/20'
                  }`}
                >
                  {invoice.status.toUpperCase()}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground hidden sm:block">
                Entity: <span className="font-bold text-foreground">{activeFirmConfig.name}</span> • Printable A4 or PDF Download
              </p>
            </div>
          </div>

          {/* Firm Format Switcher */}
          <div className="flex items-center gap-1 bg-muted p-1 rounded-xl text-xs font-bold border border-border">
            <span className="text-[10px] font-bold text-muted-foreground uppercase px-1.5 hidden md:inline">
              Format:
            </span>
            <button
              type="button"
              onClick={() => handleSwitchFirm('someshwar')}
              className={`px-3 py-1 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                currentFirm === 'someshwar'
                  ? 'bg-lime-600 text-white shadow-xs font-black'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-lime-400"></span>
              <span>Someshwar</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchFirm('homeseva')}
              className={`px-3 py-1 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                currentFirm === 'homeseva'
                  ? 'bg-blue-600 text-white shadow-xs font-black'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-blue-400"></span>
              <span>HomeSeva</span>
            </button>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2">
            {/* WhatsApp Share Icon Button */}
            <button
              type="button"
              onClick={handleShareWhatsApp}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-white shadow-xs transition cursor-pointer"
              title="Share via WhatsApp"
              aria-label="Share via WhatsApp"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
                <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.47 0 .1 5.37.1 11.96c0 2.11.55 4.17 1.6 5.98L0 24l6.23-1.63a11.94 11.94 0 0 0 5.83 1.49h.01c6.59 0 11.96-5.37 11.96-11.96a11.88 11.88 0 0 0-3.51-8.42ZM12.07 21.84h-.01a9.89 9.89 0 0 1-5.05-1.38l-.36-.22-3.7.97.99-3.61-.24-.37a9.92 9.92 0 0 1-1.52-5.27c0-5.47 4.45-9.92 9.92-9.92a9.86 9.86 0 0 1 7.01 2.91 9.86 9.86 0 0 1 2.9 7.02c0 5.47-4.45 9.91-9.94 9.91Zm5.44-7.43c-.3-.15-1.76-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.21 5.08 4.5.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.42.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35Z" />
              </svg>
            </button>

            {/* Download / Save as PDF Button */}
            <button
              type="button"
              onClick={handleDownloadPDF}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition cursor-pointer"
              title="Download or Save as PDF"
            >
              <Download className="h-4 w-4" />
              <span>Download</span>
            </button>

            {/* Pay Button if balance due */}
            {invoice.balance_due > 0 && onRecordPayment && (
              <button
                onClick={() => onRecordPayment(invoice)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 px-3 py-1.5 text-xs font-bold hover:bg-emerald-500/20 transition cursor-pointer"
              >
                <CreditCard className="h-4 w-4" />
                <span className="hidden sm:inline">Pay</span>
              </button>
            )}

            {/* Delete Invoice Button */}
            {canDelete && (
              <button
                onClick={() => {
                  if (window.confirm(`Delete Invoice #${invoice.invoice_number} for ${invoice.customer_name}?`)) {
                    void deleteInvoice(invoice.id).then((res) => {
                      if (!res.ok) {
                        alert(res.error || 'Failed to delete invoice.');
                        return;
                      }
                      onClose();
                    });
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 px-2.5 py-1.5 text-xs font-bold hover:bg-rose-500/20 transition cursor-pointer"
                title="Delete Invoice"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}

            {/* Close Button */}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Document Canvas Wrapper */}
        <div className="flex-1 overflow-y-auto bg-slate-200/80 p-4 sm:p-8 flex justify-center items-start">
          <div
            id="invoice-print-area"
            style={{
              transform: zoomPercent !== 100 ? `scale(${zoomPercent / 100})` : undefined,
              transformOrigin: 'top center',
            }}
            className="w-full max-w-[850px] transition-transform duration-150"
          >
            {/* Dynamic Render based on Firm Selection */}
            {currentFirm === 'someshwar' ? (
              <SomeshwarInvoiceTemplate invoice={invoice} />
            ) : (
              <HomesevaInvoiceTemplate invoice={invoice} />
            )}
          </div>
        </div>
      </div>

      {/* Dedicated Body Print Portal: prevents clipped single-page truncation on print/PDF */}
      {mounted &&
        createPortal(
          <div id="invoice-print-portal">
            {currentFirm === 'someshwar' ? (
              <SomeshwarInvoiceTemplate invoice={invoice} />
            ) : (
              <HomesevaInvoiceTemplate invoice={invoice} />
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
