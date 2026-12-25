import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { getCurrentSuperAdminSession, getCurrentStaffSession } from '@/lib/authSession';
import { Invoice, InvoiceLine, InvoiceFirm } from '@/businesses/horeca-essentials/crockery-rental/types';
import { parseInvoiceTextToDraft } from '@/businesses/horeca-essentials/crockery-rental/invoiceTextParser';

export const dynamic = 'force-dynamic';

async function isAuthorized(): Promise<boolean> {
  const saSession = await getCurrentSuperAdminSession();
  if (saSession?.isSuperAdmin) return true;

  const staffSession = await getCurrentStaffSession();
  if (!staffSession) return false;

  if (
    staffSession.businessSlug === 'crockery-rental' ||
    (staffSession.businessSlug === 'horeca-essentials' && staffSession.subcompanySlug === 'crockery-rental')
  ) {
    return true;
  }

  return false;
}

// Helper to clean and normalize text
function cleanText(val: any): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

// Helper to parse numbers
function parseNum(val: any, fallback = 0): number {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'number') return isNaN(val) ? fallback : val;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  const n = parseFloat(cleaned);
  return isNaN(n) ? fallback : n;
}

// Parse Excel / CSV files
function parseSpreadsheet(buffer: Buffer): Partial<Invoice> {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('Spreadsheet has no sheets');
  }

  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) {
    throw new Error('Unable to read first sheet');
  }

  // Convert to 2D array of rows
  const rawRows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  let firm: InvoiceFirm = 'someshwar';
  let invoiceNumber = '';
  let issuedAt = new Date().toISOString().split('T')[0] || '';
  let deliveryDate = issuedAt;
  let eventDate = '';
  let returnDate = issuedAt;
  let customerName = '';
  let customerPhone = '';
  let customerAddress = '';
  let customerGstin = '';
  let consigneeName = '';
  let consigneeAddress = '';
  let consigneeGstin = '';
  let dispatchDocNo = '';
  let deliveryNote = '';
  let remarks = '';
  let transportCharge = 0;
  let damageAmount = 0;
  let lateFee = 0;
  let discount = 0;
  let taxRate = 18;
  let advancePaid = 0;

  const lines: InvoiceLine[] = [];

  let headerRowIndex = -1;
  let descCol = -1;
  let qtyCol = -1;
  let rateCol = -1;
  let perCol = -1;
  let daysCol = -1;
  let amountCol = -1;
  let hsnCol = -1;

  // First pass: scan for metadata & table header
  for (let r = 0; r < rawRows.length; r++) {
    const row = rawRows[r] || [];
    const rowText = row.map((c) => cleanText(c)).join(' ').toLowerCase();

    // Check firm
    if (rowText.includes('homeseva') || rowText.includes('home seva')) {
      firm = 'homeseva';
    } else if (rowText.includes('someshwar') || rowText.includes('swami someshwar')) {
      firm = 'someshwar';
    }

    // Check cells in row for key-value pairs
    for (let c = 0; c < row.length; c++) {
      const cell = cleanText(row[c]);
      const cellLower = cell.toLowerCase();
      const nextCell = cleanText(row[c + 1]);

      if (!invoiceNumber && (cellLower.includes('invoice no') || cellLower.includes('inv no') || cellLower === 'invoice #')) {
        const colonIdx = cell.indexOf(':');
        const inlineVal = colonIdx !== -1 ? cell.slice(colonIdx + 1).trim() : '';
        invoiceNumber = inlineVal || nextCell;
      }
      if (cellLower.includes('invoice date') || cellLower.includes('dated') || cellLower === 'date') {
        const parts = cell.split(/[:]/);
        const dateVal = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        if (dateVal) {
          const d = new Date(dateVal);
          if (!isNaN(d.getTime())) {
            issuedAt = d.toISOString().split('T')[0] || issuedAt;
          }
        }
      }
      if (cellLower.includes('delivery date')) {
        const parts = cell.split(/[:]/);
        const dateVal = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        if (dateVal) {
          const d = new Date(dateVal);
          if (!isNaN(d.getTime())) {
            deliveryDate = d.toISOString().split('T')[0] || deliveryDate;
          }
        }
      } else if (cellLower.includes('function date') || cellLower.includes('event date')) {
        const parts = cell.split(/[:]/);
        const dateVal = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        if (dateVal) {
          const d = new Date(dateVal);
          if (!isNaN(d.getTime())) {
            eventDate = d.toISOString().split('T')[0] || eventDate;
          }
        }
      }
      if (cellLower.includes('return date')) {
        const parts = cell.split(/[:]/);
        const dateVal = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        if (dateVal) {
          const d = new Date(dateVal);
          if (!isNaN(d.getTime())) {
            returnDate = d.toISOString().split('T')[0] || returnDate;
          }
        }
      }
      if (cellLower.includes('buyer') || cellLower.includes('customer name') || cellLower.includes('bill to') || cellLower.includes('m/s')) {
        const parts = cell.split(/[:]/);
        const val = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        if (val && !customerName) customerName = val;
      }
      if (cellLower.includes('phone') || cellLower.includes('mobile') || cellLower.includes('contact')) {
        const parts = cell.split(/[:]/);
        const val = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        if (val && !customerPhone) {
          const digits = val.replace(/\D/g, '');
          if (digits.length >= 10) customerPhone = digits.slice(-10);
        }
      }
      if (cellLower.includes('gstin') || cellLower.includes('gst no') || cellLower.includes('uin')) {
        const parts = cell.split(/[:]/);
        const val = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        if (val && val.length > 8 && !customerGstin) customerGstin = val.toUpperCase();
      }
      if (cellLower.includes('transport') || cellLower.includes('freight')) {
        const val = parseNum(nextCell);
        if (val > 0) transportCharge = val;
      }
      if (cellLower.includes('advance')) {
        const val = parseNum(nextCell);
        if (val > 0) advancePaid = val;
      }
      if (cellLower.includes('discount')) {
        const val = parseNum(nextCell);
        if (val > 0) discount = val;
      }
    }

    // Detect line items table header row
    const normalizedRow = row.map((c) => cleanText(c).toLowerCase());
    const hasDesc = normalizedRow.some((c) => c.includes('item') || c.includes('description') || c.includes('particulars'));
    const hasQty = normalizedRow.some((c) => c.includes('qty') || c.includes('quantity') || c.includes('nos'));
    const hasRate = normalizedRow.some((c) => c.includes('rate') || c.includes('price'));
    const hasAmount = normalizedRow.some((c) => c.includes('amount') || c.includes('total'));

    if (headerRowIndex === -1 && ((hasDesc && hasQty) || (hasDesc && hasRate) || (hasDesc && hasAmount))) {
      headerRowIndex = r;
      normalizedRow.forEach((c, idx) => {
        if (c.includes('item') || c.includes('description') || c.includes('particulars')) descCol = idx;
        else if (c.includes('qty') || c.includes('quantity')) qtyCol = idx;
        else if (c.includes('rate') || c.includes('price')) rateCol = idx;
        else if (c.includes('per') || c.includes('unit')) perCol = idx;
        else if (c.includes('day') || c.includes('days')) daysCol = idx;
        else if (c.includes('amount') || c.includes('total')) amountCol = idx;
        else if (c.includes('hsn') || c.includes('sac')) hsnCol = idx;
      });
    }
  }

  // Second pass: extract line items from headerRowIndex + 1 onwards
  if (headerRowIndex !== -1 && descCol !== -1) {
    for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
      const row = rawRows[r] || [];
      const desc = cleanText(row[descCol]);
      if (!desc) continue;

      const descLower = desc.toLowerCase();
      // Skip summary & charge rows (B51: prevent double-counting transport/advance/discount as rental items)
      if (
        descLower.includes('total') ||
        descLower.includes('subtotal') ||
        descLower.includes('sub total') ||
        descLower.includes('tax') ||
        descLower.includes('cgst') ||
        descLower.includes('sgst') ||
        descLower.includes('igst') ||
        descLower.includes('grand total') ||
        descLower.includes('balance') ||
        descLower.includes('round off') ||
        descLower.includes('transport') ||
        descLower.includes('freight') ||
        descLower.includes('advance') ||
        descLower.includes('discount') ||
        descLower.includes('late fee')
      ) {
        if ((descLower.includes('transport') || descLower.includes('freight')) && amountCol !== -1) {
          transportCharge = parseNum(row[amountCol]) || transportCharge;
        }
        if (descLower.includes('advance') && amountCol !== -1) {
          advancePaid = parseNum(row[amountCol]) || advancePaid;
        }
        if (descLower.includes('discount') && amountCol !== -1) {
          discount = parseNum(row[amountCol]) || discount;
        }
        if (descLower.includes('late fee') && amountCol !== -1) {
          lateFee = parseNum(row[amountCol]) || lateFee;
        }
        continue;
      }

      const qty = qtyCol !== -1 ? parseNum(row[qtyCol], 1) : 1;
      const rate = rateCol !== -1 ? parseNum(row[rateCol], 0) : 0;
      const per = perCol !== -1 ? cleanText(row[perCol]) || 'Nos' : 'Nos';
      const days = daysCol !== -1 ? parseNum(row[daysCol], 1) : 1;
      let amount = amountCol !== -1 ? parseNum(row[amountCol], 0) : 0;
      if (amount === 0 && rate > 0) {
        amount = Math.round(qty * rate * days * 100) / 100;
      }
      const hsn = hsnCol !== -1 ? cleanText(row[hsnCol]) || '997319' : '997319';

      lines.push({
        id: `item-${Date.now()}-${lines.length + 1}`,
        description: desc,
        particulars: `${desc} ${qty}nos @${rate}per ${per} X${days}day`,
        hsn_sac: hsn,
        quantity: qty > 0 ? qty : 1,
        rate,
        per,
        days: days > 0 ? days : 1,
        amount,
        type: 'rent',
      });
    }
  }

  // Calculate totals
  const rentAmount = lines.reduce((acc, curr) => acc + (curr.amount || 0), 0);
  const subtotal = rentAmount + transportCharge + damageAmount + lateFee - discount;
  const taxAmount = taxRate > 0 ? Math.round((subtotal * taxRate) / 100 * 100) / 100 : 0;
  const totalAmount = Math.round(subtotal + taxAmount);
  const balanceDue = Math.max(0, totalAmount - advancePaid);

  return {
    firm,
    invoice_number: invoiceNumber || '',
    issued_at: issuedAt,
    delivery_date: deliveryDate,
    event_date: eventDate || deliveryDate,
    return_date: returnDate,
    customer_name: customerName,
    customer_phone: customerPhone,
    customer_address: customerAddress,
    customer_gstin: customerGstin,
    consignee_name: consigneeName || customerName,
    consignee_address: consigneeAddress || customerAddress,
    consignee_gstin: consigneeGstin || customerGstin,
    dispatch_doc_no: dispatchDocNo,
    delivery_note: deliveryNote,
    remarks,
    lines,
    rent_days: 1,
    rent_amount: rentAmount,
    transport_charge: transportCharge,
    damage_amount: damageAmount,
    late_fee: lateFee,
    discount,
    tax_rate: taxRate,
    tax_amount: taxAmount,
    total_amount: totalAmount,
    advance_paid: advancePaid,
    balance_due: balanceDue,
  };
}

