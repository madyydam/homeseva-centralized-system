import React, { useState, useRef, useMemo } from 'react';
import { Item } from '../types';
import { parseStockExcelRows, ParsedStockExcelRow } from '../stockLogic';
import {
  X,
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
} from 'lucide-react';

interface ImportItemsExcelModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingItems: Item[];
  onImportSuccess: (rows: ParsedStockExcelRow[]) => void;
}

export const ImportItemsExcelModal: React.FC<ImportItemsExcelModalProps> = ({
  isOpen,
  onClose,
  existingItems,
  onImportSuccess,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [parsedRows, setParsedRows] = useState<ParsedStockExcelRow[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previewStatuses = useMemo(() => {
    const knownNames = new Set(existingItems.map((i) => i.name.trim().toLowerCase()));
    return parsedRows.map((row) => {
      const key = row.name.trim().toLowerCase();
      const isExisting = knownNames.has(key);
      if (!isExisting && (row.type === 'PURCHASE' || (row.type === 'ADJUSTMENT' && row.quantity > 0))) {
        knownNames.add(key);
      }
      return isExisting;
    });
  }, [existingItems, parsedRows]);

  if (!isOpen) return null;

  const resetModalState = () => {
    setSelectedFile(null);
    setParsedRows([]);
    setErrors([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    resetModalState();
    onClose();
  };

  // 1. Download Sample Pre-Formatted Excel Template (.xlsx)
  const handleDownloadSampleTemplate = async () => {
    try {
      const XLSX = await import('xlsx');

      const sampleData = [
        {
          'Item Name': 'Bone China Dinner Plates (10-inch)',
          'Quantity': 500,
          'Type': 'Purchase',
          'Category': 'plates',
          'Pack': 25,
          'Reason': 'Opening stock batch from supplier',
        },
        {
          'Item Name': 'Water Goblet Glasses (300ml)',
          'Quantity': 480,
          'Type': 'Purchase',
          'Category': 'glassware',
          'Pack': 24,
          'Reason': 'New stock procurement',
        },
        {
          'Item Name': 'Porcelain Soup Bowls (6-inch)',
          'Quantity': 300,
          'Type': '',
          'Category': 'bowls',
          'Pack': 20,
          'Reason': 'Type omitted defaults to Purchase',
        },
        {
          'Item Name': 'Bone China Dinner Plates (10-inch)',
          'Quantity': 5,
          'Type': 'Breakage',
          'Category': '',
          'Pack': '',
          'Reason': 'Godown handling breakage write-off',
        },
        {
          'Item Name': 'Stainless Steel Dessert Spoon',
          'Quantity': 20,
          'Type': 'Adjustment',
          'Category': 'cutlery',
          'Pack': 50,
          'Reason': 'Physical stock count adjustment',
        },
      ];

      const worksheet = XLSX.utils.json_to_sheet(sampleData);

      worksheet['!cols'] = [
        { wch: 36 }, // Item Name
        { wch: 12 }, // Quantity
        { wch: 14 }, // Type
        { wch: 14 }, // Category
        { wch: 10 }, // Pack
        { wch: 34 }, // Reason
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Stock Ledger Import');
      XLSX.writeFile(workbook, 'Crockery_Stock_Ledger_Template.xlsx');
    } catch (err) {
      console.error('Failed to generate sample template:', err);
      alert('Could not download sample template. Please try again.');
    }
  };

  // 2. Handle File Upload & Parsing
  const handleFileUpload = async (file: File) => {
    setSelectedFile(file);
    setIsProcessing(true);
    setErrors([]);
    setParsedRows([]);

    try {
      const XLSX = await import('xlsx');
      const arrayBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];

      if (!firstSheetName) {
        setErrors(['The uploaded Excel workbook contains no sheets.']);
        setIsProcessing(false);
        return;
      }

      const worksheet = workbook.Sheets[firstSheetName];
      if (!worksheet) {
        setErrors(['The primary worksheet could not be read.']);
        setIsProcessing(false);
        return;
      }

      const rawRows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

      if (rawRows.length === 0) {
        setErrors(['No data rows found in the uploaded file. Please populate the sheet before uploading.']);
        setIsProcessing(false);
        return;
      }

      const { rows, errors: validationIssues } = parseStockExcelRows(rawRows);
      setParsedRows(rows);
      if (validationIssues.length > 0) {
        const overflow = validationIssues.length - 8;
        setErrors(
          overflow > 0
            ? [...validationIssues.slice(0, 8), `...and ${overflow} more row issue(s).`]
            : validationIssues
        );
      }
    } catch (err: any) {
      console.error('Error parsing Excel file:', err);
      setErrors([`Failed to process file: ${err?.message || 'Invalid Excel format'}`]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmImport = () => {
    if (parsedRows.length === 0) return;
    onImportSuccess(parsedRows);
    resetModalState();
    onClose();
  };

  const getMovementBadge = (type: ParsedStockExcelRow['type']) => {
    switch (type) {
      case 'PURCHASE':
        return <span className="bg-cyan-500/10 text-cyan-700 px-1.5 py-0.5 rounded text-[10px] font-bold">PURCHASE</span>;
      case 'RETURN_BROKEN':
        return <span className="bg-amber-500/10 text-amber-700 px-1.5 py-0.5 rounded text-[10px] font-bold">BREAKAGE</span>;
      case 'RETURN_MISSING':
        return <span className="bg-rose-500/10 text-rose-700 px-1.5 py-0.5 rounded text-[10px] font-bold">MISSING</span>;
      case 'ADJUSTMENT':
        return <span className="bg-slate-500/10 text-slate-700 px-1.5 py-0.5 rounded text-[10px] font-bold">ADJUSTMENT</span>;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="relative w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center space-x-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-600">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Import Stock Movements &amp; Items via Excel</h2>
              <p className="text-xs text-slate-500">
                Auto-creates missing Item Master products (with optional Category &amp; Pack) and records Purchase, Breakage, Missing, or Adjustment movements.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Step 1: Download Sample Pre-Formatted Excel Template */}
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2 text-xs font-bold text-amber-900">
              <Download className="h-4 w-4 text-amber-600" />
              <span>Step 1: Download Pre-Formatted Stock Template</span>
            </div>
            <button
              type="button"
              onClick={handleDownloadSampleTemplate}
              className="inline-flex items-center space-x-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3 py-1.5 shadow-xs transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Sample Template (.xlsx)</span>
            </button>
          </div>
          <p className="text-[11.5px] text-amber-800/90 leading-relaxed">
            Columns: <strong>Item Name</strong> (required), <strong>Quantity</strong> (required), and optional <strong>Type</strong> (defaults to <code>Purchase</code>; supports <code>Purchase</code>, <code>Breakage</code>, <code>Missing</code>, <code>Adjustment</code>), <strong>Category</strong>, <strong>Pack</strong>, and <strong>Reason</strong>.
          </p>
        </div>

        {/* Step 2: Upload File Area */}
        <div className="space-y-2">
          <label className="block text-xs font-bold text-slate-700">
            Step 2: Upload Your Filled Excel / CSV File (.xlsx, .xls, .csv)
          </label>
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-amber-500 rounded-2xl p-6 text-center cursor-pointer bg-slate-50/50 hover:bg-amber-50/20 transition group"
          >
            <input
              type="file"
              ref={fileInputRef}
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleFileUpload(e.target.files[0]);
                }
              }}
            />
            <div className="flex flex-col items-center space-y-2">
              <div className="h-10 w-10 rounded-full bg-slate-100 group-hover:bg-amber-100 flex items-center justify-center text-slate-500 group-hover:text-amber-600 transition">
                <Upload className="h-5 w-5" />
              </div>
              <div className="text-xs font-bold text-slate-800">
                {selectedFile ? selectedFile.name : 'Click to Browse Excel or CSV File'}
              </div>
              <p className="text-[11px] text-slate-400">Supported formats: Microsoft Excel (.xlsx, .xls), CSV (.csv)</p>
            </div>
          </div>
        </div>

        {/* Errors & Validation alerts */}
        {errors.length > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 space-y-1">
            <div className="flex items-center space-x-1.5 font-bold">
              <AlertCircle className="h-4 w-4 text-rose-600" />
              <span>Validation Warnings:</span>
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
              {errors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Step 3: Preview Parsed Stock Rows */}
        {parsedRows.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 text-xs font-bold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>Ready to Import: {parsedRows.length} Stock Movement Row{parsedRows.length > 1 ? 's' : ''}</span>
              </div>
              <span className="text-[11px] text-slate-400 font-medium">
                Showing {Math.min(10, parsedRows.length)} of {parsedRows.length} rows
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 overflow-hidden text-xs">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-100 text-[11px] text-slate-700 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Item Name</th>
                    <th className="py-2 px-2.5">Target</th>
                    <th className="py-2 px-2.5">Type</th>
                    <th className="py-2 px-2.5 text-center">Qty</th>
                    <th className="py-2 px-2.5">Category / Pack</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[11.5px]">
                  {parsedRows.slice(0, 10).map((row, idx) => {
                    const isExisting = previewStatuses[idx];
                    return (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-bold text-slate-900">{row.name}</td>
                        <td className="py-2 px-2.5">
                          {isExisting ? (
                            <span className="bg-emerald-500/10 text-emerald-700 px-1.5 py-0.5 rounded text-[10px] font-bold">
                              Existing Item
                            </span>
                          ) : (
                            <span className="bg-blue-500/10 text-blue-700 px-1.5 py-0.5 rounded text-[10px] font-bold">
                              New Item
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">{getMovementBadge(row.type)}</td>
                        <td className="py-2 px-2.5 text-center font-mono font-bold text-slate-900">
                          {row.type === 'RETURN_BROKEN' || row.type === 'RETURN_MISSING'
                            ? `-${row.quantity}`
                            : row.quantity > 0
                            ? `+${row.quantity}`
                            : row.quantity}
                        </td>
                        <td className="py-2 px-2.5 text-slate-600">
                          {row.category || 'plates'} • {row.pack_size ?? 25} pcs
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end space-x-2.5 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={parsedRows.length === 0 || isProcessing}
            onClick={handleConfirmImport}
            className="inline-flex items-center space-x-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-5 py-2 text-xs font-bold shadow-sm transition cursor-pointer"
          >
            <span>Confirm &amp; Post {parsedRows.length} Stock Entr{parsedRows.length === 1 ? 'y' : 'ies'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
