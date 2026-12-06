import { useState } from 'react';
import { History, Plus, Save, Trash2, X } from 'lucide-react';
import type { Order, OrderItem, StoreSettings } from '../../types/store';
import { INDIAN_GST_STATES, toIsoDateInput } from '../../utils/invoice';
import { calculateOrderPricing, normalizeGstRate, STANDARD_GST_RATES } from '../../utils/pricing';
import { formatInr } from '../ProductCard';

interface InvoiceEditorModalProps {
  order: Order;
  settings: StoreSettings;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onSaved: (updatedOrder: Order) => Promise<void>;
  showToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export function InvoiceEditorModal({
  order,
  settings,
  adminFetch,
  onClose,
  onSaved,
  showToast,
}: InvoiceEditorModalProps) {
  const billAddr = order.billingAddress || order.shippingAddress;

  const [invoiceNumber, setInvoiceNumber] = useState(order.invoiceNumber || order.orderNumber);
  const [invoiceDate, setInvoiceDate] = useState(toIsoDateInput(order.invoiceDate || order.createdAt));
  const [poNumber, setPoNumber] = useState(order.poNumber || '');
  const [poDate, setPoDate] = useState(toIsoDateInput(order.poDate));
  const [taxMode, setTaxMode] = useState<'auto' | 'intra_state' | 'inter_state'>(
    order.taxMode || 'auto'
  );
  const [customerGstin, setCustomerGstin] = useState(order.customerGstin || '');
  const [customerState, setCustomerState] = useState(
    order.customerState || billAddr?.state || ''
  );
  const [placeOfSupply, setPlaceOfSupply] = useState(
    order.placeOfSupply || order.shippingAddress?.state || ''
  );

  const [billingName, setBillingName] = useState(order.billingName || order.customerName);
  const [billPhone, setBillPhone] = useState(billAddr?.phone || order.customerPhone);
  const [billLine1, setBillLine1] = useState(billAddr?.line1 || '');
  const [billLine2, setBillLine2] = useState(billAddr?.line2 || '');
  const [billCity, setBillCity] = useState(billAddr?.city || '');
  const [billState, setBillState] = useState(billAddr?.state || '');
  const [billPin, setBillPin] = useState(billAddr?.pinCode || '');

  const [shipName, setShipName] = useState(
    order.shippingAddress?.recipientName || order.customerName
  );
  const [shipPhone, setShipPhone] = useState(order.shippingAddress?.phone || order.customerPhone);
  const [shipLine1, setShipLine1] = useState(order.shippingAddress?.line1 || '');
  const [shipLine2, setShipLine2] = useState(order.shippingAddress?.line2 || '');
  const [shipCity, setShipCity] = useState(order.shippingAddress?.city || '');
  const [shipState, setShipState] = useState(order.shippingAddress?.state || '');
  const [shipPin, setShipPin] = useState(order.shippingAddress?.pinCode || '');

  const [receivedAmountInr, setReceivedAmountInr] = useState<number>(
    order.receivedAmountInr !== undefined
      ? order.receivedAmountInr
      : order.paymentStatus === 'paid_verified'
      ? order.totalInr
      : 0
  );
  const [deliveryChargeInr, setDeliveryChargeInr] = useState<number>(order.deliveryChargeInr || 0);
  const [invoiceTerms, setInvoiceTerms] = useState(
    order.invoiceTerms ?? settings.invoiceTerms ?? 'Thanks for doing business with us!'
  );

  const [itemsDraft, setItemsDraft] = useState<OrderItem[]>(() =>
    order.items.map((it) => ({ ...it }))
  );

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAudit, setShowAudit] = useState(false);

