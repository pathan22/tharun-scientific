import type {
  Category,
  InventoryItem,
  OfflineSaleLineSnapshot,
  OfflineSaleRecord,
  Order,
  Product,
} from '../types/store.ts';
import { roundCurrency } from './pricing.ts';

export type ReportDatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'custom';

export interface ReportDateRange {
  preset: ReportDatePreset;
  startDate: string; // YYYY-MM-DD in IST
  endDate: string; // YYYY-MM-DD in IST
  label: string;
  dayCount: number;
  isSingleDay: boolean;
  timezone: 'Asia/Kolkata (IST)';
}

export type PaymentBucketKey = 'upi' | 'cash' | 'card' | 'cod' | 'other';

export interface PaymentBreakdownItem {
  key: PaymentBucketKey;
  label: string;
  invoicesCount: number;
  amountInr: number;
  sharePercent: number;
}

export interface ProductSalesReportRow {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  brand: string;
  categoryId: string;
  categoryName: string;
  sellingPriceInr: number;
  grossUnitsSold: number;
  returnedUnits: number;
  netUnitsSold: number;
  totalRevenueInr: number;
  currentStock: number;
  minThreshold: number;
  stockStatus: InventoryItem['status'] | 'catalogue_only';
  costPerUnitInr?: number;
  totalCostInr?: number;
}

export interface SlowMovingProductRow {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  categoryName: string;
  currentStock: number;
  sellingPriceInr: number;
  stockValueInr: number;
  unitsSoldInPeriod: number;
}

export interface LowStockReportRow {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  categoryName: string;
  availableQuantity: number;
  totalQuantity: number;
  minThreshold: number;
  status: InventoryItem['status'];
  unitsSoldInPeriod: number;
  sellingPriceInr: number;
}

export interface SalesTrendPoint {
  key: string;
  label: string;
  invoicesCount: number;
  unitsSold: number;
  grossRevenueInr: number;
  refundsInr: number;
  netRevenueInr: number;
}

export interface CategorySalesRow {
  categoryId: string;
  categoryName: string;
  uniqueProducts: number;
  unitsSold: number;
  revenueInr: number;
  sharePercent: number;
}

export interface CancelledOrRefundItem {
  id: string;
  kind: 'cancelled_order' | 'rejected_payment' | 'customer_return';
  kindLabel: string;
  referenceNumber: string;
  dateIst: string;
  customerOrReason: string;
  units: number;
  amountInr: number;
}

export interface ReportInvoiceLedgerRow {
  id: string;
  channel: 'Online' | 'Counter';
  referenceNumber: string;
  invoiceNumber: string;
  dateIso: string;
  dateIst: string;
  timeIst: string;
  customerName: string;
  paymentLabel: string;
  paymentBucket: PaymentBucketKey;
  distinctItems: number;
  totalUnits: number;
  totalInr: number;
  statusLabel: string;
}

export interface BusinessAnalyticsReport {
  generatedAt: string;
  range: ReportDateRange;
  dailySales: {
    completedSalesRevenueInr: number;
    refundsAndReturnsInr: number;
    netSalesRevenueInr: number;
    totalInvoices: number;
    onlineInvoicesCount: number;
    offlineInvoicesCount: number;
    grossUnitsSold: number;
    returnedUnits: number;
    totalUnitsSold: number; // netUnitsSold = max(0, gross - returned) or exact net
    uniqueProductsSold: number;
    averageInvoiceValueInr: number;
    deliveryAndRoundingAdjustmentInr: number;
    cashInr: number;
    upiInr: number;
    otherPaymentInr: number;
    paymentBreakdown: PaymentBreakdownItem[];
    cancelledAndRefunds: {
      cancelledInvoicesCount: number;
      cancelledInvoicesAmountInr: number;
      rejectedPaymentsCount: number;
      rejectedPaymentsAmountInr: number;
      returnsCount: number;
      returnedUnits: number;
      refundsAmountInr: number;
      items: CancelledOrRefundItem[];
    };
  };
  performance: {
    totalSalesRevenueInr: number;
    grossCompletedSalesInr: number;
    purchaseCostAvailable: boolean;
    purchaseCostCoverage: 'none' | 'partial' | 'complete';
    costCoveredUnits: number;
    totalSoldUnitsEvaluated: number;
    coveredRevenueInr: number | null;
    totalPurchaseCostInr: number | null;
    estimatedGrossProfitInr: number | null;
    grossMarginPercent: number | null;
    inventoryValuation: {
      totalSkus: number;
      totalPhysicalUnits: number;
      totalAvailableUnits: number;
      totalRetailValueInr: number;
      availableRetailValueInr: number;
      totalCostValueInr: number | null;
      costValuationSkuCount: number;
      lowStockCount: number;
      outOfStockCount: number;
    };
  };
  productSales: ProductSalesReportRow[];
  allCatalogueSales: ProductSalesReportRow[];
  top10Products: ProductSalesReportRow[];
  slowMovingProducts: SlowMovingProductRow[];
  lowStockProducts: LowStockReportRow[];
  trendSeries: SalesTrendPoint[];
  categorySales: CategorySalesRow[];
  invoiceLedger: ReportInvoiceLedgerRow[];
}

