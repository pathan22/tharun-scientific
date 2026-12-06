import type { OrderGstBreakdownItem, Product } from '../types/store';

export const STANDARD_GST_RATES = [0, 5, 12, 18, 28] as const;

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function normalizeGstRate(raw: unknown, fallback = 18): number {
  const num = typeof raw === 'number' ? raw : raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(0, Math.min(100, num));
  return roundCurrency(clamped);
}

export function normalizeDeliveryCharge(raw: unknown, fallback = 0): number {
  const num = typeof raw === 'number' ? raw : raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(0, Math.min(1000000, num));
  return roundCurrency(clamped);
}

export function isStandardGstRate(rate: number): boolean {
  return STANDARD_GST_RATES.some((std) => Math.abs(std - rate) < 0.001);
}

export interface PricedProductInput {
  id: string;
  hsnCode?: string | null;
  priceInr: number;
  mrpInr?: number | null;
  gstRate?: number | null;
  deliveryChargeInr?: number | null;
  freeDelivery?: boolean | null;
  discountPercent?: number | null;
  discountAmountInr?: number | null;
}

export interface CalculatedOrderLine {
  productId: string;
  hsnCode: string;
  unitPriceInr: number;
  mrpInr: number;
  quantity: number;
  grossAmountInr: number;
  discountPercent: number;
  discountAmountInr: number;
  taxableAmountInr: number;
  lineTotalInr: number;
  gstRate: number;
  gstAmountInr: number;
  lineTotalWithGstInr: number;
  deliveryChargeInr: number;
  freeDelivery: boolean;
}

export interface CalculatedOrderPricing {
  lines: CalculatedOrderLine[];
  subtotalInr: number;
  totalDiscountInr: number;
  gstInr: number;
  gstBreakdown: OrderGstBreakdownItem[];
  deliveryChargeInr: number;
  isFreeDelivery: boolean;
  rawTotalInr: number;
  roundOffInr: number;
  totalInr: number;
  youSavedInr: number;
}

/**
 * Shared order pricing calculator used on BOTH client (Cart/Checkout) and server (POST /api/orders & invoice edits).
 * Pricing model: stored `product.priceInr` is GST-exclusive.
 * - Line gross = unitPrice * qty; discount reduces taxable amount before GST.
 * - GST is calculated separately per line item (taxableAmount * gstRate / 100).
 * - Order delivery is calculated ONCE for the entire order:
 *   - 0 if cart is empty or all items have freeDelivery === true
 *   - Otherwise the highest applicable non-free product deliveryChargeInr in the cart.
 * - Round Off rounds raw total cleanly to nearest Rupee.
 */
