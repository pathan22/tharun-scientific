import type {
  OrderTaskChecklistItem,
  OrderTaskLineItem,
  OrderTaskStatus,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderPayment,
  PurchaseOrderStatus,
} from '../types/store';
import { roundCurrency } from './pricing';

export const DEFAULT_ORDER_TASK_CHECKLIST_LABELS: readonly string[] = [
  'Confirm customer order',
  'Check product availability',
  'Prepare products',
  'Pack products',
  'Generate invoice',
  'Dispatch order',
  'Deliver products',
  'Collect remaining payment',
];

export const ORDER_TASK_STATUSES: readonly OrderTaskStatus[] = [
  'New',
  'Processing',
  'Ready for Dispatch',
  'Dispatched',
  'Delivered',
  'Partially Delivered',
  'Cancelled',
];

export const PURCHASE_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  'Draft',
  'Received',
  'Confirmed',
  'Processing',
  'Partially Delivered',
  'Fully Delivered',
  'Partially Paid',
  'Fully Paid',
  'Cancelled',
];

export function normalizeProductNameKey(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201C\u201D]/g, "'")
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function createDefaultOrderTaskChecklist(): OrderTaskChecklistItem[] {
  return DEFAULT_ORDER_TASK_CHECKLIST_LABELS.map((label, idx) => ({
    id: `chk-${idx + 1}`,
    label,
    completed: false,
  }));
}

export function normalizeOrderTaskItems(rawItems: Array<Partial<OrderTaskLineItem>>): {
  items: OrderTaskLineItem[];
  totalAmountInr: number;
} {
  const items: OrderTaskLineItem[] = rawItems
    .filter((item) => String(item.productName || '').trim().length > 0)
    .map((item, idx) => {
      const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
      const unitPriceInr = roundCurrency(Math.max(0, Number(item.unitPriceInr) || 0));
      const deliveredQuantity = Math.min(
        quantity,
        Math.max(0, Math.floor(Number(item.deliveredQuantity) || 0))
      );
      const remainingQuantity = Math.max(0, quantity - deliveredQuantity);
      const lineTotalInr = roundCurrency(quantity * unitPriceInr);
      return {
        id: String(item.id || `line-${idx + 1}`),
        productId: item.productId ? String(item.productId) : undefined,
        sku: item.sku ? String(item.sku).trim() : undefined,
        productName: String(item.productName || '').trim(),
        quantity,
        unitPriceInr,
        deliveredQuantity,
        remainingQuantity,
        lineTotalInr,
      };
    });

  const totalAmountInr = roundCurrency(
    items.reduce((sum, item) => sum + item.lineTotalInr, 0)
  );
  return { items, totalAmountInr };
}

export function deriveOrderTaskDeliveryStatus(
  items: OrderTaskLineItem[],
  currentStatus: OrderTaskStatus
): OrderTaskStatus {
  if (currentStatus === 'Cancelled') return 'Cancelled';
  if (items.length === 0) return currentStatus;
  const totalOrdered = items.reduce((sum, it) => sum + it.quantity, 0);
  const totalDelivered = items.reduce((sum, it) => sum + it.deliveredQuantity, 0);
  if (totalDelivered <= 0) return currentStatus;
  if (totalDelivered >= totalOrdered) return 'Delivered';
  return 'Partially Delivered';
}

