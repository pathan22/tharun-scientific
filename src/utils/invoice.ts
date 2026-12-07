import type { OfflineSaleRecord, Order, StoreSettings, WebsiteContent } from '../types/store';
import { normalizeGstRate, roundCurrency } from './pricing';

export const INDIAN_GST_STATES: Array<{ code: string; name: string }> = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '25', name: 'Daman and Diu' },
  { code: '26', name: 'Dadra and Nagar Haveli' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

const CODE_TO_STATE = new Map(INDIAN_GST_STATES.map((s) => [s.code, s.name]));
const NAME_TO_STATE = new Map(
  INDIAN_GST_STATES.map((s) => [s.name.toLowerCase(), s])
);

export function extractGstStateCode(stateRaw?: string, gstinRaw?: string): { code: string; name: string } {
  const gstin = String(gstinRaw || '').trim().toUpperCase();
  if (/^\d{2}[A-Z0-9]{13}$/.test(gstin) || /^\d{2}/.test(gstin)) {
    const code = gstin.slice(0, 2);
    const known = CODE_TO_STATE.get(code);
    if (known) return { code, name: known };
  }

  const state = String(stateRaw || '').trim();
  const prefixed = state.match(/^(\d{2})\s*[-:]\s*(.+)$/);
  if (prefixed) {
    const code = prefixed[1];
    const name = CODE_TO_STATE.get(code) || prefixed[2].trim();
    return { code, name };
  }

  const lower = state.toLowerCase();
  if (lower) {
    const exact = NAME_TO_STATE.get(lower);
    if (exact) return exact;
    for (const item of INDIAN_GST_STATES) {
      if (lower.includes(item.name.toLowerCase()) || item.name.toLowerCase().includes(lower)) {
        return item;
      }
    }
    if (lower === 'ap' || lower === 'andhra') {
      return { code: '37', name: 'Andhra Pradesh' };
    }
    if (lower === 'ts' || lower === 'tg') {
      return { code: '36', name: 'Telangana' };
    }
  }

  return { code: '', name: state };
}

export function formatStateWithCode(stateRaw?: string, gstinRaw?: string): string {
  const parsed = extractGstStateCode(stateRaw, gstinRaw);
  if (parsed.code && parsed.name) return `${parsed.code}-${parsed.name}`;
  return parsed.name || '';
}

export function formatIndianDate(dateStr?: string): string {
  if (!dateStr) return '';
  const trimmed = String(dateStr).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return trimmed;
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function toIsoDateInput(dateStr?: string): string {
  if (!dateStr) return '';
  const trimmed = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
    const [d, m, y] = trimmed.split('/');
    return `${y}-${m}-${d}`;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return '';
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitsToWords(num: number): string {
  if (num < 20) return ONES[num] || '';
  const ten = Math.floor(num / 10);
  const one = num % 10;
  return one ? `${TENS[ten]} ${ONES[one]}` : TENS[ten];
}

function threeDigitsToWords(num: number): string {
  const hundred = Math.floor(num / 100);
  const rest = num % 100;
  const parts: string[] = [];
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));
  return parts.join(' ');
}

function intToIndianWords(num: number): string {
  if (num <= 0) return 'Zero';
  const n = Math.floor(num);
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const hundreds = n % 1000;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${intToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundreds > 0) parts.push(threeDigitsToWords(hundreds));
  return parts.join(' ').trim();
}

export function indianRupeesInWords(amount: number): string {
  const clean = roundCurrency(Math.max(0, Number(amount) || 0));
  const rupees = Math.floor(clean);
  const paise = Math.round((clean - rupees) * 100);
  const rupeeWords = intToIndianWords(rupees);
  if (paise > 0) {
    return `${rupeeWords} Rupees and ${twoDigitsToWords(paise)} Paise only`;
  }
  return `${rupeeWords} Rupees only`;
}

export function formatInvoiceMoney(amount: number): string {
  return (Number(amount) || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export interface InvoiceLineView {
  srNo: number;
  productId: string;
  sku: string;
  hsnCode: string;
  name: string;
  packagingSize: string;
  brand: string;
  quantity: number;
  unitPriceInr: number;
  grossAmountInr: number;
  discountPercent: number;
  discountAmountInr: number;
  taxableAmountInr: number;
  gstRate: number;
  gstAmountInr: number;
  cgstRate: number;
  cgstAmountInr: number;
  sgstRate: number;
  sgstAmountInr: number;
  igstRate: number;
  igstAmountInr: number;
  finalAmountInr: number;
}

export interface InvoiceTaxSummaryRow {
  hsnCode: string;
  gstRate: number;
  taxableAmountInr: number;
  cgstRate: number;
  cgstAmountInr: number;
  sgstRate: number;
  sgstAmountInr: number;
  igstRate: number;
  igstAmountInr: number;
  totalTaxInr: number;
}

export interface ResolvedInvoiceData {
  documentTitle: string;
  hasTaxApplicable: boolean;
  isOfflineInvoice: boolean;
  offlinePaymentMode: string;
  invoiceNumber: string;
  invoiceDateFormatted: string;
  poNumber: string;
  poDateFormatted: string;
  seller: {
    businessName: string;
    addressLine: string;
    phoneLine: string;
    email: string;
    gstin: string;
    stateFormatted: string;
    stateCode: string;
    logoUrl: string;
  };
  billTo: {
    name: string;
    addressLines: string[];
    phone: string;
    gstin: string;
    stateFormatted: string;
  };
  shipTo: {
    name: string;
    addressLines: string[];
    phone: string;
  };
  placeOfSupplyFormatted: string;
  isInterState: boolean;
  taxMode: 'auto' | 'intra_state' | 'inter_state';
  lines: InvoiceLineView[];
  totalQuantity: number;
  totalDiscountInr: number;
  subtotalInr: number;
  deliveryChargeInr: number;
  isFreeDelivery: boolean;
  totalTaxInr: number;
  roundOffInr: number;
  grandTotalInr: number;
  amountInWords: string;
  receivedAmountInr: number;
  balanceAmountInr: number;
  youSavedInr: number;
  taxSummary: InvoiceTaxSummaryRow[];
  taxSummaryTotals: {
    taxableAmountInr: number;
    cgstAmountInr: number;
    sgstAmountInr: number;
    igstAmountInr: number;
    totalTaxInr: number;
  };
  termsAndConditions: string;
  bankDetails: {
    bankName: string;
    accountNumber: string;
    ifscCode: string;
  };
  assets: {
    qrUrl: string;
    badgeUrl: string;
    stampUrl: string;
    signatureUrl: string;
  };
}

export function buildOrderInvoiceData(
  order: Order,
  settings: StoreSettings,
  websiteContent?: Pick<WebsiteContent, 'logoUrl'>
): ResolvedInvoiceData {
  const sellerStateInfo = extractGstStateCode(settings.state || 'Andhra Pradesh', settings.gstin);
  const sellerStateFormatted = formatStateWithCode(
    settings.state || 'Andhra Pradesh',
    settings.gstin || '37'
  );

  const supplySourceState =
    order.placeOfSupply || order.customerState || order.shippingAddress?.state || settings.state;
  const supplyInfo = extractGstStateCode(supplySourceState, order.customerGstin);
  const placeOfSupplyFormatted =
    formatStateWithCode(supplySourceState, order.customerGstin) || sellerStateFormatted;

  const customerStateFormatted = formatStateWithCode(
    order.customerState || order.billingAddress?.state || order.shippingAddress?.state,
    order.customerGstin
  );

  const taxMode: 'auto' | 'intra_state' | 'inter_state' =
    order.taxMode === 'intra_state' || order.taxMode === 'inter_state' ? order.taxMode : 'auto';

  let isInterState = false;
  if (taxMode === 'inter_state') {
    isInterState = true;
  } else if (taxMode === 'intra_state') {
    isInterState = false;
  } else if (sellerStateInfo.code && supplyInfo.code) {
    isInterState = sellerStateInfo.code !== supplyInfo.code;
  } else if (sellerStateInfo.name && supplyInfo.name) {
    isInterState = sellerStateInfo.name.toLowerCase() !== supplyInfo.name.toLowerCase();
  }

  let totalQuantity = 0;
  let totalDiscountInr = 0;
  let computedSubtotalInr = 0;
  let computedTotalTaxInr = 0;
  let computedYouSavedInr = 0;

  const summaryMap = new Map<string, InvoiceTaxSummaryRow>();

  const lines: InvoiceLineView[] = (order.items || []).map((item, index) => {
    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
    const unitPriceInr = roundCurrency(Math.max(0, Number(item.unitPriceInr) || 0));
    const mrpInr =
      typeof item.mrpInr === 'number' && item.mrpInr > unitPriceInr
        ? roundCurrency(item.mrpInr)
        : unitPriceInr;
    const grossAmountInr = roundCurrency(unitPriceInr * qty);

    const discountAmountInr =
      typeof item.discountAmountInr === 'number' && item.discountAmountInr >= 0
        ? roundCurrency(Math.min(grossAmountInr, item.discountAmountInr))
        : typeof item.discountPercent === 'number' && item.discountPercent > 0
        ? roundCurrency((grossAmountInr * Math.min(100, item.discountPercent)) / 100)
        : 0;

    const discountPercent =
      typeof item.discountPercent === 'number' && item.discountPercent > 0
        ? roundCurrency(item.discountPercent)
        : grossAmountInr > 0 && discountAmountInr > 0
        ? roundCurrency((discountAmountInr / grossAmountInr) * 100)
        : 0;

    const taxableAmountInr =
      typeof item.taxableAmountInr === 'number'
        ? roundCurrency(item.taxableAmountInr)
        : typeof item.lineTotalInr === 'number'
        ? roundCurrency(item.lineTotalInr)
        : roundCurrency(Math.max(0, grossAmountInr - discountAmountInr));

    const gstRate = normalizeGstRate(item.gstRate, settings.gstPercent || 18);
    const gstAmountInr =
      typeof item.gstAmountInr === 'number'
        ? roundCurrency(item.gstAmountInr)
        : roundCurrency((taxableAmountInr * gstRate) / 100);

    const cgstRate = isInterState ? 0 : roundCurrency(gstRate / 2);
    const sgstRate = isInterState ? 0 : roundCurrency(gstRate - cgstRate);
    const cgstAmountInr = isInterState ? 0 : roundCurrency(gstAmountInr / 2);
    const sgstAmountInr = isInterState ? 0 : roundCurrency(gstAmountInr - cgstAmountInr);
    const igstRate = isInterState ? gstRate : 0;
    const igstAmountInr = isInterState ? gstAmountInr : 0;

    const hsnCode = String(item.hsnCode || '').trim() || '-';
    const finalAmountInr = roundCurrency(taxableAmountInr + gstAmountInr);

    totalQuantity += qty;
    totalDiscountInr = roundCurrency(totalDiscountInr + discountAmountInr);
    computedSubtotalInr = roundCurrency(computedSubtotalInr + taxableAmountInr);
    computedTotalTaxInr = roundCurrency(computedTotalTaxInr + gstAmountInr);

    const mrpDelta = Math.max(0, roundCurrency(mrpInr - unitPriceInr));
    const preTaxSaved = roundCurrency(discountAmountInr + mrpDelta * qty);
    if (preTaxSaved > 0) {
      computedYouSavedInr = roundCurrency(computedYouSavedInr + preTaxSaved * (1 + gstRate / 100));
    }

    const summaryKey = `${hsnCode}__${gstRate}`;
    const prev = summaryMap.get(summaryKey) || {
      hsnCode,
      gstRate,
      taxableAmountInr: 0,
      cgstRate,
      cgstAmountInr: 0,
      sgstRate,
      sgstAmountInr: 0,
      igstRate,
      igstAmountInr: 0,
      totalTaxInr: 0,
    };

    summaryMap.set(summaryKey, {
      hsnCode,
      gstRate,
      taxableAmountInr: roundCurrency(prev.taxableAmountInr + taxableAmountInr),
      cgstRate,
      cgstAmountInr: roundCurrency(prev.cgstAmountInr + cgstAmountInr),
      sgstRate,
      sgstAmountInr: roundCurrency(prev.sgstAmountInr + sgstAmountInr),
      igstRate,
      igstAmountInr: roundCurrency(prev.igstAmountInr + igstAmountInr),
      totalTaxInr: roundCurrency(prev.totalTaxInr + gstAmountInr),
    });

    return {
      srNo: index + 1,
      productId: item.productId,
      sku: item.sku || '-',
      hsnCode,
      name: item.name,
      packagingSize: item.packagingSize || '1 PK',
      brand: item.brand || '-',
      quantity: qty,
      unitPriceInr,
      grossAmountInr,
      discountPercent,
      discountAmountInr,
      taxableAmountInr,
      gstRate,
      gstAmountInr,
      cgstRate,
      cgstAmountInr,
      sgstRate,
      sgstAmountInr,
      igstRate,
      igstAmountInr,
      finalAmountInr,
    };
  });

  const subtotalInr =
    typeof order.subtotalInr === 'number' && Number.isFinite(order.subtotalInr)
      ? roundCurrency(order.subtotalInr)
      : computedSubtotalInr;
  const totalTaxInr =
    typeof order.gstInr === 'number' && Number.isFinite(order.gstInr)
      ? roundCurrency(order.gstInr)
      : computedTotalTaxInr;
  const deliveryChargeInr = roundCurrency(Math.max(0, Number(order.deliveryChargeInr) || 0));
  const rawTotal = roundCurrency(subtotalInr + totalTaxInr + deliveryChargeInr);
  const grandTotalInr = roundCurrency(Number(order.totalInr) || rawTotal);
  const roundOffInr =
    typeof order.roundOffInr === 'number' && Number.isFinite(order.roundOffInr)
      ? roundCurrency(order.roundOffInr)
      : roundCurrency(grandTotalInr - rawTotal);

  const receivedAmountInr =
    typeof order.receivedAmountInr === 'number' && Number.isFinite(order.receivedAmountInr)
      ? roundCurrency(Math.max(0, order.receivedAmountInr))
      : order.paymentStatus === 'paid_verified'
      ? grandTotalInr
      : 0;

  const balanceAmountInr = roundCurrency(Math.max(0, grandTotalInr - receivedAmountInr));
  const youSavedInr =
    typeof order.youSavedInr === 'number' && Number.isFinite(order.youSavedInr)
      ? roundCurrency(Math.max(0, order.youSavedInr))
      : computedYouSavedInr;

  const taxSummary = Array.from(summaryMap.values()).sort((a, b) => {
    if (a.hsnCode === b.hsnCode) return a.gstRate - b.gstRate;
    return a.hsnCode.localeCompare(b.hsnCode);
  });

  const taxSummaryTotals = taxSummary.reduce(
    (acc, row) => ({
      taxableAmountInr: roundCurrency(acc.taxableAmountInr + row.taxableAmountInr),
      cgstAmountInr: roundCurrency(acc.cgstAmountInr + row.cgstAmountInr),
      sgstAmountInr: roundCurrency(acc.sgstAmountInr + row.sgstAmountInr),
      igstAmountInr: roundCurrency(acc.igstAmountInr + row.igstAmountInr),
      totalTaxInr: roundCurrency(acc.totalTaxInr + row.totalTaxInr),
    }),
    {
      taxableAmountInr: 0,
      cgstAmountInr: 0,
      sgstAmountInr: 0,
      igstAmountInr: 0,
      totalTaxInr: 0,
    }
  );

  const billAddr = order.billingAddress || order.shippingAddress;
  const billCityPin = [billAddr?.city, billAddr?.state, billAddr?.pinCode].filter(Boolean).join(', ');
  const billAddressLines = [billAddr?.line1, billAddr?.line2, billCityPin].filter(Boolean) as string[];

  const shipAddr = order.shippingAddress;
  const shipCityPin = [shipAddr?.city, shipAddr?.state, shipAddr?.pinCode].filter(Boolean).join(', ');
  const shipAddressLines = [shipAddr?.line1, shipAddr?.line2, shipCityPin].filter(Boolean) as string[];

  const sellerAddressParts = [
    settings.address,
    settings.city && settings.pinCode ? `${settings.city} - ${settings.pinCode}` : settings.city,
    settings.state,
  ].filter(Boolean);

  const phoneParts = [settings.phone, settings.secondaryPhone].filter(Boolean);

  // Respect explicit empty string if admin cleared qr/stamp in settings
  const hasExplicitQr = settings.invoiceQrUrl !== undefined;
  const qrUrl = hasExplicitQr
    ? settings.invoiceQrUrl || settings.upiQrUrl || ''
    : settings.upiQrUrl || '/assets/invoice/ts-upi-qr.png';

  const hasExplicitStamp = settings.invoiceStampUrl !== undefined;
  const stampUrl = hasExplicitStamp
    ? settings.invoiceStampUrl || ''
    : '/assets/invoice/ts-stamp-sign.png';

  const signatureUrl = settings.invoiceSignatureUrl || '';
  const logoUrl = websiteContent?.logoUrl || '/assets/invoice/ts-logo.png';
  const hasTaxApplicable = totalTaxInr > 0 || lines.some((l) => l.gstRate > 0);

  return {
    documentTitle: hasTaxApplicable ? 'Tax Invoice' : 'Invoice',
    hasTaxApplicable,
    isOfflineInvoice: Boolean(order.isOfflineInvoice),
    offlinePaymentMode: (order.offlinePaymentMode || '').trim().toUpperCase(),
    invoiceNumber: (order.invoiceNumber || order.orderNumber).trim(),
    invoiceDateFormatted: formatIndianDate(order.invoiceDate || order.createdAt),
    poNumber: (order.poNumber || '').trim(),
    poDateFormatted: formatIndianDate(order.poDate),
    seller: {
      businessName: (settings.businessName || 'THARUN SCIENTIFICS').toUpperCase(),
      addressLine: sellerAddressParts.join(', '),
      phoneLine: phoneParts.join(', '),
      email: settings.email || 'tharunscientifics.kdp@gmail.com',
      gstin: settings.gstin || '',
      stateFormatted: sellerStateFormatted,
      stateCode: sellerStateInfo.code,
      logoUrl,
    },
    billTo: {
      name: (order.billingName || order.customerName || billAddr?.recipientName || '').trim(),
      addressLines: billAddressLines,
      phone: billAddr?.phone || order.customerPhone || '',
      gstin: (order.customerGstin || '').trim().toUpperCase(),
      stateFormatted: customerStateFormatted,
    },
    shipTo: {
      name: (shipAddr?.recipientName || order.customerName || '').trim(),
      addressLines: shipAddressLines,
      phone: shipAddr?.phone || order.customerPhone || '',
    },
    placeOfSupplyFormatted,
    isInterState,
    taxMode,
    lines,
    totalQuantity,
    totalDiscountInr,
    subtotalInr,
    deliveryChargeInr,
    isFreeDelivery: deliveryChargeInr === 0,
    totalTaxInr,
    roundOffInr,
    grandTotalInr,
    amountInWords: indianRupeesInWords(grandTotalInr),
    receivedAmountInr,
    balanceAmountInr,
    youSavedInr,
    taxSummary,
    taxSummaryTotals,
    termsAndConditions:
      (order.invoiceTerms !== undefined ? order.invoiceTerms : settings.invoiceTerms) ||
      'Thanks for doing business with us!',
    bankDetails: {
      bankName: settings.bankName || '',
      accountNumber: settings.bankAccountNumber || '',
      ifscCode: settings.bankIfsc || '',
    },
    assets: {
      qrUrl,
      badgeUrl: qrUrl ? '/assets/invoice/ts-upi-badge.png' : '',
      stampUrl,
      signatureUrl,
    },
  };
}

export function buildOfflineSaleOrderSnapshot(
  sale: OfflineSaleRecord,
  settings: StoreSettings
): Order {
  const customerName = (sale.customerName || '').trim() || 'Counter Sale Customer';
  const customerPhone = (sale.customerPhone || '').trim();
  const customerEmail = (sale.customerEmail || '').trim();
  const customerGstin = (sale.customerGstin || '').trim().toUpperCase();
  const customerAddress = (sale.customerAddress || '').trim();
  const customerState = (sale.customerState || '').trim();

  const snapshotLines =
    Array.isArray(sale.itemsSnapshot) && sale.itemsSnapshot.length > 0
      ? sale.itemsSnapshot
      : [
          (() => {
            const qty = Math.max(1, Math.floor(Number(sale.quantity) || 1));
            const unitPrice = roundCurrency(Math.max(0, Number(sale.unitPriceInr) || 0));
            const gross = roundCurrency(unitPrice * qty);
            const discPct = roundCurrency(Math.max(0, Math.min(100, Number(sale.discountPercent) || 0)));
            const discAmt =
              typeof sale.discountAmountInr === 'number' && sale.discountAmountInr >= 0
                ? roundCurrency(Math.min(gross, sale.discountAmountInr))
                : roundCurrency((gross * discPct) / 100);
            const taxable =
              typeof sale.subtotalInr === 'number' && sale.subtotalInr >= 0
                ? roundCurrency(sale.subtotalInr)
                : roundCurrency(Math.max(0, gross - discAmt));
            const gstRate = sale.gstApplied ? normalizeGstRate(sale.gstRate, 0) : 0;
            const gstAmt =
              typeof sale.gstInr === 'number' && sale.gstInr >= 0
                ? roundCurrency(sale.gstInr)
                : roundCurrency((taxable * gstRate) / 100);
            return {
              productId: sale.productId,
              sku: sale.sku,
              hsnCode: '',
              name: sale.productName,
              brand: '-',
              packagingSize: '1 PK',
              quantity: qty,
              unitPriceInr: unitPrice,
              discountPercent: discPct,
              discountAmountInr: discAmt,
              taxableAmountInr: taxable,
              gstRate,
              gstAmountInr: gstAmt,
              lineTotalInr: roundCurrency(taxable + gstAmt),
            };
          })(),
        ];

  const items: Order['items'] = snapshotLines.map((line) => ({
    productId: line.productId,
    sku: line.sku,
    hsnCode: line.hsnCode || '',
    name: line.name,
    brand: line.brand || '-',
    packagingSize: line.packagingSize || '1 PK',
    safetyClass: 'standard',
    requiresDocumentation: false,
    unitPriceInr: roundCurrency(line.unitPriceInr),
    quantity: line.quantity,
    discountPercent: roundCurrency(line.discountPercent || 0),
    discountAmountInr: roundCurrency(line.discountAmountInr || 0),
    taxableAmountInr: roundCurrency(line.taxableAmountInr),
    lineTotalInr: roundCurrency(line.taxableAmountInr),
    gstRate: roundCurrency(line.gstRate || 0),
    gstAmountInr: roundCurrency(line.gstAmountInr || 0),
    deliveryChargeInr: 0,
    freeDelivery: true,
  }));

  const subtotalInr =
    typeof sale.subtotalInr === 'number' && Number.isFinite(sale.subtotalInr)
      ? roundCurrency(sale.subtotalInr)
      : roundCurrency(items.reduce((acc, i) => acc + (i.taxableAmountInr || 0), 0));

  const gstInr =
    typeof sale.gstInr === 'number' && Number.isFinite(sale.gstInr)
      ? roundCurrency(sale.gstInr)
      : roundCurrency(items.reduce((acc, i) => acc + (i.gstAmountInr || 0), 0));

  const rawTotal = roundCurrency(subtotalInr + gstInr);
  const totalInr =
    typeof sale.finalTotalInr === 'number' && Number.isFinite(sale.finalTotalInr)
      ? roundCurrency(sale.finalTotalInr)
      : typeof sale.totalAmountInr === 'number' && sale.totalAmountInr > 0
      ? roundCurrency(sale.totalAmountInr)
      : roundCurrency(rawTotal);

  const roundOffInr =
    typeof sale.roundOffInr === 'number' && Number.isFinite(sale.roundOffInr)
      ? roundCurrency(sale.roundOffInr)
      : roundCurrency(totalInr - rawTotal);

  const addressSnapshot: Order['shippingAddress'] = {
    recipientName: customerName,
    phone: customerPhone,
    line1: customerAddress,
    city: '',
    state: customerState || settings.state || '',
    pinCode: '',
  };

  const invoiceNum = (sale.invoiceNumber || sale.receiptNumber).trim();
  return {
    id: sale.id,
    orderNumber: sale.receiptNumber,
    invoiceNumber: invoiceNum,
    invoiceDate: sale.invoiceDate || sale.createdAt,
    userId: 'offline-counter',
    customerName,
    customerEmail,
    customerPhone,
    billingName: customerName,
    billingAddress: addressSnapshot,
    shippingAddress: addressSnapshot,
    customerGstin: customerGstin || undefined,
    customerState: customerState || undefined,
    placeOfSupply: customerState || settings.state || 'Andhra Pradesh',
    taxMode: 'auto',
    items,
    subtotalInr,
    gstInr,
    deliveryChargeInr: 0,
    roundOffInr,
    totalInr,
    receivedAmountInr: totalInr,
    paymentMethod: sale.paymentMode === 'upi' ? 'upi_qr' : 'cod',
    paymentStatus: 'paid_verified',
    status: 'Delivered',
    notes: sale.customerNote || sale.reason || undefined,
    isOfflineInvoice: true,
    offlinePaymentMode: sale.paymentMode,
    createdAt: sale.createdAt,
    updatedAt: sale.invoiceGeneratedAt || sale.createdAt,
  };
}
