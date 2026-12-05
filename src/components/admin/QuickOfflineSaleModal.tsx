import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  History,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import type {
  InventoryItem,
  OfflinePaymentMode,
  OfflineSaleRecord,
  OfflineSaleTransactionType,
} from '../../types/store';

interface QuickOfflineSaleModalProps {
  open: boolean;
  onClose: () => void;
  inventory: InventoryItem[];
  offlineSales: OfflineSaleRecord[];
  initialMode?: 'sale' | 'return_fix' | 'history';
  initialProductId?: string;
  adminEmail: string;
  adminUsername?: string;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onSaleRecorded: () => Promise<void>;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export function QuickOfflineSaleModal({
  open,
  onClose,
  inventory,
  offlineSales,
  initialMode = 'sale',
  initialProductId,
  adminEmail,
  adminUsername,
  adminFetch,
  onSaleRecorded,
  showToast,
}: QuickOfflineSaleModalProps) {
  const [modalTab, setModalTab] = useState<'sale' | 'return_fix' | 'history'>(initialMode);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<string>(initialProductId || '');
  const [qtyInput, setQtyInput] = useState<string>('1');
  const [paymentMode, setPaymentMode] = useState<OfflinePaymentMode>('cash');
  const [customerNote, setCustomerNote] = useState('');

  // Return / Correction controls
  const [adjustKind, setAdjustKind] = useState<'return' | 'correction'>('return');
  const [correctionDirection, setCorrectionDirection] = useState<'add' | 'deduct'>('add');
  const [reason, setReason] = useState('');
  const [relatedSaleId, setRelatedSaleId] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [lastCompleted, setLastCompleted] = useState<OfflineSaleRecord | null>(null);
  const [historyFilter, setHistoryFilter] = useState('');

  // Optional camera barcode scanner state
  const [cameraOpen, setCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const qtyInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setCameraOpen(false);
      return;
    }
    setModalTab(initialMode);
    if (initialProductId) {
      setSelectedProductId(initialProductId);
    }
    setLastCompleted(null);
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [open, initialMode, initialProductId]);

