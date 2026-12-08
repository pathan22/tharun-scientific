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
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import { CameraBarcodeScanner, type CameraScanFeedback } from './CameraBarcodeScanner';
import type {
  InventoryItem,
  OfflinePaymentMode,
  OfflineSaleRecord,
  OfflineSaleTransactionType,
  Product,
} from '../../types/store';
import { normalizeGstRate } from '../../utils/pricing';
import {
  addOrIncrementSaleCartItem,
  computeMultiSaleTotals,
  findMatchingInventoryItem,
  removeSaleCartItem,
  updateSaleCartItemQuantity,
  type OfflineSaleCartItem,
} from '../../utils/offlineSaleCart';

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

  // Multi-product single-invoice cart (for Quick Sale tab)
  const [saleCart, setSaleCart] = useState<OfflineSaleCartItem[]>([]);
  const [paymentMode, setPaymentMode] = useState<OfflinePaymentMode>('cash');
  const [customerNote, setCustomerNote] = useState('');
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

  // Single-item selection (for Return / Fix Mistake tab)
  const [selectedProductId, setSelectedProductId] = useState<string>(initialProductId || '');
  const [qtyInput, setQtyInput] = useState<string>('1');
  const [adjustKind, setAdjustKind] = useState<'return' | 'correction'>('return');
  const [correctionDirection, setCorrectionDirection] = useState<'add' | 'deduct'>('add');
  const [reason, setReason] = useState('');
  const [relatedSaleId, setRelatedSaleId] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [lastCompleted, setLastCompleted] = useState<OfflineSaleRecord | null>(null);
  const [historyFilter, setHistoryFilter] = useState('');
  const [todayOnly, setTodayOnly] = useState(false);
  const [busyInvoiceId, setBusyInvoiceId] = useState<string | null>(null);

  // Continuous camera / USB barcode scanner feedback
  const [cameraOpen, setCameraOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<CameraScanFeedback | null>(null);
  const scanSeqRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const qtyInputRef = useRef<HTMLInputElement | null>(null);
  const cartSectionRef = useRef<HTMLDivElement | null>(null);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const inventoryById = useMemo(() => {
    const map = new Map<string, InventoryItem>();
    for (const inv of inventory) {
      map.set(inv.productId, inv);
    }
    return map;
  }, [inventory]);

  // Keep cart line stock & unit pricing synced when inventory refreshes
  useEffect(() => {
    if (inventoryById.size === 0) return;
    setSaleCart((prev) =>
      prev.map((row) => {
        const latest = inventoryById.get(row.productId);
        if (!latest) return row;
        const prod = productById.get(row.productId);
        return {
          ...row,
          availableQuantity: latest.availableQuantity,
          unitPriceInr: latest.priceInr,
          gstRate: prod ? normalizeGstRate(prod.gstRate, 0) : row.gstRate,
        };
      })
    );
  }, [inventoryById, productById]);

  useEffect(() => {
    if (!open) {
      setCameraOpen(false);
      setScanFeedback(null);
      return;
    }
    setModalTab(initialMode);
    setLastCompleted(null);
    setScanFeedback(null);

    if (initialProductId) {
      setSelectedProductId(initialProductId);
      const initItem = inventory.find((i) => i.productId === initialProductId);
      if (initItem && initialMode === 'sale') {
        const prod = products.find((p) => p.id === initItem.productId);
        const gstRate = prod ? normalizeGstRate(prod.gstRate, 0) : 0;
        setSaleCart((prev) => {
          if (prev.some((row) => row.productId === initItem.productId)) return prev;
          return addOrIncrementSaleCartItem(prev, initItem, gstRate, 1).nextCart;
        });
      }
    }

    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode, initialProductId]);

  const emitScanFeedback = (code: string, message: string, ok: boolean) => {
    scanSeqRef.current += 1;
    setScanFeedback({
      code,
      message,
      ok,
      seq: scanSeqRef.current,
    });
  };

  const addProductToPendingSale = (item: InventoryItem, scannedLabel?: string) => {
    const prod = productById.get(item.productId);
    const gstRate = prod ? normalizeGstRate(prod.gstRate, 0) : 0;
    const outcome = addOrIncrementSaleCartItem(saleCart, item, gstRate, 1);
    setSaleCart(outcome.nextCart);
    setLastCompleted(null);

    if (outcome.status === 'out_of_stock' || outcome.status === 'stock_limit') {
      emitScanFeedback(scannedLabel || item.sku, outcome.message, false);
      showToast(outcome.message, 'error');
      return false;
    }

    const toastText = scannedLabel ? `${scannedLabel}: ${outcome.message}` : outcome.message;
    emitScanFeedback(scannedLabel || item.sku, outcome.message, true);
    showToast(toastText, 'success');
    return true;
  };

  const handleCameraDetected = (rawScanned: string, format?: string) => {
    const scanned = rawScanned.trim();
    if (!scanned) return;

    const exact = findMatchingInventoryItem(inventory, scanned);
    if (modalTab === 'sale') {
      if (!exact) {
        const msg = `Product Not Found: "${scanned}"`;
        emitScanFeedback(scanned, msg, false);
        showToast(
          `Product Not Found for barcode "${scanned}". No duplicate product was created.`,
          'error'
        );
        return;
      }
      addProductToPendingSale(exact, format ? `${format} ${scanned}` : scanned);
      return;
    }

    // Return / Fix Mistake mode uses single-shot lookup
    setCameraOpen(false);
    setSearchQuery(scanned);
    if (exact) {
      setSelectedProductId(exact.productId);
      setQtyInput('1');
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
    return list.slice(0, 30);
  }, [inventory, searchQuery]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of saleCart) {
      map.set(row.productId, row.quantity);
    }
    return map;
  }, [saleCart]);

  const parsedDiscountPct = Math.max(0, Math.min(100, Number(discountInput) || 0));
  const saleTotals = useMemo(
    () => computeMultiSaleTotals(saleCart, parsedDiscountPct, applyGst),
    [saleCart, parsedDiscountPct, applyGst]
  );

  // Selected single item for Return / Fix Mistake
  const selectedItem = useMemo(
    () => inventory.find((i) => i.productId === selectedProductId) || null,
    [inventory, selectedProductId]
  );

  const relatedReturnSale = useMemo(
    () => (relatedSaleId ? offlineSales.find((s) => s.id === relatedSaleId) || null : null),
    [offlineSales, relatedSaleId]
  );

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    const todayKey = getIstDateKey(new Date());
    return offlineSales.filter((s) => {
      if (todayOnly && getIstDateKey(s.createdAt) !== todayKey) return false;
      if (!q) return true;
      const snapshotHay = (s.itemsSnapshot || [])
        .map((line) => `${line.name} ${line.sku}`)
        .join(' ')
        .toLowerCase();
      return (
        s.receiptNumber.toLowerCase().includes(q) ||
        (s.invoiceNumber || '').toLowerCase().includes(q) ||
        s.productName.toLowerCase().includes(q) ||
        s.sku.toLowerCase().includes(q) ||
        snapshotHay.includes(q) ||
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
  const isSaleMode = modalTab === 'sale';
  const effectiveTxType: OfflineSaleTransactionType = isSaleMode ? 'sale' : adjustKind;
  const isDeductAction =
    effectiveTxType === 'sale' ||
    (effectiveTxType === 'correction' && correctionDirection === 'deduct');

  const returnMaxAllowedQty =
    isDeductAction && selectedItem ? selectedItem.availableQuantity : 100000;

  const returnExceedsAvailable =
    !isSaleMode &&
    Boolean(selectedItem) &&
    isDeductAction &&
    (selectedItem!.availableQuantity <= 0 || parsedQty > selectedItem!.availableQuantity);

  const projectedReturnAvailable = selectedItem
    ? isDeductAction
      ? Math.max(0, selectedItem.availableQuantity - Math.max(0, parsedQty))
      : selectedItem.availableQuantity + Math.max(0, parsedQty)
    : 0;

  const handleSelectItem = (item: InventoryItem) => {
    if (isSaleMode) {
      addProductToPendingSale(item);
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
      return;
    }
    setSelectedProductId(item.productId);
    setQtyInput('1');
    setLastCompleted(null);
    setTimeout(() => {
      qtyInputRef.current?.select();
    }, 30);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const raw = searchQuery.trim();
    if (!raw) return;
    e.preventDefault();

    const exact = findMatchingInventoryItem(inventory, raw);
    const target = exact || (matchingProducts.length === 1 ? matchingProducts[0] : null);

    if (!target) {
      if (isSaleMode) {
        const msg = `Product Not Found: "${raw}"`;
        emitScanFeedback(raw, msg, false);
        showToast(
          `Product Not Found for "${raw}". No duplicate product was created.`,
          'error'
        );
        searchInputRef.current?.select();
      }
      return;
    }

    if (isSaleMode) {
      addProductToPendingSale(target);
      setSearchQuery('');
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
      return;
    }

    handleSelectItem(target);
    if (exact) {
      setSearchQuery('');
    }
  };

  const handleSubmitMultiSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saleCart.length === 0) {
      showToast('Add at least one product to the pending invoice first.', 'error');
      return;
    }
    if (saleCart.length > 120) {
      showToast('Maximum 120 distinct products allowed per invoice.', 'error');
      return;
    }
    const overStockLine = saleTotals.lines.find((l) => l.exceedsAvailable);
    if (overStockLine) {
      showToast(
        `Insufficient stock for ${overStockLine.productName} (${overStockLine.sku}): requested ${overStockLine.quantity}, available ${overStockLine.availableQuantity}.`,
        'error'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await adminFetch('/api/admin/offline-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: saleCart.map((row) => ({
            productId: row.productId,
            quantity: row.quantity,
          })),
          transactionType: 'sale',
          paymentMode,
          customerNote: customerNote.trim() || undefined,
          discountPercent: parsedDiscountPct,
          applyGst: saleTotals.hasGstEligibleItem ? applyGst : false,
          generateInvoice,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          customerEmail: customerEmail.trim() || undefined,
          customerGstin: customerGstin.trim() || undefined,
          customerState: customerState.trim() || undefined,
          customerAddress: customerAddress.trim() || undefined,
        }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        saleRecord?: OfflineSaleRecord;
        error?: string;
      };
      if (!res.ok || !out.saleRecord) {
        throw new Error(out.error || 'Could not complete offline sale.');
      }

      setCameraOpen(false);
      setScanFeedback(null);
      setLastCompleted(out.saleRecord);
      setSaleCart([]);
      setDiscountInput('0');
      setCustomerNote('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerEmail('');
      setCustomerGstin('');
      setCustomerState('');
      setCustomerAddress('');
      setSearchQuery('');
      await onSaleRecorded();

      const itemCount = out.saleRecord.itemsSnapshot?.length || 1;
      showToast(
        `Sale completed · ${itemCount} SKU${itemCount === 1 ? '' : 's'} (${out.saleRecord.quantity} units)${
          out.saleRecord.invoiceNumber ? ` · Invoice ${out.saleRecord.invoiceNumber}` : ''
        } · Total ${formatInr(out.saleRecord.finalTotalInr ?? out.saleRecord.totalAmountInr)}.`,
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

  const handleSubmitReturnOrFix = async (e: React.FormEvent) => {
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
    if (!reason.trim()) {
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
          transactionType: adjustKind,
          quantity: parsedQty,
          correctionDirection: adjustKind === 'correction' ? correctionDirection : undefined,
          paymentMode: adjustKind === 'correction' ? 'adjustment' : paymentMode,
          reason: reason.trim(),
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
      setReason('');
      setRelatedSaleId('');
      setSearchQuery('');
      await onSaleRecorded();

      showToast(
        adjustKind === 'return'
          ? `Return recorded (+${out.saleRecord.quantity}). Updated stock: ${out.saleRecord.newAvailable}.`
          : `Stock correction applied. Updated stock: ${out.saleRecord.newAvailable}.`,
        'success'
      );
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
    const firstSnapshot = sale.itemsSnapshot && sale.itemsSnapshot.length > 0 ? sale.itemsSnapshot[0] : null;
    setModalTab('return_fix');
    setCameraOpen(false);
    setAdjustKind(kind);
    setCorrectionDirection('add');
    setSelectedProductId(firstSnapshot?.productId || sale.productId);
    setQtyInput(String(firstSnapshot?.quantity || sale.quantity));
    setRelatedSaleId(sale.id);
    setReason(
      kind === 'return'
        ? `Customer return for ${sale.invoiceNumber || sale.receiptNumber}`
        : `Correction for ${sale.invoiceNumber || sale.receiptNumber}`
    );
    setLastCompleted(null);
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/80 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden text-xs">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-[#0F2547] dark:bg-slate-950 text-white border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500 text-white flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold leading-tight">
                Quick Offline Sale &amp; Multi-Product Counter Billing
              </h2>
              <p className="text-[11px] text-slate-300">
                Single combined invoice · Continuous barcode scanning · Operator:{' '}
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
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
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
              {saleCart.length > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-white/20 font-mono text-[10px]">
                  {saleTotals.distinctSkus}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setModalTab('return_fix');
                setCameraOpen(false);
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
              onClick={() => {
                setModalTab('history');
                setCameraOpen(false);
              }}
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
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {modalTab !== 'history' ? (
            <>
              {lastCompleted && (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 space-y-2 text-emerald-950 dark:text-emerald-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          {lastCompleted.transactionType === 'sale'
                            ? 'Single Counter Sale & Invoice Confirmed'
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
                          {lastCompleted.productName} ({lastCompleted.sku}) · Total Qty: {lastCompleted.quantity} · Grand Total:{' '}
                          <span className="font-mono font-bold">
                            {formatInr(lastCompleted.finalTotalInr ?? lastCompleted.totalAmountInr)}
                          </span>{' '}
                          · Combined Stock:{' '}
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
                  {lastCompleted.itemsSnapshot && lastCompleted.itemsSnapshot.length > 1 && (
                    <div className="flex flex-wrap gap-1.5 pl-6">
                      {lastCompleted.itemsSnapshot.map((line) => (
                        <span
                          key={line.productId}
                          className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 border border-emerald-300 dark:border-emerald-800 text-[10px] font-mono"
                        >
                          {line.name} ({line.sku}) &times; {line.quantity} ={' '}
                          {formatInr(line.lineTotalInr)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 1. Search / Continuous Barcode Scanner */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    {isSaleMode
                      ? '1. Add Products to Invoice (Search, Click, USB Scanner, or Continuous Camera)'
                      : '1. Select Product by Name, SKU, or Barcode'}
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCameraOpen((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                        cameraOpen
                          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300'
                          : 'border-cyan-600 dark:border-cyan-500 text-[#0891B2] dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/30'
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {cameraOpen
                        ? 'Stop Camera'
                        : isSaleMode
                        ? 'Continuous Camera Scan'
                        : 'Scan Barcode'}
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder={
                      isSaleMode
                        ? 'Scan multiple barcodes one-by-one or search product name / SKU & press Enter...'
                        : 'Type product name, SKU, or scan barcode & press Enter...'
                    }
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

                {scanFeedback && isSaleMode && !cameraOpen && (
                  <div
                    className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-[11px] font-medium ${
                      scanFeedback.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    <span>{scanFeedback.message}</span>
                    <button
                      type="button"
                      onClick={() => setScanFeedback(null)}
                      className="text-[10px] underline cursor-pointer shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {cameraOpen && (
                  <CameraBarcodeScanner
                    active={cameraOpen && open}
                    continuous={isSaleMode}
                    cooldownMs={1800}
                    interScanDelayMs={400}
                    scanFeedback={isSaleMode ? scanFeedback : null}
                    scannedCountLabel={
                      isSaleMode && saleTotals.distinctSkus > 0
                        ? `${saleTotals.distinctSkus} SKU${saleTotals.distinctSkus === 1 ? '' : 's'} · ${saleTotals.totalUnits} qty`
                        : undefined
                    }
                    onDetected={handleCameraDetected}
                    onClose={() => setCameraOpen(false)}
                    title={
                      isSaleMode
                        ? 'Continuous Counter Billing Scanner'
                        : 'Quick Barcode Scanner'
                    }
                    subtitle={
                      isSaleMode
                        ? 'Scan multiple products continuously into one invoice — tap Stop when done'
                        : 'Point rear camera at EAN-13, EAN-8, UPC, or Code 128 label'
                    }
                  />
                )}

                {/* Product Match Picker */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {matchingProducts.length === 0 ? (
                    <div className="p-4 text-center text-slate-500 dark:text-slate-400">
                      No matching products found.
                    </div>
                  ) : (
                    matchingProducts.map((item) => {
                      const inCartQty = cartQtyMap.get(item.productId) || 0;
                      const isSelectedReturn = !isSaleMode && item.productId === selectedProductId;
                      const outOfStock = item.availableQuantity <= 0;
                      const atLimit = isSaleMode && inCartQty >= item.availableQuantity;

                      return (
                        <button
                          key={item.productId}
                          type="button"
                          onClick={() => handleSelectItem(item)}
                          disabled={isSaleMode && outOfStock}
                          className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-3 transition-colors ${
                            isSaleMode && outOfStock
                              ? 'opacity-60 cursor-not-allowed'
                              : 'cursor-pointer'
                          } ${
                            isSelectedReturn || (isSaleMode && inCartQty > 0)
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#0F2547] dark:text-slate-100 truncate flex items-center gap-2">
                              <span className="truncate">{item.productName}</span>
                              {isSaleMode && inCartQty > 0 && (
                                <span className="shrink-0 px-1.5 py-0.5 rounded bg-emerald-600 text-white font-mono text-[10px]">
                                  In Invoice &times;{inCartQty}
                                </span>
                              )}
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

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2 py-1 rounded-md font-mono font-bold text-[11px] ${
                                outOfStock
                                  ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                  : item.availableQuantity <= item.minThreshold
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                  : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {item.availableQuantity} in stock
                            </span>
                            {isSaleMode && !outOfStock && (
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold text-[11px] ${
                                  atLimit
                                    ? 'bg-slate-200 dark:bg-slate-700 text-slate-500'
                                    : inCartQty > 0
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                                }`}
                              >
                                <Plus className="w-3 h-3" />
                                {atLimit ? 'Max' : inCartQty > 0 ? '+1' : 'Add'}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* 2. Either Multi-Item Quick Sale Invoice Cart OR Single-Item Return / Fix Form */}
              {isSaleMode ? (
                <form
                  ref={cartSectionRef as unknown as React.RefObject<HTMLFormElement>}
                  onSubmit={handleSubmitMultiSale}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-4"
                >
                  {/* Pending Invoice Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-700">
                    <div>
                      <div className="font-display text-sm font-bold text-[#0F2547] dark:text-slate-100 flex items-center gap-2">
                        <span>2. Pending Single Invoice Cart</span>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-mono text-[11px]">
                          {saleTotals.distinctSkus} product{saleTotals.distinctSkus === 1 ? '' : 's'} ·{' '}
                          {saleTotals.totalUnits} unit{saleTotals.totalUnits === 1 ? '' : 's'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        All products below will be billed together under ONE invoice number and ONE grand total.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          searchInputRef.current?.focus();
                          searchInputRef.current?.select();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-600 dark:border-cyan-500 text-[#0891B2] dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add More Products
                      </button>
                      {saleCart.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSaleCart([]);
                            setScanFeedback(null);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Cart Line Items List */}
                  {saleCart.length === 0 ? (
                    <div className="py-6 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900/60 space-y-1.5">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">
                        No products added to this invoice yet
                      </div>
                      <div className="text-[11px]">
                        Click <span className="font-semibold">+ Add</span> on any product above or scan barcodes continuously to build one multi-product bill.
                      </div>
                    </div>
                  ) : (
                    <div className="border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {saleTotals.lines.map((line, index) => (
                        <div
                          key={line.productId}
                          className="p-2.5 sm:px-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="shrink-0 w-5 h-5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[10px] font-bold flex items-center justify-center">
                                {index + 1}
                              </span>
                              <span className="font-semibold text-[#0F2547] dark:text-slate-100 truncate">
                                {line.productName}
                              </span>
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 pl-7 flex flex-wrap gap-x-2.5 gap-y-0.5">
                              <span>SKU: {line.sku}</span>
                              {line.barcode && <span>Barcode: {line.barcode}</span>}
                              <span>Rate: {formatInr(line.unitPriceInr)}</span>
                              {line.gstRate > 0 && <span>GST: {line.gstRate}%</span>}
                              <span
                                className={
                                  line.exceedsAvailable
                                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                Stock: {line.availableQuantity} &rarr;{' '}
                                {Math.max(0, line.availableQuantity - line.quantity)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-2.5 pl-7 sm:pl-0 shrink-0">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Decrease quantity for ${line.productName}`}
                                onClick={() => {
                                  if (line.quantity <= 1) {
                                    setSaleCart((prev) => removeSaleCartItem(prev, line.productId));
                                  } else {
                                    setSaleCart((prev) =>
                                      updateSaleCartItemQuantity(
                                        prev,
                                        line.productId,
                                        line.quantity - 1
                                      )
                                    );
                                  }
                                }}
                                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={Math.max(1, line.availableQuantity)}
                                step={1}
                                value={line.quantity}
                                onChange={(e) => {
                                  const nextVal = Math.floor(Number(e.target.value) || 1);
                                  setSaleCart((prev) =>
                                    updateSaleCartItemQuantity(prev, line.productId, nextVal)
                                  );
                                }}
                                className="w-16 text-center font-mono font-bold text-xs py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                              <button
                                type="button"
                                aria-label={`Increase quantity for ${line.productName}`}
                                disabled={line.quantity >= line.availableQuantity}
                                onClick={() =>
                                  setSaleCart((prev) =>
                                    updateSaleCartItemQuantity(
                                      prev,
                                      line.productId,
                                      line.quantity + 1
                                    )
                                  )
                                }
                                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="w-24 text-right font-mono">
                              <div className="font-bold text-[#0F2547] dark:text-cyan-300">
                                {formatInr(line.lineTotalInr)}
                              </div>
                              {line.effectiveGstRate > 0 && (
                                <div className="text-[10px] text-slate-400">
                                  incl. {line.effectiveGstRate}% GST
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              aria-label={`Remove ${line.productName}`}
                              onClick={() =>
                                setSaleCart((prev) => removeSaleCartItem(prev, line.productId))
                              }
                              className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Billing Controls */}
                  {saleCart.length > 0 && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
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
                            Bill Discount (%)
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

                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Bill Remark (Optional)
                          </label>
                          <input
                            type="text"
                            value={customerNote}
                            onChange={(e) => setCustomerNote(e.target.value)}
                            placeholder="Counter note / PO ref"
                            className="w-full px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-200">
                          <input
                            type="checkbox"
                            checked={generateInvoice}
                            onChange={(e) => setGenerateInvoice(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <span className="font-medium">Generate ONE Tax Invoice #</span>
                        </label>

                        <label
                          className={`inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 ${
                            saleTotals.hasGstEligibleItem
                              ? 'cursor-pointer'
                              : 'opacity-60 cursor-not-allowed'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={applyGst && saleTotals.hasGstEligibleItem}
                            disabled={!saleTotals.hasGstEligibleItem}
                            onChange={(e) => setApplyGst(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <span className="font-medium">
                            Apply Product Catalogue GST
                            {!saleTotals.hasGstEligibleItem && ' (0% across items)'}
                          </span>
                        </label>
                      </div>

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

                      {/* Combined Grand Total Bar */}
                      <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                        <div className="flex flex-wrap gap-3 text-slate-600 dark:text-slate-300">
                          <span>Items: {saleTotals.distinctSkus} ({saleTotals.totalUnits} units)</span>
                          <span>Gross: {formatInr(saleTotals.grossInr)}</span>
                          {saleTotals.discountAmountInr > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              Discount ({saleTotals.discountPercent}%): -{formatInr(saleTotals.discountAmountInr)}
                            </span>
                          )}
                          <span>Taxable: {formatInr(saleTotals.taxableSubtotalInr)}</span>
                          {saleTotals.gstInr > 0 && (
                            <span>GST: +{formatInr(saleTotals.gstInr)}</span>
                          )}
                          {saleTotals.roundOffInr !== 0 && (
                            <span>
                              Round Off: {saleTotals.roundOffInr > 0 ? '+' : ''}
                              {saleTotals.roundOffInr.toFixed(2)}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-[#0F2547] dark:text-cyan-300">
                          Grand Total: {formatInr(saleTotals.finalTotalInr)}
                        </div>
                      </div>

                      {saleTotals.anyExceedsAvailable && (
                        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex items-center gap-2 font-medium">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>
                            One or more items exceed available shared inventory. Adjust quantities before completing sale.
                          </span>
                        </div>
                      )}
                    </>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={submitting || saleCart.length === 0 || saleTotals.anyExceedsAvailable}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {submitting
                        ? 'Saving Invoice & Updating Stock...'
                        : generateInvoice
                        ? `Complete Sale & Generate Invoice (${saleTotals.distinctSkus} SKU${
                            saleTotals.distinctSkus === 1 ? '' : 's'
                          } · ${saleTotals.totalUnits} qty)`
                        : `Complete Quick Sale (${saleTotals.distinctSkus} SKU${
                            saleTotals.distinctSkus === 1 ? '' : 's'
                          } · ${saleTotals.totalUnits} qty)`}
                    </button>
                  </div>
                </form>
              ) : (
                /* Return / Fix Mistake Form */
                <form
                  onSubmit={handleSubmitReturnOrFix}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-4"
                >
                  {relatedReturnSale && relatedReturnSale.itemsSnapshot && relatedReturnSale.itemsSnapshot.length > 1 && (
                    <div className="p-3 rounded-lg bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200 dark:border-cyan-800 space-y-1.5">
                      <label className="block font-semibold text-[#0F2547] dark:text-cyan-200">
                        Pick Item from Multi-Product Receipt {relatedReturnSale.invoiceNumber || relatedReturnSale.receiptNumber}:
                      </label>
                      <select
                        value={selectedProductId}
                        onChange={(e) => {
                          const pid = e.target.value;
                          setSelectedProductId(pid);
                          const snap = relatedReturnSale.itemsSnapshot?.find((l) => l.productId === pid);
                          if (snap) setQtyInput(String(snap.quantity));
                        }}
                        className="w-full px-3 py-2 border border-cyan-300 dark:border-cyan-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {relatedReturnSale.itemsSnapshot.map((line) => (
                          <option key={line.productId} value={line.productId}>
                            {line.name} ({line.sku}) — Sold qty {line.quantity}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {!selectedItem ? (
                    <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                      Select a product from the list above (or scan its barcode) to process a return or stock correction.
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
                          <div className="font-mono text-lg font-bold text-[#0F2547] dark:text-cyan-300">
                            {selectedItem.availableQuantity} units
                          </div>
                        </div>
                      </div>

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

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            {adjustKind === 'return' ? 'Quantity Returned' : 'Correction Quantity'}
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
                              max={returnMaxAllowedQty}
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
                                  String(isDeductAction ? Math.min(returnMaxAllowedQty, next) : next)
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
                              {selectedItem.availableQuantity} &rarr; {projectedReturnAvailable}
                            </span>
                          </div>
                        </div>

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
                      </div>

                      {returnExceedsAvailable && (
                        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex items-center gap-2 font-medium">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>
                            Cannot deduct {parsedQty} units — only {selectedItem.availableQuantity}{' '}
                            available in shared inventory.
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
                          disabled={submitting || returnExceedsAvailable || parsedQty <= 0}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-white bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {submitting
                            ? 'Updating Shared Inventory...'
                            : adjustKind === 'return'
                            ? `Confirm Return (+${Math.max(0, parsedQty)})`
                            : `Save Stock Correction (${correctionDirection === 'deduct' ? '-' : '+'}${Math.max(0, parsedQty)})`}
                        </button>
                      </div>
                    </>
                  )}
                </form>
              )}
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
                            {s.itemsSnapshot && s.itemsSnapshot.length > 1 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {s.itemsSnapshot.slice(0, 4).map((line) => (
                                  <span
                                    key={line.productId}
                                    className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300"
                                  >
                                    {line.sku} &times;{line.quantity}
                                  </span>
                                ))}
                                {s.itemsSnapshot.length > 4 && (
                                  <span className="text-[10px] text-slate-500">
                                    +{s.itemsSnapshot.length - 4} more
                                  </span>
                                )}
                              </div>
                            )}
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