// Call Google Gemini Flash API for Vision / PDF extraction
async function parseWithGemini(
  buffer: Buffer,
  mimeType: string,
  apiKey: string
): Promise<Partial<Invoice>> {
  const base64Data = buffer.toString('base64');

  const systemPrompt = `You are an expert OCR and Invoice Parser for event rental and catering services in India.
Your task is to analyze this invoice document (image or PDF) and extract all invoice data into a clean, strictly valid JSON object.

Important rules:
1. Identify the firm/company issuing the invoice:
   - If the header mentions "HomeSeva" or "Home Seva", set firm = "homeseva"
   - If it mentions "Someshwar", "Swami Someshwar", "Crockery & Event Rental", set firm = "someshwar"
   - Default to "someshwar" if uncertain.
2. Extract the customer / buyer details:
   - customer_name (buyer / company name)
   - customer_phone (10-digit mobile number if available)
   - customer_address
   - customer_gstin (15-character GSTIN if present)
   - consignee_name (if different or ship-to)
   - consignee_address
3. Extract invoice metadata:
   - invoice_number
   - issued_at (ISO date YYYY-MM-DD)
   - delivery_date (delivery date, YYYY-MM-DD)
   - event_date (event/function date, YYYY-MM-DD)
   - return_date (return date, YYYY-MM-DD)
   - dispatch_doc_no
   - delivery_note
   - remarks
4. Extract all line items into the "lines" array:
   Each line item must have:
   - description: item name (e.g. "Bone China Dinner Plates")
   - particulars: item description + quantity details
   - hsn_sac: HSN/SAC code (default "997319" for rental services, "996511" for road transport / freight / delivery charges)
   - quantity: number
   - rate: unit price / rent rate
   - per: unit (e.g. "Nos", "Pcs", "Set")
   - days: number of rental days (default 1)
   - amount: total line item amount (quantity * rate * days)
   - type: "rent"
5. Extract extra charges and financial figures:
   - transport_charge (freight/logistics)
   - damage_amount
   - late_fee
   - discount
   - tax_rate (percentage, usually 18 or 0)
   - advance_paid (amount paid in advance / deposit)
   - total_amount (grand total with tax)
   - balance_due (remaining amount to pay)

Return ONLY a valid JSON object matching this schema without any markdown formatting or extra commentary.`;

  const payload = {
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: mimeType,
              data: base64Data,
            },
          },
          {
            text: systemPrompt,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      response_mime_type: 'application/json',
    },
  };

  // Try gemini-2.0-flash first, fallback to gemini-1.5-flash
  const models = ['gemini-2.0-flash', 'gemini-1.5-flash'];
  let lastError: any = null;

  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(25000),
        }
      );

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        console.error(`[parseWithGemini] ${model} failed (${response.status}):`, errorText.slice(0, 500));
        lastError = new Error('AI document parser is temporarily unavailable.');
        continue;
      }

      const json = await response.json();
      const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new Error('No content returned from Gemini');
      }

      // Clean JSON text if wrapped in markdown code blocks
      let cleanJson = rawText.trim();
      if (cleanJson.startsWith('```json')) {
        cleanJson = cleanJson.replace(/^```json\s*/, '').replace(/\s*```$/, '');
      } else if (cleanJson.startsWith('```')) {
        cleanJson = cleanJson.replace(/^```\s*/, '').replace(/\s*```$/, '');
      }

      const parsed = JSON.parse(cleanJson);

      // Normalize line items
      const lines: InvoiceLine[] = Array.isArray(parsed.lines)
        ? parsed.lines.map((l: any, idx: number) => {
            const qty = parseNum(l.quantity, 1);
            const rate = parseNum(l.rate, 0);
            const days = parseNum(l.days, 1);
            const amount = parseNum(l.amount) || Math.round(qty * rate * days * 100) / 100;
            return {
              id: `item-${Date.now()}-${idx + 1}`,
              description: cleanText(l.description) || 'Rental Item',
              particulars: cleanText(l.particulars) || cleanText(l.description),
              hsn_sac: cleanText(l.hsn_sac) || '997319',
              quantity: qty > 0 ? qty : 1,
              rate,
              per: cleanText(l.per) || 'Nos',
              days: days > 0 ? days : 1,
              amount,
              type: 'rent' as const,
            };
          })
        : [];

      const rentAmount = lines.reduce((acc, curr) => acc + (curr.amount || 0), 0);
      const transportCharge = parseNum(parsed.transport_charge, 0);
      const damageAmount = parseNum(parsed.damage_amount, 0);
      const lateFee = parseNum(parsed.late_fee, 0);
      const discount = parseNum(parsed.discount, 0);
      const taxRate = parseNum(parsed.tax_rate, 18);
      const advancePaid = parseNum(parsed.advance_paid, 0);

      const subtotal = rentAmount + transportCharge + damageAmount + lateFee - discount;
      const taxAmount = taxRate > 0 ? Math.round((subtotal * taxRate) / 100 * 100) / 100 : 0;
      const totalAmount = parseNum(parsed.total_amount) || Math.round(subtotal + taxAmount);
      const balanceDue = Math.max(0, totalAmount - advancePaid);

      const today = new Date().toISOString().split('T')[0] || '';
      const deliveryDateVal = cleanText(parsed.delivery_date) || today;

      return {
        firm: parsed.firm === 'homeseva' ? 'homeseva' : 'someshwar',
        invoice_number: cleanText(parsed.invoice_number),
        issued_at: cleanText(parsed.issued_at) || today,
        delivery_date: deliveryDateVal,
        event_date: cleanText(parsed.event_date) || deliveryDateVal,
        return_date: cleanText(parsed.return_date) || deliveryDateVal,
        customer_name: cleanText(parsed.customer_name),
        customer_phone: cleanText(parsed.customer_phone),
        customer_address: cleanText(parsed.customer_address),
        customer_gstin: cleanText(parsed.customer_gstin).toUpperCase(),
        consignee_name: cleanText(parsed.consignee_name) || cleanText(parsed.customer_name),
        consignee_address: cleanText(parsed.consignee_address) || cleanText(parsed.customer_address),
        consignee_gstin: cleanText(parsed.consignee_gstin) || cleanText(parsed.customer_gstin).toUpperCase(),
        dispatch_doc_no: cleanText(parsed.dispatch_doc_no),
        delivery_note: cleanText(parsed.delivery_note),
        remarks: cleanText(parsed.remarks),
        lines,
        rent_days: 1,
        rent_amount: rentAmount,
        transport_charge: transportCharge,
        damage_amount: damageAmount,
        late_fee: lateFee,
        discount,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        total_amount: totalAmount,
        advance_paid: advancePaid,
        balance_due: balanceDue,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Failed to parse invoice with Gemini');
}