  useEffect(() => {
    if (!cameraOpen || !open) return;
    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const startScanner = async () => {
      if (!window.BarcodeDetector || !navigator.mediaDevices?.getUserMedia) {
        showToast(
          'Camera barcode scanning is not supported on this browser. Type or use a USB barcode scanner in the search box.',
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

        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
        });

        const tick = async () => {
          if (!active || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const codes = await detector.detect(videoRef.current);
              const hit = codes.find((c) => c.rawValue && c.rawValue.trim().length > 0);
              if (hit?.rawValue) {
                const scanned = hit.rawValue.trim();
                setSearchQuery(scanned);
                const exact = inventory.find(
                  (item) =>
                    (item.barcode && item.barcode.toLowerCase() === scanned.toLowerCase()) ||
                    item.sku.toLowerCase() === scanned.toLowerCase()
                );
                if (exact) {
                  setSelectedProductId(exact.productId);
                  setQtyInput('1');
                  showToast(`Scanned: ${exact.productName} (${exact.sku})`, 'success');
                } else {
                  showToast(`Scanned "${scanned}". Select matching product below.`, 'info');
                }
                setCameraOpen(false);
                return;
              }
            }
          } catch {
            // ignore frame detection error
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        if (active) {
          showToast('Unable to access camera. Please allow camera permission or use search/USB scanner.', 'error');
          setCameraOpen(false);
        }
      }
    };

    startScanner();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [cameraOpen, open, inventory, showToast]);

  const matchingProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? inventory.filter(
          (item) =>
            item.productName.toLowerCase().includes(q) ||
            item.sku.toLowerCase().includes(q) ||
            (item.barcode || '').toLowerCase().includes(q) ||
            item.brand.toLowerCase().includes(q)
        )
      : inventory;
    return list.slice(0, 20);
  }, [inventory, searchQuery]);

  const selectedItem = useMemo(
    () => inventory.find((i) => i.productId === selectedProductId) || null,
    [inventory, selectedProductId]
  );

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return offlineSales;
    return offlineSales.filter(
      (s) =>
        s.receiptNumber.toLowerCase().includes(q) ||
        s.productName.toLowerCase().includes(q) ||
        s.sku.toLowerCase().includes(q) ||
        (s.barcode || '').toLowerCase().includes(q) ||
        s.adminEmail.toLowerCase().includes(q) ||
        (s.adminUsername || '').toLowerCase().includes(q) ||
        s.reason.toLowerCase().includes(q)
    );
  }, [offlineSales, historyFilter]);

  if (!open) return null;

  const parsedQty = Math.floor(Number(qtyInput) || 0);
  const isSaleMode = modalTab === 'sale';
  const effectiveTxType: OfflineSaleTransactionType = isSaleMode ? 'sale' : adjustKind;
  const isDeductAction =
    effectiveTxType === 'sale' ||
    (effectiveTxType === 'correction' && correctionDirection === 'deduct');

  const maxAllowedQty =
    isDeductAction && selectedItem ? selectedItem.availableQuantity : 100000;

  const exceedsAvailable =
    Boolean(selectedItem) &&
    isDeductAction &&
    (selectedItem!.availableQuantity <= 0 || parsedQty > selectedItem!.availableQuantity);

  const projectedAvailable = selectedItem
    ? isDeductAction
      ? Math.max(0, selectedItem.availableQuantity - Math.max(0, parsedQty))
      : selectedItem.availableQuantity + Math.max(0, parsedQty)
    : 0;

  const handleSelectItem = (item: InventoryItem) => {
    setSelectedProductId(item.productId);
    setQtyInput(item.availableQuantity > 0 || !isSaleMode ? '1' : '0');
    setLastCompleted(null);
    setTimeout(() => {
      qtyInputRef.current?.select();
    }, 30);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const raw = searchQuery.trim().toLowerCase();
    if (!raw) return;
    e.preventDefault();

    const exact = inventory.find(
      (item) =>
        (item.barcode && item.barcode.toLowerCase() === raw) ||
        item.sku.toLowerCase() === raw
    );
    const target = exact || (matchingProducts.length === 1 ? matchingProducts[0] : null);
    if (!target) return;

    if (selectedProductId === target.productId && isSaleMode) {
      const next = Math.min(target.availableQuantity, Math.max(1, parsedQty) + 1);
      setQtyInput(String(next));
      setSearchQuery('');
      return;
    }

    handleSelectItem(target);
    if (exact) {
      setSearchQuery('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) {
      showToast('Select a product first.', 'error');
      return;
    }
    if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
      showToast('Enter a valid quantity of at least 1.', 'error');
      return;
    }
    if (isDeductAction && parsedQty > selectedItem.availableQuantity) {
      showToast(
        `Cannot deduct ${parsedQty}. Only ${selectedItem.availableQuantity} unit(s) available in stock.`,
        'error'
      );
      return;
    }
    if (!isSaleMode && !reason.trim()) {
      showToast('Please enter a short reason for the return or stock correction.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await adminFetch('/api/admin/offline-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedItem.productId,
          transactionType: effectiveTxType,
          quantity: parsedQty,
          correctionDirection:
            effectiveTxType === 'correction' ? correctionDirection : undefined,
          paymentMode: effectiveTxType === 'correction' ? 'adjustment' : paymentMode,
          reason: reason.trim() || undefined,
          customerNote: customerNote.trim() || undefined,
          relatedSaleId: relatedSaleId.trim() || undefined,
        }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        saleRecord?: OfflineSaleRecord;
        error?: string;
      };
      if (!res.ok || !out.saleRecord) {
        throw new Error(out.error || 'Could not record transaction.');
      }

      setLastCompleted(out.saleRecord);
      setQtyInput('1');
      setCustomerNote('');
      setReason('');
      setRelatedSaleId('');
      setSearchQuery('');
      await onSaleRecorded();

      showToast(
        effectiveTxType === 'sale'
          ? `Sold ${out.saleRecord.quantity} × ${out.saleRecord.productName}. Remaining stock: ${out.saleRecord.newAvailable}.`
          : effectiveTxType === 'return'
          ? `Return recorded (+${out.saleRecord.quantity}). Updated stock: ${out.saleRecord.newAvailable}.`
          : `Stock correction applied. Updated stock: ${out.saleRecord.newAvailable}.`,
        'success'
      );

      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Transaction failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const prefillReturnOrFixFromSale = (sale: OfflineSaleRecord, kind: 'return' | 'correction') => {
    setModalTab('return_fix');
    setAdjustKind(kind);
    setCorrectionDirection('add');
    setSelectedProductId(sale.productId);
    setQtyInput(String(sale.quantity));
    setRelatedSaleId(sale.id);
    setReason(
      kind === 'return'
        ? `Customer return for ${sale.receiptNumber}`
        : `Correction for ${sale.receiptNumber}`
    );
    setLastCompleted(null);
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/80 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-xs">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 bg-[#0F2547] dark:bg-slate-950 text-white border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500 text-white flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold leading-tight">
                Quick Offline Sale &amp; Counter Stock
              </h2>
              <p className="text-[11px] text-slate-300">
                Shared live inventory · Operator:{' '}
                <span className="font-mono text-cyan-300">
                  {adminUsername || adminEmail}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Quick Sale"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 px-5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setModalTab('sale');
              setLastCompleted(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold transition-colors cursor-pointer ${
              modalTab === 'sale'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Quick Sale
          </button>
          <button
            type="button"
            onClick={() => {
              setModalTab('return_fix');
              setLastCompleted(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold transition-colors cursor-pointer ${
              modalTab === 'return_fix'
                ? 'bg-[#0F2547] dark:bg-cyan-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Return / Fix Mistake
          </button>
          <button
            type="button"
            onClick={() => setModalTab('history')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold transition-colors cursor-pointer ${
              modalTab === 'history'
                ? 'bg-[#0F2547] dark:bg-cyan-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Audit History ({offlineSales.length})
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {modalTab !== 'history' ? (
            <>
              {lastCompleted && (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-2 text-emerald-950 dark:text-emerald-200">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">
                        {lastCompleted.transactionType === 'sale'
                          ? 'Offline Sale Confirmed'
                          : lastCompleted.transactionType === 'return'
                          ? 'Customer Return Recorded'
                          : 'Stock Correction Saved'}{' '}
                        · <span className="font-mono">{lastCompleted.receiptNumber}</span>
                      </div>
                      <div className="text-[11px] opacity-90">
                        {lastCompleted.productName} ({lastCompleted.sku}) · Qty: {lastCompleted.quantity} · Stock:{' '}
                        <span className="font-mono font-bold">
                          {lastCompleted.previousAvailable} &rarr; {lastCompleted.newAvailable}
                        </span>{' '}
                        · {new Date(lastCompleted.createdAt).toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalTab('history')}
                    className="text-[11px] font-semibold underline cursor-pointer"
                  >
                    View Audit Log
                  </button>
                </div>
              )}

              {/* Search / Barcode Input */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    1. Search Product by Name, SKU, or Scan Barcode
                  </label>
                  <button
                    type="button"
                    onClick={() => setCameraOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#0891B2] dark:text-cyan-400" />
                    {cameraOpen ? 'Stop Camera' : 'Scan Barcode'}
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Type product name, SKU, or scan barcode & press Enter..."
                    className="w-full pl-9 pr-24 py-2.5 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0891B2] dark:focus:border-cyan-400"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {cameraOpen && (
                  <div className="p-3 rounded-xl border border-cyan-300 dark:border-cyan-700 bg-slate-950 text-white space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span>Point camera at product barcode or QR code...</span>
                      <button
                        type="button"
                        onClick={() => setCameraOpen(false)}
                        className="underline cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      className="w-full max-h-44 rounded-lg bg-black object-cover"
                    />
                  </div>
                )}

                {/* Product Match List */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {matchingProducts.length === 0 ? (
                    <div className="p-4 text-center text-slate-500 dark:text-slate-400">
                      No matching products found.
                    </div>
                  ) : (
                    matchingProducts.map((item) => {
                      const active = item.productId === selectedProductId;
                      const outOfStock = item.availableQuantity <= 0;
                      return (
                        <button
                          key={item.productId}
                          type="button"
                          onClick={() => handleSelectItem(item)}
                          className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            active
                              ? 'bg-cyan-50 dark:bg-cyan-950/50'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#0F2547] dark:text-slate-100 truncate">
                              {item.productName}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                              <span>SKU: {item.sku}</span>
                              {item.barcode && (
                                <span className="inline-flex items-center gap-1">
                                  <Barcode className="w-3 h-3" />
                                  {item.barcode}
                                </span>
                              )}
                              <span>· {formatInr(item.priceInr)}</span>
                            </div>
                          </div>

                          <span
                            className={`shrink-0 px-2.5 py-1 rounded-md font-mono font-bold text-[11px] ${
                              outOfStock
                                ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                : item.availableQuantity <= item.minThreshold
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {item.availableQuantity} in stock
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Selected Item & Quantity Form */}
              <form
                onSubmit={handleSubmit}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-4"
              >
                {!selectedItem ? (
                  <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                    Select a product from the list above (or scan its barcode) to enter quantity.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
                      <div>
                        <div className="font-display text-sm font-bold text-[#0F2547] dark:text-slate-100">
                          {selectedItem.productName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          SKU: {selectedItem.sku}
                          {selectedItem.barcode ? ` · Barcode: ${selectedItem.barcode}` : ''}
                          {' · '}Unit Price: {formatInr(selectedItem.priceInr)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Available Stock
                        </div>
                        <div
                          className={`font-mono text-lg font-bold ${
                            selectedItem.availableQuantity <= 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : selectedItem.availableQuantity <= selectedItem.minThreshold
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {selectedItem.availableQuantity} units
                        </div>
                      </div>
                    </div>

                    {!isSaleMode && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Action Type
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setAdjustKind('return')}
                              className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                                adjustKind === 'return'
                                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white border-transparent'
                                  : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              Customer Return (+ Stock)
                            </button>
                            <button
                              type="button"
                              onClick={() => setAdjustKind('correction')}
                              className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                                adjustKind === 'correction'
                                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white border-transparent'
                                  : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              Correct Stock Mistake
                            </button>
                          </div>
                        </div>

                        {adjustKind === 'correction' && (
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Correction Direction
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setCorrectionDirection('add')}
                                className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                                  correctionDirection === 'add'
                                    ? 'bg-emerald-600 text-white border-transparent'
                                    : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                Add Back (+ Stock)
                              </button>
                              <button
                                type="button"
                                onClick={() => setCorrectionDirection('deduct')}
                                className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                                  correctionDirection === 'deduct'
                                    ? 'bg-rose-600 text-white border-transparent'
                                    : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                Deduct (- Stock)
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div>
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          {isSaleMode
                            ? '2. Quantity Sold'
                            : adjustKind === 'return'
                            ? 'Quantity Returned'
                            : 'Correction Quantity'}
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setQtyInput(String(Math.max(1, parsedQty - 1)))}
                            className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <input
                            ref={qtyInputRef}
                            type="number"
                            min={1}
                            max={isDeductAction ? Math.max(1, selectedItem.availableQuantity) : 100000}
                            step={1}
                            required
                            value={qtyInput}
                            onChange={(e) => setQtyInput(e.target.value)}
                            className="w-28 text-center font-mono text-base font-bold py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const next = parsedQty + 1;
                              setQtyInput(
                                String(isDeductAction ? Math.min(maxAllowedQty, next) : next)
                              );
                            }}
                            disabled={isDeductAction && parsedQty >= selectedItem.availableQuantity}
                            className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="mt-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                          Stock after update:{' '}
                          <span className="font-bold text-[#0F2547] dark:text-cyan-300">
                            {selectedItem.availableQuantity} &rarr; {projectedAvailable}
                          </span>
                          {isSaleMode && parsedQty > 0 && (
                            <span className="ml-2">
                              · Total: <strong>{formatInr(selectedItem.priceInr * parsedQty)}</strong>
                            </span>
                          )}
                        </div>
                      </div>

                      {isSaleMode ? (
                        <div className="space-y-2">
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Payment Received (Optional)
                            </label>
                            <div className="flex gap-1.5">
                              {(['cash', 'upi', 'card'] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => setPaymentMode(m)}
                                  className={`px-3 py-1.5 rounded-lg font-semibold uppercase border cursor-pointer ${
                                    paymentMode === m
                                      ? 'bg-[#0F2547] dark:bg-cyan-600 text-white border-transparent'
                                      : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  {m}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <input
                              type="text"
                              value={customerNote}
                              onChange={(e) => setCustomerNote(e.target.value)}
                              placeholder="Customer / bill note (optional)"
                              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Reason / Note <span className="text-rose-600">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                              placeholder={
                                adjustKind === 'return'
                                  ? 'e.g. Customer returned unopened bottle'
                                  : 'e.g. Mistake fix: billed 5 instead of 1'
                              }
                              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                            />
                          </div>
                          {relatedSaleId && (
                            <div className="text-[11px] text-[#0891B2] dark:text-cyan-400 flex items-center justify-between">
                              <span>Linked to offline sale ID: {relatedSaleId}</span>
                              <button
                                type="button"
                                onClick={() => setRelatedSaleId('')}
                                className="underline cursor-pointer"
                              >
                                Unlink
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {exceedsAvailable && (
                      <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex items-center gap-2 font-medium">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>
                          {selectedItem.availableQuantity <= 0
                            ? 'This product is currently out of stock (0 available).'
                            : `Cannot ${isSaleMode ? 'sell' : 'deduct'} ${parsedQty} units — only ${selectedItem.availableQuantity} available in shared inventory.`}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        Close
                      </button>
                      <button
                        type="submit"
                        disabled={submitting || exceedsAvailable || parsedQty <= 0}
                        className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          isSaleMode
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {submitting
                          ? 'Updating Shared Inventory...'
                          : isSaleMode
                          ? `Confirm Quick Sale (-${Math.max(0, parsedQty)})`
                          : adjustKind === 'return'
                          ? `Confirm Return (+${Math.max(0, parsedQty)})`
                          : `Save Stock Correction (${correctionDirection === 'deduct' ? '-' : '+'}${Math.max(0, parsedQty)})`}
                      </button>
                    </div>
                  </>
                )}
              </form>
            </>
          ) : (
            /* AUDIT HISTORY TAB */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  value={historyFilter}
                  onChange={(e) => setHistoryFilter(e.target.value)}
                  placeholder="Filter receipt #, product, SKU, barcode, admin, reason..."
                  className="w-full sm:max-w-sm px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Showing {filteredHistory.length} transaction(s)
                </span>
              </div>

              {filteredHistory.length === 0 ? (
                <div className="p-8 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                  No offline sales, returns, or corrections recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl max-h-[52vh] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3">Date &amp; Time</th>
                        <th className="py-2.5 px-3">Receipt / Type</th>
                        <th className="py-2.5 px-3">Product &amp; SKU</th>
                        <th className="py-2.5 px-3 text-right">Qty / Stock</th>
                        <th className="py-2.5 px-3">Admin</th>
                        <th className="py-2.5 px-3">Reason / Note</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredHistory.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                            {new Date(s.createdAt).toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-mono font-semibold text-[#0F2547] dark:text-slate-100">
                              {s.receiptNumber}
                            </div>
                            <span
                              className={`inline-block mt-0.5 px-1.5 py-0.5 rounded font-semibold uppercase text-[10px] ${
                                s.transactionType === 'sale'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : s.transactionType === 'return'
                                  ? 'bg-cyan-50 dark:bg-cyan-950/60 text-[#0891B2] dark:text-cyan-300'
                                  : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {s.transactionType}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {s.productName}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {s.sku}
                              {s.barcode ? ` · ${s.barcode}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div
                              className={`font-bold ${
                                s.stockDelta < 0
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {s.stockDelta > 0 ? `+${s.stockDelta}` : s.stockDelta} units
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {s.previousAvailable} &rarr; {s.newAvailable}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {s.adminUsername ? `${s.adminUsername} (${s.adminEmail})` : s.adminEmail}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 max-w-[180px]">
                            <div className="truncate">{s.reason || '—'}</div>
                            {s.customerNote && (
                              <div className="text-[11px] text-slate-500 truncate">
                                Note: {s.customerNote}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {s.transactionType === 'sale' && (
                              <div className="inline-flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => prefillReturnOrFixFromSale(s, 'return')}
                                  className="px-2 py-1 text-[11px] font-semibold border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  Return
                                </button>
                                <button
                                  type="button"
                                  onClick={() => prefillReturnOrFixFromSale(s, 'correction')}
                                  className="px-2 py-1 text-[11px] font-semibold border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 rounded hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                                >
                                  Fix
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