const IST_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const IST_TIME_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const IST_SHORT_DATE_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
});

export function toIstDateKey(input?: string | Date): string {
  if (!input) return '';
  const dt = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(dt.getTime())) return '';
  return IST_DATE_FMT.format(dt);
}

export function toIstTimeString(input?: string | Date): string {
  if (!input) return '00:00';
  const dt = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(dt.getTime())) return '00:00';
  return IST_TIME_FMT.format(dt);
}

export function toIstHourBucket(input?: string | Date): number {
  const timeStr = toIstTimeString(input);
  const h = Number(timeStr.slice(0, 2));
  if (!Number.isFinite(h)) return 0;
  return Math.max(0, Math.min(23, h % 24));
}

export function isValidIsoDateKey(dateKey: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateKey.trim());
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  if (!isValidIsoDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d + deltaDays);
  return new Date(utc).toISOString().slice(0, 10);
}

export function diffDaysInclusive(startDate: string, endDate: string): number {
  if (!isValidIsoDateKey(startDate) || !isValidIsoDateKey(endDate)) return 1;
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const ms = Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd);
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

export function formatIstShortLabel(dateKey: string): string {
  if (!isValidIsoDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 6, 0, 0));
  return IST_SHORT_DATE_FMT.format(dt);
}

export function resolveReportDateRange(
  preset: ReportDatePreset,
  customStart?: string,
  customEnd?: string,
  now: Date = new Date()
): ReportDateRange {
  const todayIst = toIstDateKey(now);
  let startDate = todayIst;
  let endDate = todayIst;
  let label = `Today (${formatIstShortLabel(todayIst)})`;

  switch (preset) {
    case 'yesterday': {
      const yday = addDaysToDateKey(todayIst, -1);
      startDate = yday;
      endDate = yday;
      label = `Yesterday (${formatIstShortLabel(yday)})`;
      break;
    }
    case 'last_7_days': {
      startDate = addDaysToDateKey(todayIst, -6);
      endDate = todayIst;
      label = `Last 7 Days (${formatIstShortLabel(startDate)} – ${formatIstShortLabel(endDate)})`;
      break;
    }
    case 'last_30_days': {
      startDate = addDaysToDateKey(todayIst, -29);
      endDate = todayIst;
      label = `Last 30 Days (${formatIstShortLabel(startDate)} – ${formatIstShortLabel(endDate)})`;
      break;
    }
    case 'this_month': {
      startDate = `${todayIst.slice(0, 7)}-01`;
      endDate = todayIst;
      label = `This Month (${formatIstShortLabel(startDate)} – ${formatIstShortLabel(endDate)})`;
      break;
    }
    case 'custom': {
      const s = isValidIsoDateKey(customStart || '') ? customStart!.trim() : todayIst;
      const e = isValidIsoDateKey(customEnd || '') ? customEnd!.trim() : s;
      if (e < s) {
        startDate = e;
        endDate = s;
      } else {
        startDate = s;
        endDate = e;
      }
      label =
        startDate === endDate
          ? `${formatIstShortLabel(startDate)}`
          : `${formatIstShortLabel(startDate)} – ${formatIstShortLabel(endDate)}`;
      break;
    }
    case 'today':
    default: {
      startDate = todayIst;
      endDate = todayIst;
      label = `Today (${formatIstShortLabel(todayIst)})`;
      break;
    }
  }

  const dayCount = diffDaysInclusive(startDate, endDate);
  return {
    preset,
    startDate,
    endDate,
    label,
    dayCount,
    isSingleDay: startDate === endDate,
    timezone: 'Asia/Kolkata (IST)',
  };
}

function isDateKeyInRange(dateKey: string, startDate: string, endDate: string): boolean {
  if (!dateKey) return false;
  return dateKey >= startDate && dateKey <= endDate;
}

function mapOnlinePaymentBucket(method: string): { key: PaymentBucketKey; label: string } {
  switch (method) {
    case 'upi_qr':
    case 'online_upi':
    case 'online_qr':
      return { key: 'upi', label: 'UPI / QR' };
    case 'online_card':
      return { key: 'card', label: 'Card' };
    case 'cod':
      return { key: 'cod', label: 'Cash on Delivery (COD)' };
    default:
      return { key: 'other', label: 'Other / Quote & PO' };
  }
}

function mapOfflinePaymentBucket(mode: string): { key: PaymentBucketKey; label: string } {
  switch (mode) {
    case 'cash':
      return { key: 'cash', label: 'Cash' };
    case 'upi':
      return { key: 'upi', label: 'UPI / QR' };
    case 'card':
      return { key: 'card', label: 'Card' };
    default:
      return { key: 'other', label: 'Other / Quote & PO' };
  }
}

function readVerifiedUnitCost(raw: unknown): number | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const candidate = obj.costPriceInr ?? obj.purchasePriceInr ?? obj.unitCostInr;
  if (candidate === undefined || candidate === null || candidate === '') return undefined;
  const n = Number(candidate);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return roundCurrency(n);
}

