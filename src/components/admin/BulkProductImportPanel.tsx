import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CopyMinus,
  FileSpreadsheet,
  FileText,
  Loader2,
  Search,
  Upload,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import type {
  BulkCatalogExtractedItem,
  BulkCatalogExtractionResponse,
  BulkCatalogImportSummary,
  Category,
} from '../../types/store';
import { normalizeProductNameKey } from '../../utils/purchaseOrders';

interface BulkProductImportPanelProps {
  categories: Category[];
  onImportComplete: () => Promise<void>;
  onOpenProductsTab: () => void;
}

const PAGE_SIZE = 50;
const COMMIT_CHUNK_SIZE = 150;

export function BulkProductImportPanel({
  categories,
  onImportComplete,
  onOpenProductsTab,
}: BulkProductImportPanelProps) {
  const { adminFetch, adminUploadFormData, showToast } = useStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [extraction, setExtraction] = useState<BulkCatalogExtractionResponse | null>(null);
  const [rows, setRows] = useState<BulkCatalogExtractedItem[]>([]);
  const [defaultCategoryId, setDefaultCategoryId] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'duplicate' | 'existing'>('all');
  const [page, setPage] = useState(1);

  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number; batch: number; totalBatches: number } | null>(null);
  const [importSummary, setImportSummary] = useState<BulkCatalogImportSummary | null>(null);

  const handleFileSelect = async (file: File | null) => {
    if (!file) return;
    const ext = file.name.toLowerCase().split('.').pop() || '';
    if (!['pdf', 'xlsx', 'xls', 'csv'].includes(ext)) {
      showToast('Please upload a PDF, Excel (.xlsx / .xls), or CSV catalog file.', 'error');
      return;
    }

    setUploading(true);
    setUploadPercent(10);
    setImportSummary(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await adminUploadFormData<BulkCatalogExtractionResponse & { error?: string }>(
        '/api/admin/bulk-import/extract',
        formData,
        (pct) => setUploadPercent(Math.max(15, Math.min(95, pct)))
      );

      if (!res.ok) {
        showToast(res.data?.error || 'Could not extract products from this catalog.', 'error');
        return;
      }

      setExtraction(res.data);
      setRows(Array.isArray(res.data.items) ? res.data.items : []);
      setPage(1);
      setSearchQuery('');
      setStatusFilter('all');
      showToast(
        `Extracted ${res.data.totalExtracted} product row(s) from ${res.data.filename}. Review before importing.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
      setUploadPercent(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const recalcFileDuplicates = (nextRows: BulkCatalogExtractedItem[]): BulkCatalogExtractedItem[] => {
    const seen = new Set<string>();
    return nextRows.map((row) => {
      const norm = normalizeProductNameKey(row.name);
      const isDup = Boolean(norm && seen.has(norm));
      if (norm) seen.add(norm);
      return {
        ...row,
        normalizedName: norm,
        isDuplicateInFile: isDup,
      };
    });
  };

  const handleEditName = (rowId: string, nextName: string) => {
    setRows((prev) =>
      recalcFileDuplicates(prev.map((r) => (r.rowId === rowId ? { ...r, name: nextName } : r)))
    );
  };

  const handleToggleRow = (rowId: string) => {
    setRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, selected: !r.selected } : r))
    );
  };

  const handleRemoveDuplicates = () => {
    const seen = new Set<string>();
    let removed = 0;
    const deduped: BulkCatalogExtractedItem[] = [];
    for (const row of rows) {
      const norm = normalizeProductNameKey(row.name);
      if (!norm || seen.has(norm) || row.existsInCatalog) {
        removed += 1;
        continue;
      }
      seen.add(norm);
      deduped.push({ ...row, normalizedName: norm, isDuplicateInFile: false });
    }
    setRows(deduped);
    setPage(1);
    showToast(`Removed ${removed} duplicate / already-existing product row(s).`, 'info');
  };

  const handleSelectUnique = () => {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        selected: !r.isDuplicateInFile && !r.existsInCatalog && r.name.trim().length >= 2,
      }))
    );
  };

  const handleDeselectAll = () => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: false })));
  };

  const stats = useMemo(() => {
    let selectedCount = 0;
    let dupInFile = 0;
    let alreadyInCatalog = 0;
    for (const r of rows) {
      if (r.selected) selectedCount += 1;
      if (r.isDuplicateInFile) dupInFile += 1;
      if (r.existsInCatalog) alreadyInCatalog += 1;
    }
    return {
      total: rows.length,
      selectedCount,
      dupInFile,
      alreadyInCatalog,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'ready' && (r.isDuplicateInFile || r.existsInCatalog)) return false;
      if (statusFilter === 'duplicate' && !r.isDuplicateInFile) return false;
      if (statusFilter === 'existing' && !r.existsInCatalog) return false;
      if (q && !r.name.toLowerCase().includes(q) && !(r.sourceLocation || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [rows, searchQuery, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRows = useMemo(
    () => filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredRows, safePage]
  );

  const handleCommitImport = async () => {
    const selectedItems = rows
      .filter((r) => r.selected && r.name.trim().length >= 2)
      .map((r) => ({ name: r.name.trim() }));

    if (selectedItems.length === 0) {
      showToast('Select at least one product to import.', 'error');
      return;
    }

    setImporting(true);
    setImportSummary(null);
    const totalBatches = Math.ceil(selectedItems.length / COMMIT_CHUNK_SIZE);
    setImportProgress({ done: 0, total: selectedItems.length, batch: 1, totalBatches });

    const aggregate: BulkCatalogImportSummary = {
      importedCount: 0,
      duplicateSkippedCount: 0,
      errorCount: 0,
      createdProductIds: [],
      errors: [],
    };

    try {
      for (let i = 0; i < selectedItems.length; i += COMMIT_CHUNK_SIZE) {
        const batchIndex = Math.floor(i / COMMIT_CHUNK_SIZE) + 1;
        const chunk = selectedItems.slice(i, i + COMMIT_CHUNK_SIZE);
        setImportProgress({
          done: i,
          total: selectedItems.length,
          batch: batchIndex,
          totalBatches,
        });

        const res = await adminFetch('/api/admin/bulk-import/commit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: chunk,
            defaultCategoryId: defaultCategoryId || undefined,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          summary?: BulkCatalogImportSummary;
          error?: string;
        };

        if (!res.ok || !data.summary) {
          aggregate.errorCount += chunk.length;
          aggregate.errors.push({
            name: `Batch ${batchIndex}`,
            reason: data.error || `HTTP ${res.status}`,
          });
          continue;
        }

        aggregate.importedCount += data.summary.importedCount;
        aggregate.duplicateSkippedCount += data.summary.duplicateSkippedCount;
        aggregate.errorCount += data.summary.errorCount;
        aggregate.createdProductIds.push(...data.summary.createdProductIds);
        aggregate.errors.push(...data.summary.errors);
      }

      setImportProgress({
        done: selectedItems.length,
        total: selectedItems.length,
        batch: totalBatches,
        totalBatches,
      });
      setImportSummary(aggregate);

      // Mark imported rows as already in catalog so accidental re-clicks won't re-submit them
      const importedNormSet = new Set(selectedItems.map((it) => normalizeProductNameKey(it.name)));
      setRows((prev) =>
        prev.map((r) =>
          importedNormSet.has(normalizeProductNameKey(r.name))
            ? { ...r, existsInCatalog: true, selected: false }
            : r
        )
      );

      await onImportComplete();
      showToast(
        `Bulk import finished: ${aggregate.importedCount} added, ${aggregate.duplicateSkippedCount} duplicate(s) skipped.`,
        aggregate.errorCount > 0 ? 'info' : 'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Bulk import failed.', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Upload Zone */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0F2547] dark:text-slate-100">
              Bulk Product Import
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Upload supplier or manufacturer catalogs in PDF, Excel (.xlsx / .xls), or CSV to extract product names in bulk.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.xlsx,.xls,.csv,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              className="hidden"
              onChange={(e) => handleFileSelect(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              disabled={uploading || importing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl transition-colors cursor-pointer disabled:opacity-60"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {uploading ? 'Extracting Catalog...' : 'Upload Catalog File'}
            </button>
          </div>
        </div>

        {/* Strict Data Integrity Notice */}
        <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 text-xs sm:text-sm text-slate-700 dark:text-slate-300 flex items-start gap-3">
          <FileSpreadsheet className="w-5 h-5 text-[#0891B2] dark:text-cyan-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Safe Name-First Catalog Import — No Invented Prices, SKUs, GST, or Stock
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Imported items are saved with their verified <strong>Product Name</strong> only. Price, SKU, barcode, GST rate, description, stock quantity, and product images remain blank/unconfirmed until you fill them in from the Products tab. Duplicate names (in the file or already in your store) are automatically flagged and skipped.
            </p>
          </div>
        </div>

        {/* Dropzone when no file loaded yet */}
        {!extraction && !uploading && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0891B2] dark:hover:border-cyan-500 rounded-2xl p-10 text-center transition-colors cursor-pointer bg-slate-50/50 dark:bg-slate-950/30"
          >
            <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[#0891B2] dark:text-cyan-400 mb-3">
              <FileText className="w-6 h-6" />
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Click to select a PDF, Excel (.xlsx / .xls), or CSV catalog
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Supports multi-sheet spreadsheets, digital text PDFs, and scanned image PDFs (with automatic OCR). Up to 25 MB.
            </p>
          </button>
        )}

        {/* Upload / Extraction progress */}
        {uploading && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5 bg-slate-50 dark:bg-slate-950/40">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#0891B2]" />
                Parsing catalog and extracting product names...
              </span>
              <span className="font-mono tabular-nums">{uploadPercent}%</span>
            </div>
            <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0891B2] dark:bg-cyan-500 transition-all duration-300"
                style={{ width: `${uploadPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Extraction Warnings */}
      {extraction && extraction.warnings.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-4 space-y-1">
          <div className="text-xs font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Extraction Notes ({extraction.filename})
          </div>
          {extraction.warnings.map((w, i) => (
            <p key={i} className="text-xs text-amber-800 dark:text-amber-200/90">
              {w}
            </p>
          ))}
        </div>
      )}

      {/* Import Completion Summary */}
      {importSummary && (
        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold text-emerald-950 dark:text-emerald-200">
                Bulk Import Complete
              </div>
              <div className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-300 font-mono tabular-nums flex flex-wrap gap-x-4 gap-y-1">
                <span>Imported: {importSummary.importedCount}</span>
                <span>Duplicates Skipped: {importSummary.duplicateSkippedCount}</span>
                <span>Errors: {importSummary.errorCount}</span>
              </div>
              {importSummary.errors.length > 0 && (
                <div className="text-xs text-rose-700 dark:text-rose-400 mt-1">
                  {importSummary.errors.slice(0, 5).map((e, idx) => (
                    <div key={idx}>
                      {e.name}: {e.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenProductsTab}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl transition-colors whitespace-nowrap cursor-pointer"
          >
            Edit Imported Products
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Preview Table */}
      {extraction && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-200 dark:border-slate-800 divide-x divide-y sm:divide-y-0 divide-slate-200 dark:divide-slate-800">
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Extracted Rows</div>
              <div className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {stats.total}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {extraction.filename} ({extraction.extractionMethod.replace(/_/g, ' ')})
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Selected to Import</div>
              <div className="font-mono tabular-nums text-xl font-bold text-[#0891B2] dark:text-cyan-400 mt-0.5">
                {stats.selectedCount}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Editable before save
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Duplicates in File</div>
              <div className="font-mono tabular-nums text-xl font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                {stats.dupInFile}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Auto-unchecked
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Already in Catalog</div>
              <div className="font-mono tabular-nums text-xl font-bold text-slate-700 dark:text-slate-300 mt-0.5">
                {stats.alreadyInCatalog}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Protected against re-import
              </div>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Filter extracted names..."
                  className="pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 w-56"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as typeof statusFilter);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Rows ({rows.length})</option>
                <option value="ready">New & Unique Only</option>
                <option value="duplicate">Duplicates in File</option>
                <option value="existing">Already in Catalog</option>
              </select>

              <button
                type="button"
                onClick={handleSelectUnique}
                className="px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
              >
                Select Unique
              </button>
              <button
                type="button"
                onClick={handleDeselectAll}
                className="px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
              >
                Deselect All
              </button>
              <button
                type="button"
                onClick={handleRemoveDuplicates}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 rounded-lg cursor-pointer"
              >
                <CopyMinus className="w-3.5 h-3.5" />
                Remove Duplicates
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={defaultCategoryId}
                onChange={(e) => setDefaultCategoryId(e.target.value)}
                className="px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="">Category: Leave Uncategorized</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    Category: {cat.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={importing || stats.selectedCount === 0}
                onClick={handleCommitImport}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Import {stats.selectedCount} Product{stats.selectedCount === 1 ? '' : 's'}
              </button>
            </div>
          </div>

          {/* Batch Commit Progress Bar */}
          {importing && importProgress && (
            <div className="px-4 py-3 bg-cyan-50 dark:bg-cyan-950/30 border-b border-cyan-200 dark:border-cyan-800 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-cyan-900 dark:text-cyan-200">
                <span>
                  Saving batch {importProgress.batch} of {importProgress.totalBatches} to Firestore...
                </span>
                <span className="font-mono tabular-nums">
                  {importProgress.done} / {importProgress.total}
                </span>
              </div>
              <div className="h-1.5 w-full bg-cyan-200 dark:bg-cyan-900 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0891B2] dark:bg-cyan-400 transition-all duration-200"
                  style={{
                    width: `${Math.max(
                      8,
                      Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 w-12">Import</th>
                  <th className="py-3 px-4 w-14">#</th>
                  <th className="py-3 px-4">Product Name (Editable)</th>
                  <th className="py-3 px-4 w-40">Source</th>
                  <th className="py-3 px-4 w-44">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                      No extracted product rows match the current filter.
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row, idx) => {
                    const globalIdx = (safePage - 1) * PAGE_SIZE + idx + 1;
                    return (
                      <tr
                        key={row.rowId}
                        className={`${
                          row.selected
                            ? 'bg-white dark:bg-slate-900'
                            : 'bg-slate-50/50 dark:bg-slate-950/40 opacity-75'
                        } hover:bg-slate-50 dark:hover:bg-slate-800/40`}
                      >
                        <td className="py-2.5 px-4">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={() => handleToggleRow(row.rowId)}
                            className="w-4 h-4 rounded border-slate-300 text-[#0891B2] focus:ring-[#0891B2] cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                          {globalIdx}
                        </td>
                        <td className="py-2 px-4">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) => handleEditName(row.rowId, e.target.value)}
                            className="w-full px-2.5 py-1.5 text-sm bg-transparent hover:bg-slate-50 focus:bg-white dark:hover:bg-slate-800 dark:focus:bg-slate-950 border border-transparent hover:border-slate-200 focus:border-[#0891B2] dark:hover:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 outline-none"
                          />
                        </td>
                        <td className="py-2.5 px-4 text-xs font-mono text-slate-500 dark:text-slate-400">
                          {row.sourceLocation || '-'}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium">
                          {row.existsInCatalog ? (
                            <span className="text-slate-600 dark:text-slate-400">Already in Catalog</span>
                          ) : row.isDuplicateInFile ? (
                            <span className="text-amber-700 dark:text-amber-400">Duplicate in File</span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400">Ready (Name Only)</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              <span className="font-mono tabular-nums">
                Showing {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredRows.length)} of {filteredRows.length} rows
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono tabular-nums px-2">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
