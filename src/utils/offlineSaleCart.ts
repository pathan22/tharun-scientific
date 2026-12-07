import type { InventoryItem } from '../types/store';
import { normalizeGstRate, roundCurrency } from './pricing';

export interface OfflineSaleCartItem {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  brand: string;
  packagingSize: string;
  unitPriceInr: number;
  gstRate: number;
  availableQuantity: number;
  quantity: number;
}

export interface MultiSaleLineCalculation extends OfflineSaleCartItem {
  grossInr: number;
  discountAmountInr: number;
  taxableAmountInr: number;
  effectiveGstRate: number;
  gstAmountInr: number;
  lineTotalInr: number;
  exceedsAvailable: boolean;
}

export interface MultiSaleTotalsSummary {
  distinctSkus: number;
  totalUnits: number;
  grossInr: number;
  discountPercent: number;
  discountAmountInr: number;
  taxableSubtotalInr: number;
  gstInr: number;
  rawTotalInr: number;
  roundOffInr: number;
  finalTotalInr: number;
  hasGstEligibleItem: boolean;
  anyExceedsAvailable: boolean;
  lines: MultiSaleLineCalculation[];
}

export function normalizeBarcodeMatchKey(rawCode: string): string {
  const trimmed = rawCode.trim().toLowerCase();
  if (!trimmed) return '';
  if (/^0\d{12}$/.test(trimmed)) return trimmed.slice(1);
  return trimmed;
}