function resolveOfflineSaleLines(sale: OfflineSaleRecord): OfflineSaleLineSnapshot[] {
  if (Array.isArray(sale.itemsSnapshot) && sale.itemsSnapshot.length > 0) {
    return sale.itemsSnapshot;
  }
  const lineTotal =
    sale.finalTotalInr !== undefined && sale.finalTotalInr !== null
      ? Number(sale.finalTotalInr)
      : Number(sale.totalAmountInr || 0);
  return [
    {
      productId: sale.productId,
      sku: sale.sku,
      name: sale.productName,
      brand: '-',
      packagingSize: '1 PK',
      quantity: Math.max(0, Number(sale.quantity || 0)),
      unitPriceInr: Number(sale.unitPriceInr || 0),
      taxableAmountInr: Number(sale.subtotalInr ?? lineTotal),
      gstRate: sale.gstApplied ? Number(sale.gstRate || 0) : 0,
      gstAmountInr: Number(sale.gstInr || 0),
      lineTotalInr: lineTotal,
    },
  ];
}

export function computeBusinessAnalyticsReport(params: {
  orders: Order[];
  offlineSales: OfflineSaleRecord[];
  products: Product[];
  inventory: InventoryItem[];
  categories?: Category[];
  preset: ReportDatePreset;
  customStart?: string;
  customEnd?: string;
  now?: Date;
}): BusinessAnalyticsReport {
  const now = params.now || new Date();
  const range = resolveReportDateRange(params.preset, params.customStart, params.customEnd, now);

  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  for (const p of params.products) {
    productById.set(p.id, p);
    if (p.sku) productBySku.set(p.sku.trim().toLowerCase(), p);
  }

  const inventoryById = new Map<string, InventoryItem>();
  for (const inv of params.inventory) {
    inventoryById.set(inv.productId, inv);
  }

  const categoryNameById = new Map<string, string>();
  for (const c of params.categories || []) {
    categoryNameById.set(c.id, c.name);
  }

  // Deduplication guards
  const seenOrderIds = new Set<string>();
  const seenOfflineSaleIds = new Set<string>();

  // Payment buckets
  const paymentBuckets = new Map<
    PaymentBucketKey,
    { label: string; invoicesCount: number; amountInr: number }
  >([
    ['upi', { label: 'UPI / QR', invoicesCount: 0, amountInr: 0 }],
    ['cash', { label: 'Cash', invoicesCount: 0, amountInr: 0 }],
    ['card', { label: 'Card', invoicesCount: 0, amountInr: 0 }],
    ['cod', { label: 'Cash on Delivery (COD)', invoicesCount: 0, amountInr: 0 }],
    ['other', { label: 'Other / Quote & PO', invoicesCount: 0, amountInr: 0 }],
  ]);

  // Trend buckets
  const trendMap = new Map<string, SalesTrendPoint>();
  if (range.isSingleDay) {
    for (let h = 0; h < 24; h++) {
      const key = String(h).padStart(2, '0');
      trendMap.set(key, {
        key,
        label: `${key}:00`,
        invoicesCount: 0,
        unitsSold: 0,
        grossRevenueInr: 0,
        refundsInr: 0,
        netRevenueInr: 0,
      });
    }
  } else {
    let cursor = range.startDate;
    let safety = 0;
    while (cursor <= range.endDate && safety < 400) {
      trendMap.set(cursor, {
        key: cursor,
        label: formatIstShortLabel(cursor),
        invoicesCount: 0,
        unitsSold: 0,
        grossRevenueInr: 0,
        refundsInr: 0,
        netRevenueInr: 0,
      });
      cursor = addDaysToDateKey(cursor, 1);
      safety += 1;
    }
  }

  // Product sales accumulator keyed cleanly by productId (or sku fallback)
  const productAgg = new Map<
    string,
    {
      productId: string;
      sku: string;
      barcode?: string;
      productName: string;
      brand: string;
      categoryId: string;
      categoryName: string;
      grossUnitsSold: number;
      returnedUnits: number;
      grossRevenueInr: number;
      returnedRevenueInr: number;
      fallbackPriceInr: number;
      costPerUnitSum: number;
      costCoveredQty: number;
    }
  >();

  const ensureProductAgg = (info: {
    productId?: string;
    sku?: string;
    name?: string;
    brand?: string;
    unitPriceInr?: number;
  }) => {
    const skuClean = (info.sku || '').trim();
    const matchedProd =
      (info.productId && productById.get(info.productId)) ||
      (skuClean && productBySku.get(skuClean.toLowerCase())) ||
      undefined;
    const key = matchedProd?.id || info.productId || `sku:${skuClean.toLowerCase()}`;
    let row = productAgg.get(key);
    if (!row) {
      const catId = matchedProd?.categoryId || 'uncategorized';
      const catName =
        matchedProd?.categoryName ||
        categoryNameById.get(catId) ||
        'Uncategorized';
      row = {
        productId: matchedProd?.id || info.productId || key,
        sku: matchedProd?.sku || skuClean || '-',
        barcode: matchedProd?.barcode || inventoryById.get(matchedProd?.id || '')?.barcode,
        productName: matchedProd?.name || info.name || 'Unnamed Product',
        brand: matchedProd?.brand || info.brand || '-',
        categoryId: catId,
        categoryName: catName,
        grossUnitsSold: 0,
        returnedUnits: 0,
        grossRevenueInr: 0,
        returnedRevenueInr: 0,
        fallbackPriceInr: roundCurrency(Math.max(0, Number(info.unitPriceInr || 0))),
        costPerUnitSum: 0,
        costCoveredQty: 0,
      };
      productAgg.set(key, row);
    }
    return { row, matchedProd };
  };

  let completedSalesRevenueInr = 0;
  let refundsAndReturnsInr = 0;
  let onlineInvoicesCount = 0;
  let offlineInvoicesCount = 0;
  let grossUnitsSold = 0;
  let returnedUnits = 0;
  let sumLineItemRevenueInr = 0;

  let costCoveredUnits = 0;
  let totalSoldUnitsEvaluated = 0;
  let coveredRevenueInr = 0;
  let totalPurchaseCostInr = 0;

  let cancelledInvoicesCount = 0;
  let cancelledInvoicesAmountInr = 0;
  let rejectedPaymentsCount = 0;
  let rejectedPaymentsAmountInr = 0;
  let returnsCount = 0;
  const cancelledAndRefundItems: CancelledOrRefundItem[] = [];
  const invoiceLedger: ReportInvoiceLedgerRow[] = [];

  // 1. Process Online Orders
  for (const order of params.orders) {
    if (!order || !order.id || order.isDeleted) continue;
    if (seenOrderIds.has(order.id)) continue;
    seenOrderIds.add(order.id);

    const dateIso = order.invoiceDate || order.createdAt;
    const dateIst = toIstDateKey(dateIso);
    if (!isDateKeyInRange(dateIst, range.startDate, range.endDate)) continue;

    const orderTotal = roundCurrency(Math.max(0, Number(order.totalInr || 0)));
    const orderUnits = (order.items || []).reduce(
      (sum, it) => sum + Math.max(0, Math.floor(Number(it.quantity) || 0)),
      0
    );

    if (order.status === 'Cancelled') {
      cancelledInvoicesCount += 1;
      cancelledInvoicesAmountInr = roundCurrency(cancelledInvoicesAmountInr + orderTotal);
      cancelledAndRefundItems.push({
        id: order.id,
        kind: 'cancelled_order',
        kindLabel: 'Cancelled Order',
        referenceNumber: order.invoiceNumber || order.orderNumber,
        dateIst,
        customerOrReason: `${order.customerName} (${order.orderNumber})`,
        units: orderUnits,
        amountInr: orderTotal,
      });
      continue;
    }

    if (order.paymentStatus === 'payment_rejected') {
      rejectedPaymentsCount += 1;
      rejectedPaymentsAmountInr = roundCurrency(rejectedPaymentsAmountInr + orderTotal);
      cancelledAndRefundItems.push({
        id: order.id,
        kind: 'rejected_payment',
        kindLabel: 'Rejected Payment',
        referenceNumber: order.invoiceNumber || order.orderNumber,
        dateIst,
        customerOrReason: `${order.customerName}${order.paymentVerificationNote ? ` · ${order.paymentVerificationNote}` : ''}`,
        units: orderUnits,
        amountInr: orderTotal,
      });
      continue;
    }

    // Completed / active online invoice
    onlineInvoicesCount += 1;
    completedSalesRevenueInr = roundCurrency(completedSalesRevenueInr + orderTotal);
    grossUnitsSold += orderUnits;

    const payBucket = mapOnlinePaymentBucket(order.paymentMethod);
    const pb = paymentBuckets.get(payBucket.key)!;
    pb.invoicesCount += 1;
    pb.amountInr = roundCurrency(pb.amountInr + orderTotal);

    const trendKey = range.isSingleDay
      ? String(toIstHourBucket(dateIso)).padStart(2, '0')
      : dateIst;
    const trendPoint = trendMap.get(trendKey);
    if (trendPoint) {
      trendPoint.invoicesCount += 1;
      trendPoint.unitsSold += orderUnits;
      trendPoint.grossRevenueInr = roundCurrency(trendPoint.grossRevenueInr + orderTotal);
      trendPoint.netRevenueInr = roundCurrency(
        trendPoint.grossRevenueInr - trendPoint.refundsInr
      );
    }

    for (const line of order.items || []) {
      const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
      if (qty <= 0) continue;
      const lineRev = roundCurrency(
        Math.max(
          0,
          Number(
            line.lineTotalInr ??
              Number(line.taxableAmountInr ?? line.unitPriceInr * qty) + Number(line.gstAmountInr || 0)
          )
        )
      );
      sumLineItemRevenueInr = roundCurrency(sumLineItemRevenueInr + lineRev);

      const { row, matchedProd } = ensureProductAgg({
        productId: line.productId,
        sku: line.sku,
        name: line.name,
        brand: line.brand,
        unitPriceInr: line.unitPriceInr,
      });
      row.grossUnitsSold += qty;
      row.grossRevenueInr = roundCurrency(row.grossRevenueInr + lineRev);

      totalSoldUnitsEvaluated += qty;
      const unitCost = readVerifiedUnitCost(line) ?? readVerifiedUnitCost(matchedProd);
      if (unitCost !== undefined) {
        costCoveredUnits += qty;
        coveredRevenueInr = roundCurrency(coveredRevenueInr + lineRev);
        totalPurchaseCostInr = roundCurrency(totalPurchaseCostInr + unitCost * qty);
        row.costPerUnitSum = roundCurrency(row.costPerUnitSum + unitCost * qty);
        row.costCoveredQty += qty;
      }
    }

    invoiceLedger.push({
      id: order.id,
      channel: 'Online',
      referenceNumber: order.orderNumber,
      invoiceNumber: order.invoiceNumber || order.orderNumber,
      dateIso,
      dateIst,
      timeIst: toIstTimeString(dateIso),
      customerName: order.customerName || 'Online Customer',
      paymentLabel: payBucket.label,
      paymentBucket: payBucket.key,
      distinctItems: (order.items || []).length,
      totalUnits: orderUnits,
      totalInr: orderTotal,
      statusLabel: order.status,
    });
  }

  // 2. Process Offline Counter Sales & Customer Returns
  for (const sale of params.offlineSales) {
    if (!sale || !sale.id) continue;
    if (seenOfflineSaleIds.has(sale.id)) continue;
    seenOfflineSaleIds.add(sale.id);

    // Stock mistake adjustments are inventory corrections, not sales/refunds
    if (sale.transactionType === 'correction') continue;

    const dateIso =
      sale.transactionType === 'sale'
        ? sale.invoiceDate || sale.createdAt
        : sale.createdAt;
    const dateIst = toIstDateKey(dateIso);
    if (!isDateKeyInRange(dateIst, range.startDate, range.endDate)) continue;

    const lines = resolveOfflineSaleLines(sale);
    const saleTotal = roundCurrency(
      Math.max(
        0,
        Number(
          sale.finalTotalInr !== undefined && sale.finalTotalInr !== null
            ? sale.finalTotalInr
            : sale.totalAmountInr || 0
        )
      )
    );
    const saleUnits = lines.reduce(
      (sum, l) => sum + Math.max(0, Math.floor(Number(l.quantity) || 0)),
      0
    );

    if (sale.transactionType === 'return') {
      returnsCount += 1;
      returnedUnits += saleUnits;
      refundsAndReturnsInr = roundCurrency(refundsAndReturnsInr + saleTotal);

      const trendKey = range.isSingleDay
        ? String(toIstHourBucket(dateIso)).padStart(2, '0')
        : dateIst;
      const trendPoint = trendMap.get(trendKey);
      if (trendPoint) {
        trendPoint.refundsInr = roundCurrency(trendPoint.refundsInr + saleTotal);
        trendPoint.unitsSold = Math.max(0, trendPoint.unitsSold - saleUnits);
        trendPoint.netRevenueInr = roundCurrency(
          trendPoint.grossRevenueInr - trendPoint.refundsInr
        );
      }

      for (const line of lines) {
        const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
        if (qty <= 0) continue;
        const lineRev = roundCurrency(Math.max(0, Number(line.lineTotalInr || 0)));
        const { row, matchedProd } = ensureProductAgg({
          productId: line.productId,
          sku: line.sku,
          name: line.name,
          brand: line.brand,
          unitPriceInr: line.unitPriceInr,
        });
        row.returnedUnits += qty;
        row.returnedRevenueInr = roundCurrency(row.returnedRevenueInr + lineRev);

        // Adjust cost basis only if this product has verified unit cost and was previously evaluated
        const unitCost = readVerifiedUnitCost(line) ?? readVerifiedUnitCost(matchedProd);
        if (unitCost !== undefined && row.costCoveredQty > 0) {
          const rollbackQty = Math.min(qty, row.costCoveredQty);
          costCoveredUnits = Math.max(0, costCoveredUnits - rollbackQty);
          totalSoldUnitsEvaluated = Math.max(0, totalSoldUnitsEvaluated - rollbackQty);
          coveredRevenueInr = roundCurrency(Math.max(0, coveredRevenueInr - lineRev));
          totalPurchaseCostInr = roundCurrency(Math.max(0, totalPurchaseCostInr - unitCost * rollbackQty));
          row.costPerUnitSum = roundCurrency(Math.max(0, row.costPerUnitSum - unitCost * rollbackQty));
          row.costCoveredQty = Math.max(0, row.costCoveredQty - rollbackQty);
        }
      }

      cancelledAndRefundItems.push({
        id: sale.id,
        kind: 'customer_return',
        kindLabel: 'Customer Return / Refund',
        referenceNumber: sale.receiptNumber,
        dateIst,
        customerOrReason: `${sale.productName} (${sale.reason || 'Return'})`,
        units: saleUnits,
        amountInr: saleTotal,
      });
      continue;
    }

    // Completed offline sale
    offlineInvoicesCount += 1;
    completedSalesRevenueInr = roundCurrency(completedSalesRevenueInr + saleTotal);
    grossUnitsSold += saleUnits;

    const payBucket = mapOfflinePaymentBucket(sale.paymentMode);
    const pb = paymentBuckets.get(payBucket.key)!;
    pb.invoicesCount += 1;
    pb.amountInr = roundCurrency(pb.amountInr + saleTotal);

    const trendKey = range.isSingleDay
      ? String(toIstHourBucket(dateIso)).padStart(2, '0')
      : dateIst;
    const trendPoint = trendMap.get(trendKey);
    if (trendPoint) {
      trendPoint.invoicesCount += 1;
      trendPoint.unitsSold += saleUnits;
      trendPoint.grossRevenueInr = roundCurrency(trendPoint.grossRevenueInr + saleTotal);
      trendPoint.netRevenueInr = roundCurrency(
        trendPoint.grossRevenueInr - trendPoint.refundsInr
      );
    }

    for (const line of lines) {
      const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
      if (qty <= 0) continue;
      const lineRev = roundCurrency(Math.max(0, Number(line.lineTotalInr || 0)));
      sumLineItemRevenueInr = roundCurrency(sumLineItemRevenueInr + lineRev);

      const { row, matchedProd } = ensureProductAgg({
        productId: line.productId,
        sku: line.sku,
        name: line.name,
        brand: line.brand,
        unitPriceInr: line.unitPriceInr,
      });
      row.grossUnitsSold += qty;
      row.grossRevenueInr = roundCurrency(row.grossRevenueInr + lineRev);

      totalSoldUnitsEvaluated += qty;
      const unitCost = readVerifiedUnitCost(line) ?? readVerifiedUnitCost(matchedProd);
      if (unitCost !== undefined) {
        costCoveredUnits += qty;
        coveredRevenueInr = roundCurrency(coveredRevenueInr + lineRev);
        totalPurchaseCostInr = roundCurrency(totalPurchaseCostInr + unitCost * qty);
        row.costPerUnitSum = roundCurrency(row.costPerUnitSum + unitCost * qty);
        row.costCoveredQty += qty;
      }
    }

    invoiceLedger.push({
      id: sale.id,
      channel: 'Counter',
      referenceNumber: sale.receiptNumber,
      invoiceNumber: sale.invoiceNumber || sale.receiptNumber,
      dateIso,
      dateIst,
      timeIst: toIstTimeString(dateIso),
      customerName: sale.customerName || sale.customerNote || 'Counter Walk-In',
      paymentLabel: payBucket.label,
      paymentBucket: payBucket.key,
      distinctItems: lines.length,
      totalUnits: saleUnits,
      totalInr: saleTotal,
      statusLabel: sale.invoiceNumber ? 'Invoiced' : 'Counter Receipt',
    });
  }

  const totalInvoices = onlineInvoicesCount + offlineInvoicesCount;
  const netSalesRevenueInr = roundCurrency(
    Math.max(0, completedSalesRevenueInr - refundsAndReturnsInr)
  );
  const netUnitsTotal = Math.max(0, grossUnitsSold - returnedUnits);
  const deliveryAndRoundingAdjustmentInr = roundCurrency(
    completedSalesRevenueInr - sumLineItemRevenueInr
  );

  // Build product-wise sales rows
  const soldRows: ProductSalesReportRow[] = [];
  for (const agg of productAgg.values()) {
    const prod = productById.get(agg.productId);
    const inv = inventoryById.get(agg.productId);
    const netQty = Math.max(0, agg.grossUnitsSold - agg.returnedUnits);
    const netRev = roundCurrency(Math.max(0, agg.grossRevenueInr - agg.returnedRevenueInr));
    const sellingPriceInr = prod?.priceInr ?? inv?.priceInr ?? agg.fallbackPriceInr;
    const currentStock = inv?.availableQuantity ?? prod?.stockQuantity ?? 0;
    const minThreshold = inv?.minThreshold ?? 5;
    const stockStatus: ProductSalesReportRow['stockStatus'] =
      inv?.status ?? (prod ? prod.availability : 'catalogue_only');

    soldRows.push({
      productId: agg.productId,
      sku: agg.sku,
      barcode: agg.barcode,
      productName: agg.productName,
      brand: agg.brand,
      categoryId: agg.categoryId,
      categoryName: agg.categoryName,
      sellingPriceInr,
      grossUnitsSold: agg.grossUnitsSold,
      returnedUnits: agg.returnedUnits,
      netUnitsSold: netQty,
      totalRevenueInr: netRev,
      currentStock,
      minThreshold,
      stockStatus,
      costPerUnitInr:
        agg.costCoveredQty > 0 ? roundCurrency(agg.costPerUnitSum / agg.costCoveredQty) : undefined,
      totalCostInr: agg.costCoveredQty > 0 ? roundCurrency(agg.costPerUnitSum) : undefined,
    });
  }

  soldRows.sort(
    (a, b) =>
      b.netUnitsSold - a.netUnitsSold ||
      b.totalRevenueInr - a.totalRevenueInr ||
      a.productName.localeCompare(b.productName)
  );

  // Full catalogue view (for optional "Show all catalogue products" toggle + slow-moving analysis)
  const soldByProductId = new Map<string, ProductSalesReportRow>();
  for (const r of soldRows) {
    soldByProductId.set(r.productId, r);
  }

  const allCatalogueSales: ProductSalesReportRow[] = [...soldRows];
  let totalPhysicalUnits = 0;
  let totalAvailableUnits = 0;
  let totalRetailValueInr = 0;
  let availableRetailValueInr = 0;
  let totalCostValueInr = 0;
  let costValuationSkuCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const slowMovingProducts: SlowMovingProductRow[] = [];
  const lowStockProducts: LowStockReportRow[] = [];

  for (const prod of params.products) {
    const inv = inventoryById.get(prod.id);
    const physQty = inv?.totalQuantity ?? prod.stockQuantity ?? 0;
    const availQty = inv?.availableQuantity ?? prod.stockQuantity ?? 0;
    const minThresh = inv?.minThreshold ?? 5;
    const status = inv?.status ?? prod.availability;

    totalPhysicalUnits += physQty;
    totalAvailableUnits += availQty;
    totalRetailValueInr = roundCurrency(totalRetailValueInr + physQty * prod.priceInr);
    availableRetailValueInr = roundCurrency(availableRetailValueInr + availQty * prod.priceInr);

    const unitCost = readVerifiedUnitCost(prod);
    if (unitCost !== undefined) {
      costValuationSkuCount += 1;
      totalCostValueInr = roundCurrency(totalCostValueInr + physQty * unitCost);
    }

    const soldRow = soldByProductId.get(prod.id);
    const unitsSold = soldRow?.netUnitsSold ?? 0;

    if (!soldRow) {
      allCatalogueSales.push({
        productId: prod.id,
        sku: prod.sku,
        barcode: prod.barcode,
        productName: prod.name,
        brand: prod.brand,
        categoryId: prod.categoryId,
        categoryName: prod.categoryName || categoryNameById.get(prod.categoryId) || 'Uncategorized',
        sellingPriceInr: prod.priceInr,
        grossUnitsSold: 0,
        returnedUnits: 0,
        netUnitsSold: 0,
        totalRevenueInr: 0,
        currentStock: availQty,
        minThreshold: minThresh,
        stockStatus: status,
        costPerUnitInr: unitCost,
        totalCostInr: unitCost !== undefined ? 0 : undefined,
      });
    }

    if (availQty > 0 && unitsSold <= 1) {
      slowMovingProducts.push({
        productId: prod.id,
        sku: prod.sku,
        barcode: prod.barcode,
        productName: prod.name,
        categoryName: prod.categoryName || categoryNameById.get(prod.categoryId) || 'Uncategorized',
        currentStock: availQty,
        sellingPriceInr: prod.priceInr,
        stockValueInr: roundCurrency(availQty * prod.priceInr),
        unitsSoldInPeriod: unitsSold,
      });
    }

    if (status === 'out_of_stock' || availQty <= 0) {
      outOfStockCount += 1;
      lowStockProducts.push({
        productId: prod.id,
        sku: prod.sku,
        barcode: prod.barcode,
        productName: prod.name,
        categoryName: prod.categoryName || categoryNameById.get(prod.categoryId) || 'Uncategorized',
        availableQuantity: availQty,
        totalQuantity: physQty,
        minThreshold: minThresh,
        status: 'out_of_stock',
        unitsSoldInPeriod: unitsSold,
        sellingPriceInr: prod.priceInr,
      });
    } else if (status === 'low_stock' || availQty <= minThresh) {
      lowStockCount += 1;
      lowStockProducts.push({
        productId: prod.id,
        sku: prod.sku,
        barcode: prod.barcode,
        productName: prod.name,
        categoryName: prod.categoryName || categoryNameById.get(prod.categoryId) || 'Uncategorized',
        availableQuantity: availQty,
        totalQuantity: physQty,
        minThreshold: minThresh,
        status: 'low_stock',
        unitsSoldInPeriod: unitsSold,
        sellingPriceInr: prod.priceInr,
      });
    }
  }

  slowMovingProducts.sort(
    (a, b) =>
      a.unitsSoldInPeriod - b.unitsSoldInPeriod ||
      b.stockValueInr - a.stockValueInr ||
      b.currentStock - a.currentStock
  );

  lowStockProducts.sort(
    (a, b) =>
      a.availableQuantity - b.availableQuantity ||
      b.unitsSoldInPeriod - a.unitsSoldInPeriod ||
      a.productName.localeCompare(b.productName)
  );

  // Payment breakdown array with share percentages
  const paymentBreakdown: PaymentBreakdownItem[] = Array.from(paymentBuckets.entries())
    .map(([key, val]) => ({
      key,
      label: val.label,
      invoicesCount: val.invoicesCount,
      amountInr: roundCurrency(val.amountInr),
      sharePercent:
        completedSalesRevenueInr > 0
          ? roundCurrency((val.amountInr / completedSalesRevenueInr) * 100)
          : 0,
    }))
    .sort((a, b) => b.amountInr - a.amountInr);

  const cashInr = roundCurrency(paymentBuckets.get('cash')!.amountInr);
  const upiInr = roundCurrency(paymentBuckets.get('upi')!.amountInr);
  const otherPaymentInr = roundCurrency(
    paymentBuckets.get('card')!.amountInr +
      paymentBuckets.get('cod')!.amountInr +
      paymentBuckets.get('other')!.amountInr
  );

  // Category-wise sales
  const catMap = new Map<
    string,
    { categoryId: string; categoryName: string; productIds: Set<string>; unitsSold: number; revenueInr: number }
  >();
  for (const row of soldRows) {
    if (row.netUnitsSold <= 0 && row.totalRevenueInr <= 0) continue;
    let entry = catMap.get(row.categoryId);
    if (!entry) {
      entry = {
        categoryId: row.categoryId,
        categoryName: row.categoryName || 'Uncategorized',
        productIds: new Set(),
        unitsSold: 0,
        revenueInr: 0,
      };
      catMap.set(row.categoryId, entry);
    }
    entry.productIds.add(row.productId);
    entry.unitsSold += row.netUnitsSold;
    entry.revenueInr = roundCurrency(entry.revenueInr + row.totalRevenueInr);
  }
  const totalCategoryRevenue = Array.from(catMap.values()).reduce((s, c) => s + c.revenueInr, 0);
  const categorySales: CategorySalesRow[] = Array.from(catMap.values())
    .map((c) => ({
      categoryId: c.categoryId,
      categoryName: c.categoryName,
      uniqueProducts: c.productIds.size,
      unitsSold: c.unitsSold,
      revenueInr: c.revenueInr,
      sharePercent:
        totalCategoryRevenue > 0 ? roundCurrency((c.revenueInr / totalCategoryRevenue) * 100) : 0,
    }))
    .sort((a, b) => b.revenueInr - a.revenueInr || b.unitsSold - a.unitsSold);

  // Purchase cost & profit strict truthfulness check
  const purchaseCostCoverage: 'none' | 'partial' | 'complete' =
    costCoveredUnits <= 0
      ? 'none'
      : costCoveredUnits >= totalSoldUnitsEvaluated
      ? 'complete'
      : 'partial';
  const purchaseCostAvailable = purchaseCostCoverage !== 'none';
  const estimatedGrossProfitInr = purchaseCostAvailable
    ? roundCurrency(coveredRevenueInr - totalPurchaseCostInr)
    : null;
  const grossMarginPercent =
    purchaseCostAvailable && coveredRevenueInr > 0 && estimatedGrossProfitInr !== null
      ? roundCurrency((estimatedGrossProfitInr / coveredRevenueInr) * 100)
      : null;

  invoiceLedger.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  cancelledAndRefundItems.sort((a, b) => b.dateIst.localeCompare(a.dateIst));

  const activeProductRows = soldRows.filter((r) => r.netUnitsSold > 0);

  return {
    generatedAt: now.toISOString(),
    range,
    dailySales: {
      completedSalesRevenueInr,
      refundsAndReturnsInr,
      netSalesRevenueInr,
      totalInvoices,
      onlineInvoicesCount,
      offlineInvoicesCount,
      grossUnitsSold,
      returnedUnits,
      totalUnitsSold: netUnitsTotal,
      uniqueProductsSold: activeProductRows.length,
      averageInvoiceValueInr:
        totalInvoices > 0 ? roundCurrency(completedSalesRevenueInr / totalInvoices) : 0,
      deliveryAndRoundingAdjustmentInr,
      cashInr,
      upiInr,
      otherPaymentInr,
      paymentBreakdown,
      cancelledAndRefunds: {
        cancelledInvoicesCount,
        cancelledInvoicesAmountInr,
        rejectedPaymentsCount,
        rejectedPaymentsAmountInr,
        returnsCount,
        returnedUnits,
        refundsAmountInr: refundsAndReturnsInr,
        items: cancelledAndRefundItems,
      },
    },
    performance: {
      totalSalesRevenueInr: netSalesRevenueInr,
      grossCompletedSalesInr: completedSalesRevenueInr,
      purchaseCostAvailable,
      purchaseCostCoverage,
      costCoveredUnits,
      totalSoldUnitsEvaluated,
      coveredRevenueInr: purchaseCostAvailable ? coveredRevenueInr : null,
      totalPurchaseCostInr: purchaseCostAvailable ? totalPurchaseCostInr : null,
      estimatedGrossProfitInr,
      grossMarginPercent,
      inventoryValuation: {
        totalSkus: params.products.length,
        totalPhysicalUnits,
        totalAvailableUnits,
        totalRetailValueInr,
        availableRetailValueInr,
        totalCostValueInr: costValuationSkuCount > 0 ? totalCostValueInr : null,
        costValuationSkuCount,
        lowStockCount,
        outOfStockCount,
      },
    },
    productSales: soldRows,
    allCatalogueSales,
    top10Products: activeProductRows.slice(0, 10),
    slowMovingProducts: slowMovingProducts.slice(0, 25),
    lowStockProducts,
    trendSeries: Array.from(trendMap.values()),
    categorySales,
    invoiceLedger,
  };
}
