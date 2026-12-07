import {
  AlertTriangle,
  ArrowUpRight,
  Barcode,
  Camera,
  CheckCircle2,
  Eye,
  Minus,
  PackageCheck,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingBag,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import { ProductImage } from '../ProductImage';
import { CameraBarcodeScanner } from './CameraBarcodeScanner';
import { Code128Barcode } from './Code128Barcode';
import type {
  InventoryItem,
  OfflinePaymentMode,
  Product,
} from '../../types/store';

interface BarcodeScanActionModalProps {
  open: boolean;
  onClose: () => void;
  initialIdentifier?: string;
  autoStartCamera?: boolean;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onInventoryUpdated: () => Promise<void>;
  onEditProduct: (product: Product) => void;
  onStartQuickSale: (product: Product) => void;
  onPrintSingleLabel: (product: Product) => Promise<void>;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export function BarcodeScanActionModal({
  open,
  onClose,
  initialIdentifier,
  autoStartCamera = false,
  adminFetch,
  onInventoryUpdated,
  onEditProduct,
  onStartQuickSale,
  onPrintSingleLabel,
  showToast,
}: BarcodeScanActionModalProps) {
  const [scanInput, setScanInput] = useState('');
  const [scannedFormat, setScannedFormat] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);
  const [matchedProduct, setMatchedProduct] = useState<Product | null>(null);
  const [matchedItem, setMatchedItem] = useState<InventoryItem | null>(null);

  const [showProductDetails, setShowProductDetails] = useState(false);
  const [actionMode, setActionMode] = useState<'sale' | 'stock_in' | 'set_quantity'>('set_quantity');
  const [qtyInput, setQtyInput] = useState('1');
  const [paymentMode, setPaymentMode] = useState<OfflinePaymentMode>('cash');
  const [noteInput, setNoteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const performLookup = async (rawCode: string, quietNotFound = false) => {
    const clean = rawCode.trim();
    if (!clean) return;
    setLookingUp(true);
    setLookupError(null);
    setNotFoundCode(null);
    setLastFeedback(null);
    try {
      const res = await adminFetch(`/api/admin/barcodes/lookup/${encodeURIComponent(clean)}`);
      const out = (await res.json()) as {
        ok?: boolean;
        product?: Product;
        item?: InventoryItem;
        error?: string;
      };
      if (!res.ok || !out.product || !out.item) {
        const msg = out.error || `No product found for barcode or SKU "${clean}".`;
        setLookupError(msg);
        setNotFoundCode(clean);
        setMatchedProduct(null);
        setMatchedItem(null);
        if (!quietNotFound) showToast(`Product Not Found: ${clean}`, 'error');
        return;
      }
      setMatchedProduct(out.product);
      setMatchedItem(out.item);
      setShowProductDetails(false);
      setActionMode('set_quantity');
      setQtyInput(String(out.item.totalQuantity));
      setNoteInput('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Barcode lookup failed.';
      setLookupError(msg);
      showToast(msg, 'error');
    } finally {
      setLookingUp(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setCameraOpen(false);
      return;
    }
    setLookupError(null);
    setNotFoundCode(null);
    setLastFeedback(null);
    setScannedFormat(null);

    if (initialIdentifier) {
      setCameraOpen(false);
      setScanInput(initialIdentifier);
      void performLookup(initialIdentifier, true);
    } else {
      const isTouchOrMobile =
        typeof window !== 'undefined' &&
        (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768);
      if (autoStartCamera || isTouchOrMobile) {
        setCameraOpen(true);
      } else {
        setCameraOpen(false);
        setTimeout(() => {
          scanInputRef.current?.focus();
        }, 60);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialIdentifier, autoStartCamera]);

  if (!open) return null;

  const parsedQty = Math.floor(Number(qtyInput));
  const validQty = Number.isFinite(parsedQty) ? parsedQty : 0;
  const available = matchedItem?.availableQuantity ?? 0;
  const reserved = matchedItem?.reservedQuantity ?? 0;
  const exceedsStock = actionMode === 'sale' && (available <= 0 || validQty > available);

  const handleCameraDetected = (scannedCode: string, formatName?: string) => {
    const clean = scannedCode.trim();
    setCameraOpen(false);
    setScanInput(clean);
    setScannedFormat(formatName || null);
    void performLookup(clean);
  };

  const handleCloseModal = () => {
    setCameraOpen(false);
    onClose();
  };

  const handleStockAdjustmentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedProduct || !matchedItem) return;
    if (actionMode === 'stock_in' && validQty <= 0) {
      showToast('Enter a positive stock quantity to add.', 'error');
      return;
    }
    if (actionMode === 'set_quantity' && (!Number.isFinite(parsedQty) || validQty < 0)) {
      showToast('Enter a valid non-negative stock quantity.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const code = matchedProduct.barcode || matchedProduct.sku || matchedProduct.id;
      const op = actionMode === 'set_quantity' ? 'set_quantity' : 'stock_in';
      const res = await adminFetch('/api/admin/inventory/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: matchedProduct.id,
          identifier: code,
          barcode: matchedProduct.barcode,
          operation: op,
          quantity: validQty,
          reason:
            noteInput.trim() ||
            (op === 'set_quantity'
              ? `Camera/Barcode stock count update (${code})`
              : `Barcode stock-in (${code})`),
        }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        item?: InventoryItem;
        error?: string;
      };
      if (!res.ok || !out.item) {
        throw new Error(out.error || 'Failed to update stock.');
      }
      setMatchedItem(out.item);
      setQtyInput(op === 'set_quantity' ? String(out.item.totalQuantity) : '1');
      setNoteInput('');
      const msg =
        op === 'set_quantity'
          ? `Updated stock for ${out.item.productName}: ${out.item.availableQuantity} available (${out.item.totalQuantity} physical).`
          : `Added +${validQty} units to ${out.item.productName}. Available stock is now ${out.item.availableQuantity}.`;
      setLastFeedback(msg);
      showToast(msg, 'success');
      await onInventoryUpdated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Stock update failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOfflineSaleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedProduct || !matchedItem) return;
    if (validQty <= 0) {
      showToast('Enter a positive quantity sold.', 'error');
      return;
    }
    if (validQty > matchedItem.availableQuantity) {
      showToast(
        `Cannot sell ${validQty} units — only ${matchedItem.availableQuantity} available in stock.`,
        'error'
      );
      return;
    }
    setSubmitting(true);
    try {
      const code = matchedProduct.barcode || matchedProduct.sku || matchedProduct.id;
      const res = await adminFetch('/api/admin/offline-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: code,
          barcode: matchedProduct.barcode,
          transactionType: 'sale',
          quantity: validQty,
          paymentMode,
          customerNote: noteInput.trim(),
          reason: `Barcode counter sale (${paymentMode.toUpperCase()})`,
        }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        item?: InventoryItem;
        saleRecord?: { receiptNumber: string };
        error?: string;
      };
      if (!res.ok || !out.item) {
        throw new Error(out.error || 'Failed to record offline sale.');
      }
      setMatchedItem(out.item);
      setQtyInput('1');
      setNoteInput('');
      const msg = `Sale ${out.saleRecord?.receiptNumber || ''} recorded (-${validQty} units). Remaining stock: ${out.item.availableQuantity}.`;
      setLastFeedback(msg);
      showToast(msg, 'success');
      await onInventoryUpdated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Offline sale failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-slate-900/70 dark:bg-slate-950/85 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[94vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-[#0F2547] dark:bg-slate-950 text-white rounded-t-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/20 text-cyan-300 flex items-center justify-center shrink-0">
              <Barcode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold truncate">
                Barcode Scanner &amp; Instant Stock Terminal
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                Use phone rear camera, USB barcode scanner, or manual SKU / barcode lookup.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="Close scanner"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
          {/* Scan / Lookup Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setScannedFormat(null);
              void performLookup(scanInput);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={scanInputRef}
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder="Scan barcode (USB / camera) or type SKU + Enter..."
                className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={lookingUp || !scanInput.trim()}
                className="flex-1 sm:flex-none px-4 py-2.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 cursor-pointer"
              >
                {lookingUp ? 'Finding...' : 'Find Product'}
              </button>
              <button
                type="button"
                onClick={() => setCameraOpen((v) => !v)}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border cursor-pointer ${
                  cameraOpen
                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300'
                    : 'bg-cyan-600 hover:bg-cyan-500 border-cyan-600 text-white'
                }`}
              >
                <Camera className="w-4 h-4" />
                {cameraOpen ? 'Stop Camera' : 'Camera Scan'}
              </button>
            </div>
          </form>

          {/* Live Rear-Camera Scanner (Android + iPhone + Desktop) */}
          <CameraBarcodeScanner
            active={cameraOpen && open}
            onDetected={handleCameraDetected}
            onClose={() => setCameraOpen(false)}
          />

          {/* Clear Product Not Found Message */}
          {(lookupError || notFoundCode) && (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2.5 text-xs text-rose-900 dark:text-rose-200">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                <div className="space-y-1 flex-1">
                  <div className="font-bold text-sm text-rose-800 dark:text-rose-200">
                    Product Not Found
                  </div>
                  <p>
                    {lookupError || `No product found matching "${notFoundCode}".`}
                    {scannedFormat ? ` (${scannedFormat} scanned)` : ''}
                  </p>
                  <p className="text-[11px] text-rose-700 dark:text-rose-300">
                    No duplicate or placeholder product was created. Verify the label or add the product manually if it is a new catalogue item.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pl-7">
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F2547] dark:bg-cyan-600 text-white font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Scan Again
                </button>
              </div>
            </div>
          )}

          {lastFeedback && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span className="font-medium">{lastFeedback}</span>
            </div>
          )}

          {matchedProduct && matchedItem ? (
            <div className="space-y-4">
              {/* Scanned Product Details Card */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row gap-4 justify-between">
                <div className="flex gap-3.5 min-w-0">
                  <div className="w-20 h-20 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white shrink-0">
                    <ProductImage
                      src={matchedProduct.images?.[0]}
                      alt={matchedProduct.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#0891B2] dark:text-cyan-400">
                      <span>{matchedProduct.brand} · {matchedProduct.categoryName}</span>
                      {scannedFormat && (
                        <span className="px-1.5 py-0.5 rounded bg-cyan-100 dark:bg-cyan-950 text-cyan-800 dark:text-cyan-300 font-mono normal-case">
                          {scannedFormat}
                        </span>
                      )}
                    </div>
                    <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100 leading-snug">
                      {matchedProduct.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                        SKU: {matchedProduct.sku}
                      </span>
                      <span className="font-mono font-bold text-sm text-[#0F2547] dark:text-slate-100">
                        {formatInr(matchedProduct.priceInr)}
                      </span>
                      {matchedProduct.packagingSize && (
                        <span className="text-slate-500 dark:text-slate-400">
                          {matchedProduct.packagingSize}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col items-start sm:items-end justify-between gap-2.5 shrink-0">
                  <Code128Barcode value={matchedProduct.barcode || ''} height={34} />
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowProductDetails((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {showProductDetails ? 'Hide Details' : 'Product Details'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditProduct(matchedProduct)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-cyan-600 dark:border-cyan-500 rounded-lg text-[#0891B2] dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/40 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit Product
                    </button>
                    <button
                      type="button"
                      onClick={() => onPrintSingleLabel(matchedProduct)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Label
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Product Details Drawer */}
              {showProductDetails && (
                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs space-y-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Barcode</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {matchedProduct.barcode || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">HSN Code</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {matchedProduct.hsnCode || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">GST Rate</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {matchedProduct.gstRate ?? 18}%
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Safety Class</span>
                      <span className="uppercase font-semibold text-slate-900 dark:text-slate-100">
                        {matchedProduct.safetyClass}
                      </span>
                    </div>
                  </div>
                  {matchedProduct.description && (
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-2">
                      {matchedProduct.description}
                    </p>
                  )}
                </div>
              )}

              {/* Live Inventory Strip + Start Full Quick Offline Sale CTA */}
              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Available Stock</div>
                  <div
                    className={`text-xl font-bold font-mono mt-0.5 ${
                      matchedItem.availableQuantity <= 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : matchedItem.availableQuantity <= matchedItem.minThreshold
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {matchedItem.availableQuantity}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Physical</div>
                  <div className="text-xl font-bold font-mono mt-0.5 text-[#0F2547] dark:text-slate-100">
                    {matchedItem.totalQuantity}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Online Reserved</div>
                  <div className="text-xl font-bold font-mono mt-0.5 text-slate-700 dark:text-slate-300">
                    {matchedItem.reservedQuantity}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                <div className="text-xs text-emerald-900 dark:text-emerald-200">
                  Need full customer billing, discount, GST breakdown, or A4 Tax Invoice PDF?
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCameraOpen(false);
                    onStartQuickSale(matchedProduct);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Start Quick Offline Sale
                </button>
              </div>

              {/* Action Mode Toggle: Update Stock Qty vs Add Stock (+) vs Fast Counter Sale (-) */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="grid grid-cols-3 bg-slate-100 dark:bg-slate-800/80 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActionMode('set_quantity');
                      setQtyInput(String(matchedItem.totalQuantity));
                    }}
                    className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      actionMode === 'set_quantity'
                        ? 'bg-[#0F2547] dark:bg-cyan-600 text-white shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                    }`}
                  >
                    <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Set Stock Qty</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionMode('stock_in');
                      setQtyInput('10');
                    }}
                    className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      actionMode === 'stock_in'
                        ? 'bg-cyan-700 text-white shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                    }`}
                  >
                    <PackagePlus className="w-3.5 h-3.5 shrink-0" />
                    <span>Add Stock (+)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionMode('sale');
                      setQtyInput('1');
                    }}
                    className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      actionMode === 'sale'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                    }`}
                  >
                    <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                    <span>Fast Sale (-)</span>
                  </button>
                </div>

                <form
                  onSubmit={
                    actionMode === 'sale' ? handleOfflineSaleSubmit : handleStockAdjustmentSubmit
                  }
                  className="p-4 space-y-3 bg-white dark:bg-slate-900"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        {actionMode === 'sale'
                          ? 'Quantity Sold'
                          : actionMode === 'set_quantity'
                          ? 'New Physical Stock Total'
                          : 'Incoming Quantity (+)'}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setQtyInput(
                              String(
                                Math.max(actionMode === 'set_quantity' ? 0 : 1, validQty - 1)
                              )
                            )
                          }
                          className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={actionMode === 'set_quantity' ? 0 : 1}
                          max={actionMode === 'sale' ? Math.max(1, available) : 100000}
                          value={qtyInput}
                          onChange={(e) => setQtyInput(e.target.value)}
                          className="w-full px-3 py-2 text-center font-mono font-bold text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setQtyInput(String(validQty + 1))}
                          className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {actionMode === 'sale' ? (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Payment Mode
                        </label>
                        <select
                          value={paymentMode}
                          onChange={(e) => setPaymentMode(e.target.value as OfflinePaymentMode)}
                          className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        >
                          <option value="cash">Cash</option>
                          <option value="upi">UPI</option>
                          <option value="card">Card</option>
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Projected Available
                        </label>
                        <div className="px-3 py-2 text-xs font-mono font-bold rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          {actionMode === 'set_quantity'
                            ? `${available} → ${Math.max(0, validQty - reserved)} units`
                            : `${available} → ${available + Math.max(0, validQty)} units`}
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        {actionMode === 'sale' ? 'Buyer / Note (Optional)' : 'Update Reason / Batch'}
                      </label>
                      <input
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder={
                          actionMode === 'sale' ? 'Walk-in lab / college' : 'Shelf count / restock'
                        }
                        className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {exceedsStock && (
                    <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        {available <= 0
                          ? 'This product is out of stock (0 available). Add stock before recording a sale.'
                          : `Quantity (${validQty}) exceeds available stock (${available}).`}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {actionMode === 'sale' && validQty > 0 && (
                        <>
                          Total:{' '}
                          <span className="font-mono font-bold text-[#0F2547] dark:text-slate-100">
                            {formatInr(matchedProduct.priceInr * validQty)}
                          </span>
                          {' · '}Remaining:{' '}
                          <span className="font-mono font-bold">
                            {Math.max(0, available - validQty)}
                          </span>
                        </>
                      )}
                      {actionMode === 'set_quantity' && reserved > 0 && (
                        <span>Includes {reserved} online reserved unit(s)</span>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={
                        submitting ||
                        (actionMode === 'sale' ? validQty <= 0 || exceedsStock : actionMode === 'stock_in' ? validQty <= 0 : validQty < 0)
                      }
                      className={`inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-xl text-white cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-700 ${
                        actionMode === 'sale'
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-[#0F2547] dark:bg-cyan-600 hover:bg-[#163361] dark:hover:bg-cyan-500'
                      }`}
                    >
                      {actionMode === 'sale' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {submitting ? 'Recording Sale...' : 'Confirm Sale & Deduct Stock'}
                        </>
                      ) : actionMode === 'set_quantity' ? (
                        <>
                          <PackageCheck className="w-3.5 h-3.5" />
                          {submitting ? 'Updating Stock...' : 'Save Stock Quantity'}
                        </>
                      ) : (
                        <>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          {submitting ? 'Adding Stock...' : 'Confirm & Add Stock'}
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          ) : (
            !lookupError &&
            !cameraOpen && (
              <div className="p-6 sm:p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-3">
                <Barcode className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-sm font-semibold text-[#0F2547] dark:text-slate-100">
                  Ready to Scan Barcode
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Tap Camera Scan to use your phone&apos;s rear camera (EAN-13, EAN-8, UPC-A/E, Code 128), scan with a USB barcode scanner, or enter a SKU above.
                </p>
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  Open Camera Scanner
                </button>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
