import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingBag,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import { CameraBarcodeScanner } from './CameraBarcodeScanner';
import type {
  InventoryItem,
  OfflinePaymentMode,
  OfflineSaleRecord,
  OfflineSaleTransactionType,
  Product,
} from '../../types/store';
import { normalizeGstRate, roundCurrency } from '../../utils/pricing';

interface QuickOfflineSaleModalProps {
  open: boolean;
  onClose: () => void;
  inventory: InventoryItem[];
  products?: Product[];
  offlineSales: OfflineSaleRecord[];
  initialMode?: 'sale' | 'return_fix' | 'history';
  initialProductId?: string;
  adminEmail: string;
  adminUsername?: string;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onSaleRecorded: () => Promise<void>;
  onOpenInvoice?: (sale: OfflineSaleRecord) => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

function findMatchingInventoryItem(
  inventory: InventoryItem[],
  rawCode: string
): InventoryItem | undefined {
  const trimmed = rawCode.trim().toLowerCase();
  if (!trimmed) return undefined;
  const candidateSet = new Set<string>([trimmed]);
  if (/^\d{12}$/.test(trimmed)) candidateSet.add(`0${trimmed}`);
  if (/^0\d{12}$/.test(trimmed)) candidateSet.add(trimmed.slice(1));

  return inventory.find((item) => {
    const barcode = (item.barcode || '').trim().toLowerCase();
    const sku = item.sku.trim().toLowerCase();
    return (
      (barcode && candidateSet.has(barcode)) ||
      candidateSet.has(sku) ||
      item.productId.toLowerCase() === trimmed
    );
  });
}

function getIstDateKey(isoOrDate: string | Date): string {
  try {
    const dt = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
    if (Number.isNaN(dt.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return '';
  }
}

export function QuickOfflineSaleModal({
  open,
  onClose,
  inventory,
  products = [],
  offlineSales,
  initialMode = 'sale',
  initialProductId,
  adminEmail,
  adminUsername,
  adminFetch,
  onSaleRecorded,
  onOpenInvoice,
  showToast,
}: QuickOfflineSaleModalProps) {
  const [modalTab, setModalTab] = useState<'sale' | 'return_fix' | 'history'>(initialMode);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<string>(initialProductId || '');
  const [qtyInput, setQtyInput] = useState<string>('1');
  const [paymentMode, setPaymentMode] = useState<OfflinePaymentMode>('cash');
  const [customerNote, setCustomerNote] = useState('');

  // Billing, discount, tax & customer fields for Quick Sale
  const [discountInput, setDiscountInput] = useState<string>('0');
  const [applyGst, setApplyGst] = useState(false);
  const [generateInvoice, setGenerateInvoice] = useState(true);
  const [showCustomerFields, setShowCustomerFields] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [customerState, setCustomerState] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');

  // Return / Correction controls
  const [adjustKind, setAdjustKind] = useState<'return' | 'correction'>('return');
  const [correctionDirection, setCorrectionDirection] = useState<'add' | 'deduct'>('add');
  const [reason, setReason] = useState('');
  const [relatedSaleId, setRelatedSaleId] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [lastCompleted, setLastCompleted] = useState<OfflineSaleRecord | null>(null);
  const [historyFilter, setHistoryFilter] = useState('');
  const [todayOnly, setTodayOnly] = useState(false);
  const [busyInvoiceId, setBusyInvoiceId] = useState<string | null>(null);

  // Mobile / desktop camera barcode scanner state
  const [cameraOpen, setCameraOpen] = useState(false);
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

  const handleCameraDetected = (rawScanned: string, format?: string) => {
    const scanned = rawScanned.trim();
    setCameraOpen(false);
    if (!scanned) return;

    setSearchQuery(scanned);
    const exact = findMatchingInventoryItem(inventory, scanned);
    if (exact) {
      setSelectedProductId(exact.productId);
      setQtyInput(exact.availableQuantity > 0 || !isSaleMode ? '1' : '0');
      setLastCompleted(null);
      showToast(
        `Scanned${format ? ` (${format})` : ''}: ${exact.productName} (${exact.sku})`,
        'success'
      );
      setTimeout(() => {
        qtyInputRef.current?.select();
      }, 40);
    } else {
      showToast(
        `Product Not Found for barcode "${scanned}". No duplicate product was created.`,
        'error'
      );
    }
  };

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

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

  const selectedProduct = selectedItem ? productById.get(selectedItem.productId) : undefined;
  const selectedProductGstRate = selectedProduct
    ? normalizeGstRate(selectedProduct.gstRate, 0)
    : 0;

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    const todayKey = getIstDateKey(new Date());
    return offlineSales.filter((s) => {
      if (todayOnly && getIstDateKey(s.createdAt) !== todayKey) return false;
      if (!q) return true;
      return (
        s.receiptNumber.toLowerCase().includes(q) ||
        (s.invoiceNumber || '').toLowerCase().includes(q) ||
        s.productName.toLowerCase().includes(q) ||
        s.sku.toLowerCase().includes(q) ||
        (s.barcode || '').toLowerCase().includes(q) ||
        (s.customerName || '').toLowerCase().includes(q) ||
        (s.customerPhone || '').toLowerCase().includes(q) ||
        s.adminEmail.toLowerCase().includes(q) ||
        (s.adminUsername || '').toLowerCase().includes(q) ||
        s.reason.toLowerCase().includes(q)
      );
    });
  }, [offlineSales, historyFilter, todayOnly]);

  if (!open) return null;

  const parsedQty = Math.floor(Number(qtyInput) || 0);
  const parsedDiscountPct = Math.max(0, Math.min(100, Number(discountInput) || 0));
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

  const salePricingPreview = (() => {
    if (!selectedItem || parsedQty <= 0) {
      return { gross: 0, discountAmt: 0, taxable: 0, gstAmt: 0, finalTotal: 0, roundOff: 0, gstRate: 0 };
    }
    const gross = roundCurrency(selectedItem.priceInr * parsedQty);
    const discountAmt = roundCurrency((gross * parsedDiscountPct) / 100);
    const taxable = roundCurrency(Math.max(0, gross - discountAmt));
    const effectiveGstRate = applyGst ? selectedProductGstRate : 0;
    const gstAmt = effectiveGstRate > 0 ? roundCurrency((taxable * effectiveGstRate) / 100) : 0;
    const rawTotal = roundCurrency(taxable + gstAmt);
    const finalTotal = Math.round(rawTotal);
    const roundOff = roundCurrency(finalTotal - rawTotal);
    return {
      gross,
      discountAmt,
      taxable,
      gstAmt,
      finalTotal,
      roundOff,
      gstRate: effectiveGstRate,
    };
  })();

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
          discountPercent: isSaleMode ? parsedDiscountPct : undefined,
          applyGst: isSaleMode ? applyGst : false,
          generateInvoice: isSaleMode ? generateInvoice : false,
          customerName: isSaleMode ? customerName.trim() || undefined : undefined,
          customerPhone: isSaleMode ? customerPhone.trim() || undefined : undefined,
          customerEmail: isSaleMode ? customerEmail.trim() || undefined : undefined,
          customerGstin: isSaleMode ? customerGstin.trim() || undefined : undefined,
          customerState: isSaleMode ? customerState.trim() || undefined : undefined,
          customerAddress: isSaleMode ? customerAddress.trim() || undefined : undefined,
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
      setDiscountInput('0');
      setCustomerNote('');
      setReason('');
      setRelatedSaleId('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerEmail('');
      setCustomerGstin('');
      setCustomerState('');
      setCustomerAddress('');
      setSearchQuery('');
      await onSaleRecorded();

      showToast(
        effectiveTxType === 'sale'
          ? `Sold ${out.saleRecord.quantity} × ${out.saleRecord.productName}${out.saleRecord.invoiceNumber ? ` · Invoice ${out.saleRecord.invoiceNumber}` : ''}. Remaining stock: ${out.saleRecord.newAvailable}.`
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

  const handleOpenOfflineInvoice = async (sale: OfflineSaleRecord) => {
    setBusyInvoiceId(sale.id);
    try {
      let resolvedSale = sale;
      if (!sale.invoiceNumber) {
        const res = await adminFetch(`/api/admin/offline-sales/${encodeURIComponent(sale.id)}/invoice`, {
          method: 'POST',
        });
        const out = (await res.json()) as { ok?: boolean; sale?: OfflineSaleRecord; error?: string };
        if (!res.ok || !out.sale) {
          throw new Error(out.error || 'Unable to generate invoice.');
        }
        resolvedSale = out.sale;
        await onSaleRecorded();
        if (lastCompleted?.id === resolvedSale.id) {
          setLastCompleted(resolvedSale);
        }
      }
      if (onOpenInvoice) {
        onOpenInvoice(resolvedSale);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to open invoice.', 'error');
    } finally {
      setBusyInvoiceId(null);
    }
  };

  const handleDownloadOfflinePdf = async (sale: OfflineSaleRecord) => {
    setBusyInvoiceId(sale.id);
    try {
      const res = await adminFetch(
        `/api/admin/offline-sales/${encodeURIComponent(sale.id)}/invoice.pdf`
      );
      if (!res.ok) {
        let msg = `PDF download failed (HTTP ${res.status}).`;
        try {
          const payload = (await res.json()) as { error?: string };
          if (payload.error) msg = payload.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeInv = (sale.invoiceNumber || sale.receiptNumber).replace(/[^a-zA-Z0-9_-]/g, '-');
      a.href = blobUrl;
      a.download = `Invoice-${safeInv}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      await onSaleRecorded();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to download PDF.', 'error');
    } finally {
      setBusyInvoiceId(null);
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
        ? `Customer return for ${sale.invoiceNumber || sale.receiptNumber}`
        : `Correction for ${sale.invoiceNumber || sale.receiptNumber}`
    );
    setLastCompleted(null);
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/80 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-xs">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 bg-[#0F2547] dark:bg-slate-950 text-white border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500 text-white flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold leading-tight">
                Quick Offline Sale &amp; Counter Invoicing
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
            Quick Sale &amp; Invoice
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
            Counter Invoices &amp; History ({offlineSales.length})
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
                        {lastCompleted.invoiceNumber && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-200/70 dark:bg-emerald-900 font-mono text-[10px]">
                            INV: {lastCompleted.invoiceNumber}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] opacity-90">
                        {lastCompleted.productName} ({lastCompleted.sku}) · Qty: {lastCompleted.quantity} · Total:{' '}
                        <span className="font-mono font-bold">
                          {formatInr(lastCompleted.finalTotalInr ?? lastCompleted.totalAmountInr)}
                        </span>{' '}
                        · Stock:{' '}
                        <span className="font-mono font-bold">
                          {lastCompleted.previousAvailable} &rarr; {lastCompleted.newAvailable}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {lastCompleted.transactionType === 'sale' && (
                      <>
                        {onOpenInvoice && (
                          <button
                            type="button"
                            disabled={busyInvoiceId === lastCompleted.id}
                            onClick={() => handleOpenOfflineInvoice(lastCompleted)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-semibold cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            View / Print Invoice
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyInvoiceId === lastCompleted.id}
                          onClick={() => handleDownloadOfflinePdf(lastCompleted)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0891B2] text-white font-semibold cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {busyInvoiceId === lastCompleted.id ? 'Generating...' : 'Download PDF'}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setModalTab('history')}
                      className="text-[11px] font-semibold underline cursor-pointer"
                    >
                      History
                    </button>
                  </div>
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
                  <CameraBarcodeScanner
                    active={cameraOpen && open}
                    onDetected={handleCameraDetected}
                    onClose={() => setCameraOpen(false)}
                    title="Quick Sale Camera Scanner"
                    subtitle="Point rear camera at EAN-13, EAN-8, UPC, or Code 128 label"
                  />
                )}

                {/* Product Match List */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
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
                          {selectedProductGstRate > 0 ? ` · Catalogue GST: ${selectedProductGstRate}%` : ''}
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
                        </div>
                      </div>

                      {isSaleMode ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                Payment Mode
                              </label>
                              <div className="flex gap-1">
                                {(['cash', 'upi', 'card'] as const).map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => setPaymentMode(m)}
                                    className={`flex-1 py-1.5 rounded-lg font-semibold uppercase border cursor-pointer ${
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
                              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                Discount (%)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                value={discountInput}
                                onChange={(e) => setDiscountInput(e.target.value)}
                                className="w-full px-3 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 pt-1">
                            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-200">
                              <input
                                type="checkbox"
                                checked={generateInvoice}
                                onChange={(e) => setGenerateInvoice(e.target.checked)}
                                className="rounded border-slate-300"
                              />
                              <span className="font-medium">Generate Invoice #</span>
                            </label>

                            <label
                              className={`inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 ${
                                selectedProductGstRate > 0 ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={applyGst && selectedProductGstRate > 0}
                                disabled={selectedProductGstRate <= 0}
                                onChange={(e) => setApplyGst(e.target.checked)}
                                className="rounded border-slate-300"
                              />
                              <span className="font-medium">
                                Apply Product GST
                                {selectedProductGstRate > 0 ? ` (${selectedProductGstRate}%)` : ' (0% / N/A)'}
                              </span>
                            </label>
                          </div>

                          <div>
                            <input
                              type="text"
                              value={customerNote}
                              onChange={(e) => setCustomerNote(e.target.value)}
                              placeholder="Bill remark / note (optional)"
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

                    {isSaleMode && (
                      <>
                        {/* Collapsible Optional Customer & Billing Details */}
                        <div className="border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setShowCustomerFields((v) => !v)}
                            className="w-full px-3.5 py-2 flex items-center justify-between text-left font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <span>Customer &amp; Billing Details (Optional — defaults to Counter Sale)</span>
                            {showCustomerFields ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </button>
                          {showCustomerFields && (
                            <div className="p-3 border-t border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <input
                                value={customerName}
                                onChange={(e) => setCustomerName(e.target.value)}
                                placeholder="Customer / Institution Name"
                                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                              <input
                                value={customerPhone}
                                onChange={(e) => setCustomerPhone(e.target.value)}
                                placeholder="Phone Number"
                                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                              <input
                                value={customerEmail}
                                onChange={(e) => setCustomerEmail(e.target.value)}
                                placeholder="Email (optional)"
                                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                              <input
                                value={customerGstin}
                                onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
                                placeholder="Customer GSTIN (optional)"
                                className="px-2.5 py-1.5 font-mono uppercase border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                              <input
                                value={customerState}
                                onChange={(e) => setCustomerState(e.target.value)}
                                placeholder="State (e.g. Andhra Pradesh)"
                                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                              <input
                                value={customerAddress}
                                onChange={(e) => setCustomerAddress(e.target.value)}
                                placeholder="Address / City (optional)"
                                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            </div>
                          )}
                        </div>

                        {/* Live Bill Totals Summary */}
                        {parsedQty > 0 && (
                          <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                            <div className="flex flex-wrap gap-3 text-slate-600 dark:text-slate-300">
                              <span>Gross: {formatInr(salePricingPreview.gross)}</span>
                              {salePricingPreview.discountAmt > 0 && (
                                <span className="text-emerald-700 dark:text-emerald-400">
                                  Discount ({parsedDiscountPct}%): -{formatInr(salePricingPreview.discountAmt)}
                                </span>
                              )}
                              <span>Subtotal: {formatInr(salePricingPreview.taxable)}</span>
                              {salePricingPreview.gstRate > 0 && (
                                <span>
                                  GST ({salePricingPreview.gstRate}%): +{formatInr(salePricingPreview.gstAmt)}
                                </span>
                              )}
                              {salePricingPreview.roundOff !== 0 && (
                                <span>
                                  Round Off: {salePricingPreview.roundOff > 0 ? '+' : ''}
                                  {salePricingPreview.roundOff.toFixed(2)}
                                </span>
                              )}
                            </div>
                            <div className="text-sm font-bold text-[#0F2547] dark:text-cyan-300">
                              Total: {formatInr(salePricingPreview.finalTotal)}
                            </div>
                          </div>
                        )}
                      </>
                    )}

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
            /* AUDIT HISTORY & OFFLINE INVOICES TAB */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <input
                    value={historyFilter}
                    onChange={(e) => setHistoryFilter(e.target.value)}
                    placeholder="Filter invoice #, receipt #, product, SKU, customer..."
                    className="w-full sm:max-w-sm px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setTodayOnly((v) => !v)}
                    className={`px-3 py-2 rounded-lg font-semibold border cursor-pointer ${
                      todayOnly
                        ? 'bg-[#0891B2] text-white border-[#0891B2]'
                        : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    Today Only (IST)
                  </button>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Showing {filteredHistory.length} transaction(s)
                </span>
              </div>

              {filteredHistory.length === 0 ? (
                <div className="p-8 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                  No matching offline sales, returns, or corrections found.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl max-h-[54vh] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3">Date &amp; Time</th>
                        <th className="py-2.5 px-3">Invoice / Receipt</th>
                        <th className="py-2.5 px-3">Product &amp; Customer</th>
                        <th className="py-2.5 px-3 text-right">Amount / Stock</th>
                        <th className="py-2.5 px-3">Admin</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredHistory.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                            {new Date(s.createdAt).toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3">
                            {s.invoiceNumber && (
                              <div className="inline-flex items-center gap-1 font-mono font-bold text-[#0891B2] dark:text-cyan-300">
                                <FileText className="w-3 h-3" />
                                {s.invoiceNumber}
                              </div>
                            )}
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
                              {s.customerName ? ` · ${s.customerName}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {s.transactionType === 'sale' && (
                              <div className="font-bold text-[#0F2547] dark:text-slate-100">
                                {formatInr(s.finalTotalInr ?? s.totalAmountInr)}
                              </div>
                            )}
                            <div
                              className={`font-semibold text-[11px] ${
                                s.stockDelta < 0
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {s.stockDelta > 0 ? `+${s.stockDelta}` : s.stockDelta} ({s.previousAvailable}&rarr;{s.newAvailable})
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {s.adminUsername || s.adminEmail}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {s.transactionType === 'sale' && (
                              <div className="inline-flex flex-wrap justify-end gap-1">
                                {onOpenInvoice && (
                                  <button
                                    type="button"
                                    disabled={busyInvoiceId === s.id}
                                    onClick={() => handleOpenOfflineInvoice(s)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <Printer className="w-3 h-3" />
                                    {s.invoiceNumber ? 'Invoice' : 'Gen Invoice'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busyInvoiceId === s.id}
                                  onClick={() => handleDownloadOfflinePdf(s)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border border-[#0891B2] dark:border-cyan-500 text-[#0891B2] dark:text-cyan-300 rounded hover:bg-cyan-50 dark:hover:bg-cyan-950/30 cursor-pointer"
                                >
                                  <Download className="w-3 h-3" />
                                  {busyInvoiceId === s.id ? '...' : 'PDF'}
                                </button>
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
