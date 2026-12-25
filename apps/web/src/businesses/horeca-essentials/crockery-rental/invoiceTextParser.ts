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

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normalizeUnit(raw?: string): string {
  const lower = (raw || 'Nos').trim().toLowerCase();
  if (lower.startsWith('no')) return 'Nos';
  if (lower.startsWith('pc')) return 'Pcs';
  if (lower.startsWith('set')) return 'Set';
  if (lower.startsWith('pair')) return 'Pair';
  if (lower.startsWith('trip')) return 'Trip';
  if (lower.startsWith('box')) return 'Box';
  if (lower.startsWith('pkt')) return 'Pkt';
  if (lower.startsWith('unit')) return 'Unit';
  return 'Nos';
}

function isTransportDescription(desc: string, hsn?: string): boolean {
  if (hsn === '996511') return true;
  return /transport\s*(?:&?\s*logistics|charges?)?|delivery charges/i.test(desc);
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
    lower.includes('consignee (ship to)') ||
    /\d{2}-\d{2}\/ccg\/\d+/i.test(rawText) ||
    lower.includes('ccg rental charges')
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
    if (/^(?:e-?mail|pan|cin)\s*:/i.test(line)) continue;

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

interface PendingTallyRow {
  chargeTitle: string;
  hsn: string;
  amount: number;
  subLines: string[];
}

function isTableHeaderLine(line: string): boolean {
  return (
    /(particulars|description)/i.test(line) &&
    (/(qty|quantity)/i.test(line) ||
      /rate/i.test(line) ||
      /amount/i.test(line) ||
      /hsn/i.test(line))
  );
}

function isPageBreakStart(line: string): boolean {
  return (
    /^continued\b/i.test(line) ||
    /^this is a computer generated invoice/i.test(line) ||
    /^tax invoice\s*\(\s*page\s*\d+/i.test(line)
  );
}

function buildLineFromTallyBlock(
  block: PendingTallyRow,
  defaultDays: number,
  ts: number,
  nextIdx: number
): { line?: InvoiceLine; transportAdd: number } {
  const narration = block.subLines.join(' ').replace(/\s+/g, ' ').trim();
  const isTransport = isTransportDescription(block.chargeTitle, block.hsn);
  if (isTransport) {
    return { transportAdd: block.amount };
  }

  let description = narration || block.chargeTitle;
  let qty = 1;
  let per = 'Nos';
  let rate = block.amount;
  let days = Math.max(1, defaultDays || 1);

  if (narration) {
    // 1) Narration with unit + @rate + optional X{days}day:
    //    e.g. "Soup Bowl and Saucer 120 Nos @8 Per Nos X1day"
    //    e.g. "Dinner Plate 150nos @4.5 Per Nos X1day"
    const fullNarrationMatch = narration.match(
      /^(.+?)\s+(\d+(?:\.\d+)?)\s*(nos?|pcs?|sets?|pairs?|units?|trip|box|pkt)\b(?:\s*@\s*([\d,]+(?:\.\d+)?))?(?:\s*(?:per\s+)?(?:nos?|pcs?|sets?|pairs?|units?|day|event))?(?:\s*[x×*]\s*(\d+)\s*days?)?/i
    );
    if (fullNarrationMatch) {
      description = fullNarrationMatch[1]!.trim();
      qty = cleanNum(fullNarrationMatch[2]) || 1;
      per = normalizeUnit(fullNarrationMatch[3]);
      const parsedDays = fullNarrationMatch[5] ? parseInt(fullNarrationMatch[5], 10) : 0;
      days = Math.max(1, parsedDays || defaultDays || 1);
      const parsedRate = fullNarrationMatch[4] ? cleanNum(fullNarrationMatch[4]) : 0;
      rate = parsedRate > 0 ? parsedRate : round2(block.amount / Math.max(1, qty * days));
    } else {
      // 2) Narration with qty + @rate without unit word: "Chafing Dish 14 @280 X2days"
      const compactMatch = narration.match(
        /^(.+?)\s+(\d+(?:\.\d+)?)\s*@\s*([\d,]+(?:\.\d+)?)(?:.*?[x×*]\s*(\d+)\s*days?)?/i
      );
      if (compactMatch) {
        description = compactMatch[1]!.trim();
        qty = cleanNum(compactMatch[2]) || 1;
        const parsedDays = compactMatch[4] ? parseInt(compactMatch[4], 10) : 0;
        days = Math.max(1, parsedDays || defaultDays || 1);
        rate = cleanNum(compactMatch[3]) || round2(block.amount / Math.max(1, qty * days));
      }
    }
  }

  const finalAmount = block.amount > 0 ? round2(block.amount) : round2(qty * rate * days);

  return {
    transportAdd: 0,
    line: {
      id: `item-${ts}-${nextIdx}`,
      description,
      particulars: description,
      hsn_sac: block.hsn || '997319',
      quantity: qty,
      rate,
      per,
      days,
      amount: finalAmount,
      type: 'rent',
    },
  };
}

function parseTableRowsFromLines(rawLines: string[], firm: InvoiceFirm, defaultDays: number): {
  lines: InvoiceLine[];
  transportCharge: number;
} {
  const resultLines: InvoiceLine[] = [];
  let transportCharge = 0;

  let startIdx = rawLines.findIndex(isTableHeaderLine);
  if (startIdx === -1) {
    startIdx = 0;
  } else {
    startIdx += 1;
  }

  let pendingDesc = '';
  let pendingTallyRow: PendingTallyRow | null = null;
  let inPageBreakHeader = false;
  const ts = Date.now();

  const flushPendingTallyRow = () => {
    if (!pendingTallyRow) return;
    const built = buildLineFromTallyBlock(pendingTallyRow, defaultDays, ts, resultLines.length + 1);
    transportCharge += built.transportAdd;
    if (built.line) {
      resultLines.push(built.line);
    }
    pendingTallyRow = null;
  };

  for (let i = startIdx; i < rawLines.length; i++) {
    const line = rawLines[i]!.replace(/\s+/g, ' ').trim();
    if (!line) continue;

    // Multi-page PDF/OCR support: skip repeated Tax Invoice headers between pages
    if (inPageBreakHeader) {
      if (isTableHeaderLine(line)) {
        inPageBreakHeader = false;
      }
      continue;
    }

    if (isPageBreakStart(line)) {
      flushPendingTallyRow();
      pendingDesc = '';
      inPageBreakHeader = true;
      continue;
    }

    // Stop at invoice footer/summary markers
    if (
      /^(amount chargeable|tax amount|sub[\s-]*total|grand total|gst\s*@|round off|bank a\/c|company'?s bank|remarks\s*:)/i.test(
        line
      )
    ) {
      flushPendingTallyRow();
      break;
    }
    if (/^total\s*₹?\s*[\d,]+/i.test(line)) {
      flushPendingTallyRow();
      break;
    }
    if (/^(?:(?:output|input|add|less)\s*[:\-]?\s*)?(?:cgst|sgst|igst)(?:\b|\d)/i.test(line)) {
      flushPendingTallyRow();
      continue;
    }
    if (/^(?:round[\s-]*off|sl\.?|no\.?|rate|amount|days|quantity|hsn\/sac|per day)$/i.test(line)) {
      continue;
    }

    // Attach standalone HSN/SAC code on the line immediately following a Tally row header
    if (pendingTallyRow && !pendingTallyRow.hsn && /^\d{6,8}$/.test(line)) {
      pendingTallyRow.hsn = line;
      continue;
    }

    // Standalone serial number line (e.g. "1", "2") when Tally pdf-parse splits Sl No onto its own line
    if (startIdx > 0 && /^\d{1,3}$/.test(line)) {
      let nextNonEmpty = '';
      for (let k = i + 1; k < rawLines.length; k++) {
        const candidate = rawLines[k]!.replace(/\s+/g, ' ').trim();
        if (candidate) {
          nextNonEmpty = candidate;
          break;
        }
      }
      if (/^[A-Za-z][A-Za-z0-9\s&/\-().]*?[A-Za-z).]\s*₹?\s*[\d,]+\.\d{2}$/.test(nextNonEmpty)) {
        flushPendingTallyRow();
        pendingDesc = '';
        continue;
      }
    }

    // Normalize minor zero-space joins from raw pdf-parse (e.g. "1CCG", "Charges997319260.00")
    const normalizedRowLine = line
      .replace(/^(\d{1,3})([A-Za-z])/, '$1 $2')
      .replace(/([A-Za-z])(99\d{4}|\d{6,8}?)(?=\d[\d,]*\.\d{2}|$|\s)/g, '$1 $2')
      .replace(/(99\d{4}|\d{6,8}?)(\d[\d,]*\.\d{2})/g, '$1 $2');

    // 1) HomeSeva 7-column row: [Sl] Description [HSN 6-8 digits] Qty Rate Days Amount
    const hsMatch = normalizedRowLine.match(
      /^(?:(\d{1,3})\s+)?(.+?)\s+(\d{6,8})\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+(\d+)\s+₹?\s*([\d,]+(?:\.\d+)?)$/
    );
    if (hsMatch) {
      flushPendingTallyRow();
      const descPart = hsMatch[2]!.trim();
      const fullDesc = (pendingDesc ? `${pendingDesc} ${descPart}` : descPart).replace(/^\d+\s+/, '').trim();
      pendingDesc = '';
      const hsn = hsMatch[3]!;
      const qty = cleanNum(hsMatch[4]) || 1;
      const rate = cleanNum(hsMatch[5]);
      const days = Math.max(1, Math.round(cleanNum(hsMatch[6]) || defaultDays || 1));
      const amount = cleanNum(hsMatch[7]) || round2(qty * rate * days);

      if (isTransportDescription(fullDesc, hsn)) {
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

    // 2) Tally CCG row with sub-line narration:
    //    "[Sl] CCG Rental Charges 997319 260.00" or "[Sl] TRANSPORT CHARGES 996511 2,000.00"
    //    or multi-line pdf-parse: "CCG Rental Charges260.00" followed by "997319" on next line
    const tallyHsnFirstMatch = normalizedRowLine.match(
      /^(?:(\d{1,3})\s+)?([A-Za-z][A-Za-z\s&/\-()]+?)\s+(\d{6,8})\s+₹?\s*([\d,]+(?:\.\d{1,2})?)$/
    );
    const tallyAmtFirstMatch = !tallyHsnFirstMatch
      ? normalizedRowLine.match(
          /^(?:(\d{1,3})\s+)?([A-Za-z][A-Za-z\s&/\-()]+?)\s+₹?\s*([\d,]+(?:\.\d{1,2})?)\s+(\d{6,8})$/
        )
      : null;
    const tallySplitLineMatch =
      !tallyHsnFirstMatch && !tallyAmtFirstMatch && startIdx > 0
        ? normalizedRowLine.match(
            /^(?:(\d{1,3})\s+)?([A-Za-z][A-Za-z0-9\s&/\-().]*?[A-Za-z).])\s*₹?\s*([\d,]+\.\d{2})$/
          )
        : null;

    if (tallyHsnFirstMatch || tallyAmtFirstMatch || tallySplitLineMatch) {
      const candidateTitle = (
        tallyHsnFirstMatch
          ? tallyHsnFirstMatch[2]
          : tallyAmtFirstMatch
          ? tallyAmtFirstMatch[2]
          : tallySplitLineMatch![2]
      )!.trim();
      if (!/^(?:(?:output|input|add|less)\s*[:\-]?\s*)?(cgst|sgst|igst|gst|total|sub[\s-]*total|grand total|round[\s-]*off|amount|tax)/i.test(candidateTitle)) {
        flushPendingTallyRow();
        pendingDesc = '';
        const hsn = tallyHsnFirstMatch
          ? tallyHsnFirstMatch[3]!
          : tallyAmtFirstMatch
          ? tallyAmtFirstMatch[4]!
          : '';
        const amount = cleanNum(
          tallyHsnFirstMatch
            ? tallyHsnFirstMatch[4]
            : tallyAmtFirstMatch
            ? tallyAmtFirstMatch[3]
            : tallySplitLineMatch![3]
        );

        pendingTallyRow = {
          chargeTitle: candidateTitle,
          hsn,
          amount,
          subLines: [],
        };
        continue;
      }
    }

    // 3) Someshwar / 5-column row: [Sr] Description Qty Rate Amount
    const fiveColMatch = normalizedRowLine.match(
      /^(?:(\d{1,3})\s+)?([A-Za-z].+?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+₹?\s*([\d,]+(?:\.\d+)?)$/
    );
    if (fiveColMatch) {
      const descPart = fiveColMatch[2]!.trim();
      if (!/^(cgst|sgst|igst|gst|total|sub[\s-]*total|round off|hsn)/i.test(descPart)) {
        flushPendingTallyRow();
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

        if (isTransportDescription(fullDesc)) {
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
            amount: amount || round2(qty * rate * inferredDays),
            type: 'rent',
          });
        }
        continue;
      }
    }

    // Sub-line narration belonging to the active Tally CCG row (wrapped across 1-3 lines)
    if (pendingTallyRow) {
      pendingTallyRow.subLines.push(line);
      continue;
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

  flushPendingTallyRow();
  return { lines: resultLines, transportCharge };
}

/**
 * Deterministic key-free invoice extractor tailored for Someshwar Enterprises and HomeSeva 2024-2025 formats
 * (including multi-page Tally CCG invoices with wrapped sub-line narrations) and general text/OCR bills.
 */
export function parseInvoiceTextToDraft(rawText: string): Partial<Invoice> {
  const normalized = (rawText || '').replace(/\r\n?/g, '\n');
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
  if (!invoiceNumber) {
    const ccgMatch = normalized.match(/\b(\d{2}-\d{2}\/[A-Z]{2,6}\/\d{1,6})\b/i);
    if (ccgMatch?.[1]) {
      invoiceNumber = ccgMatch[1].trim();
    }
  }

  const DATE_TOKEN_SOURCE =
    '(?:\\d{1,2}[-\\s/](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[A-Za-z]*[-\\s/]\\d{2,4}|\\d{1,2}[/\\-.]\\d{1,2}[/\\-.]\\d{2,4}|\\d{4}[/\\-]\\d{1,2}[/\\-]\\d{1,2})';
  const datedLineRx = new RegExp(`\\bDated\\b[^\\n]*\\n?[^\\n]*?\\b(${DATE_TOKEN_SOURCE})\\b`, 'gi');
  let datedMatch: RegExpExecArray | null;
  while ((datedMatch = datedLineRx.exec(normalized)) !== null) {
    const parsedDate = parseInvoiceDateString(datedMatch[1]);
    if (parsedDate) {
      issuedAt = parsedDate;
      break;
    }
  }

  const rentDaysMatch = normalized.match(/RENT IN DAYS[-\s:]*(\d+)/i);
  if (rentDaysMatch) {
    rentDays = Math.max(1, parseInt(rentDaysMatch[1]!, 10) || 1);
  }

  const dcLabelMatch = normalized.match(
    /Dispatch Doc No\.?\s*[:\-]?\s*\n?\s*(DC\s*NO\.?[-\s]*\d+|[A-Za-z0-9/\-]{2,24})/i
  );
  if (
    dcLabelMatch &&
    !/^(delivery|dated|buyer|terms|destination|other|mode|reference)/i.test(dcLabelMatch[1]!)
  ) {
    dispatchDocNo = dcLabelMatch[1]!.trim();
  }
  if (!dispatchDocNo) {
    const inlineDcMatch = normalized.match(/\b(DC\s*No\.?\s*[-\s:]+\d{1,6})\b/i);
    if (inlineDcMatch?.[1]) {
      dispatchDocNo = inlineDcMatch[1].replace(/\s+/g, ' ').trim();
    }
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

  const headerFieldStops = [
    /^sl\.?\b/i,
    /^particulars\b/i,
    /^consignee\b/i,
    /^buyer\b/i,
    /^invoice\s*no\.?\b/i,
    /^dated\b/i,
    /^delivery\s*note\b/i,
    /^mode\/terms/i,
    /^reference\s*no/i,
    /^other\s*references/i,
    /^dispatch\s*doc/i,
    /^tax\s*invoice/i,
  ];

  if (firm === 'homeseva') {
    buyer = extractCustomerSection(lines, /^buyer\s*\(bill to\)/i, headerFieldStops);
    consignee = extractCustomerSection(lines, /^consignee\s*\(ship to\)/i, headerFieldStops);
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
  const rentAmount = round2(parsedLines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0));
  const subtotal = Math.max(0, round2(rentAmount + transportCharge));

  const printedTotalMatch = normalized.match(
    /(?:^|\n)\s*(?:Grand Total|TOTAL)\s*[:\-]?\s*\n?\s*₹?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:\/-)?/i
  );
  const printedTotal = printedTotalMatch ? round2(cleanNum(printedTotalMatch[1])) : 0;

  let taxRate = 18;
  const VALID_GST_SLABS = new Set([0, 5, 12, 18, 28]);
  const gstPctMatch = normalized.match(/GST\s*@\s*(\d+(?:\.\d+)?)\s*%/i);
  if (gstPctMatch) {
    const parsedSlab = cleanNum(gstPctMatch[1]);
    if (parsedSlab >= 0 && parsedSlab <= 28) taxRate = parsedSlab;
  } else {
    // Bounded line-scoped lookup near CGST/SGST or HSN/SAC summary header (avoids ReDoS — B52)
    let matchedHalfRate = 0;
    const taxHeaderIdx = lines.findIndex((l) => /\b(?:hsn\/sac|rate\s*amount|cgst|sgst)\b/i.test(l));
    if (taxHeaderIdx !== -1) {
      const scanLines = lines.slice(taxHeaderIdx, Math.min(lines.length, taxHeaderIdx + 12));
      for (const scanLine of scanLines) {
        const pctMatches = scanLine.match(/(\d{1,2}(?:\.\d+)?)\s*%/g);
        if (!pctMatches) continue;
        for (const token of pctMatches) {
          const val = cleanNum(token.replace('%', ''));
          const doubled = Math.round(val * 2 * 100) / 100;
          if (val > 0 && VALID_GST_SLABS.has(doubled)) {
            matchedHalfRate = val;
            break;
          }
        }
        if (matchedHalfRate > 0) break;
      }
    }
    if (matchedHalfRate > 0) {
      taxRate = matchedHalfRate * 2;
    } else if (
      !/\b(?:cgst|sgst|igst)\b/i.test(normalized) &&
      subtotal > 0 &&
      printedTotal > 0 &&
      Math.abs(printedTotal - subtotal) <= 1
    ) {
      taxRate = 0;
    }
  }

  const taxAmount = taxRate > 0 ? round2((subtotal * taxRate) / 100) : 0;
  const computedTotal = round2(subtotal + taxAmount);

  // Use printed Total / Grand Total when items couldn't be parsed, or match printed total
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