export async function POST(req: NextRequest) {
  try {
    const authorized = await isAuthorized();
    if (!authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const ocrText = cleanText(formData.get('ocrText'));
    const serverApiKey = process.env.GEMINI_API_KEY || '';

    // 0. Client-extracted OCR text (from local image scanner — zero API key required)
    if (ocrText) {
      if (ocrText.length > 200_000) {
        return NextResponse.json({ error: 'OCR text payload exceeds maximum allowed size.' }, { status: 413 });
      }
      const parsed = parseInvoiceTextToDraft(ocrText);
      return NextResponse.json({
        success: true,
        mode: 'local_ocr',
        data: parsed,
      });
    }

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'File is too large. Maximum allowed upload size is 10 MB.' },
        { status: 413 }
      );
    }

    const fileName = file.name.toLowerCase();
    const fileBytes = await file.arrayBuffer();
    const buffer = Buffer.from(fileBytes);

    // 1. Spreadsheet (.xlsx, .xls, .csv)
    if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls') || fileName.endsWith('.csv')) {
      try {
        const parsed = parseSpreadsheet(buffer);
        return NextResponse.json({
          success: true,
          mode: 'spreadsheet',
          data: parsed,
        });
      } catch (err: any) {
        console.error('[parse-invoice] spreadsheet error:', err);
        return NextResponse.json(
          { error: 'Could not parse spreadsheet file. Please check the template format.' },
          { status: 422 }
        );
      }
    }

    // 2. Digital PDFs (Key-free local extraction tailored for Someshwar & HomeSeva formats)
    const isPdf = fileName.endsWith('.pdf') || file.type === 'application/pdf';
    if (isPdf) {
      try {
        // @ts-expect-error pdf-parse/lib/pdf-parse.js avoids missing .d.ts and skips index.js test-file side effect
        const pdfMod = await import('pdf-parse/lib/pdf-parse.js');
        const pdfParse = pdfMod.default || pdfMod;
        const pdfRes = await pdfParse(buffer);
        const rawText = String(pdfRes?.text || '');

        if (rawText.trim().length >= 20) {
          const parsed = parseInvoiceTextToDraft(rawText);
          return NextResponse.json({
            success: true,
            mode: 'local_pdf',
            data: parsed,
          });
        }

        if (serverApiKey) {
          const parsed = await parseWithGemini(buffer, 'application/pdf', serverApiKey);
          return NextResponse.json({ success: true, mode: 'ai_vision', data: parsed });
        }

        return NextResponse.json(
          {
            error:
              'This PDF appears to be a scanned image without selectable text. Please upload a PNG/JPG photo of the bill or Excel file.',
          },
          { status: 422 }
        );
      } catch (err: any) {
        console.error('[parse-invoice] pdf error:', err);
        return NextResponse.json(
          { error: 'Could not extract text from PDF file.' },
          { status: 422 }
        );
      }
    }

    // 3. Images uploaded directly without client ocrText -> server Gemini fallback if configured
    const isImage =
      fileName.endsWith('.jpg') ||
      fileName.endsWith('.jpeg') ||
      fileName.endsWith('.png') ||
      fileName.endsWith('.webp') ||
      file.type.startsWith('image/');

    if (isImage) {
      if (serverApiKey) {
        let mimeType = file.type;
        if (!mimeType || mimeType === 'application/octet-stream') {
          if (fileName.endsWith('.png')) mimeType = 'image/png';
          else if (fileName.endsWith('.webp')) mimeType = 'image/webp';
          else mimeType = 'image/jpeg';
        }
        try {
          const parsed = await parseWithGemini(buffer, mimeType, serverApiKey);
          return NextResponse.json({ success: true, mode: 'ai_vision', data: parsed });
        } catch (err: any) {
          console.error('[parse-invoice] image error:', err);
          return NextResponse.json({ error: 'Image extraction failed. Please try again.' }, { status: 422 });
        }
      }

      return NextResponse.json(
        { error: 'Please send OCR text or re-upload the image from the scanner modal.' },
        { status: 422 }
      );
    }

    return NextResponse.json(
      { error: 'Unsupported file format. Please upload an Excel (.xlsx, .xls), CSV, PDF, or image (.jpg, .png).' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('[parse-invoice] internal error:', error);
    return NextResponse.json(
      { error: 'Internal server error while parsing invoice' },
      { status: 500 }
    );
  }
}
