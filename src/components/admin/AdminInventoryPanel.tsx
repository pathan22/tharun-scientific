import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Barcode,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Layers,
  Search,
  SlidersHorizontal,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  InventoryItem,
  InventorySummary,
  StockImportPreviewRow,
  StockMovement,
} from '../../types/store';

interface InventoryBatchRecord {
  id: string;
  fileHash: string;
  filename: string;
  rowCount: number;
  updatedCount: number;
  importedBy: string;
  createdAt: string;
}

interface AdminInventoryPanelProps {
  inventory: InventoryItem[];
  summary: InventorySummary;
  movements: StockMovement[];
  importBatches: InventoryBatchRecord[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  adminUploadFormData: <T = unknown>(
    url: string,
    formData: FormData,
    onProgress?: (percent: number) => void
  ) => Promise<{ ok: boolean; status: number; data: T }>;
  onInventoryChanged: () => Promise<void>;
  onOpenQuickSale?: (mode?: 'sale' | 'return_fix' | 'history', productId?: string) => void;
  onOpenScanner?: () => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

type StatusFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'unconfirmed';

export function AdminInventoryPanel({
  inventory,
  summary,
  movements,
  importBatches,
  adminFetch,
  adminUploadFormData,
  onInventoryChanged,
  onOpenQuickSale,
  onOpenScanner,
  showToast,
}: AdminInventoryPanelProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [movementSkuFilter, setMovementSkuFilter] = useState('');

  // Manual adjustment modal state
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [opDraft, setOpDraft] = useState<'stock_in' | 'stock_out' | 'set_quantity' | 'set_threshold'>('stock_in');
  const [qtyDraft, setQtyDraft] = useState<string>('10');
  const [thresholdDraft, setThresholdDraft] = useState<string>('');
  const [reasonDraft, setReasonDraft] = useState('');
  const [savingAdjust, setSavingAdjust] = useState(false);

  // Stock spreadsheet import state
  const [defaultImportOp, setDefaultImportOp] = useState<'stock_in' | 'stock_out' | 'set_quantity'>('stock_in');
  const [uploadingSheet, setUploadingSheet] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [previewFilename, setPreviewFilename] = useState('');
  const [previewFileHash, setPreviewFileHash] = useState('');
  const [duplicateBatchNotice, setDuplicateBatchNotice] = useState<{
    filename: string;
    importedBy: string;
    createdAt: string;
  } | null>(null);
  const [importRows, setImportRows] = useState<StockImportPreviewRow[]>([]);
  const [committingImport, setCommittingImport] = useState(false);

  const filteredInventory = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inventory.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.productName.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.barcode || '').toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q)
      );
    });
  }, [inventory, query, statusFilter]);

  const filteredMovements = useMemo(() => {
    const q = movementSkuFilter.trim().toLowerCase();
    if (!q) return movements;
    return movements.filter(
      (m) =>
        m.sku.toLowerCase().includes(q) ||
        m.productName.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q) ||
        m.performedBy.toLowerCase().includes(q)
    );
  }, [movements, movementSkuFilter]);

  const openAdjustModal = (
    item: InventoryItem,
    initialOp: 'stock_in' | 'stock_out' | 'set_quantity' | 'set_threshold' = 'stock_in'
  ) => {
    setSelectedItem(item);
    setOpDraft(initialOp);
    setQtyDraft(
      initialOp === 'set_quantity'
        ? String(item.totalQuantity)
        : initialOp === 'set_threshold'
        ? String(item.minThreshold)
        : '10'
    );
    setThresholdDraft(String(item.minThreshold));
    setReasonDraft('');
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    const numQty = Number(qtyDraft);
    if (!Number.isFinite(numQty) || !Number.isInteger(numQty) || numQty < 0) {
      showToast('Enter a valid non-negative whole number.', 'error');
      return;
    }
    setSavingAdjust(true);
    try {
      const payload: Record<string, unknown> = {
        productId: selectedItem.productId,
        sku: selectedItem.sku,
        operation: opDraft,
        quantity: numQty,
        reason: reasonDraft.trim() || `Manual ${opDraft.replace('_', ' ')}`,
      };
      if (opDraft !== 'set_threshold' && thresholdDraft.trim() !== '') {
        const thresh = Number(thresholdDraft);
        if (Number.isFinite(thresh) && thresh >= 0) {
          payload.minThreshold = Math.floor(thresh);
        }
      }

      const res = await adminFetch('/api/admin/inventory/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const out = (await res.json()) as { error?: string; item?: InventoryItem };
      if (!res.ok) throw new Error(out.error || 'Inventory update failed.');
      setSelectedItem(null);
      await onInventoryChanged();
      showToast(
        `Inventory updated for ${selectedItem.sku}: ${out.item?.availableQuantity ?? 0} available.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Inventory update failed.', 'error');
    } finally {
      setSavingAdjust(false);
    }
  };

  const handlePreviewStockImport = async (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!['.csv', '.xlsx', '.xls'].some((ext) => lower.endsWith(ext))) {
      showToast('Select a CSV, XLSX, or XLS stock file.', 'error');
      return;
    }
    setUploadingSheet(true);
    setUploadPct(10);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      formData.append('defaultOperation', defaultImportOp);

      const resp = await adminUploadFormData<{
        ok?: boolean;
        filename?: string;
        fileHash?: string;
        duplicateBatch?: { filename: string; importedBy: string; createdAt: string } | null;
        rows?: StockImportPreviewRow[];
        error?: string;
      }>('/api/admin/inventory/import/preview', formData, (pct) => setUploadPct(pct));

      if (!resp.ok || !resp.data.rows) {
        throw new Error(resp.data.error || 'Failed to parse stock spreadsheet.');
      }

      setPreviewFilename(resp.data.filename || file.name);
      setPreviewFileHash(resp.data.fileHash || '');
      setDuplicateBatchNotice(resp.data.duplicateBatch || null);
      setImportRows(resp.data.rows);
      if (resp.data.duplicateBatch) {
        showToast('Duplicate stock file detected: this exact file was already imported.', 'error');
      } else {
        showToast(`Parsed ${resp.data.rows.length} stock row(s). Review before committing.`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Stock file preview failed.', 'error');
    } finally {
      setUploadingSheet(false);
    }
  };

  const handleCommitStockImport = async () => {
    if (!previewFileHash || importRows.length === 0) return;
    setCommittingImport(true);
    try {
      const res = await adminFetch('/api/admin/inventory/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileHash: previewFileHash,
          filename: previewFilename,
          rows: importRows,
        }),
      });
      const out = (await res.json()) as { ok?: boolean; updatedCount?: number; error?: string };
      if (!res.ok) throw new Error(out.error || 'Stock import commit failed.');
      setImportRows([]);
      setPreviewFileHash('');
      setPreviewFilename('');
      setDuplicateBatchNotice(null);
      await onInventoryChanged();
      showToast(`Committed ${out.updatedCount || 0} stock movement(s) to ledger.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Commit failed.', 'error');
    } finally {
      setCommittingImport(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const res = await adminFetch('/api/admin/inventory/template');
      if (!res.ok) throw new Error('Unable to download template.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'tharun-stock-import-template.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  const statusBadgeClass = (status: InventoryItem['status']) => {
    if (status === 'in_stock') {
      return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300';
    }
    if (status === 'low_stock') {
      return 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300';
    }
    if (status === 'unconfirmed') {
      return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
    }
    return 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300';
  };

  return (
    <div className="no-print space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Tracked SKUs', value: summary.totalSkus },
          { label: 'Total Physical Units', value: summary.totalUnits },
          { label: 'Available Units', value: summary.totalAvailableUnits },
          { label: 'In Stock SKUs', value: summary.inStockCount },
          {
            label: 'Low Stock SKUs',
            value: summary.lowStockCount,
            warn: summary.lowStockCount > 0,
          },
          {
            label: 'Out of Stock SKUs',
            value: summary.outOfStockCount + summary.unconfirmedCount,
            danger: summary.outOfStockCount > 0,
          },
        ].map((card) => (
          <div
            key={card.label}
            className={`bg-white dark:bg-slate-900 border rounded-xl p-4 ${
              card.danger
                ? 'border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/25'
                : card.warn
                ? 'border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/25'
                : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {card.label}
            </div>
            <div className="font-display text-xl font-bold mt-1 text-[#0F2547] dark:text-slate-100 tabular-nums">
              {card.value}
            </div>
          </div>
        ))}
      </div>

      {/* Physical Inventory Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
            <div>
              <h2 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                Physical Stock Ledger ({filteredInventory.length} SKUs)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Separate physical inventory table synced atomically with catalogue availability and orders.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0891B2] hover:bg-cyan-700 text-white rounded-lg cursor-pointer"
              >
                <Barcode className="w-3.5 h-3.5" />
                Scan Barcode
              </button>
            )}
            {onOpenQuickSale && (
              <button
                type="button"
                onClick={() => onOpenQuickSale('sale')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                Quick Offline Sale
              </button>
            )}
            <div className="relative min-w-[210px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search SKU, barcode, product..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Statuses</option>
              <option value="in_stock">In Stock</option>
              <option value="low_stock">Low Stock</option>
              <option value="out_of_stock">Out of Stock</option>
              <option value="unconfirmed">Unconfirmed</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-2.5 px-3">Product &amp; SKU</th>
                <th className="py-2.5 px-3">Brand</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">Reserved</th>
                <th className="py-2.5 px-3 text-right">Available</th>
                <th className="py-2.5 px-3 text-right">Min Alert</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Last Updated</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredInventory.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No inventory items match the current search or filter.
                  </td>
                </tr>
              ) : (
                filteredInventory.map((item) => (
                  <tr key={item.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-[#0F2547] dark:text-slate-100">
                        {item.productName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {item.sku}
                        {item.barcode ? (
                          <span className="text-[#0891B2] dark:text-cyan-400"> · {item.barcode}</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">{item.brand}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {item.totalQuantity}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {item.reservedQuantity}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0F2547] dark:text-cyan-300 tabular-nums">
                      {item.availableQuantity}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {item.minThreshold}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${statusBadgeClass(
                          item.status
                        )}`}
                      >
                        {item.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400">
                      <div className="font-mono truncate max-w-[140px]">{item.lastUpdatedBy}</div>
                      <div>{item.updatedAt ? new Date(item.updatedAt).toLocaleString('en-IN') : '—'}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => openAdjustModal(item, 'stock_in')}
                        className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded hover:bg-emerald-100 cursor-pointer"
                      >
                        <ArrowUpRight className="w-3 h-3" />
                        In
                      </button>
                      <button
                        type="button"
                        onClick={() => openAdjustModal(item, 'stock_out')}
                        className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded hover:bg-rose-100 cursor-pointer"
                      >
                        <ArrowDownRight className="w-3 h-3" />
                        Out
                      </button>
                      <button
                        type="button"
                        onClick={() => openAdjustModal(item, 'set_quantity')}
                        className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        Adjust
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bulk Stock Import via CSV / Excel */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                CSV / Excel Stock Update Import
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Matches existing SKUs only (never creates duplicate products), validates negative bounds, and blocks duplicate file re-imports.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={defaultImportOp}
              onChange={(e) =>
                setDefaultImportOp(e.target.value as 'stock_in' | 'stock_out' | 'set_quantity')
              }
              className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="stock_in">Default Op: Stock In (+)</option>
              <option value="stock_out">Default Op: Stock Out (-)</option>
              <option value="set_quantity">Default Op: Set Exact Total</option>
            </select>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV Template
            </button>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {uploadingSheet ? `Reading (${uploadPct}%)` : 'Upload Stock CSV/Excel'}
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                disabled={uploadingSheet}
                onChange={(e) => {
                  handlePreviewStockImport(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {duplicateBatchNotice && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Duplicate Import Protection: Exact file <span className="font-mono font-semibold">{duplicateBatchNotice.filename}</span> was already committed on{' '}
              {new Date(duplicateBatchNotice.createdAt).toLocaleString('en-IN')} by{' '}
              <span className="font-mono">{duplicateBatchNotice.importedBy}</span>.
            </span>
          </div>
        )}

        {importRows.length > 0 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-slate-700 dark:text-slate-300">
                Previewing <span className="font-semibold">{previewFilename}</span> · Valid:{' '}
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  {importRows.filter((r) => r.valid).length}
                </span>{' '}
                · Invalid:{' '}
                <span className="font-mono font-bold text-rose-700 dark:text-rose-400">
                  {importRows.filter((r) => !r.valid).length}
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setImportRows([]);
                    setPreviewFileHash('');
                    setDuplicateBatchNotice(null);
                  }}
                  className="px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
                >
                  Discard
                </button>
                <button
                  type="button"
                  disabled={
                    committingImport ||
                    Boolean(duplicateBatchNotice) ||
                    importRows.filter((r) => r.selected && r.valid).length === 0
                  }
                  onClick={handleCommitStockImport}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white rounded-lg cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {committingImport ? 'Applying...' : 'Commit Valid Stock Rows'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="p-2.5">Apply</th>
                    <th className="p-2.5">SKU / Product</th>
                    <th className="p-2.5">Operation</th>
                    <th className="p-2.5 text-right">Qty</th>
                    <th className="p-2.5 text-right">Current &rarr; New</th>
                    <th className="p-2.5">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {importRows.map((row, idx) => (
                    <tr
                      key={row.rowId}
                      className={!row.valid ? 'bg-rose-50/40 dark:bg-rose-950/20' : ''}
                    >
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          checked={row.selected && row.valid}
                          disabled={!row.valid || Boolean(duplicateBatchNotice)}
                          onChange={(e) => {
                            const next = [...importRows];
                            next[idx] = { ...row, selected: e.target.checked };
                            setImportRows(next);
                          }}
                        />
                      </td>
                      <td className="p-2.5">
                        <div className="font-mono font-semibold text-[#0F2547] dark:text-slate-100">
                          {row.sku}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.productName} (Row {row.rowNumber})
                        </div>
                      </td>
                      <td className="p-2.5 font-mono uppercase text-[11px]">
                        {row.operation.replace('_', ' ')}
                      </td>
                      <td className="p-2.5 text-right font-mono font-semibold">{row.quantity}</td>
                      <td className="p-2.5 text-right font-mono">
                        {row.valid ? `${row.currentAvailable} → ${row.proposedAvailable}` : '—'}
                      </td>
                      <td className="p-2.5">
                        {row.valid ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            Valid · {row.reason}
                          </span>
                        ) : (
                          <span className="text-rose-700 dark:text-rose-400">{row.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {importBatches.length > 0 && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
            Recent committed stock batches:{' '}
            {importBatches
              .slice(0, 3)
              .map((b) => `${b.filename} (${b.updatedCount} rows)`)
              .join(' · ')}
          </div>
        )}
      </div>

      {/* Stock Movement History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Stock-In &amp; Stock-Out Movement History ({filteredMovements.length})
            </h3>
          </div>
          <input
            value={movementSkuFilter}
            onChange={(e) => setMovementSkuFilter(e.target.value)}
            placeholder="Filter movements by SKU, product, admin..."
            className="px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 min-w-[230px]"
          />
        </div>

        {filteredMovements.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No stock movements logged yet. Changes via Manual Entry, CSV/Excel Import, Customer Orders, or Tharun AI Assistant will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2 px-3">Timestamp</th>
                  <th className="py-2 px-3">Product &amp; SKU</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3 text-right">Delta</th>
                  <th className="py-2 px-3 text-right">Available</th>
                  <th className="py-2 px-3">Source</th>
                  <th className="py-2 px-3">Reason</th>
                  <th className="py-2 px-3">Performed By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMovements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 px-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {new Date(m.createdAt).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-medium text-[#0F2547] dark:text-slate-100">
                        {m.productName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {m.sku}
                      </div>
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] uppercase">
                      {m.movementType.replace('_', ' ')}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono font-bold tabular-nums ${
                        m.quantityDelta > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : m.quantityDelta < 0
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-500'
                      }`}
                    >
                      {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {m.previousAvailable} &rarr; {m.newAvailable}
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      {m.source}
                    </td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-300 max-w-[220px] truncate">
                      {m.reason || '—'}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      {m.performedBy}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Manual Stock Adjustment Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitAdjustment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl text-xs"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                  Update Physical Stock
                </h3>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedItem.productName} ({selectedItem.sku})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 font-mono">
              <div>
                <div className="text-[10px] text-slate-500">Total</div>
                <div className="font-bold text-sm">{selectedItem.totalQuantity}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Available</div>
                <div className="font-bold text-sm text-[#0891B2] dark:text-cyan-400">
                  {selectedItem.availableQuantity}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Min Alert</div>
                <div className="font-bold text-sm">{selectedItem.minThreshold}</div>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Operation
              </label>
              <select
                value={opDraft}
                onChange={(e) =>
                  setOpDraft(
                    e.target.value as 'stock_in' | 'stock_out' | 'set_quantity' | 'set_threshold'
                  )
                }
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="stock_in">Stock In (Add received units)</option>
                <option value="stock_out">Stock Out (Dispatch / damaged / consumed)</option>
                <option value="set_quantity">Set Exact Total Quantity</option>
                <option value="set_threshold">Set Minimum Low-Stock Threshold</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {opDraft === 'set_threshold'
                    ? 'New Min Threshold'
                    : opDraft === 'set_quantity'
                    ? 'New Total Quantity'
                    : 'Quantity'}
                </label>
                <input
                  type="number"
                  required
                  min={opDraft === 'stock_in' || opDraft === 'stock_out' ? 1 : 0}
                  step={1}
                  value={qtyDraft}
                  onChange={(e) => setQtyDraft(e.target.value)}
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              {opDraft !== 'set_threshold' && (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Min Threshold (Optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={thresholdDraft}
                    onChange={(e) => setThresholdDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Reason / Reference Note
              </label>
              <input
                value={reasonDraft}
                onChange={(e) => setReasonDraft(e.target.value)}
                placeholder="e.g. Received Borosil PO-1042 or Physical audit count"
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAdjust}
                className="px-4 py-2 font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
              >
                {savingAdjust ? 'Saving...' : 'Apply Stock Update'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
