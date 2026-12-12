import {
  CreditCard,
  Download,
  Edit3,
  FileText,
  Loader2,
  PackageCheck,
  Paperclip,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import type {
  Order,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderPaymentMethod,
  PurchaseOrderStatus,
} from '../../types/store';
import {
  PURCHASE_ORDER_STATUSES,
  recalculatePurchaseOrderFinancials,
} from '../../utils/purchaseOrders';
import { formatInr } from '../ProductCard';

interface PurchaseOrdersPanelProps {
  purchaseOrders: PurchaseOrder[];
  products: Product[];
  orders: Order[];
  onPurchaseOrdersChange: (next: PurchaseOrder[]) => void;
}

const PAYMENT_METHODS: PurchaseOrderPaymentMethod[] = [
  'Bank Transfer / NEFT',
  'UPI',
  'Cash',
  'Cheque',
  'Card',
  'Other',
];

const PO_STATUS_COLOR: Record<PurchaseOrderStatus, string> = {
  Draft: 'text-slate-600 dark:text-slate-400',
  Received: 'text-sky-700 dark:text-sky-400',
  Confirmed: 'text-indigo-700 dark:text-indigo-400',
  Processing: 'text-cyan-700 dark:text-cyan-400',
  'Partially Delivered': 'text-orange-700 dark:text-orange-400',
  'Fully Delivered': 'text-teal-700 dark:text-teal-400',
  'Partially Paid': 'text-amber-700 dark:text-amber-400',
  'Fully Paid': 'text-emerald-700 dark:text-emerald-400',
  Cancelled: 'text-rose-700 dark:text-rose-400',
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

interface DraftPoForm {
  id?: string;
  poNumber: string;
  poDate: string;
  quotationNumber: string;
  quotationDate: string;
  linkedQuoteOrderId: string;
  customerName: string;
  customerContact: string;
  customerPhone: string;
  customerEmail: string;
  customerGstin: string;
  deliveryAddress: string;
  expectedDeliveryDate: string;
  paymentTerms: string;
  notes: string;
  status: PurchaseOrderStatus;
  items: Array<Partial<PurchaseOrderItem>>;
}

function createEmptyPoForm(): DraftPoForm {
  return {
    poNumber: '',
    poDate: todayIso(),
    quotationNumber: '',
    quotationDate: '',
    linkedQuoteOrderId: '',
    customerName: '',
    customerContact: '',
    customerPhone: '',
    customerEmail: '',
    customerGstin: '',
    deliveryAddress: '',
    expectedDeliveryDate: '',
    paymentTerms: '30 Days Net / Institutional Billing',
    notes: '',
    status: 'Received',
    items: [
      {
        id: `po-item-${Date.now()}`,
        productName: '',
        sku: '',
        description: '',
        orderedQuantity: 1,
        unit: 'Nos',
        rateInr: 0,
        gstPercent: 18,
        discountPercent: 0,
        deliveredQuantity: 0,
      },
    ],
  };
}

export function PurchaseOrdersPanel({
  purchaseOrders,
  products,
  orders,
  onPurchaseOrdersChange,
}: PurchaseOrdersPanelProps) {
  const { adminFetch, adminUploadFormData, showToast } = useStore();
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PurchaseOrderStatus>('all');
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'items' | 'payments' | 'documents'>('items');

  // Create / Edit Modal
  const [showEditor, setShowEditor] = useState(false);
  const [editorForm, setEditorForm] = useState<DraftPoForm>(createEmptyPoForm);
  const [savingPo, setSavingPo] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');

  // Payment entry state
  const [pmtDate, setPmtDate] = useState(todayIso);
  const [pmtAmount, setPmtAmount] = useState('');
  const [pmtMethod, setPmtMethod] = useState<PurchaseOrderPaymentMethod>('Bank Transfer / NEFT');
  const [pmtReference, setPmtReference] = useState('');
  const [pmtNotes, setPmtNotes] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  // Delivery entry state
  const [deliveryQtyMap, setDeliveryQtyMap] = useState<Record<string, string>>({});
  const [deliveryDate, setDeliveryDate] = useState(todayIso);
  const [deliveryChallan, setDeliveryChallan] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [savingDelivery, setSavingDelivery] = useState(false);

  // Attachment upload state
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  const selectedPo = useMemo(
    () => purchaseOrders.find((p) => p.id === selectedPoId) || null,
    [purchaseOrders, selectedPoId]
  );

  const quoteOrders = useMemo(
    () => orders.filter((o) => !o.isDeleted && (o.paymentMethod === 'quote_request' || o.poNumber)),
    [orders]
  );

  const kpis = useMemo(() => {
    let totalValue = 0;
    let totalReceived = 0;
    let totalBalance = 0;
    let pendingUnits = 0;
    for (const po of purchaseOrders) {
      if (po.status === 'Cancelled') continue;
      totalValue += po.grandTotalInr;
      totalReceived += po.amountReceivedInr;
      totalBalance += po.balanceDueInr;
      for (const it of po.items) pendingUnits += it.remainingQuantity;
    }
    return {
      count: purchaseOrders.length,
      totalValue,
      totalReceived,
      totalBalance,
      pendingUnits,
    };
  }, [purchaseOrders]);

  const filteredPos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return purchaseOrders.filter((po) => {
      if (statusFilter !== 'all' && po.status !== statusFilter) return false;
      if (
        q &&
        !po.poNumber.toLowerCase().includes(q) &&
        !(po.quotationNumber || '').toLowerCase().includes(q) &&
        !po.customerName.toLowerCase().includes(q) &&
        !(po.customerGstin || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [purchaseOrders, searchQuery, statusFilter]);

  const editorCalc = useMemo(
    () => recalculatePurchaseOrderFinancials(editorForm.items, [], editorForm.status),
    [editorForm.items, editorForm.status]
  );

  const catalogMatches = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [products, catalogSearch]);

  const upsertLocalPo = (saved: PurchaseOrder) => {
    const exists = purchaseOrders.some((p) => p.id === saved.id);
    const next = exists
      ? purchaseOrders.map((p) => (p.id === saved.id ? saved : p))
      : [saved, ...purchaseOrders];
    onPurchaseOrdersChange(next);
  };

  const openCreateModal = () => {
    setEditorForm(createEmptyPoForm());
    setCatalogSearch('');
    setShowEditor(true);
  };

  const openEditModal = (po: PurchaseOrder) => {
    setEditorForm({
      id: po.id,
      poNumber: po.poNumber,
      poDate: po.poDate,
      quotationNumber: po.quotationNumber || '',
      quotationDate: po.quotationDate || '',
      linkedQuoteOrderId: po.linkedQuoteOrderId || '',
      customerName: po.customerName,
      customerContact: po.customerContact || '',
      customerPhone: po.customerPhone || '',
      customerEmail: po.customerEmail || '',
      customerGstin: po.customerGstin || '',
      deliveryAddress: po.deliveryAddress || '',
      expectedDeliveryDate: po.expectedDeliveryDate || '',
      paymentTerms: po.paymentTerms || '',
      notes: po.notes || '',
      status: po.status,
      items: po.items.map((it) => ({ ...it })),
    });
    setCatalogSearch('');
    setShowEditor(true);
  };

  const handleLinkQuoteOrder = (orderId: string) => {
    const matched = quoteOrders.find((o) => o.id === orderId);
    if (!matched) {
      setEditorForm((prev) => ({ ...prev, linkedQuoteOrderId: '' }));
      return;
    }
    const addr = matched.shippingAddress;
    const addrStr = [addr?.line1, addr?.line2, addr?.city, addr?.state, addr?.pinCode]
      .filter(Boolean)
      .join(', ');
    setEditorForm((prev) => ({
      ...prev,
      linkedQuoteOrderId: matched.id,
      quotationNumber: prev.quotationNumber || matched.orderNumber,
      quotationDate: prev.quotationDate || matched.createdAt.slice(0, 10),
      customerName: prev.customerName || matched.customerName,
      customerPhone: prev.customerPhone || matched.customerPhone,
      customerEmail: prev.customerEmail || matched.customerEmail,
      customerGstin: prev.customerGstin || matched.customerGstin || '',
      deliveryAddress: prev.deliveryAddress || addrStr,
      items:
        prev.items.length === 1 && !prev.items[0].productName
          ? matched.items.map((it, idx) => ({
              id: `po-q-${idx + 1}`,
              productId: it.productId,
              productName: it.name,
              sku: it.sku,
              description: it.packagingSize || '',
              orderedQuantity: it.quantity,
              unit: 'Nos',
              rateInr: it.unitPriceInr,
              gstPercent: it.gstRate ?? 18,
              discountPercent: 0,
              deliveredQuantity: 0,
            }))
          : prev.items,
    }));
  };

  const addProductFromCatalogToPo = (p: Product) => {
    setEditorForm((prev) => {
      const cleanedExisting = prev.items.filter((it) => String(it.productName || '').trim().length > 0);
      return {
        ...prev,
        items: [
          ...cleanedExisting,
          {
            id: `po-item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            productId: p.id,
            productName: p.name,
            sku: p.sku || '',
            description: p.packagingSize || '',
            orderedQuantity: 1,
            unit: 'Nos',
            rateInr: p.priceInr || 0,
            gstPercent: p.gstRate ?? 18,
            discountPercent: 0,
            deliveredQuantity: 0,
          },
        ],
      };
    });
    setCatalogSearch('');
  };

  const handleSavePo = async () => {
    if (!editorForm.poNumber.trim()) {
      showToast('Enter a PO Number.', 'error');
      return;
    }
    if (!editorForm.customerName.trim()) {
      showToast('Enter Customer / Organization Name.', 'error');
      return;
    }
    const validItems = editorForm.items.filter((it) => String(it.productName || '').trim().length > 0);
    if (validItems.length === 0) {
      showToast('Add at least one product to the Purchase Order.', 'error');
      return;
    }

    setSavingPo(true);
    try {
      const isEdit = Boolean(editorForm.id);
      const url = isEdit
        ? `/api/admin/purchase-orders/${editorForm.id}`
        : '/api/admin/purchase-orders';
      const res = await adminFetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...editorForm,
          items: validItems,
        }),
      });
      const data = (await res.json()) as { purchaseOrder?: PurchaseOrder; error?: string };
      if (!res.ok || !data.purchaseOrder) {
        showToast(data.error || 'Failed to save Purchase Order.', 'error');
        return;
      }

      upsertLocalPo(data.purchaseOrder);
      setSelectedPoId(data.purchaseOrder.id);
      setShowEditor(false);
      showToast(`Purchase Order ${data.purchaseOrder.poNumber} saved.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingPo(false);
    }
  };

  const handleAddPayment = async () => {
    if (!selectedPo) return;
    const amt = Number(pmtAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast('Enter a valid positive payment amount.', 'error');
      return;
    }

    setSavingPayment(true);
    try {
      const res = await adminFetch(`/api/admin/purchase-orders/${selectedPo.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: pmtDate || todayIso(),
          amountInr: amt,
          method: pmtMethod,
          reference: pmtReference,
          notes: pmtNotes,
        }),
      });
      const data = (await res.json()) as { purchaseOrder?: PurchaseOrder; error?: string };
      if (!res.ok || !data.purchaseOrder) {
        showToast(data.error || 'Could not add payment.', 'error');
        return;
      }
      upsertLocalPo(data.purchaseOrder);
      setPmtAmount('');
      setPmtReference('');
      setPmtNotes('');
      showToast(`Payment of ${formatInr(amt)} recorded.`, 'success');
    } finally {
      setSavingPayment(false);
    }
  };

  const handleDeletePayment = async (paymentId: string) => {
    if (!selectedPo || !window.confirm('Remove this payment entry?')) return;
    const res = await adminFetch(
      `/api/admin/purchase-orders/${selectedPo.id}/payments/${paymentId}`,
      { method: 'DELETE' }
    );
    const data = (await res.json()) as { purchaseOrder?: PurchaseOrder; error?: string };
    if (!res.ok || !data.purchaseOrder) {
      showToast(data.error || 'Could not delete payment.', 'error');
      return;
    }
    upsertLocalPo(data.purchaseOrder);
    showToast('Payment entry removed and balance recalculated.', 'info');
  };

  const handleRecordPoDelivery = async () => {
    if (!selectedPo) return;
    const deliveries = Object.entries(deliveryQtyMap)
      .map(([itemId, val]) => ({ itemId, quantityDelivered: Number(val) || 0 }))
      .filter((d) => d.quantityDelivered > 0);
    if (deliveries.length === 0) {
      showToast('Enter a delivered quantity for at least one product.', 'error');
      return;
    }

    setSavingDelivery(true);
    try {
      const res = await adminFetch(`/api/admin/purchase-orders/${selectedPo.id}/deliveries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveries,
          date: deliveryDate || todayIso(),
          challanOrRef: deliveryChallan,
          note: deliveryNote,
        }),
      });
      const data = (await res.json()) as { purchaseOrder?: PurchaseOrder; error?: string };
      if (!res.ok || !data.purchaseOrder) {
        showToast(data.error || 'Could not record delivery.', 'error');
        return;
      }
      upsertLocalPo(data.purchaseOrder);
      setDeliveryQtyMap({});
      setDeliveryChallan('');
      setDeliveryNote('');
      showToast('PO delivery recorded.', 'success');
    } finally {
      setSavingDelivery(false);
    }
  };

  const handleUploadAttachment = async (file: File | null) => {
    if (!selectedPo || !file) return;
    setUploadingAttachment(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await adminUploadFormData<{ purchaseOrder?: PurchaseOrder; error?: string }>(
        `/api/admin/purchase-orders/${selectedPo.id}/attachments`,
        fd
      );
      if (!res.ok || !res.data?.purchaseOrder) {
        showToast(res.data?.error || 'Could not upload PO document.', 'error');
        return;
      }
      upsertLocalPo(res.data.purchaseOrder);
      showToast(`Uploaded ${file.name}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploadingAttachment(false);
      if (attachmentInputRef.current) attachmentInputRef.current.value = '';
    }
  };

  const handleDeleteAttachment = async (attachmentId: string) => {
    if (!selectedPo || !window.confirm('Delete this attached customer PO file?')) return;
    const res = await adminFetch(
      `/api/admin/purchase-orders/${selectedPo.id}/attachments/${attachmentId}`,
      { method: 'DELETE' }
    );
    const data = (await res.json()) as { purchaseOrder?: PurchaseOrder; error?: string };
    if (!res.ok || !data.purchaseOrder) {
      showToast(data.error || 'Failed to delete attachment.', 'error');
      return;
    }
    upsertLocalPo(data.purchaseOrder);
    showToast('Attachment removed.', 'info');
  };

  const openProtectedFile = async (url: string, downloadFilename?: string) => {
    try {
      const res = await adminFetch(url);
      if (!res.ok) {
        showToast('Could not load document.', 'error');
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      if (downloadFilename) {
        a.download = downloadFilename;
      } else {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
    } catch {
      showToast('Failed to open document.', 'error');
    }
  };

  const handleDeletePo = async (po: PurchaseOrder) => {
    if (!window.confirm(`Delete Purchase Order ${po.poNumber} for ${po.customerName}?`)) return;
    const res = await adminFetch(`/api/admin/purchase-orders/${po.id}`, { method: 'DELETE' });
    if (!res.ok) {
      showToast('Failed to delete Purchase Order.', 'error');
      return;
    }
    onPurchaseOrdersChange(purchaseOrders.filter((p) => p.id !== po.id));
    if (selectedPoId === po.id) setSelectedPoId(null);
    showToast(`Purchase Order ${po.poNumber} deleted.`, 'info');
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Purchase Orders</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {kpis.count}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total PO Value</div>
          <div className="font-mono tabular-nums text-xl font-bold text-[#0F2547] dark:text-slate-100 mt-1">
            {formatInr(kpis.totalValue)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Amount Received</div>
          <div className="font-mono tabular-nums text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
            {formatInr(kpis.totalReceived)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Balance Receivable</div>
          <div className="font-mono tabular-nums text-xl font-bold text-amber-700 dark:text-amber-400 mt-1">
            {formatInr(kpis.totalBalance)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Remaining Units</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#0891B2] dark:text-cyan-400 mt-1">
            {kpis.pendingUnits}
          </div>
        </div>
      </div>

      {/* PO Directory Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search PO #, Quotation #, Customer..."
                className="pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 w-64"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Statuses</option>
              {PURCHASE_ORDER_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create Purchase Order
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">PO Number / Date</th>
                <th className="py-3 px-4">Quotation Ref</th>
                <th className="py-3 px-4">Customer / Organization</th>
                <th className="py-3 px-4">Delivery</th>
                <th className="py-3 px-4 text-right">Grand Total</th>
                <th className="py-3 px-4 text-right">Received / Balance</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredPos.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    No Purchase Orders found. Click &ldquo;Create Purchase Order&rdquo; to record a customer PO.
                  </td>
                </tr>
              ) : (
                filteredPos.map((po) => {
                  const ordQty = po.items.reduce((s, i) => s + i.orderedQuantity, 0);
                  const delQty = po.items.reduce((s, i) => s + i.deliveredQuantity, 0);
                  return (
                    <tr
                      key={po.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        selectedPoId === po.id ? 'bg-cyan-50/40 dark:bg-cyan-950/20' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {po.poNumber}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">{po.poDate}</div>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-600 dark:text-slate-400">
                        <div>{po.quotationNumber || '-'}</div>
                        {po.quotationDate && <div className="text-[11px] text-slate-400">{po.quotationDate}</div>}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {po.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {po.customerGstin || po.customerPhone || 'Institutional buyer'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        <div>
                          {delQty} / {ordQty} delivered
                        </div>
                        {po.expectedDeliveryDate && (
                          <div className="text-[11px] text-slate-400">Due: {po.expectedDeliveryDate}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatInr(po.grandTotalInr)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        <div className="text-emerald-700 dark:text-emerald-400">
                          Paid: {formatInr(po.amountReceivedInr)}
                        </div>
                        <div
                          className={
                            po.balanceDueInr > 0
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-slate-400'
                          }
                        >
                          Due: {formatInr(po.balanceDueInr)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`text-xs font-semibold ${PO_STATUS_COLOR[po.status]}`}>
                          {po.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPoId(po.id);
                              setDetailTab('items');
                              setDeliveryQtyMap({});
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 rounded-lg cursor-pointer"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(po)}
                            className="p-1.5 text-slate-500 hover:text-[#0891B2] rounded-lg cursor-pointer"
                            title="Edit PO"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openProtectedFile(
                                `/api/admin/purchase-orders/${po.id}/pdf?download=1`,
                                `PO-${po.poNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                              )
                            }
                            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 rounded-lg cursor-pointer"
                            title="Download PO PDF"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePo(po)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                            title="Delete PO"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* PO Detail Workspace */}
      {selectedPo && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
                <h3 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                  PO #{selectedPo.poNumber} — {selectedPo.customerName}
                </h3>
                <span className={`text-xs font-semibold ${PO_STATUS_COLOR[selectedPo.status]}`}>
                  · {selectedPo.status}
                </span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-x-4 gap-y-1 font-mono">
                <span>PO Date: {selectedPo.poDate}</span>
                {selectedPo.quotationNumber && <span>Quote: {selectedPo.quotationNumber}</span>}
                {selectedPo.customerGstin && <span>GSTIN: {selectedPo.customerGstin}</span>}
                {selectedPo.expectedDeliveryDate && (
                  <span>Expected Delivery: {selectedPo.expectedDeliveryDate}</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openEditModal(selectedPo)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit PO
              </button>
              <button
                type="button"
                onClick={() => openProtectedFile(`/api/admin/purchase-orders/${selectedPo.id}/pdf`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  openProtectedFile(
                    `/api/admin/purchase-orders/${selectedPo.id}/pdf?download=1`,
                    `PO-${selectedPo.poNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download PDF
              </button>
              <button
                type="button"
                onClick={() => setSelectedPoId(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Financial Summary Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 font-mono tabular-nums">
            <div>
              <div className="text-[11px] font-sans text-slate-500">Subtotal</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {formatInr(selectedPo.subtotalInr)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">Discount</div>
              <div className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                - {formatInr(selectedPo.totalDiscountInr)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">Total GST</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {formatInr(selectedPo.totalGstInr)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">Grand Total</div>
              <div className="text-sm font-bold text-[#0F2547] dark:text-cyan-300">
                {formatInr(selectedPo.grandTotalInr)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">Amount Received</div>
              <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                {formatInr(selectedPo.amountReceivedInr)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">Balance Due</div>
              <div
                className={`text-sm font-bold ${
                  selectedPo.balanceDueInr > 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {formatInr(selectedPo.balanceDueInr)}
              </div>
            </div>
          </div>

          {/* Detail Sub-tabs */}
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <button
              type="button"
              onClick={() => setDetailTab('items')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                detailTab === 'items'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <PackageCheck className="w-3.5 h-3.5" />
              Items & Partial Deliveries ({selectedPo.items.length})
            </button>
            <button
              type="button"
              onClick={() => setDetailTab('payments')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                detailTab === 'payments'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              Payments ({selectedPo.payments.length})
            </button>
            <button
              type="button"
              onClick={() => setDetailTab('documents')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                detailTab === 'documents'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Paperclip className="w-3.5 h-3.5" />
              Customer PO Files ({selectedPo.attachments.length})
            </button>
          </div>

          {/* TAB 1: Items & Partial Deliveries */}
          {detailTab === 'items' && (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="py-2 pr-3">Product / SKU</th>
                      <th className="py-2 px-2 text-right">Ordered</th>
                      <th className="py-2 px-2 text-right">Delivered</th>
                      <th className="py-2 px-2 text-right">Remaining</th>
                      <th className="py-2 px-2 text-right">Rate</th>
                      <th className="py-2 px-2 text-right">Disc</th>
                      <th className="py-2 px-2 text-right">GST</th>
                      <th className="py-2 px-2 text-right">Line Total</th>
                      <th className="py-2 pl-2 text-right w-28">Deliver Now</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    {selectedPo.items.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2.5 pr-3 font-sans">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {it.productName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {[it.sku ? `SKU: ${it.sku}` : '', it.unit, it.description]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right">{it.orderedQuantity}</td>
                        <td className="py-2.5 px-2 text-right text-emerald-700 dark:text-emerald-400">
                          {it.deliveredQuantity}
                        </td>
                        <td className="py-2.5 px-2 text-right text-amber-700 dark:text-amber-400 font-semibold">
                          {it.remainingQuantity}
                        </td>
                        <td className="py-2.5 px-2 text-right">{formatInr(it.rateInr)}</td>
                        <td className="py-2.5 px-2 text-right text-slate-500">
                          {it.discountPercent > 0 ? `${it.discountPercent}%` : '-'}
                        </td>
                        <td className="py-2.5 px-2 text-right text-slate-500">{it.gstPercent}%</td>
                        <td className="py-2.5 px-2 text-right font-semibold text-slate-900 dark:text-slate-100">
                          {formatInr(it.totalAmountInr)}
                        </td>
                        <td className="py-2.5 pl-2 text-right">
                          {it.remainingQuantity > 0 ? (
                            <input
                              type="number"
                              min={0}
                              max={it.remainingQuantity}
                              value={deliveryQtyMap[it.id] || ''}
                              onChange={(e) =>
                                setDeliveryQtyMap((prev) => ({ ...prev, [it.id]: e.target.value }))
                              }
                              placeholder="0"
                              className="w-20 px-2 py-1 text-right text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                            />
                          ) : (
                            <span className="font-sans text-xs text-emerald-600 dark:text-emerald-400">
                              Fulfilled
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {selectedPo.items.some((i) => i.remainingQuantity > 0) && (
                <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Delivery Date
                    </label>
                    <input
                      type="date"
                      value={deliveryDate}
                      onChange={(e) => setDeliveryDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      DC / Challan Ref
                    </label>
                    <input
                      type="text"
                      value={deliveryChallan}
                      onChange={(e) => setDeliveryChallan(e.target.value)}
                      placeholder="e.g. DC-2026-014"
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Note
                    </label>
                    <input
                      type="text"
                      value={deliveryNote}
                      onChange={(e) => setDeliveryNote(e.target.value)}
                      placeholder="Partial batch 1..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savingDelivery}
                    onClick={handleRecordPoDelivery}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {savingDelivery ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackageCheck className="w-3.5 h-3.5" />}
                    Record PO Delivery
                  </button>
                </div>
              )}

              {selectedPo.deliveries.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Delivery Log ({selectedPo.deliveries.length})
                  </div>
                  <div className="space-y-1.5">
                    {selectedPo.deliveries.map((d) => (
                      <div
                        key={d.id}
                        className="text-xs bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {d.items.map((x) => `${x.productName} × ${x.quantityDelivered}`).join(', ')}
                          </div>
                          {(d.challanOrRef || d.note) && (
                            <div className="text-slate-500 mt-0.5">
                              {[d.challanOrRef ? `Ref: ${d.challanOrRef}` : '', d.note]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 shrink-0">
                          {d.date} · {d.recordedBy}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Payments Ledger */}
          {detailTab === 'payments' && (
            <div className="space-y-4">
              <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={pmtDate}
                    onChange={(e) => setPmtDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Amount Received (₹) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={pmtAmount}
                    onChange={(e) => setPmtAmount(e.target.value)}
                    placeholder={String(selectedPo.balanceDueInr || '')}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={pmtMethod}
                    onChange={(e) => setPmtMethod(e.target.value as PurchaseOrderPaymentMethod)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    UTR / Cheque / Ref
                  </label>
                  <input
                    type="text"
                    value={pmtReference}
                    onChange={(e) => setPmtReference(e.target.value)}
                    placeholder="Transaction ref"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Notes
                  </label>
                  <input
                    type="text"
                    value={pmtNotes}
                    onChange={(e) => setPmtNotes(e.target.value)}
                    placeholder="Part payment 1..."
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={savingPayment}
                  onClick={handleAddPayment}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {savingPayment ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Add Payment
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 px-3">Method</th>
                      <th className="py-2 px-3">Reference / Notes</th>
                      <th className="py-2 px-3">Recorded By</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                      <th className="py-2 pl-3 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedPo.payments.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                          No payments recorded for this PO yet.
                        </td>
                      </tr>
                    ) : (
                      selectedPo.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2.5 pr-3 font-mono">{p.date}</td>
                          <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                            {p.method}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                            {[p.reference, p.notes].filter(Boolean).join(' · ') || '-'}
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-500">{p.recordedBy}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatInr(p.amountInr)}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeletePayment(p.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Customer PO Attachments */}
          {detailTab === 'documents' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Original Customer Purchase Order Documents
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Attach signed PDF or scanned images of the customer&apos;s PO (persisted securely in Cloudflare R2 private storage).
                  </p>
                </div>
                <div>
                  <input
                    ref={attachmentInputRef}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => handleUploadAttachment(e.target.files?.[0] || null)}
                  />
                  <button
                    type="button"
                    disabled={uploadingAttachment}
                    onClick={() => attachmentInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {uploadingAttachment ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    Upload Customer PO PDF / Image
                  </button>
                </div>
              </div>

              {selectedPo.attachments.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  No original customer PO documents uploaded yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {selectedPo.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="p-3.5 flex items-center justify-between gap-3 bg-white dark:bg-slate-900"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {att.filename}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {(att.sizeBytes / 1024).toFixed(1)} KB · Uploaded {att.uploadedAt.slice(0, 10)} by{' '}
                          {att.uploadedBy}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            openProtectedFile(
                              `/api/admin/purchase-orders/${selectedPo.id}/attachments/${att.id}`
                            )
                          }
                          className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                        >
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openProtectedFile(
                              `/api/admin/purchase-orders/${selectedPo.id}/attachments/${att.id}?download=1`,
                              att.filename
                            )
                          }
                          className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 rounded-lg cursor-pointer"
                          title="Download"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteAttachment(att.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                          title="Delete attachment"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Purchase Order Modal */}
      {showEditor && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between sticky top-0 bg-white dark:bg-slate-900 z-10">
              <h3 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                {editorForm.id ? `Edit Purchase Order #${editorForm.poNumber}` : 'Create Purchase Order (PO)'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-6">
              {/* Header Details Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    PO Number *
                  </label>
                  <input
                    type="text"
                    value={editorForm.poNumber}
                    onChange={(e) => setEditorForm((p) => ({ ...p, poNumber: e.target.value }))}
                    placeholder="e.g. PO/2026/0142"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    PO Date *
                  </label>
                  <input
                    type="date"
                    value={editorForm.poDate}
                    onChange={(e) => setEditorForm((p) => ({ ...p, poDate: e.target.value }))}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Quotation Number
                  </label>
                  <input
                    type="text"
                    value={editorForm.quotationNumber}
                    onChange={(e) => setEditorForm((p) => ({ ...p, quotationNumber: e.target.value }))}
                    placeholder="e.g. QTN-2026-089"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Quotation Date
                  </label>
                  <input
                    type="date"
                    value={editorForm.quotationDate}
                    onChange={(e) => setEditorForm((p) => ({ ...p, quotationDate: e.target.value }))}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>

                {quoteOrders.length > 0 && (
                  <div className="sm:col-span-2 lg:col-span-4">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Link Existing Store Quotation / Order (Optional — autofills buyer & items)
                    </label>
                    <select
                      value={editorForm.linkedQuoteOrderId}
                      onChange={(e) => handleLinkQuoteOrder(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      <option value="">-- Not linked to an online quotation --</option>
                      {quoteOrders.map((qo) => (
                        <option key={qo.id} value={qo.id}>
                          {qo.orderNumber} · {qo.customerName} ({formatInr(qo.totalInr)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Customer / Organization Name *
                  </label>
                  <input
                    type="text"
                    value={editorForm.customerName}
                    onChange={(e) => setEditorForm((p) => ({ ...p, customerName: e.target.value }))}
                    placeholder="College / Lab / Hospital / Company Name"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Contact Person
                  </label>
                  <input
                    type="text"
                    value={editorForm.customerContact}
                    onChange={(e) => setEditorForm((p) => ({ ...p, customerContact: e.target.value }))}
                    placeholder="Purchase officer / HOD"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Customer GSTIN (Optional)
                  </label>
                  <input
                    type="text"
                    value={editorForm.customerGstin}
                    onChange={(e) =>
                      setEditorForm((p) => ({ ...p, customerGstin: e.target.value.toUpperCase() }))
                    }
                    placeholder="37AAAAA0000A1Z5"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Phone
                  </label>
                  <input
                    type="text"
                    value={editorForm.customerPhone}
                    onChange={(e) => setEditorForm((p) => ({ ...p, customerPhone: e.target.value }))}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={editorForm.customerEmail}
                    onChange={(e) => setEditorForm((p) => ({ ...p, customerEmail: e.target.value }))}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Expected Delivery Date
                  </label>
                  <input
                    type="date"
                    value={editorForm.expectedDeliveryDate}
                    onChange={(e) =>
                      setEditorForm((p) => ({ ...p, expectedDeliveryDate: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    PO Status
                  </label>
                  <select
                    value={editorForm.status}
                    onChange={(e) =>
                      setEditorForm((p) => ({ ...p, status: e.target.value as PurchaseOrderStatus }))
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {PURCHASE_ORDER_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Delivery Address
                  </label>
                  <input
                    type="text"
                    value={editorForm.deliveryAddress}
                    onChange={(e) => setEditorForm((p) => ({ ...p, deliveryAddress: e.target.value }))}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Payment Terms
                  </label>
                  <input
                    type="text"
                    value={editorForm.paymentTerms}
                    onChange={(e) => setEditorForm((p) => ({ ...p, paymentTerms: e.target.value }))}
                    placeholder="e.g. 50% Advance, 50% on Delivery"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* PO Product Table */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    PO Product Lines ({editorForm.items.length})
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={catalogSearch}
                        onChange={(e) => setCatalogSearch(e.target.value)}
                        placeholder="Quick add from catalog..."
                        className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 w-56"
                      />
                      {catalogMatches.length > 0 && (
                        <div className="absolute right-0 top-full mt-1 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-30 max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {catalogMatches.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => addProductFromCatalogToPo(p)}
                              className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 text-xs flex justify-between gap-2 cursor-pointer"
                            >
                              <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {p.name}
                              </span>
                              <span className="font-mono text-slate-500 shrink-0">
                                {formatInr(p.priceInr)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setEditorForm((prev) => ({
                          ...prev,
                          items: [
                            ...prev.items,
                            {
                              id: `po-item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                              productName: '',
                              sku: '',
                              description: '',
                              orderedQuantity: 1,
                              unit: 'Nos',
                              rateInr: 0,
                              gstPercent: 18,
                              discountPercent: 0,
                              deliveredQuantity: 0,
                            },
                          ],
                        }))
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Row
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-2 min-w-[180px]">Product Name *</th>
                        <th className="py-2 px-1.5 w-24">SKU / Code</th>
                        <th className="py-2 px-1.5 w-16 text-right">Qty</th>
                        <th className="py-2 px-1.5 w-16">Unit</th>
                        <th className="py-2 px-1.5 w-24 text-right">Rate (₹)</th>
                        <th className="py-2 px-1.5 w-16 text-right">Disc %</th>
                        <th className="py-2 px-1.5 w-16 text-right">GST %</th>
                        <th className="py-2 px-1.5 w-24 text-right">Total</th>
                        <th className="py-2 pl-1 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {editorForm.items.map((item, idx) => {
                        const rowId = String(item.id || idx);
                        const qty = Number(item.orderedQuantity) || 0;
                        const rate = Number(item.rateInr) || 0;
                        const discPct = Number(item.discountPercent) || 0;
                        const gstPct = Number(item.gstPercent) || 0;
                        const gross = qty * rate;
                        const taxable = gross - (gross * discPct) / 100;
                        const rowTotal = taxable + (taxable * gstPct) / 100;

                        const updateItem = (patch: Partial<PurchaseOrderItem>) => {
                          setEditorForm((prev) => ({
                            ...prev,
                            items: prev.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
                          }));
                        };

                        return (
                          <tr key={rowId}>
                            <td className="py-2 pr-2 space-y-1">
                              <input
                                type="text"
                                value={item.productName || ''}
                                onChange={(e) => updateItem({ productName: e.target.value })}
                                placeholder="Product name"
                                className="w-full px-2 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                              />
                              <input
                                type="text"
                                value={item.description || ''}
                                onChange={(e) => updateItem({ description: e.target.value })}
                                placeholder="Specs / description (optional)"
                                className="w-full px-2 py-1 text-[11px] bg-transparent border border-slate-200/70 dark:border-slate-800 rounded-md text-slate-600 dark:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-1.5 align-top">
                              <input
                                type="text"
                                value={item.sku || ''}
                                onChange={(e) => updateItem({ sku: e.target.value })}
                                className="w-full px-2 py-1.5 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-2 px-1.5 align-top">
                              <input
                                type="number"
                                min={0}
                                value={item.orderedQuantity ?? 1}
                                onChange={(e) =>
                                  updateItem({ orderedQuantity: Math.max(0, Number(e.target.value) || 0) })
                                }
                                className="w-full px-2 py-1.5 font-mono text-right bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-2 px-1.5 align-top">
                              <input
                                type="text"
                                value={item.unit || 'Nos'}
                                onChange={(e) => updateItem({ unit: e.target.value })}
                                className="w-full px-2 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-2 px-1.5 align-top">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={item.rateInr ?? 0}
                                onChange={(e) =>
                                  updateItem({ rateInr: Math.max(0, Number(e.target.value) || 0) })
                                }
                                className="w-full px-2 py-1.5 font-mono text-right bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-2 px-1.5 align-top">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.1"
                                value={item.discountPercent ?? 0}
                                onChange={(e) =>
                                  updateItem({
                                    discountPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                  })
                                }
                                className="w-full px-2 py-1.5 font-mono text-right bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-2 px-1.5 align-top">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                value={item.gstPercent ?? 18}
                                onChange={(e) =>
                                  updateItem({
                                    gstPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                  })
                                }
                                className="w-full px-2 py-1.5 font-mono text-right bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-2 px-1.5 align-top text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 pt-3">
                              {formatInr(rowTotal)}
                            </td>
                            <td className="py-2 pl-1 align-top pt-2.5 text-right">
                              <button
                                type="button"
                                disabled={editorForm.items.length <= 1}
                                onClick={() =>
                                  setEditorForm((prev) => ({
                                    ...prev,
                                    items: prev.items.filter((_, i) => i !== idx),
                                  }))
                                }
                                className="text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Live Totals */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-end gap-6 text-xs font-mono tabular-nums">
                  <span>Subtotal: {formatInr(editorCalc.subtotalInr)}</span>
                  <span>Discount: -{formatInr(editorCalc.totalDiscountInr)}</span>
                  <span>GST: {formatInr(editorCalc.totalGstInr)}</span>
                  <span className="text-sm font-bold text-[#0F2547] dark:text-cyan-300">
                    Grand Total: {formatInr(editorCalc.grandTotalInr)}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Notes & Remarks
                </label>
                <textarea
                  rows={2}
                  value={editorForm.notes}
                  onChange={(e) => setEditorForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Special delivery instructions, tender terms, or billing remarks..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="px-4 py-2 text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingPo}
                  onClick={handleSavePo}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {savingPo && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editorForm.id ? 'Update Purchase Order' : 'Save Purchase Order'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