  const previewPricing = calculateOrderPricing(
    itemsDraft.map((item, idx) => ({
      product: {
        id: item.productId || `line-${idx}`,
        hsnCode: item.hsnCode || '',
        priceInr: Number(item.unitPriceInr) || 0,
        mrpInr: item.mrpInr,
        gstRate: normalizeGstRate(item.gstRate, 18),
        discountPercent: Number(item.discountPercent) || 0,
        deliveryChargeInr: item.deliveryChargeInr ?? 0,
        freeDelivery: Boolean(item.freeDelivery),
      },
      quantity: Math.max(1, Math.floor(Number(item.quantity) || 1)),
    }))
  );
  const previewRawTotal =
    previewPricing.subtotalInr + previewPricing.gstInr + (Number(deliveryChargeInr) || 0);
  const previewGrandTotal = Math.round(previewRawTotal);
  const previewRoundOff = Math.round((previewGrandTotal - previewRawTotal) * 100) / 100;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceNumber.trim()) {
      setErrorMsg('Invoice Number is required.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(order.id)}/invoice`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceNumber: invoiceNumber.trim(),
          invoiceDate,
          poNumber: poNumber.trim(),
          poDate,
          taxMode,
          customerGstin: customerGstin.trim().toUpperCase(),
          customerState: customerState.trim(),
          placeOfSupply: placeOfSupply.trim(),
          billingName: billingName.trim(),
          billingAddress: {
            recipientName: billingName.trim(),
            phone: billPhone.trim(),
            line1: billLine1.trim(),
            line2: billLine2.trim(),
            city: billCity.trim(),
            state: billState.trim(),
            pinCode: billPin.trim(),
          },
          shippingAddress: {
            recipientName: shipName.trim(),
            phone: shipPhone.trim(),
            line1: shipLine1.trim(),
            line2: shipLine2.trim(),
            city: shipCity.trim(),
            state: shipState.trim(),
            pinCode: shipPin.trim(),
          },
          deliveryChargeInr: Math.max(0, Number(deliveryChargeInr) || 0),
          receivedAmountInr: Math.max(0, Number(receivedAmountInr) || 0),
          invoiceTerms,
          items: itemsDraft,
        }),
      });
      const payload = (await res.json()) as { error?: string; order?: Order };
      if (!res.ok || !payload.order) {
        throw new Error(payload.error || 'Failed to save invoice changes.');
      }
      await onSaved(payload.order);
      showToast(`Invoice #${payload.order.invoiceNumber} updated and audit logged.`, 'success');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save invoice changes.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    'w-full px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-5xl w-full p-6 space-y-5 text-xs max-h-[92vh] overflow-y-auto shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
              Edit Tax Invoice — #{order.invoiceNumber || order.orderNumber}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Changes update this invoice snapshot only and are permanently logged in invoice audit history.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAudit((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              Audit History ({order.invoiceAuditHistory?.length || 0})
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
            {errorMsg}
          </div>
        )}

        {showAudit && (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 max-h-56 overflow-y-auto">
            <div className="font-bold text-[#0F2547] dark:text-slate-100">
              Invoice Audit History
            </div>
            {(!order.invoiceAuditHistory || order.invoiceAuditHistory.length === 0) ? (
              <div className="text-slate-500 dark:text-slate-400">
                No manual invoice edits recorded yet.
              </div>
            ) : (
              order.invoiceAuditHistory.map((log) => (
                <div
                  key={log.id}
                  className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1"
                >
                  <div className="flex flex-wrap justify-between gap-2 font-semibold text-slate-800 dark:text-slate-200">
                    <span>{log.summary}</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {new Date(log.createdAt).toLocaleString('en-IN')} · {log.editedBy}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                    Invoice: {String(log.previousData?.invoiceNumber || '')} →{' '}
                    {String(log.newData?.invoiceNumber || '')} · Total: ₹
                    {String(log.previousData?.totalInr ?? '')} → ₹
                    {String(log.newData?.totalInr ?? '')}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Top Invoice & Tax Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Invoice Number (Unique)
            </label>
            <input
              required
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              className={`${inputCls} font-mono font-semibold`}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Invoice Date
            </label>
            <input
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              PO Number (Optional)
            </label>
            <input
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              placeholder="e.g. PO-0387"
              className={`${inputCls} font-mono`}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              PO Date (Optional)
            </label>
            <input
              type="date"
              value={poDate}
              onChange={(e) => setPoDate(e.target.value)}
              className={inputCls}
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Customer GSTIN
            </label>
            <input
              value={customerGstin}
              onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
              placeholder="e.g. 37AAAT..."
              className={`${inputCls} font-mono`}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Customer State
            </label>
            <input
              list="invoice-gst-states"
              value={customerState}
              onChange={(e) => setCustomerState(e.target.value)}
              placeholder="e.g. 37-Andhra Pradesh"
              className={inputCls}
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Place of Supply
            </label>
            <input
              list="invoice-gst-states"
              value={placeOfSupply}
              onChange={(e) => setPlaceOfSupply(e.target.value)}
              placeholder="e.g. 37-Andhra Pradesh"
              className={inputCls}
            />
            <datalist id="invoice-gst-states">
              {INDIAN_GST_STATES.map((st) => (
                <option key={st.code} value={`${st.code}-${st.name}`} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Tax Regime Mode
            </label>
            <select
              value={taxMode}
              onChange={(e) =>
                setTaxMode(e.target.value as 'auto' | 'intra_state' | 'inter_state')
              }
              className={inputCls}
            >
              <option value="auto">Auto (Detect by State vs Place of Supply)</option>
              <option value="intra_state">Intra-State (CGST + SGST)</option>
              <option value="inter_state">Inter-State (IGST)</option>
            </select>
          </div>
        </div>

        {/* Bill To & Ship To */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 bg-slate-50 dark:bg-slate-800/40">
            <div className="font-bold text-[#0F2547] dark:text-slate-100">Bill To Details</div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={billingName}
                onChange={(e) => setBillingName(e.target.value)}
                placeholder="Billing Name / Institution"
                className={inputCls}
              />
              <input
                value={billPhone}
                onChange={(e) => setBillPhone(e.target.value)}
                placeholder="Contact No."
                className={inputCls}
              />
            </div>
            <input
              value={billLine1}
              onChange={(e) => setBillLine1(e.target.value)}
              placeholder="Address Line 1"
              className={inputCls}
            />
            <input
              value={billLine2}
              onChange={(e) => setBillLine2(e.target.value)}
              placeholder="Address Line 2 (Optional)"
              className={inputCls}
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                value={billCity}
                onChange={(e) => setBillCity(e.target.value)}
                placeholder="City"
                className={inputCls}
              />
              <input
                value={billState}
                onChange={(e) => setBillState(e.target.value)}
                placeholder="State"
                className={inputCls}
              />
              <input
                value={billPin}
                onChange={(e) => setBillPin(e.target.value)}
                placeholder="PIN"
                className={`${inputCls} font-mono`}
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 bg-slate-50 dark:bg-slate-800/40">
            <div className="font-bold text-[#0F2547] dark:text-slate-100">Ship To Details</div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={shipName}
                onChange={(e) => setShipName(e.target.value)}
                placeholder="Recipient / Department"
                className={inputCls}
              />
              <input
                value={shipPhone}
                onChange={(e) => setShipPhone(e.target.value)}
                placeholder="Contact No."
                className={inputCls}
              />
            </div>
            <input
              value={shipLine1}
              onChange={(e) => setShipLine1(e.target.value)}
              placeholder="Address Line 1"
              className={inputCls}
            />
            <input
              value={shipLine2}
              onChange={(e) => setShipLine2(e.target.value)}
              placeholder="Address Line 2 (Optional)"
              className={inputCls}
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                value={shipCity}
                onChange={(e) => setShipCity(e.target.value)}
                placeholder="City"
                className={inputCls}
              />
              <input
                value={shipState}
                onChange={(e) => setShipState(e.target.value)}
                placeholder="State"
                className={inputCls}
              />
              <input
                value={shipPin}
                onChange={(e) => setShipPin(e.target.value)}
                placeholder="PIN"
                className={`${inputCls} font-mono`}
              />
            </div>
          </div>
        </div>

        {/* Editable Line Items */}
        <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700">
            <span className="font-bold text-[#0F2547] dark:text-slate-100">
              Invoice Line Items
            </span>
            <button
              type="button"
              onClick={() =>
                setItemsDraft((prev) => [
                  ...prev,
                  {
                    productId: `custom-${Date.now()}`,
                    sku: `CUSTOM-${prev.length + 1}`,
                    hsnCode: '',
                    name: 'Additional Item / Charge',
                    brand: 'Tharun Scientifics',
                    packagingSize: '1 PK',
                    safetyClass: 'standard',
                    requiresDocumentation: false,
                    unitPriceInr: 0,
                    quantity: 1,
                    discountPercent: 0,
                    discountAmountInr: 0,
                    lineTotalInr: 0,
                    gstRate: 18,
                    gstAmountInr: 0,
                  },
                ])
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Row
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 dark:bg-slate-800/40 text-[11px] text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-2">Item Name</th>
                  <th className="p-2 w-24">SKU</th>
                  <th className="p-2 w-24">HSN/SAC</th>
                  <th className="p-2 w-20">PAK</th>
                  <th className="p-2 w-24">Make</th>
                  <th className="p-2 w-16">Qty</th>
                  <th className="p-2 w-24">Price (₹)</th>
                  <th className="p-2 w-20">Disc %</th>
                  <th className="p-2 w-24">GST %</th>
                  <th className="p-2 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {itemsDraft.map((item, idx) => (
                  <tr key={idx}>
                    <td className="p-1.5">
                      <input
                        value={item.name}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                          )
                        }
                        className={inputCls}
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        value={item.sku}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, sku: e.target.value } : row))
                          )
                        }
                        className={`${inputCls} font-mono`}
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        value={item.hsnCode || ''}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, hsnCode: e.target.value } : row
                            )
                          )
                        }
                        placeholder="9027..."
                        className={`${inputCls} font-mono`}
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        value={item.packagingSize || ''}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, packagingSize: e.target.value } : row
                            )
                          )
                        }
                        className={inputCls}
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        value={item.brand || ''}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, brand: e.target.value } : row
                            )
                          )
                        }
                        className={inputCls}
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={1}
                        value={item.quantity}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, quantity: Math.max(1, Number(e.target.value) || 1) }
                                : row
                            )
                          )
                        }
                        className={`${inputCls} font-mono`}
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={item.unitPriceInr}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    unitPriceInr: Math.max(0, Number(e.target.value) || 0),
                                  }
                                : row
                            )
                          )
                        }
                        className={`${inputCls} font-mono`}
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        value={item.discountPercent ?? 0}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    discountPercent: Math.max(
                                      0,
                                      Math.min(100, Number(e.target.value) || 0)
                                    ),
                                  }
                                : row
                            )
                          )
                        }
                        className={`${inputCls} font-mono`}
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={String(normalizeGstRate(item.gstRate, 18))}
                        onChange={(e) =>
                          setItemsDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, gstRate: Number(e.target.value) } : row
                            )
                          )
                        }
                        className={`${inputCls} font-mono`}
                      >
                        {STANDARD_GST_RATES.map((r) => (
                          <option key={r} value={String(r)}>
                            {r}%
                          </option>
                        ))}
                        {!STANDARD_GST_RATES.includes(
                          normalizeGstRate(item.gstRate, 18) as (typeof STANDARD_GST_RATES)[number]
                        ) && (
                          <option value={String(normalizeGstRate(item.gstRate, 18))}>
                            {normalizeGstRate(item.gstRate, 18)}%
                          </option>
                        )}
                      </select>
                    </td>
                    <td className="p-1.5 text-center">
                      {itemsDraft.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setItemsDraft((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Remove row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Charges, Received & Terms */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          <div className="md:col-span-7 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Order Delivery Charges (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={deliveryChargeInr}
                  onChange={(e) =>
                    setDeliveryChargeInr(Math.max(0, Number(e.target.value) || 0))
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Amount Received (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={receivedAmountInr}
                  onChange={(e) =>
                    setReceivedAmountInr(Math.max(0, Number(e.target.value) || 0))
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Terms &amp; Conditions
              </label>
              <textarea
                rows={2}
                value={invoiceTerms}
                onChange={(e) => setInvoiceTerms(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          <div className="md:col-span-5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1 font-mono">
            <div className="flex justify-between">
              <span className="font-sans text-slate-600 dark:text-slate-400">Taxable Subtotal</span>
              <span>{formatInr(previewPricing.subtotalInr)}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-600 dark:text-slate-400">Total GST</span>
              <span>{formatInr(previewPricing.gstInr)}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-600 dark:text-slate-400">Delivery</span>
              <span>
                {deliveryChargeInr === 0 ? 'Free Delivery' : formatInr(deliveryChargeInr)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-600 dark:text-slate-400">Round Off</span>
              <span>
                {previewRoundOff >= 0 ? '+' : '-'}
                {formatInr(Math.abs(previewRoundOff))}
              </span>
            </div>
            <div className="flex justify-between font-bold text-sm pt-1.5 border-t border-slate-200 dark:border-slate-700 text-[#0F2547] dark:text-cyan-400">
              <span className="font-sans">Grand Total</span>
              <span>{formatInr(previewGrandTotal)}</span>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving Invoice...' : 'Save Invoice Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
