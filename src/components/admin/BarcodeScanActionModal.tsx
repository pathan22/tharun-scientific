import {
  AlertTriangle,
  ArrowUpRight,
  Barcode,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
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
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import { ProductImage } from '../ProductImage';
import { CameraBarcodeScanner, type CameraScanFeedback } from './CameraBarcodeScanner';
import { Code128Barcode } from './Code128Barcode';
import type {
  InventoryItem,
  OfflinePaymentMode,
  OfflineSaleRecord,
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

interface BarcodeScanActionModalProps {
  open: boolean;
  onClose: () => void;
  initialIdentifier?: string;
  autoStartCamera?: boolean;
  inventory?: InventoryItem[];
  products?: Product[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onInventoryUpdated: () => Promise<void>;
  onEditProduct: (product: Product) => void;
  onStartQuickSale: (product: Product) => void;
  onOpenInvoice?: (sale: OfflineSaleRecord) => void;
  onPrintSingleLabel: (product: Product) => Promise<void>;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export function BarcodeScanActionModal({
  open,
  onClose,
  initialIdentifier,
  autoStartCamera = false,
  inventory = [],
  products = [],
  adminFetch,
  onInventoryUpdated,
  onEditProduct,
  onStartQuickSale,
  onOpenInvoice,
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
  const [noteInput, setNoteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);

  // Multi-product single-invoice cart state for Barcode Counter Billing
  const [pendingSaleCart, setPendingSaleCart] = useState<OfflineSaleCartItem[]>([]);
  const saleCartRef = useRef<OfflineSaleCartItem[]>([]);
  saleCartRef.current = pendingSaleCart;

  const [paymentMode, setPaymentMode] = useState<OfflinePaymentMode>('cash');
  const [discountInput, setDiscountInput] = useState('0');
  const [applyGst, setApplyGst] = useState(false);
  const [generateInvoice, setGenerateInvoice] = useState(true);
  const [billRemark, setBillRemark] = useState('');
  const [showCustomerFields, setShowCustomerFields] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [customerState, setCustomerState] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');

  // Inline product picker for "Add More Products" in billing mode
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  // Completed multi-item invoice feedback & PDF trigger
  const [lastCompletedSale, setLastCompletedSale] = useState<OfflineSaleRecord | null>(null);
  const [busyInvoiceId, setBusyInvoiceId] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<CameraScanFeedback | null>(null);
  const scanSeqRef = useRef(0);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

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

  // Keep pending invoice lines synchronized with latest inventory & pricing
  useEffect(() => {
    if (inventoryById.size === 0) return;
    setPendingSaleCart((prev) =>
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

  const parsedDiscountPct = Math.max(0, Math.min(100, Number(discountInput) || 0));
  const saleTotals = useMemo(
    () => computeMultiSaleTotals(pendingSaleCart, parsedDiscountPct, applyGst),
    [pendingSaleCart, parsedDiscountPct, applyGst]
  );

  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of pendingSaleCart) {
      map.set(row.productId, row.quantity);
    }
    return map;
  }, [pendingSaleCart]);

  const pickerMatches = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const list = q
      ? inventory.filter(
          (item) =>
            item.productName.toLowerCase().includes(q) ||
            item.sku.toLowerCase().includes(q) ||
            (item.barcode || '').toLowerCase().includes(q) ||
            item.brand.toLowerCase().includes(q)
        )
      : inventory;
    return list.slice(0, 25);
  }, [inventory, pickerSearch]);

  const emitScanFeedback = (code: string, message: string, ok: boolean) => {
    scanSeqRef.current += 1;
    setScanFeedback({
      code,
      message,
      ok,
      seq: scanSeqRef.current,
    });
  };

  const addItemToPendingCart = (
    item: InventoryItem,
    gstRate: number,
    scannedLabel?: string
  ): boolean => {
    const outcome = addOrIncrementSaleCartItem(saleCartRef.current, item, gstRate, 1);
    saleCartRef.current = outcome.nextCart;
    setPendingSaleCart(outcome.nextCart);
    setLastCompletedSale(null);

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

  const resolveByCode = async (
    clean: string
  ): Promise<{ product: Product | null; item: InventoryItem | null; error?: string }> => {
    const localItem = findMatchingInventoryItem(inventory, clean);
    if (localItem) {
      const localProd = productById.get(localItem.productId) || null;
      if (localProd) {
        return { product: localProd, item: localItem };
      }
    }

    const res = await adminFetch(`/api/admin/barcodes/lookup/${encodeURIComponent(clean)}`);
    const out = (await res.json()) as {
      ok?: boolean;
      product?: Product;
      item?: InventoryItem;
      error?: string;
    };
    if (!res.ok || !out.product || !out.item) {
      return {
        product: null,
        item: null,
        error: out.error || `No product found for barcode or SKU "${clean}".`,
      };
    }
    return { product: out.product, item: out.item };
  };

  const performLookup = async (
    rawCode: string,
    options?: {
      quietNotFound?: boolean;
      addToSaleCartIfSaleMode?: boolean;
      formatLabel?: string;
    }
  ) => {
    const clean = rawCode.trim();
    if (!clean) return;
    setLookingUp(true);
    setLookupError(null);
    setNotFoundCode(null);
    setLastFeedback(null);

    const addForBilling =
      options?.addToSaleCartIfSaleMode ?? actionMode === 'sale';

    try {
      const resolved = await resolveByCode(clean);
      if (!resolved.product || !resolved.item) {
        const msg = resolved.error || `No product found for barcode or SKU "${clean}".`;
        setLookupError(msg);
        setNotFoundCode(clean);
        if (!addForBilling) {
          setMatchedProduct(null);
          setMatchedItem(null);
        } else {
          emitScanFeedback(clean, `Product Not Found: "${clean}"`, false);
        }
        if (!options?.quietNotFound) showToast(`Product Not Found: ${clean}`, 'error');
        return;
      }

      setMatchedProduct(resolved.product);
      setMatchedItem(resolved.item);
      setShowProductDetails(false);

      if (addForBilling) {
        const label = options?.formatLabel
          ? `${options.formatLabel} ${clean}`
          : clean;
        addItemToPendingCart(
          resolved.item,
          normalizeGstRate(resolved.product.gstRate, 0),
          label
        );
        setScanInput('');
        setTimeout(() => {
          scanInputRef.current?.focus();
        }, 20);
      } else {
        setQtyInput(
          actionMode === 'set_quantity' ? String(resolved.item.totalQuantity) : '1'
        );
        setNoteInput('');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Barcode lookup failed.';
      setLookupError(msg);
      if (addForBilling) {
        emitScanFeedback(clean, msg, false);
      }
      showToast(msg, 'error');
    } finally {
      setLookingUp(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setCameraOpen(false);
      setScanFeedback(null);
      return;
    }
    setLookupError(null);
    setNotFoundCode(null);
    setLastFeedback(null);
    setLastCompletedSale(null);
    setScannedFormat(null);
    setScanFeedback(null);

    if (initialIdentifier) {
      setCameraOpen(false);
      setScanInput(initialIdentifier);
      void performLookup(initialIdentifier, { quietNotFound: true, addToSaleCartIfSaleMode: false });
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
  const isSaleMode = actionMode === 'sale';

  const handleCameraDetected = (scannedCode: string, formatName?: string) => {
    const clean = scannedCode.trim();
    if (!clean) return;
    setScanInput(isSaleMode ? '' : clean);
    setScannedFormat(formatName || null);

    if (!isSaleMode) {
      setCameraOpen(false);
    }

    void performLookup(clean, {
      addToSaleCartIfSaleMode: isSaleMode,
      formatLabel: formatName,
    });
  };

  const handleCloseModal = () => {
    setCameraOpen(false);
    onClose();
  };

  const handleSwitchToSaleMode = (seedMatched = true) => {
    setActionMode('sale');
    setLookupError(null);
    setNotFoundCode(null);
    if (
      seedMatched &&
      saleCartRef.current.length === 0 &&
      matchedProduct &&
      matchedItem &&
      matchedItem.availableQuantity > 0
    ) {
      addItemToPendingCart(
        matchedItem,
        normalizeGstRate(matchedProduct.gstRate, 0),
        matchedProduct.barcode || matchedProduct.sku
      );
    }
    setTimeout(() => {
      scanInputRef.current?.focus();
    }, 30);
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

  const handleCompleteMultiSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingSaleCart.length === 0) {
      showToast('Scan or add at least one product to the pending invoice first.', 'error');
      return;
    }
    if (pendingSaleCart.length > 120) {
      showToast('Maximum 120 distinct products allowed per invoice.', 'error');
      return;
    }
    const overLine = saleTotals.lines.find((line) => line.exceedsAvailable);
    if (overLine) {
      showToast(
        `Insufficient stock for ${overLine.productName} (${overLine.sku}): requested ${overLine.quantity}, available ${overLine.availableQuantity}.`,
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
          items: pendingSaleCart.map((row) => ({
            productId: row.productId,
            quantity: row.quantity,
          })),
          transactionType: 'sale',
          paymentMode,
          customerNote: billRemark.trim() || undefined,
          discountPercent: parsedDiscountPct,
          applyGst: saleTotals.hasGstEligibleItem ? applyGst : false,
          generateInvoice,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          customerEmail: customerEmail.trim() || undefined,
          customerGstin: customerGstin.trim() || undefined,
          customerState: customerState.trim() || undefined,
          customerAddress: customerAddress.trim() || undefined,
          reason: `Barcode counter multi-item sale (${paymentMode.toUpperCase()})`,
        }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        item?: InventoryItem;
        saleRecord?: OfflineSaleRecord;
        error?: string;
      };
      if (!res.ok || !out.saleRecord) {
        throw new Error(out.error || 'Failed to complete multi-product sale.');
      }

      if (matchedItem && out.item && out.item.productId === matchedItem.productId) {
        setMatchedItem(out.item);
      }

      setCameraOpen(false);
      setScanFeedback(null);
      saleCartRef.current = [];
      setPendingSaleCart([]);
      setDiscountInput('0');
      setBillRemark('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerEmail('');
      setCustomerGstin('');
      setCustomerState('');
      setCustomerAddress('');
      setLastCompletedSale(out.saleRecord);

      const skuCount = out.saleRecord.itemsSnapshot?.length || 1;
      const msg = `Single invoice completed: ${skuCount} SKU${skuCount === 1 ? '' : 's'} (${out.saleRecord.quantity} units)${
        out.saleRecord.invoiceNumber ? ` · Invoice ${out.saleRecord.invoiceNumber}` : ` · ${out.saleRecord.receiptNumber}`
      } · Total ${formatInr(out.saleRecord.finalTotalInr ?? out.saleRecord.totalAmountInr)}.`;
      setLastFeedback(msg);
      showToast(msg, 'success');
      await onInventoryUpdated();

      setTimeout(() => {
        scanInputRef.current?.focus();
      }, 40);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Offline sale failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenInvoicePreview = async (sale: OfflineSaleRecord) => {
    setBusyInvoiceId(sale.id);
    try {
      let resolved = sale;
      if (!sale.invoiceNumber) {
        const res = await adminFetch(`/api/admin/offline-sales/${encodeURIComponent(sale.id)}/invoice`, {
          method: 'POST',
        });
        const out = (await res.json()) as { ok?: boolean; sale?: OfflineSaleRecord; error?: string };
        if (!res.ok || !out.sale) {
          throw new Error(out.error || 'Unable to generate invoice.');
        }
        resolved = out.sale;
        setLastCompletedSale(resolved);
        await onInventoryUpdated();
      }
      if (onOpenInvoice) {
        onOpenInvoice(resolved);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to open invoice.', 'error');
    } finally {
      setBusyInvoiceId(null);
    }
  };

  const handleDownloadPdf = async (sale: OfflineSaleRecord) => {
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
      await onInventoryUpdated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to download PDF.', 'error');
    } finally {
      setBusyInvoiceId(null);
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
                Barcode Scanner, Stock &amp; Multi-Product Billing
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {isSaleMode
                  ? 'Continuous Billing Mode: scan multiple products into ONE invoice.'
                  : 'Scan via phone rear camera, USB scanner, or SKU lookup.'}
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
          {/* Top Mode Bar: Always visible so user can choose Multi-Product Invoice Billing BEFORE scanning */}
          <div className="grid grid-cols-3 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl gap-1">
            <button
              type="button"
              onClick={() => {
                setActionMode('set_quantity');
                if (matchedItem) setQtyInput(String(matchedItem.totalQuantity));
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
              onClick={() => handleSwitchToSaleMode(true)}
              className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                actionMode === 'sale'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
              <span>Invoice Billing</span>
              {pendingSaleCart.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-white/20 font-mono text-[10px]">
                  {saleTotals.distinctSkus}
                </span>
              )}
            </button>
          </div>

          {/* Scan / Lookup Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setScannedFormat(null);
              void performLookup(scanInput, {
                addToSaleCartIfSaleMode: isSaleMode,
              });
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={scanInputRef}
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder={
                  isSaleMode
                    ? 'Scan barcodes one after another (USB / manual) + Enter to add to ONE invoice...'
                    : 'Scan barcode (USB / camera) or type SKU + Enter...'
                }
                className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={lookingUp || !scanInput.trim()}
                className="flex-1 sm:flex-none px-4 py-2.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 cursor-pointer"
              >
                {lookingUp ? 'Finding...' : isSaleMode ? 'Add Scan' : 'Find Product'}
              </button>
              <button
                type="button"
                onClick={() => setCameraOpen((v) => !v)}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border cursor-pointer ${
                  cameraOpen
                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300'
                    : isSaleMode
                    ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-600 text-white'
                    : 'bg-cyan-600 hover:bg-cyan-500 border-cyan-600 text-white'
                }`}
              >
                <Camera className="w-4 h-4" />
                {cameraOpen
                  ? 'Stop Camera'
                  : isSaleMode
                  ? 'Continuous Camera'
                  : 'Camera Scan'}
              </button>
            </div>
          </form>

          {/* Live Rear-Camera Scanner (Single-shot for Stock Audit, Continuous Multi-Scan for Invoice Billing) */}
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
                ? 'Continuous Invoice Barcode Scanner'
                : 'Rear Camera Barcode Scanner'
            }
            subtitle={
              isSaleMode
                ? 'Scan multiple products continuously into ONE invoice — tap Stop when finished'
                : 'Point rear camera at any EAN-13, EAN-8, UPC, or Code 128 label'
            }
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
                    No duplicate or placeholder product was created. Existing invoice items remain unchanged.
                  </p>
                </div>
              </div>
              {!cameraOpen && (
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
              )}
            </div>
          )}

          {/* Completed Single Invoice Banner */}
          {lastCompletedSale && (
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2.5 text-xs text-emerald-950 dark:text-emerald-200">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">
                      Single Multi-Product Invoice Confirmed ·{' '}
                      <span className="font-mono">{lastCompletedSale.receiptNumber}</span>
                      {lastCompletedSale.invoiceNumber && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-200/70 dark:bg-emerald-900 font-mono text-[10px]">
                          INV: {lastCompletedSale.invoiceNumber}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      {lastCompletedSale.itemsSnapshot?.length || 1} SKU
                      {(lastCompletedSale.itemsSnapshot?.length || 1) === 1 ? '' : 's'} · Total Qty:{' '}
                      {lastCompletedSale.quantity} · Grand Total:{' '}
                      <span className="font-mono font-bold">
                        {formatInr(lastCompletedSale.finalTotalInr ?? lastCompletedSale.totalAmountInr)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onOpenInvoice && (
                    <button
                      type="button"
                      disabled={busyInvoiceId === lastCompletedSale.id}
                      onClick={() => handleOpenInvoicePreview(lastCompletedSale)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-semibold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      View / Print Invoice
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyInvoiceId === lastCompletedSale.id}
                    onClick={() => handleDownloadPdf(lastCompletedSale)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0891B2] text-white font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {busyInvoiceId === lastCompletedSale.id ? 'Generating...' : 'Download PDF'}
                  </button>
                </div>
              </div>

              {lastCompletedSale.itemsSnapshot && lastCompletedSale.itemsSnapshot.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-6">
                  {lastCompletedSale.itemsSnapshot.map((line) => (
                    <span
                      key={line.productId}
                      className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 border border-emerald-300 dark:border-emerald-800 text-[10px] font-mono"
                    >
                      {line.name} ({line.sku}) &times; {line.quantity} ={' '}
                      {formatInr(line.lineTotalInr)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {lastFeedback && !lastCompletedSale && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span className="font-medium">{lastFeedback}</span>
            </div>
          )}

          {/* ======================== MULTI-PRODUCT INVOICE BILLING VIEW ======================== */}
          {isSaleMode ? (
            <form
              onSubmit={handleCompleteMultiSale}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-4 text-xs"
            >
              {/* Pending Single Invoice Header + Add More Products */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-700">
                <div>
                  <div className="font-display text-sm font-bold text-[#0F2547] dark:text-slate-100 flex items-center gap-2">
                    <span>Pending Single Invoice Cart</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-mono text-[11px]">
                      {saleTotals.distinctSkus} product{saleTotals.distinctSkus === 1 ? '' : 's'} ·{' '}
                      {saleTotals.totalUnits} unit{saleTotals.totalUnits === 1 ? '' : 's'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Scan barcodes continuously or search products. All items bill under ONE invoice number.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {inventory.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowProductPicker((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-600 dark:border-cyan-500 text-[#0891B2] dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 font-semibold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {showProductPicker ? 'Hide Catalogue' : 'Add More Products'}
                    </button>
                  )}
                  {pendingSaleCart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        saleCartRef.current = [];
                        setPendingSaleCart([]);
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

              {/* Optional Inline Search & Add More Products Picker */}
              {showProductPicker && inventory.length > 0 && (
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={pickerSearch}
                      onChange={(e) => setPickerSearch(e.target.value)}
                      placeholder="Filter products by name, SKU, or brand..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {pickerMatches.length === 0 ? (
                      <div className="py-3 text-center text-slate-500">No matching products.</div>
                    ) : (
                      pickerMatches.map((item) => {
                        const inCartQty = cartQtyMap.get(item.productId) || 0;
                        const out = item.availableQuantity <= 0;
                        const prod = productById.get(item.productId);
                        return (
                          <button
                            key={item.productId}
                            type="button"
                            disabled={out}
                            onClick={() =>
                              addItemToPendingCart(
                                item,
                                prod ? normalizeGstRate(prod.gstRate, 0) : 0
                              )
                            }
                            className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 ${
                              out
                                ? 'opacity-50 cursor-not-allowed'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F2547] dark:text-slate-100 truncate">
                                {item.productName}{' '}
                                {inCartQty > 0 && (
                                  <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-600 text-white font-mono text-[10px]">
                                    &times;{inCartQty}
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                {item.sku} · {formatInr(item.priceInr)} · Stock {item.availableQuantity}
                              </div>
                            </div>
                            <span className="shrink-0 px-2 py-0.5 rounded bg-[#0F2547] dark:bg-cyan-600 text-white font-semibold text-[10px]">
                              {out ? 'Out' : inCartQty > 0 ? '+1' : '+ Add'}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Scanned Cart Line Items */}
              {pendingSaleCart.length === 0 ? (
                <div className="py-6 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900/60 space-y-1.5">
                  <div className="font-semibold text-slate-700 dark:text-slate-200">
                    Pending invoice cart is empty
                  </div>
                  <div className="text-[11px] max-w-md mx-auto">
                    Tap <span className="font-semibold">Continuous Camera</span> to scan 1, 10, or 50+ products into one invoice, scan with USB scanner above, or click{' '}
                    <span className="font-semibold">Add More Products</span>.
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

                      <div className="flex items-center justify-between sm:justify-end gap-2 pl-7 sm:pl-0 shrink-0">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Decrease quantity for ${line.productName}`}
                            onClick={() => {
                              const next =
                                line.quantity <= 1
                                  ? removeSaleCartItem(saleCartRef.current, line.productId)
                                  : updateSaleCartItemQuantity(
                                      saleCartRef.current,
                                      line.productId,
                                      line.quantity - 1
                                    );
                              saleCartRef.current = next;
                              setPendingSaleCart(next);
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
                              const next = updateSaleCartItemQuantity(
                                saleCartRef.current,
                                line.productId,
                                nextVal
                              );
                              saleCartRef.current = next;
                              setPendingSaleCart(next);
                            }}
                            className="w-16 text-center font-mono font-bold text-xs py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            aria-label={`Increase quantity for ${line.productName}`}
                            disabled={line.quantity >= line.availableQuantity}
                            onClick={() => {
                              const next = updateSaleCartItemQuantity(
                                saleCartRef.current,
                                line.productId,
                                line.quantity + 1
                              );
                              saleCartRef.current = next;
                              setPendingSaleCart(next);
                            }}
                            className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="w-24 text-right font-mono font-bold text-[#0F2547] dark:text-cyan-300">
                          {formatInr(line.lineTotalInr)}
                        </div>

                        <button
                          type="button"
                          aria-label={`Remove ${line.productName}`}
                          onClick={() => {
                            const next = removeSaleCartItem(saleCartRef.current, line.productId);
                            saleCartRef.current = next;
                            setPendingSaleCart(next);
                          }}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Billing Controls & Totals */}
              {pendingSaleCart.length > 0 && (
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
                        Buyer / Bill Remark
                      </label>
                      <input
                        type="text"
                        value={billRemark}
                        onChange={(e) => setBillRemark(e.target.value)}
                        placeholder="Walk-in lab / college"
                        className="w-full px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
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

                  <div className="border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowCustomerFields((v) => !v)}
                      className="w-full px-3.5 py-2 flex items-center justify-between text-left font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <span>Customer &amp; Billing Details (Optional)</span>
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
                          placeholder="State"
                          className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                        <input
                          value={customerAddress}
                          onChange={(e) => setCustomerAddress(e.target.value)}
                          placeholder="Address / City"
                          className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    )}
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <div className="flex flex-wrap gap-3 text-slate-600 dark:text-slate-300">
                      <span>Items: {saleTotals.distinctSkus} ({saleTotals.totalUnits} units)</span>
                      <span>Gross: {formatInr(saleTotals.grossInr)}</span>
                      {saleTotals.discountAmountInr > 0 && (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          Discount ({saleTotals.discountPercent}%): -{formatInr(saleTotals.discountAmountInr)}
                        </span>
                      )}
                      {saleTotals.gstInr > 0 && <span>GST: +{formatInr(saleTotals.gstInr)}</span>}
                    </div>
                    <div className="text-sm font-bold text-[#0F2547] dark:text-cyan-300">
                      Grand Total: {formatInr(saleTotals.finalTotalInr)}
                    </div>
                  </div>
                </>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submitting || pendingSaleCart.length === 0 || saleTotals.anyExceedsAvailable}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-xl text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-700"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {submitting
                    ? 'Saving Invoice...'
                    : generateInvoice
                    ? `Complete Sale & Generate Invoice (${saleTotals.distinctSkus} SKU${
                        saleTotals.distinctSkus === 1 ? '' : 's'
                      } · ${saleTotals.totalUnits} qty)`
                    : `Complete Sale (${saleTotals.distinctSkus} SKU${
                        saleTotals.distinctSkus === 1 ? '' : 's'
                      } · ${saleTotals.totalUnits} qty)`}
                </button>
              </div>
            </form>
          ) : matchedProduct && matchedItem ? (
            /* ======================== SINGLE-PRODUCT STOCK INSPECTION & UPDATE ======================== */
            <div className="space-y-4">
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
                  Bill this item with additional scanned products in a single counter invoice:
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleSwitchToSaleMode(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    Add to Multi-Product Invoice
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCameraOpen(false);
                      onStartQuickSale(matchedProduct);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-600 text-emerald-800 dark:text-emerald-200 text-xs font-semibold cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Open Full Quick Sale
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleStockAdjustmentSubmit}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 bg-white dark:bg-slate-900"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      {actionMode === 'set_quantity'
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
                        max={100000}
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

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Update Reason / Batch
                    </label>
                    <input
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Shelf count / restock"
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {actionMode === 'set_quantity' && reserved > 0 && (
                      <span>Includes {reserved} online reserved unit(s)</span>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      (actionMode === 'stock_in' ? validQty <= 0 : validQty < 0)
                    }
                    className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-xl text-white cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-700 bg-[#0F2547] dark:bg-cyan-600 hover:bg-[#163361] dark:hover:bg-cyan-500"
                  >
                    {actionMode === 'set_quantity' ? (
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
          ) : (
            !lookupError &&
            !cameraOpen && (
              <div className="p-6 sm:p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-3">
                <Barcode className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-sm font-semibold text-[#0F2547] dark:text-slate-100">
                  Ready to Scan Barcode
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Tap Camera Scan to update stock, or switch to{' '}
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Invoice Billing
                  </span>{' '}
                  to scan multiple products continuously into ONE single invoice.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    Open Camera Scanner
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleSwitchToSaleMode(false);
                      setCameraOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl cursor-pointer"
                  >
                    <ShoppingBag className="w-4 h-4" />
                    Start Multi-Product Invoice Scan
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
