import {
  AlertTriangle,
  ArrowUpRight,
  Barcode,
  Camera,
  CheckCircle2,
  Download,
  Minus,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import { ProductImage } from '../ProductImage';
import { Code128Barcode } from './Code128Barcode';
import type {
  InventoryItem,
  OfflinePaymentMode,
  Product,
} from '../../types/store';

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

interface BarcodeScanActionModalProps {
  open: boolean;
  onClose: () => void;
  initialIdentifier?: string;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onInventoryUpdated: () => Promise<void>;
  onEditProduct: (product: Product) => void;
  onPrintSingleLabel: (product: Product) => Promise<void>;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export function BarcodeScanActionModal({
  open,
  onClose,
  initialIdentifier,
  adminFetch,
  onInventoryUpdated,
  onEditProduct,
  onPrintSingleLabel,
  showToast,
}: BarcodeScanActionModalProps) {
  const [scanInput, setScanInput] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [matchedProduct, setMatchedProduct] = useState<Product | null>(null);
  const [matchedItem, setMatchedItem] = useState<InventoryItem | null>(null);

  const [actionMode, setActionMode] = useState<'sale' | 'stock_in'>('sale');
  const [qtyInput, setQtyInput] = useState('1');
  const [paymentMode, setPaymentMode] = useState<OfflinePaymentMode>('cash');
  const [noteInput, setNoteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const performLookup = async (rawCode: string, quietNotFound = false) => {
    const clean = rawCode.trim();
    if (!clean) return;
    setLookingUp(true);
    setLookupError(null);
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
        const msg = out.error || `No product found for code "${clean}".`;
        setLookupError(msg);
        setMatchedProduct(null);
        setMatchedItem(null);
        if (!quietNotFound) showToast(msg, 'error');
        return;
      }
      setMatchedProduct(out.product);
      setMatchedItem(out.item);
      setQtyInput('1');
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
    setLastFeedback(null);
    if (initialIdentifier) {
      setScanInput(initialIdentifier);
      void performLookup(initialIdentifier, true);
    } else {
      setTimeout(() => {
        scanInputRef.current?.focus();
      }, 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialIdentifier]);

  useEffect(() => {
    if (!cameraOpen || !open) return;
    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const startCamera = async () => {
      const DetectorCtor = (window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
      }).BarcodeDetector;

      if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
        showToast(
          'Camera barcode detection is not supported in this browser. Use a USB barcode scanner or type the code above.',
          'info'
        );
        setCameraOpen(false);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();

        const detector = new DetectorCtor({
          formats: ['code_128', 'ean_13', 'ean_8', 'code_39', 'upc_a', 'upc_e', 'qr_code'],
        });

        const tick = async () => {
          if (!active || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const found = await detector.detect(videoRef.current);
              const hit = found.find((c) => c.rawValue && c.rawValue.trim().length > 0);
              if (hit?.rawValue) {
                const scanned = hit.rawValue.trim();
                setScanInput(scanned);
                setCameraOpen(false);
                await performLookup(scanned);
                return;
              }
            }
          } catch {
            // ignore per-frame detection errors
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        if (active) {
          showToast(
            'Unable to start camera. Check camera permissions or use a USB barcode scanner.',
            'error'
          );
          setCameraOpen(false);
        }
      }
    };

    startCamera();
    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraOpen, open]);

  if (!open) return null;

  const parsedQty = Math.floor(Number(qtyInput) || 0);
  const available = matchedItem?.availableQuantity ?? 0;
  const exceedsStock = actionMode === 'sale' && (available <= 0 || parsedQty > available);

  const handleStockInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedProduct || !matchedItem) return;
    if (parsedQty <= 0) {
      showToast('Enter a positive stock quantity to add.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const code = matchedProduct.barcode || matchedProduct.sku || matchedProduct.id;
      const res = await adminFetch('/api/admin/inventory/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: code,
          barcode: matchedProduct.barcode,
          operation: 'stock_in',
          quantity: parsedQty,
          reason: noteInput.trim() || `Barcode stock-in (${code})`,
        }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        item?: InventoryItem;
        error?: string;
      };
      if (!res.ok || !out.item) {
        throw new Error(out.error || 'Failed to add stock.');
      }
      setMatchedItem(out.item);
      setQtyInput('1');
      setNoteInput('');
      const msg = `Added +${parsedQty} units to ${out.item.productName}. Available stock is now ${out.item.availableQuantity}.`;
      setLastFeedback(msg);
      showToast(msg, 'success');
      await onInventoryUpdated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Stock addition failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOfflineSaleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedProduct || !matchedItem) return;
    if (parsedQty <= 0) {
      showToast('Enter a positive quantity sold.', 'error');
      return;
    }
    if (parsedQty > matchedItem.availableQuantity) {
      showToast(
        `Cannot sell ${parsedQty} units — only ${matchedItem.availableQuantity} available in stock.`,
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
          quantity: parsedQty,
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
      const msg = `Sale ${out.saleRecord?.receiptNumber || ''} recorded (-${parsedQty} units). Remaining stock: ${out.item.availableQuantity}.`;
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
    <div className="no-print fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/85 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 bg-[#0F2547] dark:bg-slate-950 text-white rounded-t-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/20 text-cyan-300 flex items-center justify-center">
              <Barcode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold">
                Barcode Scanner &amp; Instant Stock Terminal
              </h2>
              <p className="text-[11px] text-slate-300">
                Scan with USB barcode scanner or camera to view details, add stock, record offline sale, or edit.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Scan / Lookup Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void performLookup(scanInput);
            }}
            className="flex flex-wrap gap-2"
          >
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={scanInputRef}
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder="Scan barcode (USB scanner) or enter Barcode / SKU + Enter..."
                className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <button
              type="submit"
              disabled={lookingUp || !scanInput.trim()}
              className="px-4 py-2.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 cursor-pointer"
            >
              {lookingUp ? 'Finding...' : 'Find Product'}
            </button>
            <button
              type="button"
              onClick={() => setCameraOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-xl border cursor-pointer ${
                cameraOpen
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 text-rose-700 dark:text-rose-300'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Camera className="w-4 h-4" />
              {cameraOpen ? 'Stop Camera' : 'Camera Scan'}
            </button>
          </form>

          {cameraOpen && (
            <div className="rounded-xl overflow-hidden border border-cyan-300 dark:border-cyan-700 bg-slate-950 relative">
              <video
                ref={videoRef}
                muted
                playsInline
                className="w-full max-h-56 object-cover"
              />
              <div className="px-3 py-2 bg-slate-900 text-[11px] text-cyan-300 flex items-center justify-between">
                <span>Point device camera at the Code 128 barcode sticker...</span>
                <button
                  type="button"
                  onClick={() => setCameraOpen(false)}
                  className="text-white hover:underline cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          )}

          {lookupError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{lookupError}</span>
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
                  <div className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white shrink-0">
                    <ProductImage
                      src={matchedProduct.images?.[0]}
                      alt={matchedProduct.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#0891B2] dark:text-cyan-400">
                      {matchedProduct.brand} · {matchedProduct.categoryName}
                    </div>
                    <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100 leading-snug">
                      {matchedProduct.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                        SKU: {matchedProduct.sku}
                      </span>
                      <span className="font-mono font-bold text-[#0F2547] dark:text-slate-100">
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

                <div className="flex flex-col items-start sm:items-end justify-between gap-2 shrink-0">
                  <Code128Barcode value={matchedProduct.barcode || ''} height={34} />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onPrintSingleLabel(matchedProduct)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print Label
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onEditProduct(matchedProduct);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-cyan-600 dark:border-cyan-500 rounded-lg text-[#0891B2] dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/40 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit Product
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Inventory Strip */}
              <div className="grid grid-cols-3 gap-3 text-center">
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

              {/* Action Mode Toggle: Offline Sale vs Add Stock */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="grid grid-cols-2 bg-slate-100 dark:bg-slate-800/80 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActionMode('sale');
                      setQtyInput('1');
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      actionMode === 'sale'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                    }`}
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    Record Offline Sale (-)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionMode('stock_in');
                      setQtyInput('10');
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      actionMode === 'stock_in'
                        ? 'bg-[#0F2547] dark:bg-cyan-600 text-white shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                    }`}
                  >
                    <PackagePlus className="w-3.5 h-3.5" />
                    Add Incoming Stock (+)
                  </button>
                </div>

                <form
                  onSubmit={actionMode === 'sale' ? handleOfflineSaleSubmit : handleStockInSubmit}
                  className="p-4 space-y-3 bg-white dark:bg-slate-900"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        {actionMode === 'sale' ? 'Quantity Sold' : 'Incoming Quantity (+)'}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setQtyInput(String(Math.max(1, parsedQty - 1)))}
                          className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={actionMode === 'sale' ? Math.max(1, available) : 100000}
                          value={qtyInput}
                          onChange={(e) => setQtyInput(e.target.value)}
                          className="w-full px-3 py-2 text-center font-mono font-bold text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setQtyInput(String(parsedQty + 1))}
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
                          {available} → {available + Math.max(0, parsedQty)} units
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        {actionMode === 'sale' ? 'Buyer / Note (Optional)' : 'Supplier / Batch Note'}
                      </label>
                      <input
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder={actionMode === 'sale' ? 'Walk-in lab / college' : 'Restock invoice / batch'}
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
                          : `Quantity (${parsedQty}) exceeds available stock (${available}).`}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {actionMode === 'sale' && parsedQty > 0 && (
                        <>
                          Total:{' '}
                          <span className="font-mono font-bold text-[#0F2547] dark:text-slate-100">
                            {formatInr(matchedProduct.priceInr * parsedQty)}
                          </span>
                          {' · '}Remaining after sale:{' '}
                          <span className="font-mono font-bold">
                            {Math.max(0, available - parsedQty)}
                          </span>
                        </>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={submitting || parsedQty <= 0 || exceedsStock}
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
            !lookupError && (
              <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
                <Barcode className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-sm font-semibold text-[#0F2547] dark:text-slate-100">
                  Ready to Scan Barcode
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Scan a product sticker with a USB barcode scanner, click Camera Scan on supported devices, or type a Code 128 barcode / SKU above.
                </p>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
