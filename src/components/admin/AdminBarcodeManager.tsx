import {
  Barcode,
  Camera,
  CheckSquare,
  Download,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import { Code128Barcode } from './Code128Barcode';
import type { Category, InventoryItem, Product } from '../../types/store';

interface AdminBarcodeManagerProps {
  products: Product[];
  inventory: InventoryItem[];
  categories: Category[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onBarcodesChanged: () => Promise<void>;
  onOpenScanner: (identifier?: string) => void;
  onEditProduct: (product: Product) => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export function AdminBarcodeManager({
  products,
  inventory,
  categories,
  adminFetch,
  onBarcodesChanged,
  onOpenScanner,
  onEditProduct,
  showToast,
}: AdminBarcodeManagerProps) {
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [layout, setLayout] = useState<'a4_sheet' | 'single_sticker'>('a4_sheet');
  const [selectedIds, setSelectedIds] = useState<Record<string, number>>({});
  const [generating, setGenerating] = useState(false);
  const [printingPdf, setPrintingPdf] = useState(false);

  // Inline PDF Preview Modal state (avoids window.open in iframe preview environments)
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState('');
  const pdfIframeRef = useRef<HTMLIFrameElement | null>(null);

  const inventoryMap = useMemo(() => {
    const map = new Map<string, InventoryItem>();
    for (const item of inventory) {
      map.set(item.productId, item);
    }
    return map;
  }, [inventory]);

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q)
      );
    });
  }, [products, query, categoryFilter]);

  const missingBarcodeCount = useMemo(
    () => products.filter((p) => !p.barcode || !p.barcode.trim()).length,
    [products]
  );

  const selectedEntries = useMemo(
    () =>
      Object.entries(selectedIds)
        .filter(([, copies]) => copies > 0)
        .map(([productId, copies]) => ({ productId, copies })),
    [selectedIds]
  );

  const totalSelectedLabels = useMemo(
    () => selectedEntries.reduce((acc, entry) => acc + entry.copies, 0),
    [selectedEntries]
  );

  const closePdfPreview = () => {
    if (pdfPreviewUrl) {
      URL.revokeObjectURL(pdfPreviewUrl);
    }
    setPdfPreviewUrl(null);
    setPdfPreviewTitle('');
  };

  const handleGenerateMissing = async (productIds?: string[], forceRegenerate = false) => {
    setGenerating(true);
    try {
      const res = await adminFetch('/api/admin/barcodes/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productIds,
          forceRegenerate,
        }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        generatedBarcodes?: number;
        generatedSkus?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(out.error || 'Barcode generation failed.');
      await onBarcodesChanged();
      if (forceRegenerate) {
        showToast('Generated fresh unique Code 128 barcode.', 'success');
      } else if ((out.generatedBarcodes || 0) === 0 && (out.generatedSkus || 0) === 0) {
        showToast('All products already have unique SKUs and Code 128 barcodes.', 'info');
      } else {
        showToast(
          `Assigned ${out.generatedBarcodes || 0} Code 128 barcode(s) and ${out.generatedSkus || 0} SKU(s).`,
          'success'
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Barcode generation failed.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const requestPrintPdf = async (
    items: Array<{ productId: string; copies: number }>,
    labelLayout: 'a4_sheet' | 'single_sticker',
    title: string
  ) => {
    if (items.length === 0) {
      showToast('Select at least one product to print barcode labels.', 'error');
      return;
    }
    setPrintingPdf(true);
    try {
      const res = await adminFetch('/api/admin/barcodes/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, layout: labelLayout }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Failed to generate printable barcode PDF.');
      }
      const blob = await res.blob();
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
      const url = URL.createObjectURL(blob);
      setPdfPreviewUrl(url);
      setPdfPreviewTitle(title);
      await onBarcodesChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF generation failed.', 'error');
    } finally {
      setPrintingPdf(false);
    }
  };

  const toggleSelect = (productId: string) => {
    setSelectedIds((prev) => {
      const next = { ...prev };
      if (next[productId]) {
        delete next[productId];
      } else {
        next[productId] = 1;
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = { ...prev };
      for (const p of filteredProducts) {
        if (!next[p.id]) next[p.id] = 1;
      }
      return next;
    });
  };

  const matchCopiesToStock = () => {
    setSelectedIds((prev) => {
      const next: Record<string, number> = { ...prev };
      const targets =
        Object.keys(next).length > 0
          ? Object.keys(next)
          : filteredProducts.map((p) => p.id);
      for (const pid of targets) {
        const avail = inventoryMap.get(pid)?.availableQuantity ?? 0;
        next[pid] = Math.min(200, Math.max(1, avail || 1));
      }
      return next;
    });
  };

  return (
    <div className="no-print space-y-6">
      {/* Top Stats + Primary Actions */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100 flex items-center gap-2">
              <Barcode className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
              Barcode Management &amp; Sticker Printing (Code 128)
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Every product has a permanent unique Code 128 barcode connected to shared inventory. Print individual stickers or bulk A4 label sheets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenScanner()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              Scan Barcode
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => handleGenerateMissing()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-cyan-600 dark:border-cyan-500 text-[#0891B2] dark:text-cyan-400 rounded-xl hover:bg-cyan-50 dark:hover:bg-cyan-950/40 cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {generating
                ? 'Generating...'
                : missingBarcodeCount > 0
                ? `Generate ${missingBarcodeCount} Missing Barcode(s)`
                : 'Verify All Barcodes'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="text-slate-500 dark:text-slate-400">Total Products</div>
            <div className="text-lg font-bold font-mono text-[#0F2547] dark:text-slate-100 mt-0.5">
              {products.length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
            <div className="text-emerald-800 dark:text-emerald-300">Barcodes Ready</div>
            <div className="text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
              {products.length - missingBarcodeCount}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
            <div className="text-amber-800 dark:text-amber-300">Missing Barcodes</div>
            <div className="text-lg font-bold font-mono text-amber-700 dark:text-amber-400 mt-0.5">
              {missingBarcodeCount}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200 dark:border-cyan-800">
            <div className="text-cyan-900 dark:text-cyan-300">Selected for Print</div>
            <div className="text-lg font-bold font-mono text-[#0891B2] dark:text-cyan-400 mt-0.5">
              {selectedEntries.length} ({totalSelectedLabels} labels)
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Bulk Print Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search product name, SKU, or Code 128 barcode..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={layout}
              onChange={(e) => setLayout(e.target.value as 'a4_sheet' | 'single_sticker')}
              className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium"
            >
              <option value="a4_sheet">A4 Label Sheet (24 stickers / page)</option>
              <option value="single_sticker">Single Sticker Roll (60×35mm)</option>
            </select>

            <button
              type="button"
              onClick={selectAllFiltered}
              className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Select Filtered ({filteredProducts.length})
            </button>

            <button
              type="button"
              onClick={matchCopiesToStock}
              className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              title="Set print copies to current available stock count"
            >
              Match Stock Qty
            </button>

            {selectedEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds({})}
                className="px-2.5 py-2 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Clear
              </button>
            )}

            <button
              type="button"
              disabled={printingPdf || selectedEntries.length === 0}
              onClick={() =>
                requestPrintPdf(
                  selectedEntries,
                  layout,
                  `Bulk Barcode Labels (${selectedEntries.length} products, ${totalSelectedLabels} stickers)`
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:bg-slate-300 dark:disabled:bg-slate-700 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {printingPdf
                ? 'Generating PDF...'
                : `Print Selected PDF (${totalSelectedLabels})`}
            </button>
          </div>
        </div>
      </div>

      {/* Product Barcode Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-3 px-3 w-10">Select</th>
                <th className="py-3 px-3">Product</th>
                <th className="py-3 px-3">SKU</th>
                <th className="py-3 px-3">Code 128 Barcode</th>
                <th className="py-3 px-3">Available Stock</th>
                <th className="py-3 px-3">Label Copies</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredProducts.map((p) => {
                const inv = inventoryMap.get(p.id);
                const avail = inv?.availableQuantity ?? p.stockQuantity;
                const isSelected = Boolean(selectedIds[p.id]);
                const copies = selectedIds[p.id] || 1;
                return (
                  <tr
                    key={p.id}
                    className={`${
                      isSelected
                        ? 'bg-cyan-50/40 dark:bg-cyan-950/20'
                        : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => toggleSelect(p.id)}
                        className="text-slate-600 dark:text-slate-300 hover:text-[#0891B2] cursor-pointer"
                        aria-label={`Select ${p.name}`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#0F2547] dark:text-slate-100">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {p.brand} · {formatInr(p.priceInr)}
                        {p.packagingSize ? ` · ${p.packagingSize}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono font-semibold text-slate-700 dark:text-slate-300">
                      {p.sku}
                    </td>
                    <td className="py-3 px-3">
                      <Code128Barcode value={p.barcode || ''} height={30} />
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2 py-0.5 rounded font-mono font-semibold ${
                          avail <= 0
                            ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                            : avail <= 5
                            ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {avail}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={copies}
                        onChange={(e) => {
                          const n = Math.min(200, Math.max(1, Math.floor(Number(e.target.value) || 1)));
                          setSelectedIds((prev) => ({ ...prev, [p.id]: n }));
                        }}
                        className="w-16 px-2 py-1 text-center font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        disabled={printingPdf}
                        onClick={() =>
                          requestPrintPdf(
                            [{ productId: p.id, copies }],
                            layout,
                            `${p.name} (${p.sku}) — ${copies} label(s)`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#0F2547] dark:bg-cyan-600 text-white rounded-md hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
                      >
                        <Printer className="w-3 h-3" />
                        Print PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenScanner(p.barcode || p.sku)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-emerald-600 text-emerald-700 dark:text-emerald-400 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                        title="Scan / Add Stock / Record Sale"
                      >
                        <Barcode className="w-3 h-3" />
                        Stock / Sale
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditProduct(p)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        title="Edit product"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      {!p.barcode && (
                        <button
                          type="button"
                          onClick={() => handleGenerateMissing([p.id], false)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 border border-cyan-600 text-[#0891B2] rounded-md hover:bg-cyan-50 cursor-pointer"
                          title="Generate Code 128 barcode"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No matching products found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable PDF Preview Modal */}
      {pdfPreviewUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#0F2547] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">
                  Printable Barcode Sticker PDF
                </div>
                <div className="text-[11px] text-slate-300 truncate">{pdfPreviewTitle}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={pdfPreviewUrl}
                  download={`tharun-barcodes-${layout}.pdf`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </a>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      pdfIframeRef.current?.contentWindow?.focus();
                      pdfIframeRef.current?.contentWindow?.print();
                    } catch {
                      showToast('Use Download PDF or the PDF viewer print button.', 'info');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={closePdfPreview}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <iframe
              ref={pdfIframeRef}
              src={pdfPreviewUrl}
              title="Printable Code 128 Barcode Labels PDF"
              className="w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