export function findMatchingInventoryItem(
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

export type CartUpsertStatus = 'added' | 'incremented' | 'out_of_stock' | 'stock_limit';

export function addOrIncrementSaleCartItem(
  cart: OfflineSaleCartItem[],
  item: InventoryItem,
  productGstRate: number,
  incrementBy = 1
): {
  nextCart: OfflineSaleCartItem[];
  status: CartUpsertStatus;
  line?: OfflineSaleCartItem;
  message: string;
} {
  const step = Math.max(1, Math.floor(incrementBy) || 1);
  const idx = cart.findIndex((c) => c.productId === item.productId);
  const cleanGst = normalizeGstRate(productGstRate, 0);

  if (idx === -1) {
    if (item.availableQuantity <= 0) {
      return {
        nextCart: cart,
        status: 'out_of_stock',
        message: `${item.productName} (${item.sku}) is out of stock (0 available).`,
      };
    }
    const clampedQty = Math.min(item.availableQuantity, step);
    const created: OfflineSaleCartItem = {
      productId: item.productId,
      sku: item.sku,
      barcode: item.barcode,
      productName: item.productName,
      brand: item.brand,
      packagingSize: item.packagingSize || '1 PK',
      unitPriceInr: roundCurrency(Math.max(0, item.priceInr)),
      gstRate: cleanGst,
      availableQuantity: item.availableQuantity,
      quantity: clampedQty,
    };
    return {
      nextCart: [...cart, created],
      status: 'added',
      line: created,
      message: `Added ${created.productName} (${created.sku}) × ${created.quantity}`,
    };
  }

  const existing = cart[idx];
  const latestAvail = item.availableQuantity;
  if (existing.quantity >= latestAvail) {
    return {
      nextCart: cart.map((row, i) =>
        i === idx ? { ...row, availableQuantity: latestAvail, gstRate: cleanGst } : row
      ),
      status: 'stock_limit',
      line: existing,
      message: `Stock limit reached for ${existing.productName} (${existing.sku}): max ${latestAvail} available.`,
    };
  }

  const nextQty = Math.min(latestAvail, existing.quantity + step);
  const updated: OfflineSaleCartItem = {
    ...existing,
    availableQuantity: latestAvail,
    unitPriceInr: roundCurrency(Math.max(0, item.priceInr)),
    gstRate: cleanGst,
    quantity: nextQty,
  };
  return {
    nextCart: cart.map((row, i) => (i === idx ? updated : row)),
    status: 'incremented',
    line: updated,
    message: `${updated.productName} (${updated.sku}) qty updated to ${updated.quantity}`,
  };
}

export function updateSaleCartItemQuantity(
  cart: OfflineSaleCartItem[],
  productId: string,
  nextQtyRaw: number
): OfflineSaleCartItem[] {
  const safeQty = Math.max(1, Math.min(100000, Math.floor(Number(nextQtyRaw) || 1)));
  return cart.map((row) => {
    if (row.productId !== productId) return row;
    const bounded =
      row.availableQuantity > 0 ? Math.min(row.availableQuantity, safeQty) : safeQty;
    return { ...row, quantity: bounded };
  });
}

export function removeSaleCartItem(
  cart: OfflineSaleCartItem[],
  productId: string
): OfflineSaleCartItem[] {
  return cart.filter((row) => row.productId !== productId);
}

export function computeMultiSaleTotals(
  cart: OfflineSaleCartItem[],
  discountPercent: number,
  applyGst: boolean
): MultiSaleTotalsSummary {
  const cleanDiscPct = roundCurrency(Math.max(0, Math.min(100, Number(discountPercent) || 0)));
  let totalUnits = 0;
  let grossInr = 0;
  let discountAmountInr = 0;
  let taxableSubtotalInr = 0;
  let gstInr = 0;
  let hasGstEligibleItem = false;
  let anyExceedsAvailable = false;

  const lines: MultiSaleLineCalculation[] = cart.map((row) => {
    const qty = Math.max(1, Math.floor(Number(row.quantity) || 1));
    const unitPrice = roundCurrency(Math.max(0, Number(row.unitPriceInr) || 0));
    const lineGross = roundCurrency(unitPrice * qty);
    const lineDisc = cleanDiscPct > 0 ? roundCurrency((lineGross * cleanDiscPct) / 100) : 0;
    const lineTaxable = roundCurrency(Math.max(0, lineGross - lineDisc));
    const catalogGst = normalizeGstRate(row.gstRate, 0);
    if (catalogGst > 0) hasGstEligibleItem = true;
    const effectiveGstRate = applyGst ? catalogGst : 0;
    const lineGst =
      effectiveGstRate > 0 ? roundCurrency((lineTaxable * effectiveGstRate) / 100) : 0;
    const lineTotal = roundCurrency(lineTaxable + lineGst);
    const exceeds = row.availableQuantity <= 0 || qty > row.availableQuantity;
    if (exceeds) anyExceedsAvailable = true;

    totalUnits += qty;
    grossInr = roundCurrency(grossInr + lineGross);
    discountAmountInr = roundCurrency(discountAmountInr + lineDisc);
    taxableSubtotalInr = roundCurrency(taxableSubtotalInr + lineTaxable);
    gstInr = roundCurrency(gstInr + lineGst);

    return {
      ...row,
      quantity: qty,
      unitPriceInr: unitPrice,
      grossInr: lineGross,
      discountAmountInr: lineDisc,
      taxableAmountInr: lineTaxable,
      effectiveGstRate,
      gstAmountInr: lineGst,
      lineTotalInr: lineTotal,
      exceedsAvailable: exceeds,
    };
  });

  const rawTotalInr = roundCurrency(taxableSubtotalInr + gstInr);
  const finalTotalInr = lines.length > 0 ? Math.round(rawTotalInr) : 0;
  const roundOffInr = lines.length > 0 ? roundCurrency(finalTotalInr - rawTotalInr) : 0;

  return {
    distinctSkus: lines.length,
    totalUnits,
    grossInr,
    discountPercent: cleanDiscPct,
    discountAmountInr,
    taxableSubtotalInr,
    gstInr,
    rawTotalInr,
    roundOffInr,
    finalTotalInr,
    hasGstEligibleItem,
    anyExceedsAvailable,
    lines,
  };
}

export class ContinuousScanGate {
  private lastAcceptedKey = '';
  private lastAcceptedAt = 0;

  constructor(
    private readonly sameCodeCooldownMs = 1800,
    private readonly interScanDelayMs = 400
  ) {}

  shouldAccept(rawCode: string, now = Date.now()): boolean {
    const key = normalizeBarcodeMatchKey(rawCode);
    if (!key) return false;
    if (key === this.lastAcceptedKey && now - this.lastAcceptedAt < this.sameCodeCooldownMs) {
      return false;
    }
    if (now - this.lastAcceptedAt < this.interScanDelayMs) {
      return false;
    }
    this.lastAcceptedKey = key;
    this.lastAcceptedAt = now;
    return true;
  }

  reset(): void {
    this.lastAcceptedKey = '';
    this.lastAcceptedAt = 0;
  }
}
