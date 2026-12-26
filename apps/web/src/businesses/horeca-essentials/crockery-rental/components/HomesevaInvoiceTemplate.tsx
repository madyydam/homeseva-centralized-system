import React from 'react';
import { Invoice } from '../types';
import { formatInvoiceShortDate, getFirmConfig } from '../firms';
import { numberToIndianWords } from '../numberToWords';
import { formatCleanInvoiceItemName, groupInvoiceTaxByHsn, resolveLineHsnSac } from '../invoiceLineLogic';

interface HomesevaInvoiceTemplateProps {
  invoice: Invoice;
}

export const HomesevaInvoiceTemplate: React.FC<HomesevaInvoiceTemplateProps> = ({ invoice }) => {
  const firm = getFirmConfig('homeseva', invoice.issued_at || new Date());

  // Format date like '14-Nov-26' in IST (B71)
  const invoiceDate = invoice.issued_at
    ? new Date(invoice.issued_at).toLocaleDateString('en-GB', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: '2-digit',
      }).replace(/ /g, '-')
    : new Date().toLocaleDateString('en-GB', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: '2-digit',
      }).replace(/ /g, '-');

  const todayShort = formatInvoiceShortDate(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
    ''
  );
  const deliveryDateFormatted = formatInvoiceShortDate(invoice.delivery_date, todayShort || invoiceDate);
  const eventDateFormatted = formatInvoiceShortDate(invoice.event_date, deliveryDateFormatted);

  const lineItems = invoice.lines.filter((l) => l.type !== 'tax');
  const taxableValue = lineItems.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
  const taxRate =
    invoice.tax_rate !== undefined && invoice.tax_rate !== null && Number.isFinite(Number(invoice.tax_rate))
      ? Number(invoice.tax_rate)
      : 18;
  const halfTaxRate = taxRate / 2;
  const totalTax =
    invoice.tax_amount !== undefined && invoice.tax_amount !== null && Number.isFinite(Number(invoice.tax_amount))
      ? Number(invoice.tax_amount)
      : Math.round(taxableValue * (taxRate / 100) * 100) / 100;
  const cgstAmount = Math.round((totalTax / 2) * 100) / 100;
  const sgstAmount = Math.round((totalTax - cgstAmount) * 100) / 100;
  const totalAmount =
    invoice.total_amount !== undefined && invoice.total_amount !== null && Number.isFinite(Number(invoice.total_amount))
      ? Number(invoice.total_amount)
      : Math.round((taxableValue + totalTax) * 100) / 100;

  const amountInWords = numberToIndianWords(totalAmount);
  const taxAmountInWords = numberToIndianWords(totalTax);
  const hsnSummaryRows = groupInvoiceTaxByHsn(lineItems, taxRate);
  const hsnSummaryCgstTotal =
    hsnSummaryRows.length > 1
      ? Math.round(hsnSummaryRows.reduce((acc, r) => acc + r.cgstAmount, 0) * 100) / 100
      : cgstAmount;
  const hsnSummarySgstTotal =
    hsnSummaryRows.length > 1
      ? Math.round(hsnSummaryRows.reduce((acc, r) => acc + r.sgstAmount, 0) * 100) / 100
      : sgstAmount;
  const hsnSummaryTaxTotal =
    hsnSummaryRows.length > 1
      ? Math.round(hsnSummaryRows.reduce((acc, r) => acc + r.totalTaxAmount, 0) * 100) / 100
      : totalTax;

  const GST_STATE_CODES: Record<string, string> = {
    '27': 'Maharashtra', '24': 'Gujarat', '29': 'Karnataka', '07': 'Delhi',
    '33': 'Tamil Nadu', '36': 'Telangana', '08': 'Rajasthan', '23': 'Madhya Pradesh',
    '09': 'Uttar Pradesh', '19': 'West Bengal', '30': 'Goa', '32': 'Kerala',
  };
  const deriveStateLabel = (gstin: string): string => {
    const clean = gstin.trim();
    if (clean.length >= 2 && /^\d{2}/.test(clean)) {
      const code = clean.slice(0, 2);
      const name = GST_STATE_CODES[code] || 'India';
      return `State Name : ${name}, Code : ${code}`;
    }
    return `State Name : ${firm.stateName}, Code : ${firm.stateCode}`;
  };

  const consigneeName = invoice.consignee_name || invoice.customer_name;
  const consigneeAddress = invoice.consignee_address || invoice.customer_address;
  const consigneeGstinRaw = (invoice.consignee_gstin || invoice.customer_gstin || '').trim();
  const consigneeGstin = consigneeGstinRaw || 'Unregistered / Consumer';

  const buyerName = invoice.customer_name;
  const buyerAddress = invoice.customer_address;
  const buyerGstinRaw = (invoice.customer_gstin || '').trim();
  const buyerGstin = buyerGstinRaw || 'Unregistered / Consumer';

  const dcNumber = (invoice.dispatch_doc_no || '').trim() || '-';
  const rentDays = invoice.rent_days || 1;

  return (
    <div className="w-full bg-white text-slate-900 font-sans p-4 sm:p-8 select-text overflow-hidden print:overflow-visible border border-slate-900 print:border print:border-slate-900 print:p-0 print:m-0 print:shadow-none shadow-xl rounded-none text-xs leading-tight">
      {/* Top Title */}
      <div className="text-center pb-2 print:pb-1 print:pt-1">
        <h1 className="text-base font-black text-slate-900 tracking-wide">Tax Invoice</h1>
      </div>

      {/* Main Multi-Box Outer Container */}
      <div className="border border-slate-900 divide-y divide-slate-900">
        {/* Row 1: Seller Info (Left) & Invoice Meta Grid (Right) */}
        <div className="grid grid-cols-1 md:grid-cols-12 print:grid-cols-12 divide-y md:divide-y-0 print:divide-y-0 md:divide-x print:divide-x divide-slate-900">
          {/* Top-Left: Seller Details with Enlarged HomeSeva Logo */}
          <div className="md:col-span-7 print:col-span-7 p-3 sm:p-3.5 print:p-2.5 flex items-center gap-4">
            {/* Official HomeSeva Mascot Logo */}
            <div className="shrink-0 flex items-center justify-center p-1.5 border border-slate-200 rounded-md bg-white shadow-2xs">
              <img
                src="/logos/homeseva-logo.jpg"
                alt="HomeSeva Logo"
                className="h-28 w-28 sm:h-32 sm:w-32 print:h-28 print:w-28 object-contain"
              />
            </div>

            {/* Seller Address */}
            <div className="space-y-1">
              <h2 className="font-black text-base sm:text-lg print:text-base text-slate-900 leading-tight tracking-tight">
                {firm.name}
              </h2>
              {firm.addressLines.map((line, i) => (
                <p key={i} className="text-xs sm:text-[13px] print:text-xs text-slate-800 leading-snug">
                  {line}
                </p>
              ))}
              <p className="text-xs sm:text-[13px] print:text-xs font-bold text-slate-900 pt-0.5">
                GSTIN/UIN: <span className="font-mono">{firm.gstin}</span>
              </p>
              <p className="text-xs sm:text-[13px] print:text-xs text-slate-800">
                State Name : {firm.stateName}, Code : {firm.stateCode}
              </p>
              <p className="text-xs sm:text-[13px] print:text-xs text-slate-800">
                E-Mail : {firm.email}
              </p>
            </div>
          </div>

          {/* Top-Right: Invoice Meta 2-Col Grid */}
          <div className="md:col-span-5 print:col-span-5 grid grid-cols-2 divide-x divide-y divide-slate-900 text-[11px] print:text-[10px]">
            <div className="p-1.5 print:p-1 border-t-0">
              <span className="text-[10px] text-slate-600 block">Invoice No.</span>
              <span className="font-bold font-mono text-slate-900 block">{invoice.invoice_number}</span>
            </div>
            <div className="p-1.5 print:p-1 border-t-0">
              <span className="text-[10px] text-slate-600 block">Dated</span>
              <span className="font-bold text-slate-900 block">{invoiceDate}</span>
            </div>

            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Delivery Note</span>
              <span className="font-semibold text-slate-800 block">{invoice.delivery_note || '-'}</span>
            </div>
            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Mode/Terms of Payment</span>
              <span className="font-bold text-slate-900 block">RENT IN DAYS- {String(rentDays).padStart(2, '0')}</span>
            </div>

            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Reference No. & Date.</span>
              <span className="font-semibold text-slate-800 block">-</span>
            </div>
            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Other References</span>
              <span className="font-bold text-slate-900 block">RENT IN DAYS- {String(rentDays).padStart(2, '0')}</span>
            </div>

            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Buyer's Order No.</span>
              <span className="font-semibold text-slate-800 block">-</span>
            </div>
            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Dated</span>
              <span className="font-semibold text-slate-800 block">-</span>
            </div>

            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Dispatch Doc No.</span>
              <span className="font-bold text-slate-900 block">{dcNumber}</span>
            </div>
            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Delivery Note Date</span>
              <span className="font-semibold text-slate-800 block">-</span>
            </div>

            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Dispatched through</span>
              <span className="font-bold text-slate-900 block">Delivery Date-{deliveryDateFormatted}</span>
            </div>
            <div className="p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Destination</span>
              <span className="font-semibold text-slate-800 block">-</span>
            </div>

            {/* Terms of Delivery spans full width */}
            <div className="col-span-2 p-1.5 print:p-1">
              <span className="text-[10px] text-slate-600 block">Terms of Delivery</span>
              <span className="font-bold text-slate-900 block">Event Date-{eventDateFormatted}</span>
            </div>
          </div>
        </div>

        {/* Row 2: Consignee & Buyer Boxes */}
        <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 divide-y md:divide-y-0 print:divide-y-0 md:divide-x print:divide-x divide-slate-900 text-[11px] print:text-[10px]">
          {/* Consignee (Ship to) */}
          <div className="p-2 print:p-1.5 space-y-0.5">
            <span className="text-[10px] text-slate-600 block font-semibold">Consignee (Ship to)</span>
            <p className="font-bold text-slate-900">{consigneeName}</p>
            <p className="text-slate-800 whitespace-pre-line">{consigneeAddress}</p>
            <p className="font-bold text-slate-900 pt-1 print:pt-0.5">
              GSTIN/UIN : <span className="font-mono">{consigneeGstin}</span>
            </p>
            <p className="text-slate-800">{deriveStateLabel(consigneeGstinRaw)}</p>
          </div>

          {/* Buyer (Bill to) */}
          <div className="p-2 print:p-1.5 space-y-0.5">
            <span className="text-[10px] text-slate-600 block font-semibold">Buyer (Bill to)</span>
            <p className="font-bold text-slate-900">{buyerName}</p>
            <p className="text-slate-800 whitespace-pre-line">{buyerAddress}</p>
            <p className="font-bold text-slate-900 pt-1 print:pt-0.5">
              GSTIN/UIN : <span className="font-mono">{buyerGstin}</span>
            </p>
            <p className="text-slate-800">{deriveStateLabel(buyerGstinRaw)}</p>
          </div>
        </div>

        {/* Row 3: Line Items Table */}
        <div>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-900 text-slate-900 font-bold divide-x divide-slate-900">
                <th className="py-1 px-1.5 w-10 text-center font-bold">Sl<br/>No.</th>
                <th className="py-1 px-3 text-left font-bold">Particulars</th>
                <th className="py-1 px-2 w-20 text-center font-bold">HSN/SAC</th>
                <th className="py-1 px-2 w-16 text-center font-bold">Quantity</th>
                <th className="py-1 px-2 w-16 text-center font-bold">Rate</th>
                <th className="py-1 px-2 w-14 text-center font-bold">Days</th>
                <th className="py-1 px-3 w-28 text-right font-bold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {lineItems.map((line, idx) => {
                const cleanItemName = formatCleanInvoiceItemName(line.description || line.particulars || 'Item');
                return (
                  <tr key={line.id || idx} className="divide-x divide-slate-900 align-top">
                    <td className="py-1 print:py-0.5 px-1.5 text-center font-medium">{idx + 1}</td>
                    <td className="py-1.5 print:py-0.5 px-3 font-bold text-slate-900">
                      {cleanItemName}
                    </td>
                    <td className="py-1 print:py-0.5 px-2 text-center font-mono text-slate-800">{resolveLineHsnSac(line)}</td>
                    <td className="py-1 print:py-0.5 px-2 text-center">{line.quantity ?? ''}</td>
                    <td className="py-1 print:py-0.5 px-2 text-center">{line.rate || ''}</td>
                    <td className="py-1 print:py-0.5 px-2 text-center font-medium text-slate-900">{line.days || rentDays || 1}</td>
                    <td className="py-1 print:py-0.5 px-3 text-right font-bold text-slate-900">
                      {Number(line.amount).toFixed(2)}
                    </td>
                  </tr>
                );
              })}

              {/* CGST Line inside particulars table */}
              <tr className="divide-x divide-slate-900">
                <td className="py-1 px-1.5 text-center"></td>
                <td className="py-1 px-3 font-bold text-right text-slate-900 pr-8">CGST</td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-3 text-right font-bold text-slate-900 font-mono">
                  {cgstAmount.toFixed(2)}
                </td>
              </tr>

              {/* SGST Line inside particulars table */}
              <tr className="divide-x divide-slate-900">
                <td className="py-1 px-1.5 text-center"></td>
                <td className="py-1 px-3 font-bold text-right text-slate-900 pr-8">SGST</td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-3 text-right font-bold text-slate-900 font-mono">
                  {sgstAmount.toFixed(2)}
                </td>
              </tr>
            </tbody>
            <tfoot>
              {/* Total Row */}
              <tr className="border-t border-slate-900 font-black divide-x divide-slate-900 bg-slate-50/50">
                <td colSpan={6} className="py-1.5 px-3 text-right uppercase tracking-wider text-xs font-black">
                  Total
                </td>
                <td className="py-1.5 px-3 text-right text-sm font-black text-slate-900">
                  ₹ {totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Row 4: Amount in words */}
        <div className="p-2 print:p-1.5 border-t border-slate-900 flex items-start justify-between">
          <div>
            <span className="text-[10px] text-slate-600 block">Amount Chargeable (in words)</span>
            <span className="font-bold text-xs text-slate-900 block">INR {amountInWords}</span>
          </div>
          <span className="text-[10px] font-bold text-slate-600 italic">E. & O.E</span>
        </div>

        {/* Row 5: GST Breakdown Table (grouped by HSN/SAC) */}
        <div>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-t border-slate-900 divide-x divide-slate-900 text-center font-bold text-[11px]">
                <th rowSpan={2} className="py-1 px-2 w-24">HSN/SAC</th>
                <th rowSpan={2} className="py-1 px-2 w-28">Taxable Value</th>
                <th colSpan={2} className="py-0.5 px-2">CGST</th>
                <th colSpan={2} className="py-0.5 px-2">SGST/UTGST</th>
                <th rowSpan={2} className="py-1 px-2 w-28">Total Tax Amount</th>
              </tr>
              <tr className="border-b border-slate-900 divide-x divide-slate-900 text-center font-bold text-[10px]">
                <th className="py-0.5 px-2 w-14">Rate</th>
                <th className="py-0.5 px-2 w-20">Amount</th>
                <th className="py-0.5 px-2 w-14">Rate</th>
                <th className="py-0.5 px-2 w-20">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {hsnSummaryRows.length > 0 ? (
                hsnSummaryRows.map((row) => (
                  <tr key={row.hsnSac} className="divide-x divide-slate-900 text-center font-mono text-[11px]">
                    <td className="py-1 px-2 font-semibold">{row.hsnSac}</td>
                    <td className="py-1 px-2 text-right">{row.taxableValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                    <td className="py-1 px-2">{row.halfTaxRate}%</td>
                    <td className="py-1 px-2 text-right">{(hsnSummaryRows.length === 1 ? cgstAmount : row.cgstAmount).toFixed(2)}</td>
                    <td className="py-1 px-2">{row.halfTaxRate}%</td>
                    <td className="py-1 px-2 text-right">{(hsnSummaryRows.length === 1 ? sgstAmount : row.sgstAmount).toFixed(2)}</td>
                    <td className="py-1 px-2 text-right font-bold">{(hsnSummaryRows.length === 1 ? totalTax : row.totalTaxAmount).toFixed(2)}</td>
                  </tr>
                ))
              ) : (
                <tr className="divide-x divide-slate-900 text-center font-mono text-[11px]">
                  <td className="py-1 px-2 font-semibold">997319</td>
                  <td className="py-1 px-2 text-right">{taxableValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  <td className="py-1 px-2">{halfTaxRate}%</td>
                  <td className="py-1 px-2 text-right">{cgstAmount.toFixed(2)}</td>
                  <td className="py-1 px-2">{halfTaxRate}%</td>
                  <td className="py-1 px-2 text-right">{sgstAmount.toFixed(2)}</td>
                  <td className="py-1 px-2 text-right font-bold">{totalTax.toFixed(2)}</td>
                </tr>
              )}
              <tr className="border-t border-slate-900 divide-x divide-slate-900 text-center font-bold font-mono text-[11px] bg-slate-50/50">
                <td className="py-1 px-2 text-center font-sans font-bold">Total</td>
                <td className="py-1 px-2 text-right">{taxableValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2 text-right">{hsnSummaryCgstTotal.toFixed(2)}</td>
                <td className="py-1 px-2"></td>
                <td className="py-1 px-2 text-right">{hsnSummarySgstTotal.toFixed(2)}</td>
                <td className="py-1 px-2 text-right">{hsnSummaryTaxTotal.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Row 6: Tax in words */}
        <div className="p-2 print:p-1.5 border-t border-slate-900">
          <p className="text-[11px]">
            <span className="font-semibold text-slate-700">Tax Amount (in words) :</span>{' '}
            <span className="font-bold text-slate-900">INR {taxAmountInWords}</span>
          </p>
        </div>

        {/* Row 7: Remarks & Bank Details & Signatures */}
        <div className="print-keep-together grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 divide-y md:divide-y-0 print:divide-y-0 md:divide-x print:divide-x divide-slate-900 text-[11px] print:text-[10px]">
          {/* Left: Remarks & Customer's Seal */}
          <div className="p-2.5 print:p-2 flex flex-col justify-between min-h-[140px] print:min-h-[96px]">
            <div>
              <span className="text-[10px] text-slate-600 block">Remarks:</span>
              <span className="font-mono font-semibold text-slate-900 block">{invoice.remarks || `${invoice.invoice_number} / ${invoiceDate}`}</span>
            </div>
            <div className="pt-8 print:pt-4">
              <span className="font-bold text-slate-900 block">Customer's Seal and Signature</span>
            </div>
          </div>

          {/* Right: Company's Bank Details & Authorised Signatory */}
          <div className="p-2.5 print:p-2 flex flex-col justify-between min-h-[140px] print:min-h-[96px] text-right">
            <div className="space-y-0.5 text-left text-[11px] print:text-[10px]">
              <span className="font-bold text-slate-900 block">Company's Bank Details</span>
              <p className="text-slate-800"><span className="font-semibold">A/c Holder's Name :</span> {firm.bank.accountHolder}</p>
              <p className="text-slate-800"><span className="font-semibold">Bank Name :</span> {firm.bank.bankName}</p>
              <p className="text-slate-800 font-mono"><span className="font-semibold font-sans">A/c No. :</span> {firm.bank.accountNumber}</p>
              <p className="text-slate-800"><span className="font-semibold">Branch & IFS Code :</span> <span className="font-mono">{firm.bank.branchAndIfsc}</span></p>
            </div>

            <div className="pt-6 print:pt-2 space-y-1">
              <span className="font-black text-xs text-slate-900 block">{firm.signatureLabel}</span>
              <div className="h-8 print:h-5"></div>
              <span className="font-bold text-slate-900 block">Authorised Signatory</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
