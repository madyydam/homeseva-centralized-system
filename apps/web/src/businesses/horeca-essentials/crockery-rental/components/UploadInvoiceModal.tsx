import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Hash,
  IndianRupee,
  Loader2,
  Sparkles,
  UploadCloud,
  User,
  X,
} from 'lucide-react';
import { Invoice } from '../types';

interface UploadInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInvoiceExtracted: (invoiceData: Partial<Invoice>) => void;
}

export const UploadInvoiceModal: React.FC<UploadInvoiceModalProps> = ({
  isOpen,
  onClose,
  onInvoiceExtracted,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [extractedData, setExtractedData] = useState<Partial<Invoice> | null>(null);
  const [parseMode, setParseMode] = useState<'spreadsheet' | 'local_pdf' | 'local_ocr' | 'ai_vision' | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setFile(null);
      setLoading(false);
      setStatusMessage('');
      setError(null);
      setExtractedData(null);
      setParseMode(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    e.target.value = '';
    if (selected) {
      setFile(selected);
      setError(null);
      setExtractedData(null);
      setParseMode(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
      setError(null);
      setExtractedData(null);
      setParseMode(null);
    }
  };

  const handleUploadAndAnalyze = async () => {
    if (loading) return;
    if (!file) {
      setError('Please select an invoice file to scan.');
      return;
    }

    setLoading(true);
    setError(null);
    setStatusMessage('Reading invoice file...');

    try {
      const lower = file.name.toLowerCase();
      const isImage =
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.png') ||
        lower.endsWith('.webp') ||
        file.type.startsWith('image/');

      const formData = new FormData();

      if (isImage) {
        setStatusMessage('Scanning bill image locally...');
        const { recognize } = await import('tesseract.js');
        const ocrRes = await recognize(file, 'eng', {
          logger: (m: any) => {
            if (m?.status === 'recognizing text' && typeof m?.progress === 'number') {
              setStatusMessage(`Reading invoice photo... ${Math.round(m.progress * 100)}%`);
            }
          },
        });
        const ocrText = (ocrRes?.data?.text || '').trim();
        if (ocrText.length >= 10) {
          // Only send extracted OCR text (avoids uploading multi-MB raw image bytes needlessly)
          formData.append('ocrText', ocrText);
        } else {
          throw new Error('Could not read text clearly from this image. Please try a clearer photo or PDF.');
        }
      } else {
        formData.append('file', file);
        setStatusMessage('Extracting customer details, items & totals...');
      }

      const res = await fetch('/api/crockery-rental/parse-invoice', {
        method: 'POST',
        body: formData,
      });

      const rawBody = await res.text();
      let json: any = null;
      try {
        json = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        json = null;
      }

      if (!res.ok) {
        throw new Error(json?.error || `Failed to parse invoice (HTTP ${res.status})`);
      }

      if (json?.success && json.data) {
        setExtractedData(json.data);
        setParseMode(json.mode || null);
        setStatusMessage('Extraction completed!');
      } else {
        throw new Error(json?.error || 'Could not extract data from this invoice.');
      }
    } catch (err: any) {
      console.error('Invoice scan failed:', err);
      setError(err.message || 'Failed to extract invoice. Please try a clearer file.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyData = () => {
    if (extractedData) {
      const payload = extractedData;
      setExtractedData(null);
      setFile(null);
      setParseMode(null);
      setError(null);
      setStatusMessage('');
      onInvoiceExtracted(payload);
      onClose();
    }
  };

  const lowerFileName = file?.name.toLowerCase() || '';
  const isSpreadsheet = Boolean(
    lowerFileName.endsWith('.xlsx') || lowerFileName.endsWith('.xls') || lowerFileName.endsWith('.csv')
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
      <div className="w-full max-w-2xl bg-card border border-border rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Clean Minimal Header */}
        <div className="px-6 py-4 border-b border-border flex items-center justify-between bg-muted/30">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Sparkles className="h-5 w-5" />
            </div>
            <h3 className="text-base font-bold text-foreground">
              Smart Invoice Scanner &amp; Auto-Fill
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Upload Dropzone */}
          {!extractedData && (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${
                file
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50 hover:bg-muted/40'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png,.webp"
                onChange={handleFileChange}
              />

              <div className="flex flex-col items-center justify-center space-y-2">
                {file ? (
                  <>
                    <div className="h-12 w-12 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                      {isSpreadsheet ? (
                        <FileSpreadsheet className="h-6 w-6" />
                      ) : (
                        <FileText className="h-6 w-6" />
                      )}
                    </div>
                    <div className="text-sm font-semibold text-foreground">{file.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {(file.size / 1024).toFixed(1)} KB • Click or drop another file to change
                    </div>
                  </>
                ) : (
                  <>
                    <div className="h-12 w-12 rounded-xl bg-muted text-muted-foreground flex items-center justify-center">
                      <UploadCloud className="h-6 w-6" />
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      Click to choose invoice or drag &amp; drop here
                    </div>
                    <div className="text-xs text-muted-foreground">
                      PDF, Photos (.jpg, .png), Excel (.xlsx, .xls), or CSV
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div className="p-3.5 rounded-xl border border-destructive/20 bg-destructive/10 text-destructive text-xs flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Loading Indicator */}
          {loading && (
            <div className="p-6 rounded-xl border border-border bg-card flex flex-col items-center justify-center text-center space-y-3">
              <Loader2 className="h-8 w-8 text-primary animate-spin" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">Extracting Invoice</p>
                <p className="text-xs text-muted-foreground">{statusMessage}</p>
              </div>
            </div>
          )}

          {/* Extracted Data Preview */}
          {extractedData && (
            <div className="space-y-4 animate-in fade-in">
              <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 text-xs flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Invoice extracted! Format:{' '}
                    <strong className="capitalize">
                      {extractedData.firm || 'Someshwar'} ({parseMode === 'local_pdf' ? 'PDF' : parseMode === 'local_ocr' ? 'Image OCR' : 'Table'})
                    </strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setExtractedData(null);
                    setFile(null);
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground underline cursor-pointer"
                >
                  Scan another
                </button>
              </div>

              {/* Data Summary Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl border border-border bg-card space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <User className="h-3.5 w-3.5" /> Customer Name
                  </div>
                  <div className="text-xs font-bold text-foreground truncate">
                    {extractedData.customer_name || 'Not detected'}
                  </div>
                  {extractedData.customer_phone && (
                    <div className="text-[11px] text-muted-foreground font-mono">
                      {extractedData.customer_phone}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl border border-border bg-card space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Hash className="h-3.5 w-3.5" /> Invoice Number
                  </div>
                  <div className="text-xs font-bold text-foreground">
                    {extractedData.invoice_number ? `#${extractedData.invoice_number}` : 'Auto-generate'}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Firm: <span className="capitalize font-semibold">{extractedData.firm || 'Someshwar'}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-border bg-card space-y-1 col-span-2 sm:col-span-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <IndianRupee className="h-3.5 w-3.5" /> Grand Total
                  </div>
                  <div className="text-xs font-bold text-emerald-600 font-mono">
                    ₹{(extractedData.total_amount || 0).toLocaleString('en-IN')}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Rent: ₹{(extractedData.rent_amount || 0).toLocaleString('en-IN')}
                    {(extractedData.transport_charge || 0) > 0
                      ? ` • Tpt: ₹${extractedData.transport_charge!.toLocaleString('en-IN')}`
                      : ''}
                    {(extractedData.tax_amount || 0) > 0
                      ? ` • GST: ₹${extractedData.tax_amount!.toLocaleString('en-IN')}`
                      : ''}
                  </div>
                  {extractedData.advance_paid ? (
                    <div className="text-[11px] text-muted-foreground">
                      Adv: ₹{extractedData.advance_paid.toLocaleString('en-IN')}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Line Items Preview */}
              <div className="border border-border rounded-xl overflow-hidden">
                <div className="px-3.5 py-2 bg-muted/40 border-b border-border flex items-center justify-between text-xs font-semibold text-foreground">
                  <span>Captured Items ({extractedData.lines?.length || 0})</span>
                  <span>Amount</span>
                </div>
                <div className="divide-y divide-border max-h-40 overflow-y-auto">
                  {extractedData.lines && extractedData.lines.length > 0 ? (
                    extractedData.lines.map((li, idx) => (
                      <div key={idx} className="px-3.5 py-2 text-xs flex items-center justify-between hover:bg-muted/20">
                        <div className="space-y-0.5">
                          <p className="font-medium text-foreground">{li.description}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {li.quantity} {li.per || 'Nos'} × ₹{li.rate} {li.days && li.days > 1 ? `× ${li.days}d` : ''}
                          </p>
                        </div>
                        <div className="font-semibold text-foreground font-mono">
                          ₹{(li.amount || 0).toLocaleString('en-IN')}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="p-4 text-center text-xs text-muted-foreground">
                      No line items detected. You can add items in the invoice editor.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-border bg-muted/20 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-xl border border-border text-foreground hover:bg-accent transition-colors cursor-pointer"
          >
            Cancel
          </button>

          {extractedData ? (
            <button
              type="button"
              onClick={handleApplyData}
              className="px-5 py-2 text-xs font-bold rounded-xl bg-primary text-primary-foreground hover:opacity-90 flex items-center gap-2 shadow-xs transition-all cursor-pointer"
            >
              <span>Review &amp; Auto-Fill Invoice</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!file || loading}
              onClick={handleUploadAndAnalyze}
              className="px-5 py-2 text-xs font-bold rounded-xl bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-xs transition-all cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Scan &amp; Extract Invoice</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