export function calculatePurchaseOrderItem(
  raw: Partial<PurchaseOrderItem>,
  index: number
): PurchaseOrderItem {
  const orderedQuantity = Math.max(0, Number(raw.orderedQuantity) || 0);
  const rateInr = roundCurrency(Math.max(0, Number(raw.rateInr) || 0));
  const gstPercent = Math.min(100, Math.max(0, Number(raw.gstPercent) || 0));
  const discountPercent = Math.min(100, Math.max(0, Number(raw.discountPercent) || 0));

  const grossAmount = roundCurrency(orderedQuantity * rateInr);
  const explicitDiscount = Number(raw.discountAmountInr);
  const discountAmountInr =
    discountPercent > 0
      ? roundCurrency((grossAmount * discountPercent) / 100)
      : Number.isFinite(explicitDiscount) && explicitDiscount > 0
      ? roundCurrency(Math.min(grossAmount, explicitDiscount))
      : 0;

  const taxableAmountInr = roundCurrency(Math.max(0, grossAmount - discountAmountInr));
  const gstAmountInr = roundCurrency((taxableAmountInr * gstPercent) / 100);
  const totalAmountInr = roundCurrency(taxableAmountInr + gstAmountInr);

  const deliveredQuantity = Math.min(
    orderedQuantity,
    Math.max(0, Number(raw.deliveredQuantity) || 0)
  );
  const remainingQuantity = roundCurrency(Math.max(0, orderedQuantity - deliveredQuantity));

  return {
    id: String(raw.id || `po-item-${index + 1}`),
    productId: raw.productId ? String(raw.productId) : undefined,
    productName: String(raw.productName || '').trim(),
    sku: String(raw.sku || '').trim(),
    description: String(raw.description || '').trim(),
    orderedQuantity,
    unit: String(raw.unit || 'Nos').trim() || 'Nos',
    rateInr,
    gstPercent,
    discountPercent,
    discountAmountInr,
    taxableAmountInr,
    gstAmountInr,
    totalAmountInr,
    deliveredQuantity,
    remainingQuantity,
  };
}

export function recalculatePurchaseOrderFinancials(
  itemsRaw: Array<Partial<PurchaseOrderItem>>,
  paymentsRaw: PurchaseOrderPayment[],
  requestedStatus?: PurchaseOrderStatus
): Pick<
  PurchaseOrder,
  | 'items'
  | 'subtotalInr'
  | 'totalDiscountInr'
  | 'totalGstInr'
  | 'grandTotalInr'
  | 'amountReceivedInr'
  | 'balanceDueInr'
  | 'status'
> {
  const items = itemsRaw
    .filter((it) => String(it.productName || '').trim().length > 0)
    .map((it, idx) => calculatePurchaseOrderItem(it, idx));

  const subtotalInr = roundCurrency(
    items.reduce((sum, it) => sum + roundCurrency(it.orderedQuantity * it.rateInr), 0)
  );
  const totalDiscountInr = roundCurrency(
    items.reduce((sum, it) => sum + it.discountAmountInr, 0)
  );
  const totalGstInr = roundCurrency(
    items.reduce((sum, it) => sum + it.gstAmountInr, 0)
  );
  const grandTotalInr = roundCurrency(
    items.reduce((sum, it) => sum + it.totalAmountInr, 0)
  );
  const amountReceivedInr = roundCurrency(
    paymentsRaw.reduce((sum, p) => sum + Math.max(0, Number(p.amountInr) || 0), 0)
  );
  const balanceDueInr = roundCurrency(Math.max(0, grandTotalInr - amountReceivedInr));

  let status: PurchaseOrderStatus = requestedStatus || 'Received';
  if (status !== 'Cancelled' && status !== 'Draft') {
    const totalOrdered = items.reduce((s, it) => s + it.orderedQuantity, 0);
    const totalDelivered = items.reduce((s, it) => s + it.deliveredQuantity, 0);

    if (grandTotalInr > 0 && amountReceivedInr >= grandTotalInr - 0.01) {
      status = 'Fully Paid';
    } else if (amountReceivedInr > 0 && status !== 'Partially Delivered' && status !== 'Fully Delivered') {
      status = 'Partially Paid';
    } else if (totalOrdered > 0 && totalDelivered >= totalOrdered) {
      status = 'Fully Delivered';
    } else if (totalDelivered > 0) {
      status = 'Partially Delivered';
    }
  }

  return {
    items,
    subtotalInr,
    totalDiscountInr,
    totalGstInr,
    grandTotalInr,
    amountReceivedInr,
    balanceDueInr,
    status,
  };
}