export function calculateOrderPricing(
  items: Array<{ product: PricedProductInput; quantity: number }>,
  defaultGstRate = 18
): CalculatedOrderPricing {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      lines: [],
      subtotalInr: 0,
      totalDiscountInr: 0,
      gstInr: 0,
      gstBreakdown: [],
      deliveryChargeInr: 0,
      isFreeDelivery: false,
      rawTotalInr: 0,
      roundOffInr: 0,
      totalInr: 0,
      youSavedInr: 0,
    };
  }

  const lines: CalculatedOrderLine[] = [];
  const slabMap = new Map<number, { taxableAmountInr: number; gstAmountInr: number }>();

  let subtotalInr = 0;
  let totalDiscountInr = 0;
  let gstInr = 0;
  let youSavedInr = 0;
  let highestNonFreeDelivery = 0;
  let hasAnyNonFreeItem = false;

  for (const entry of items) {
    const qty = Math.max(1, Math.floor(Number(entry.quantity) || 1));
    const unitPriceInr = roundCurrency(Math.max(0, Number(entry.product.priceInr) || 0));
    const rawMrp = Number(entry.product.mrpInr);
    const mrpInr = Number.isFinite(rawMrp) && rawMrp > unitPriceInr ? roundCurrency(rawMrp) : unitPriceInr;
    const grossAmountInr = roundCurrency(unitPriceInr * qty);

    const rawDiscAmt = Number(entry.product.discountAmountInr);
    const rawDiscPct = Number(entry.product.discountPercent);
    let discountAmountInr = 0;
    let discountPercent = 0;

    if (Number.isFinite(rawDiscAmt) && rawDiscAmt > 0) {
      discountAmountInr = roundCurrency(Math.min(grossAmountInr, rawDiscAmt));
      discountPercent = grossAmountInr > 0 ? roundCurrency((discountAmountInr / grossAmountInr) * 100) : 0;
    } else if (Number.isFinite(rawDiscPct) && rawDiscPct > 0) {
      discountPercent = roundCurrency(Math.min(100, rawDiscPct));
      discountAmountInr = roundCurrency((grossAmountInr * discountPercent) / 100);
    }

    const taxableAmountInr = roundCurrency(Math.max(0, grossAmountInr - discountAmountInr));
    const gstRate = normalizeGstRate(entry.product.gstRate, defaultGstRate);
    const gstAmountInr = roundCurrency((taxableAmountInr * gstRate) / 100);
    const freeDelivery = Boolean(entry.product.freeDelivery);
    const productDeliveryCharge = normalizeDeliveryCharge(entry.product.deliveryChargeInr, 0);
    const hsnCode = String(entry.product.hsnCode || '').trim().slice(0, 32);

    if (!freeDelivery) {
      hasAnyNonFreeItem = true;
      if (productDeliveryCharge > highestNonFreeDelivery) {
        highestNonFreeDelivery = productDeliveryCharge;
      }
    }

    subtotalInr = roundCurrency(subtotalInr + taxableAmountInr);
    totalDiscountInr = roundCurrency(totalDiscountInr + discountAmountInr);
    gstInr = roundCurrency(gstInr + gstAmountInr);

    const mrpDeltaPerUnit = Math.max(0, roundCurrency(mrpInr - unitPriceInr));
    const totalLineSavingPreTax = roundCurrency(discountAmountInr + mrpDeltaPerUnit * qty);
    if (totalLineSavingPreTax > 0) {
      youSavedInr = roundCurrency(youSavedInr + totalLineSavingPreTax * (1 + gstRate / 100));
    }

    const existingSlab = slabMap.get(gstRate) || { taxableAmountInr: 0, gstAmountInr: 0 };
    slabMap.set(gstRate, {
      taxableAmountInr: roundCurrency(existingSlab.taxableAmountInr + taxableAmountInr),
      gstAmountInr: roundCurrency(existingSlab.gstAmountInr + gstAmountInr),
    });

    lines.push({
      productId: entry.product.id,
      hsnCode,
      unitPriceInr,
      mrpInr,
      quantity: qty,
      grossAmountInr,
      discountPercent,
      discountAmountInr,
      taxableAmountInr,
      lineTotalInr: taxableAmountInr,
      gstRate,
      gstAmountInr,
      lineTotalWithGstInr: roundCurrency(taxableAmountInr + gstAmountInr),
      deliveryChargeInr: productDeliveryCharge,
      freeDelivery,
    });
  }

  const deliveryChargeInr = hasAnyNonFreeItem ? roundCurrency(highestNonFreeDelivery) : 0;
  const isFreeDelivery = deliveryChargeInr === 0;
  const rawTotalInr = roundCurrency(subtotalInr + gstInr + deliveryChargeInr);
  const roundedTotalInr = Math.round(rawTotalInr);
  const roundOffInr = roundCurrency(roundedTotalInr - rawTotalInr);

  const gstBreakdown: OrderGstBreakdownItem[] = Array.from(slabMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([gstRate, totals]) => ({
      gstRate,
      taxableAmountInr: totals.taxableAmountInr,
      gstAmountInr: totals.gstAmountInr,
    }));

  return {
    lines,
    subtotalInr,
    totalDiscountInr,
    gstInr,
    gstBreakdown,
    deliveryChargeInr,
    isFreeDelivery,
    rawTotalInr,
    roundOffInr,
    totalInr: roundedTotalInr,
    youSavedInr,
  };
}
