import type { Invoice, InvoiceFirm, InvoiceLine } from './types';

const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

const SELLER_GSTINS = new Set(['27AAJFH4134K1Z8', '27CFMPK7012M1Z2']);
const GSTIN_REGEX = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g;

function cleanNum(raw: string | undefined): number {
  if (!raw) return 0;
  const n = parseFloat(String(raw).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Normalizes dates like "03-Dec-26", "02/12/26", "3/12/2026", "2026-12-03" -> "YYYY-MM-DD".
 */
export function parseInvoiceDateString(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const text = raw.trim();
  if (!text || text === '-') return undefined;

  // ISO yyyy-mm-dd
  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]!.padStart(2, '0')}-${isoMatch[3]!.padStart(2, '0')}`;
  }

  // dd-MMM-yy or dd-MMM-yyyy (e.g. 03-Dec-26)
  const monMatch = text.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,})[-\s/](\d{2,4})$/);
  if (monMatch) {
    const day = monMatch[1]!.padStart(2, '0');
    const mon = MONTHS[monMatch[2]!.slice(0, 3).toLowerCase()];
    let year = monMatch[3]!;
    if (year.length === 2) year = `20${year}`;
    if (mon) return `${year}-${mon}-${day}`;
  }

  // dd/mm/yyyy or dd-mm-yy
  const dmyMatch = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1]!.padStart(2, '0');
    const mon = dmyMatch[2]!.padStart(2, '0');
    let year = dmyMatch[3]!;
    if (year.length === 2) year = `20${year}`;
    return `${year}-${mon}-${day}`;
  }

  return undefined;
}

function detectFirmFormat(rawText: string): InvoiceFirm {
  const lower = rawText.toLowerCase();
  if (
    /homeseva\s+20\d{2}-20\d{2}/i.test(rawText) ||
    lower.includes('27aajfh4134k1z8') ||
    lower.includes('grandstand trinity') ||
    lower.includes('yes bank') ||
    lower.includes('consignee (ship to)')
  ) {
    return 'homeseva';
  }
  return 'someshwar';
}

function extractCustomerSection(lines: string[], startLabel: RegExp, stopPatterns: RegExp[]): {
  name: string;
  address: string;
  gstin: string;
  phone: string;
} {
  let startIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (startLabel.test(lines[i]!)) {
      startIdx = i;
      break;
    }
  }
  if (startIdx === -1) {
    return { name: '', address: '', gstin: '', phone: '' };
  }

  const collected: string[] = [];
  for (let i = startIdx + 1; i < lines.length && collected.length < 10; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    if (stopPatterns.some((rx) => rx.test(line))) break;
    collected.push(line);
  }

  let gstin = '';
  let phone = '';
  const addrLines: string[] = [];
  let name = '';

  for (const line of collected) {
    const gstMatch = line.toUpperCase().match(GSTIN_REGEX);
    if (gstMatch) {
      const candidate = gstMatch.find((g) => !SELLER_GSTINS.has(g));
      if (candidate && !gstin) gstin = candidate;
      continue;
    }
    if (/^gstin\/?uin/i.test(line) || /^gst\s*-/i.test(line)) continue;
    if (/^state name\s*:/i.test(line)) continue;

    const phoneMatch = line.match(/(?:phone|mob|mobile|tel|contact)\s*:?\s*([+\d\s\-]{8,16})/i);
    if (phoneMatch) {
      const digits = phoneMatch[1]!.replace(/\D/g, '');
      if (digits.length >= 10 && !phone) phone = digits.slice(-10);
      continue;
    }

    if (!name) {
      name = line;
    } else {
      addrLines.push(line);
    }
  }

  return {
    name,
    address: addrLines.join('\n').trim(),
    gstin,
    phone,
  };
}

function parseTableRowsFromLines(rawLines: string[], firm: InvoiceFirm, defaultDays: number): {
  lines: InvoiceLine[];
  transportCharge: number;
} {
  const resultLines: InvoiceLine[] = [];
  let transportCharge = 0;

  let startIdx = rawLines.findIndex(
    (l) =>
      /\b(particulars|description)\b/i.test(l) &&
      (/\b(qty|quantity)\b/i.test(l) || /\brate\b/i.test(l) || /\bamount\b/i.test(l))
  );
  if (startIdx === -1) {
    startIdx = 0;
  } else {
    startIdx += 1;
  }

  let pendingDesc = '';
  const ts = Date.now();

  for (let i = startIdx; i < rawLines.length; i++) {
    const line = rawLines[i]!.replace(/\s+/g, ' ').trim();
    if (!line) continue;

    // Stop at invoice footer/summary markers
    if (
      /^(amount chargeable|tax amount|sub[\s-]*total|grand total|gst\s*@|round off|bank a\/c|company'?s bank|remarks\s*:)/i.test(
        line
      )
    ) {
      break;
    }
    if (/^total\s+₹?\s*[\d,]+/i.test(line)) {
      break;
    }
    if (/^(cgst|sgst|igst)\b/i.test(line)) {
      continue;
    }
    if (/^(sl\.?|no\.?|rate|amount|days|quantity|hsn\/sac|per day)$/i.test(line)) {
      continue;
    }

    // 1) HomeSeva 7-column row: [Sl] Description [HSN 6-8 digits] Qty Rate Days Amount
    const hsMatch = line.match(
      /^(?:(\d{1,3})\s+)?(.+?)\s+(\d{6,8})\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+(\d+)\s+₹?\s*([\d,]+(?:\.\d+)?)$/
    );
    if (hsMatch) {
      const descPart = hsMatch[2]!.trim();
      const fullDesc = (pendingDesc ? `${pendingDesc} ${descPart}` : descPart).replace(/^\d+\s+/, '').trim();
      pendingDesc = '';
      const hsn = hsMatch[3]!;
      const qty = cleanNum(hsMatch[4]) || 1;
      const rate = cleanNum(hsMatch[5]);
      const days = Math.max(1, Math.round(cleanNum(hsMatch[6]) || defaultDays || 1));
      const amount = cleanNum(hsMatch[7]) || Math.round(qty * rate * days * 100) / 100;

      if (/transport\s*&?\s*logistics|delivery charges/i.test(fullDesc)) {
        transportCharge += amount;
      } else if (fullDesc) {
        resultLines.push({
          id: `item-${ts}-${resultLines.length + 1}`,
          description: fullDesc,
          particulars: fullDesc,
          hsn_sac: hsn,
          quantity: qty,
          rate,
          per: 'Nos',
          days,
          amount,
          type: 'rent',
        });
      }
      continue;
    }

    // 2) Someshwar / 5-column row: [Sr] Description Qty Rate Amount
    const fiveColMatch = line.match(
      /^(?:(\d{1,3})\s+)?([A-Za-z].+?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+₹?\s*([\d,]+(?:\.\d+)?)$/
    );
    if (fiveColMatch) {
      const descPart = fiveColMatch[2]!.trim();
      if (!/^(cgst|sgst|igst|gst|total|sub[\s-]*total|round off|hsn)/i.test(descPart)) {
        const fullDesc = (pendingDesc ? `${pendingDesc} ${descPart}` : descPart).replace(/^\d+\s+/, '').trim();
        pendingDesc = '';
        const qty = cleanNum(fiveColMatch[3]) || 1;
        const rate = cleanNum(fiveColMatch[4]);
        const amount = cleanNum(fiveColMatch[5]);
        // Infer days if Someshwar omits explicit Days column (amount = qty * rate * days)
        const inferredDays =
          firm === 'someshwar' && qty * rate > 0
            ? Math.max(1, Math.round(amount / (qty * rate)))
            : Math.max(1, defaultDays || 1);

        if (/transport\s*&?\s*logistics|delivery charges/i.test(fullDesc)) {
          transportCharge += amount;
        } else if (fullDesc) {
          resultLines.push({
            id: `item-${ts}-${resultLines.length + 1}`,
            description: fullDesc,
            particulars: fullDesc,
            hsn_sac: '997319',
            quantity: qty,
            rate,
            per: 'Nos',
            days: inferredDays,
            amount: amount || Math.round(qty * rate * inferredDays * 100) / 100,
            type: 'rent',
          });
        }
        continue;
      }
    }

    // If line starts with serial number & text (multi-line wrapped item name before numeric columns)
    if (startIdx > 0 && /^\d{1,3}\s+[A-Za-z]/.test(line) && !/[@]|total|gst|invoice/i.test(line)) {
      pendingDesc = line.replace(/^\d{1,3}\s+/, '').trim();
    } else if (pendingDesc && /^[A-Za-z][A-Za-z\s\-()]+$/.test(line)) {
      pendingDesc = `${pendingDesc} ${line}`.trim();
    } else {
      pendingDesc = '';
    }
  }

  return { lines: resultLines, transportCharge };
}

/**
 * Deterministic key-free invoice extractor tailored for Someshwar Enterprises and HomeSeva 2024-2025 formats
 * (and general text/OCR bills). Runs identically on PDF text and browser OCR output without any AI API key.
 */
export function parseInvoiceTextToDraft(rawText: string): Partial<Invoice> {
  const normalized = (rawText || '').replace(/\r/g, '\n');
  const lines = normalized
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const firm = detectFirmFormat(normalized);
  const todayIso = new Date().toISOString().split('T')[0] || '';

  // Invoice Number & Dates
  let invoiceNumber = '';
  let issuedAt = todayIso;
  let deliveryDate = todayIso;
  let eventDate = todayIso;
  let dispatchDocNo = '';
  let deliveryNote = '';
  let rentDays = 1;

  // Someshwar single-line header: "Inv no- 28 /Date: 03-Dec-26"
  const somInvMatch = normalized.match(/Inv\s*no[-\s:]+([A-Za-z0-9/\-]+)\s*\/\s*Date\s*:?\s*([0-9/\-.A-Za-z]+)/i);
  if (somInvMatch) {
    invoiceNumber = somInvMatch[1]!.trim();
    issuedAt = parseInvoiceDateString(somInvMatch[2]) || issuedAt;
  }

  // HomeSeva labeled header fields (value either same line or next line)
  if (!invoiceNumber) {
    const invLabelMatch = normalized.match(/Invoice No\.?\s*[:\-]?\s*\n?\s*([A-Za-z0-9][A-Za-z0-9/\-]{1,30})/i);
    if (invLabelMatch && !/^dated$/i.test(invLabelMatch[1]!)) {
      invoiceNumber = invLabelMatch[1]!.trim();
    }
  }

  const datedMatch = normalized.match(/Dated\s*[:\-]?\s*\n?\s*(\d{1,2}[/\-.A-Za-z]+\d{2,4})/i);
  if (datedMatch) {
    issuedAt = parseInvoiceDateString(datedMatch[1]) || issuedAt;
  }

  const rentDaysMatch = normalized.match(/RENT IN DAYS[-\s:]*(\d+)/i);
  if (rentDaysMatch) {
    rentDays = Math.max(1, parseInt(rentDaysMatch[1]!, 10) || 1);
  }

  const dcMatch = normalized.match(/Dispatch Doc No\.?\s*[:\-]?\s*\n?\s*(DC\s*NO[-\s]*\d+|[A-Za-z0-9/\-]{2,24})/i);
  if (dcMatch && !/^delivery/i.test(dcMatch[1]!)) {
    dispatchDocNo = dcMatch[1]!.trim();
  }

  const delDateMatch = normalized.match(/Delivery Date[-\s:]*([0-9/\-.A-Za-z]+)/i);
  if (delDateMatch) {
    deliveryDate = parseInvoiceDateString(delDateMatch[1]) || deliveryDate;
  }

  const evtDateMatch = normalized.match(/Event Date[-\s:]*([0-9/\-.A-Za-z]+)/i);
  if (evtDateMatch) {
    eventDate = parseInvoiceDateString(evtDateMatch[1]) || eventDate;
  }

  // Customer & Consignee extraction
  let buyer = { name: '', address: '', gstin: '', phone: '' };
  let consignee = { name: '', address: '', gstin: '', phone: '' };

  if (firm === 'homeseva') {
    buyer = extractCustomerSection(
      lines,
      /^buyer\s*\(bill to\)/i,
      [/^sl\b/i, /^particulars\b/i, /^consignee\b/i]
    );
    consignee = extractCustomerSection(
      lines,
      /^consignee\s*\(ship to\)/i,
      [/^buyer\s*\(bill to\)/i, /^sl\b/i, /^particulars\b/i]
    );
  } else {
    buyer = extractCustomerSection(
      lines,
      /^TO$/,
      [/^sr\.?\s+description/i, /^sr\.?$/i, /^description$/i]
    );
  }

  // General fallback for Phone / GSTIN across full document (ignoring seller GSTINs)
  if (!buyer.gstin) {
    const allGstins = normalized.toUpperCase().match(GSTIN_REGEX) || [];
    const foundBuyerGstin = allGstins.find((g) => !SELLER_GSTINS.has(g));
    if (foundBuyerGstin) buyer.gstin = foundBuyerGstin;
  }
  if (!buyer.phone) {
    const phoneMatch = normalized.match(/(?:phone|mob|mobile|tel)\s*:?\s*(\+?91[\s\-]?)?([6-9]\d{9})/i);
    if (phoneMatch?.[2]) buyer.phone = phoneMatch[2];
  }
  if (!buyer.name) {
    const billToMatch = normalized.match(/(?:Buyer(?:\s*\(Bill to\))?|Bill\s*To|M\/s)\s*:?\s*\n?\s*([^\n]+)/i);
    if (billToMatch?.[1]) buyer.name = billToMatch[1].trim();
  }

  // Line items & transport extraction
  const { lines: parsedLines, transportCharge } = parseTableRowsFromLines(lines, firm, rentDays);

  // Tax & Totals
  let taxRate = 18;
  const gstPctMatch = normalized.match(/GST\s*@\s*(\d+(?:\.\d+)?)\s*%/i);
  if (gstPctMatch) {
    taxRate = cleanNum(gstPctMatch[1]);
  } else {
    const cgstPctMatch = normalized.match(/Rate\s*Amount[\s\S]*?\b(\d+(?:\.\d+)?)\s*%/i);
    if (cgstPctMatch) {
      const half = cleanNum(cgstPctMatch[1]);
      if (half > 0) taxRate = half * 2;
    }
  }

  const rentAmount = Math.round(parsedLines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0) * 100) / 100;
  const subtotal = Math.max(0, Math.round((rentAmount + transportCharge) * 100) / 100);
  const taxAmount = taxRate > 0 ? Math.round(((subtotal * taxRate) / 100) * 100) / 100 : 0;
  const computedTotal = Math.round(subtotal + taxAmount);

  // Use printed Total / Grand Total when items couldn't be parsed, or match printed total
  const printedTotalMatch = normalized.match(/(?:Grand Total|TOTAL)\s*[:\-]?\s*₹?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:\/-)?/i);
  const printedTotal = printedTotalMatch ? Math.round(cleanNum(printedTotalMatch[1])) : 0;
  const totalAmount = parsedLines.length > 0 ? computedTotal : printedTotal;

  // Return date fallback
  const dDel = new Date(deliveryDate);
  const returnDate = !isNaN(dDel.getTime())
    ? new Date(dDel.getTime() + Math.max(0, rentDays - 1) * 86400000).toISOString().split('T')[0] || deliveryDate
    : deliveryDate;

  const hasDistinctConsignee = Boolean(
    (consignee.name && consignee.name !== buyer.name) ||
      (consignee.address && consignee.address !== buyer.address)
  );

  return {
    firm,
    invoice_number: invoiceNumber,
    issued_at: issuedAt,
    delivery_date: deliveryDate,
    event_date: eventDate,
    return_date: returnDate,
    rent_days: rentDays,
    dispatch_doc_no: dispatchDocNo,
    delivery_note: deliveryNote,
    customer_name: buyer.name,
    customer_phone: buyer.phone,
    customer_address: buyer.address,
    customer_gstin: buyer.gstin,
    consignee_name: hasDistinctConsignee ? consignee.name || buyer.name : '',
    consignee_address: hasDistinctConsignee ? consignee.address : '',
    consignee_gstin: hasDistinctConsignee ? consignee.gstin : '',
    lines: parsedLines,
    rent_amount: rentAmount,
    transport_charge: transportCharge,
    damage_amount: 0,
    late_fee: 0,
    discount: 0,
    tax_rate: taxRate,
    tax_amount: taxAmount,
    total_amount: totalAmount,
    advance_paid: 0,
    balance_due: totalAmount,
  };
}
