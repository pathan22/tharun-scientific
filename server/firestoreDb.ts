import crypto from 'crypto';
import {
  INITIAL_BANNERS,
  INITIAL_CATEGORIES,
  INITIAL_STORE_SETTINGS,
} from '../src/data/storeDefaults.ts';
import { normalizeDeliveryCharge, normalizeGstRate, roundCurrency } from '../src/utils/pricing.ts';
import type {
  AiAdminAction,
  AiSettings,
  AiStockProposal,
  AuditLogEntry,
  AvailabilityStatus,
  BackupLogEntry,
  Banner,
  CartItem,
  CatalogueDocumentRecord,
  Category,
  CustomerEnquiry,
  InventoryItem,
  InventorySummary,
  InvoiceAuditEntry,
  OfflinePaymentMode,
  OfflineSaleLineSnapshot,
  OfflineSaleRecord,
  OfflineSaleTransactionType,
  Order,
  OrderDeliveryTask,
  OrderItem,
  OrderStatus,
  Product,
  PurchaseOrder,
  R2CleanupTask,
  Review,
  SavedAddress,
  StockImportPreviewRow,
  StockMovement,
  StockMovementSource,
  StockMovementType,
  StoreSettings,
  UnansweredQuestion,
  UploadedMediaAsset,
  UserProfile,
  WebsiteContent,
} from '../src/types/store.ts';

export class DataStoreError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface SnapshotLike {
  exists: boolean;
  id: string;
  data(): Record<string, unknown> | undefined;
}

export interface QuerySnapshotLike {
  empty: boolean;
  docs: Array<{ id: string; ref: DocRefLike; data(): Record<string, unknown> }>;
}

export interface DocRefLike {
  id: string;
  path?: string;
  get(): Promise<SnapshotLike>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
  update(data: Record<string, unknown>): Promise<unknown>;
  delete(): Promise<unknown>;
  collection(name: string): CollectionRefLike;
}

export interface QueryLike {
  where(field: string, op: string, value: unknown): QueryLike;
  orderBy(field: string, dir?: 'asc' | 'desc'): QueryLike;
  limit(n: number): QueryLike;
  get(): Promise<QuerySnapshotLike>;
}

export interface CollectionRefLike extends QueryLike {
  doc(id?: string): DocRefLike;
}

export interface TransactionLike {
  get(ref: DocRefLike): Promise<SnapshotLike>;
  set(ref: DocRefLike, data: Record<string, unknown>, options?: { merge?: boolean }): unknown;
  update(ref: DocRefLike, data: Record<string, unknown>): unknown;
  delete(ref: DocRefLike): unknown;
}

export interface BatchLike {
  set(ref: DocRefLike, data: Record<string, unknown>, options?: { merge?: boolean }): unknown;
  update(ref: DocRefLike, data: Record<string, unknown>): unknown;
  delete(ref: DocRefLike): unknown;
  commit(): Promise<unknown>;
}

export interface FirestoreLike {
  collection(name: string): CollectionRefLike;
  batch(): BatchLike;
  runTransaction<T>(fn: (tx: TransactionLike) => Promise<T>): Promise<T>;
}

export interface AdminAccountRecord {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  role: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSessionRecord {
  tokenHash: string;
  email: string;
  role: string;
  expiresAt: string;
  createdAt: string;
}

export interface EncryptedGoogleDriveAuthRecord {
  ownerEmail: string;
  encryptedRefreshToken: string;
  iv: string;
  authTag: string;
  keyVersion: string;
  rootFolderId?: string;
  rootFolderUrl?: string;
  authorizedAt: string;
  connectedByAdmin: string;
  updatedAt: string;
}

export interface BackupOAuthStateRecord {
  nonce: string;
  adminEmail: string;
  sig: string;
  expiresAt: string;
  createdAt: string;
}

export interface BackupLockRecord {
  locked: boolean;
  holder: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface StockImportBatchRecord {
  id: string;
  fileHash: string;
  filename: string;
  rowCount: number;
  updatedCount: number;
  importedBy: string;
  createdAt: string;
}

export interface OrderRecordWithProofFile extends Order {
  paymentProofFile?: string;
}

export interface CatalogueDocWithStorageKey extends CatalogueDocumentRecord {
  storageKey?: string;
  bucketType?: 'public' | 'private' | 'local';
}

export interface UploadedAssetWithStorageKey extends UploadedMediaAsset {
  storageKey?: string;
  bucketType?: 'public' | 'private' | 'local';
}

export const DEFAULT_FAQS = [
  {
    id: 'faq-1',
    question: 'Are the prices and stock statuses shown on the website live?',
    answer:
      'Yes. Products, pricing, and stock availability reflect the live Tharun Scientifics inventory managed in the store database.',
  },
  {
    id: 'faq-2',
    question: 'How do I order restricted or hazardous laboratory chemicals?',
    answer:
      'Restricted or controlled chemicals cannot be purchased via unrestricted instant checkout. Customers must provide institutional registration or laboratory authorization details during checkout and submit via Request a Quote for compliance review.',
  },
  {
    id: 'faq-3',
    question: 'What payment options are available?',
    answer:
      'Tharun Scientifics supports UPI QR payments (with screenshot & reference ID verification), Cash on Delivery for eligible standard items, and Institutional Purchase Orders / Quote Requests.',
  },
  {
    id: 'faq-4',
    question: 'Do you provide GST invoices for colleges and laboratories?',
    answer:
      'Yes. Provide your institution name and GSTIN in your profile or checkout notes to receive itemized GST invoicing.',
  },
];

export const DEFAULT_WEBSITE_CONTENT: WebsiteContent = {
  logoUrl: '',
  defaultTheme: 'system',
  aboutHeading: 'About Tharun Scientific',
  aboutStory:
    'Tharun Scientific is a dedicated scientific and laboratory supplies store based in Kadapa, Andhra Pradesh, India. We serve academic departments, junior and degree colleges, medical diagnostic laboratories, water testing units, and industrial quality-control facilities.',
  aboutHighlights:
    'Our catalogue spans Laboratory Chemicals, Borosilicate Glassware, Scientific Instruments, Measuring Instruments, Laboratory Equipment, Daily Consumables, Personal Protective Safety Gear, and Educational Practical Kits.',
  faqs: DEFAULT_FAQS,
  shippingPolicy:
    'Tharun Scientific dispatches laboratory glassware, instruments, and reagents from Kadapa, Andhra Pradesh using protective foam-lined cartons. Hazardous and restricted chemicals are shipped only after institutional compliance verification.',
  returnsPolicy:
    'Inspect glassware and scientific instruments upon delivery. Any transit breakage or SKU discrepancy must be reported with unboxing photos within 48 hours of receipt. Opened chemical reagents and sterile consumables cannot be returned once factory seals are broken.',
  privacyPolicy:
    'Tharun Scientific collects only the name, phone number, email, institutional GSTIN, and delivery address necessary to fulfill and track your orders. Customer PII is strictly restricted to the customer and authorized store administrators.',
  termsPolicy:
    'Products supplied by Tharun Scientific are intended strictly for authorized academic, research, clinical, and industrial laboratory applications. Orders containing restricted or hazardous materials require institutional credentials.',
  updatedAt: new Date().toISOString(),
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: true,
  customInstructions:
    'Be polite, accurate, and concise. Prioritize Kadapa institutional and academic customers and always ground answers in live catalogue availability.',
  strictVerifiedOnly: false,
  updatedAt: new Date().toISOString(),
};

export function normalizeBarcodeString(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^\x20-\x7E]/g, '')
    .slice(0, 64);
}

export function computeInventoryStatus(
  availableQuantity: number,
  minThreshold: number,
  currentAvailability?: string
): AvailabilityStatus {
  if (currentAvailability === 'unconfirmed' && availableQuantity <= 0) {
    return 'unconfirmed';
  }
  if (availableQuantity <= 0) return 'out_of_stock';
  if (availableQuantity <= Math.max(0, minThreshold)) return 'low_stock';
  return 'in_stock';
}

function cleanProductFromData(raw: Record<string, unknown>, idFallback?: string): Product {
  return {
    id: String(raw.id || idFallback || ''),
    slug: String(raw.slug || ''),
    sku: String(raw.sku || ''),
    barcode: raw.barcode ? String(raw.barcode) : undefined,
    hsnCode: raw.hsnCode ? String(raw.hsnCode) : undefined,
    name: String(raw.name || ''),
    brand: String(raw.brand || ''),
    manufacturer: raw.manufacturer ? String(raw.manufacturer) : undefined,
    categoryId: String(raw.categoryId || ''),
    categoryName: String(raw.categoryName || ''),
    description: String(raw.description || ''),
    priceInr: Number(raw.priceInr || 0),
    mrpInr: raw.mrpInr !== undefined && raw.mrpInr !== null ? Number(raw.mrpInr) : undefined,
    gstRate:
      raw.gstRate !== undefined && raw.gstRate !== null && raw.gstRate !== ''
        ? normalizeGstRate(raw.gstRate, 18)
        : Boolean(raw.needsDetailsCompletion)
        ? undefined
        : 18,
    deliveryChargeInr: normalizeDeliveryCharge(raw.deliveryChargeInr, 0),
    freeDelivery: Boolean(raw.freeDelivery),
    packagingSize: raw.packagingSize ? String(raw.packagingSize) : undefined,
    specifications:
      raw.specifications && typeof raw.specifications === 'object'
        ? (raw.specifications as Record<string, string>)
        : {},
    stockQuantity: Math.max(0, Math.floor(Number(raw.stockQuantity || 0))),
    availability: String(raw.availability || 'out_of_stock') as AvailabilityStatus,
    safetyClass: String(raw.safetyClass || 'standard') as Product['safetyClass'],
    restrictionNotice: raw.restrictionNotice ? String(raw.restrictionNotice) : undefined,
    requiresDocumentation: Boolean(raw.requiresDocumentation),
    isSampleData: Boolean(raw.isSampleData),
    isFeatured: Boolean(raw.isFeatured),
    isBestSeller: Boolean(raw.isBestSeller),
    isNewArrival: Boolean(raw.isNewArrival),
    isOffer: Boolean(raw.isOffer),
    images: Array.isArray(raw.images) ? raw.images.map(String) : [],
    keywords: Array.isArray(raw.keywords) ? raw.keywords.map(String) : [],
    chemicalFormula: raw.chemicalFormula ? String(raw.chemicalFormula) : undefined,
    casNumber: raw.casNumber ? String(raw.casNumber) : undefined,
    needsDetailsCompletion: Boolean(raw.needsDetailsCompletion) || undefined,
    bulkImportedAt: raw.bulkImportedAt ? String(raw.bulkImportedAt) : undefined,
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
  };
}

function cleanStoreSettingsFromData(raw?: Record<string, unknown>): StoreSettings {
  if (!raw) return { ...INITIAL_STORE_SETTINGS };
  return {
    businessName: String(raw.businessName || INITIAL_STORE_SETTINGS.businessName),
    contactPerson: String(raw.contactPerson ?? INITIAL_STORE_SETTINGS.contactPerson ?? 'V. Sreenivas'),
    address: String(raw.address || INITIAL_STORE_SETTINGS.address),
    city: String(raw.city ?? INITIAL_STORE_SETTINGS.city ?? 'Kadapa'),
    state: String(raw.state ?? INITIAL_STORE_SETTINGS.state ?? 'Andhra Pradesh'),
    pinCode: String(raw.pinCode ?? INITIAL_STORE_SETTINGS.pinCode ?? '516001'),
    phone: String(raw.phone || INITIAL_STORE_SETTINGS.phone),
    secondaryPhone: String(raw.secondaryPhone ?? INITIAL_STORE_SETTINGS.secondaryPhone ?? ''),
    email: String(raw.email || INITIAL_STORE_SETTINGS.email),
    gstin: String(raw.gstin ?? INITIAL_STORE_SETTINGS.gstin ?? ''),
    openingHours: String(raw.openingHours || INITIAL_STORE_SETTINGS.openingHours),
    gstPercent: Number(raw.gstPercent ?? INITIAL_STORE_SETTINGS.gstPercent),
    freeDeliveryThresholdInr: Number(
      raw.freeDeliveryThresholdInr ?? INITIAL_STORE_SETTINGS.freeDeliveryThresholdInr
    ),
    standardDeliveryFeeInr: Number(
      raw.standardDeliveryFeeInr ?? INITIAL_STORE_SETTINGS.standardDeliveryFeeInr
    ),
    codEnabled: raw.codEnabled === undefined ? INITIAL_STORE_SETTINGS.codEnabled : Boolean(raw.codEnabled),
    quoteRequestEnabled:
      raw.quoteRequestEnabled === undefined
        ? INITIAL_STORE_SETTINGS.quoteRequestEnabled
        : Boolean(raw.quoteRequestEnabled),
    upiPaymentEnabled:
      raw.upiPaymentEnabled === undefined ? true : Boolean(raw.upiPaymentEnabled),
    upiQrUrl: String(raw.upiQrUrl ?? INITIAL_STORE_SETTINGS.upiQrUrl ?? ''),
    upiId: String(raw.upiId ?? INITIAL_STORE_SETTINGS.upiId ?? ''),
    bankName:
      raw.bankName !== undefined ? String(raw.bankName || '') : INITIAL_STORE_SETTINGS.bankName,
    bankAccountNumber:
      raw.bankAccountNumber !== undefined
        ? String(raw.bankAccountNumber || '')
        : INITIAL_STORE_SETTINGS.bankAccountNumber,
    bankIfsc:
      raw.bankIfsc !== undefined ? String(raw.bankIfsc || '') : INITIAL_STORE_SETTINGS.bankIfsc,
    invoiceTerms:
      raw.invoiceTerms !== undefined
        ? String(raw.invoiceTerms || '')
        : INITIAL_STORE_SETTINGS.invoiceTerms,
    invoiceQrUrl:
      raw.invoiceQrUrl !== undefined
        ? String(raw.invoiceQrUrl || '')
        : INITIAL_STORE_SETTINGS.invoiceQrUrl,
    invoiceStampUrl:
      raw.invoiceStampUrl !== undefined
        ? String(raw.invoiceStampUrl || '')
        : INITIAL_STORE_SETTINGS.invoiceStampUrl,
    invoiceSignatureUrl:
      raw.invoiceSignatureUrl !== undefined ? String(raw.invoiceSignatureUrl || '') : '',
    isPlaceholderContact: Boolean(raw.isPlaceholderContact),
    updatedAt: String(raw.updatedAt || INITIAL_STORE_SETTINGS.updatedAt),
  };
}

function cleanOrderFromData(raw: Record<string, unknown>, idFallback?: string): OrderRecordWithProofFile {
  const id = String(raw.id || idFallback || '');
  const rawTaxMode = String(raw.taxMode || 'auto');
  const taxMode: Order['taxMode'] =
    rawTaxMode === 'intra_state' || rawTaxMode === 'inter_state' ? rawTaxMode : 'auto';
  return {
    id,
    orderNumber: String(raw.orderNumber || ''),
    invoiceNumber: raw.invoiceNumber ? String(raw.invoiceNumber) : String(raw.orderNumber || ''),
    invoiceDate: raw.invoiceDate ? String(raw.invoiceDate) : String(raw.createdAt || ''),
    poNumber: raw.poNumber ? String(raw.poNumber) : undefined,
    poDate: raw.poDate ? String(raw.poDate) : undefined,
    userId: String(raw.userId || ''),
    customerName: String(raw.customerName || ''),
    customerEmail: String(raw.customerEmail || ''),
    customerPhone: String(raw.customerPhone || ''),
    billingName: raw.billingName ? String(raw.billingName) : undefined,
    billingAddress:
      raw.billingAddress && typeof raw.billingAddress === 'object'
        ? (raw.billingAddress as Order['billingAddress'])
        : undefined,
    shippingAddress: (raw.shippingAddress || {}) as Order['shippingAddress'],
    customerGstin: raw.customerGstin ? String(raw.customerGstin) : undefined,
    customerState: raw.customerState ? String(raw.customerState) : undefined,
    placeOfSupply: raw.placeOfSupply ? String(raw.placeOfSupply) : undefined,
    taxMode,
    items: Array.isArray(raw.items) ? (raw.items as OrderItem[]) : [],
    subtotalInr: Number(raw.subtotalInr || 0),
    gstInr: Number(raw.gstInr || 0),
    gstBreakdown: Array.isArray(raw.gstBreakdown) ? (raw.gstBreakdown as Order['gstBreakdown']) : undefined,
    deliveryChargeInr: Number(raw.deliveryChargeInr || 0),
    roundOffInr:
      raw.roundOffInr !== null && raw.roundOffInr !== undefined ? Number(raw.roundOffInr) : undefined,
    totalInr: Number(raw.totalInr || 0),
    receivedAmountInr:
      raw.receivedAmountInr !== null && raw.receivedAmountInr !== undefined
        ? Number(raw.receivedAmountInr)
        : undefined,
    youSavedInr:
      raw.youSavedInr !== null && raw.youSavedInr !== undefined ? Number(raw.youSavedInr) : undefined,
    invoiceTerms: raw.invoiceTerms ? String(raw.invoiceTerms) : undefined,
    paymentMethod: String(raw.paymentMethod || 'cod') as Order['paymentMethod'],
    paymentStatus: String(raw.paymentStatus || 'pending_cod') as Order['paymentStatus'],
    paymentReferenceId: raw.paymentReferenceId ? String(raw.paymentReferenceId) : undefined,
    paymentProofUrl: raw.paymentProofUrl ? String(raw.paymentProofUrl) : undefined,
    paymentProofFile: raw.paymentProofFile ? String(raw.paymentProofFile) : undefined,
    paymentProofUploadedAt: raw.paymentProofUploadedAt
      ? String(raw.paymentProofUploadedAt)
      : undefined,
    paymentVerificationNote: raw.paymentVerificationNote
      ? String(raw.paymentVerificationNote)
      : undefined,
    status: String(raw.status || 'Pending') as Order['status'],
    trackingNumber: raw.trackingNumber ? String(raw.trackingNumber) : undefined,
    carrierName: raw.carrierName ? String(raw.carrierName) : undefined,
    trackingUrl: raw.trackingUrl ? String(raw.trackingUrl) : undefined,
    complianceDocumentRef: raw.complianceDocumentRef
      ? String(raw.complianceDocumentRef)
      : undefined,
    notes: raw.notes ? String(raw.notes) : undefined,
    isDeleted: Boolean(raw.isDeleted),
    deletedAt: raw.deletedAt ? String(raw.deletedAt) : undefined,
    deletedBy: raw.deletedBy ? String(raw.deletedBy) : undefined,
    deleteReason: raw.deleteReason ? String(raw.deleteReason) : undefined,
    restoredAt: raw.restoredAt ? String(raw.restoredAt) : undefined,
    restoredBy: raw.restoredBy ? String(raw.restoredBy) : undefined,
    invoiceAuditHistory: Array.isArray(raw.invoiceAuditHistory)
      ? (raw.invoiceAuditHistory as InvoiceAuditEntry[])
      : undefined,
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
  };
}

function cleanOfflineSaleFromData(raw: Record<string, unknown>, idFallback?: string): OfflineSaleRecord {
  return {
    id: String(raw.id || idFallback || ''),
    receiptNumber: String(raw.receiptNumber || ''),
    transactionType: String(raw.transactionType || 'sale') as OfflineSaleTransactionType,
    productId: String(raw.productId || ''),
    sku: String(raw.sku || ''),
    barcode: raw.barcode ? String(raw.barcode) : undefined,
    productName: String(raw.productName || ''),
    unitPriceInr: Number(raw.unitPriceInr || 0),
    quantity: Number(raw.quantity || 0),
    totalAmountInr: Number(raw.totalAmountInr || 0),
    previousAvailable: Number(raw.previousAvailable || 0),
    newAvailable: Number(raw.newAvailable || 0),
    stockDelta: Number(raw.stockDelta || 0),
    reason: String(raw.reason || ''),
    customerNote: raw.customerNote ? String(raw.customerNote) : undefined,
    paymentMode: String(raw.paymentMode || 'cash') as OfflinePaymentMode,
    relatedSaleId: raw.relatedSaleId ? String(raw.relatedSaleId) : undefined,
    adminEmail: String(raw.adminEmail || ''),
    adminUsername: rFallbackStr(raw.adminUsername),
    invoiceNumber: rFallbackStr(raw.invoiceNumber),
    invoiceDate: rFallbackStr(raw.invoiceDate),
    invoiceGeneratedAt: rFallbackStr(raw.invoiceGeneratedAt),
    invoiceGeneratedBy: rFallbackStr(raw.invoiceGeneratedBy),
    invoicePdfStorageKey: rFallbackStr(raw.invoicePdfStorageKey),
    customerName: rFallbackStr(raw.customerName),
    customerPhone: rFallbackStr(raw.customerPhone),
    customerEmail: rFallbackStr(raw.customerEmail),
    customerGstin: rFallbackStr(raw.customerGstin),
    customerAddress: rFallbackStr(raw.customerAddress),
    customerState: rFallbackStr(raw.customerState),
    discountPercent:
      raw.discountPercent !== undefined && raw.discountPercent !== null
        ? Number(raw.discountPercent)
        : undefined,
    discountAmountInr:
      raw.discountAmountInr !== undefined && raw.discountAmountInr !== null
        ? Number(raw.discountAmountInr)
        : undefined,
    subtotalInr:
      raw.subtotalInr !== undefined && raw.subtotalInr !== null
        ? Number(raw.subtotalInr)
        : undefined,
    gstRate:
      raw.gstRate !== undefined && raw.gstRate !== null ? Number(raw.gstRate) : undefined,
    gstApplied: Boolean(raw.gstApplied),
    gstInr: raw.gstInr !== undefined && raw.gstInr !== null ? Number(raw.gstInr) : undefined,
    roundOffInr:
      raw.roundOffInr !== undefined && raw.roundOffInr !== null
        ? Number(raw.roundOffInr)
        : undefined,
    finalTotalInr:
      raw.finalTotalInr !== undefined && raw.finalTotalInr !== null
        ? Number(raw.finalTotalInr)
        : undefined,
    itemsSnapshot: Array.isArray(raw.itemsSnapshot)
      ? (raw.itemsSnapshot as OfflineSaleLineSnapshot[])
      : undefined,
    createdAt: String(raw.createdAt || ''),
  };
}

function rFallbackStr(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s ? s : undefined;
}

function formatIstDateCompact(dateInput?: string | Date): string {
  const dt = dateInput ? new Date(dateInput) : new Date();
  const safe = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(safe);
  return fmt.replace(/-/g, '');
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function buildOrderFromItemInventory(
  prod: Product,
  invData: Record<string, unknown> | undefined
): InventoryItem {
  const totalQuantity = Math.max(0, Math.floor(Number(invData?.totalQuantity ?? prod.stockQuantity ?? 0)));
  const reservedQuantity = Math.max(0, Math.floor(Number(invData?.reservedQuantity ?? 0)));
  const availableQuantity = Math.max(
    0,
    Math.floor(Number(invData?.availableQuantity ?? Math.max(0, totalQuantity - reservedQuantity)))
  );
  const minThreshold = Math.max(0, Math.floor(Number(invData?.minThreshold ?? 5)));
  const status = String(
    invData?.status ?? computeInventoryStatus(availableQuantity, minThreshold, prod.availability)
  ) as AvailabilityStatus;

  return {
    productId: prod.id,
    sku: prod.sku,
    barcode: prod.barcode,
    productName: prod.name,
    brand: prod.brand,
    categoryName: prod.categoryName,
    packagingSize: prod.packagingSize,
    priceInr: prod.priceInr,
    totalQuantity,
    reservedQuantity,
    availableQuantity,
    minThreshold,
    status,
    lastUpdatedBy: String(invData?.lastUpdatedBy || 'system'),
    updatedAt: String(invData?.updatedAt || prod.updatedAt || ''),
  };
}

export interface FullBackupSnapshot {
  version: number;
  exportedAt: string;
  projectId: string;
  databaseId: string;
  counts: Record<string, number>;
  collections: {
    products: Product[];
    categories: Category[];
    banners: Banner[];
    reviews: Review[];
    enquiries: CustomerEnquiry[];
    users: UserProfile[];
    orders: OrderRecordWithProofFile[];
    invoice_audit_logs: InvoiceAuditEntry[];
    inventory: Array<{
      productId: string;
      sku: string;
      totalQuantity: number;
      reservedQuantity: number;
      availableQuantity: number;
      minThreshold: number;
      status: string;
      lastUpdatedBy: string;
      updatedAt: string;
    }>;
    stock_movements: StockMovement[];
    inventory_import_batches: StockImportBatchRecord[];
    ai_stock_proposals: AiStockProposal[];
    ai_admin_actions?: AiAdminAction[];
    offline_sales: OfflineSaleRecord[];
    ai_unanswered_questions: UnansweredQuestion[];
    catalogue_documents: CatalogueDocWithStorageKey[];
    uploaded_assets: UploadedAssetWithStorageKey[];
    admin_accounts: AdminAccountRecord[];
    audit_logs: AuditLogEntry[];
    order_tasks?: OrderDeliveryTask[];
    purchase_orders?: PurchaseOrder[];
    settings: {
      store: StoreSettings;
      website: WebsiteContent;
      ai: AiSettings;
    };
  };
}

export class FirestoreDataStore {
  private fs: FirestoreLike;
  private cacheTtlMs = 20_000;
  private cache: {
    products?: { value: Product[]; exp: number };
    categories?: { value: Category[]; exp: number };
    banners?: { value: Banner[]; exp: number };
    reviews?: { value: Review[]; exp: number };
    settings?: { value: StoreSettings; exp: number };
    website?: { value: WebsiteContent; exp: number };
    ai?: { value: AiSettings; exp: number };
  } = {};

  constructor(firestore: FirestoreLike) {
    this.fs = firestore;
  }

  invalidateCache(key?: keyof FirestoreDataStore['cache']) {
    if (!key) {
      this.cache = {};
    } else {
      delete this.cache[key];
    }
  }

  // ---- Seeding ----
  async seedDatabaseIfEmpty(): Promise<void> {
    const [catSnap, bannerSnap, storeSnap, webSnap, aiSnap] = await Promise.all([
      this.fs.collection('categories').limit(1).get(),
      this.fs.collection('banners').limit(1).get(),
      this.fs.collection('settings').doc('store').get(),
      this.fs.collection('settings').doc('website').get(),
      this.fs.collection('settings').doc('ai').get(),
    ]);

    if (catSnap.empty) {
      const batch = this.fs.batch();
      for (const c of INITIAL_CATEGORIES) {
        batch.set(this.fs.collection('categories').doc(c.id), stripUndefined({ ...c }));
      }
      await batch.commit();
      this.invalidateCache('categories');
    }

    if (bannerSnap.empty) {
      const batch = this.fs.batch();
      for (const b of INITIAL_BANNERS) {
        batch.set(this.fs.collection('banners').doc(b.id), stripUndefined({ ...b }));
      }
      await batch.commit();
      this.invalidateCache('banners');
    }

    if (!storeSnap.exists) {
      await this.saveStoreSettingsRow({ ...INITIAL_STORE_SETTINGS });
    } else {
      const existingData = storeSnap.data() || {};
      if (existingData.isPlaceholderContact === true) {
        const existing = cleanStoreSettingsFromData(existingData);
        await this.saveStoreSettingsRow({
          ...existing,
          businessName: INITIAL_STORE_SETTINGS.businessName,
          contactPerson: INITIAL_STORE_SETTINGS.contactPerson,
          address: INITIAL_STORE_SETTINGS.address,
          city: INITIAL_STORE_SETTINGS.city,
          state: INITIAL_STORE_SETTINGS.state,
          pinCode: INITIAL_STORE_SETTINGS.pinCode,
          phone: INITIAL_STORE_SETTINGS.phone,
          secondaryPhone: INITIAL_STORE_SETTINGS.secondaryPhone,
          email: INITIAL_STORE_SETTINGS.email,
          gstin: INITIAL_STORE_SETTINGS.gstin,
          openingHours: INITIAL_STORE_SETTINGS.openingHours,
          isPlaceholderContact: false,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    if (!webSnap.exists) {
      await this.saveWebsiteContentRow({ ...DEFAULT_WEBSITE_CONTENT });
    }

    if (!aiSnap.exists) {
      await this.saveAiSettingsRow({ ...DEFAULT_AI_SETTINGS });
    }

    await this.ensureInvoiceMigrationsAndDefaults();
    await this.ensureAllProductsHaveSkusAndBarcodes();
    await this.syncMissingInventoryRows();
  }

  private async ensureInvoiceMigrationsAndDefaults(): Promise<void> {
    const migRef = this.fs.collection('settings').doc('migrations');
    const migSnap = await migRef.get();
    const migData = migSnap.data() || {};

    if (!migData.invoice_defaults_initialized_v1) {
      const existing = await this.getStoreSettingsRow();
      await this.saveStoreSettingsRow({
        ...existing,
        bankName: existing.bankName || INITIAL_STORE_SETTINGS.bankName,
        bankAccountNumber: existing.bankAccountNumber || INITIAL_STORE_SETTINGS.bankAccountNumber,
        bankIfsc: existing.bankIfsc || INITIAL_STORE_SETTINGS.bankIfsc,
        invoiceTerms: existing.invoiceTerms || INITIAL_STORE_SETTINGS.invoiceTerms,
        invoiceQrUrl: existing.invoiceQrUrl || existing.upiQrUrl || INITIAL_STORE_SETTINGS.invoiceQrUrl,
        invoiceStampUrl: existing.invoiceStampUrl || INITIAL_STORE_SETTINGS.invoiceStampUrl,
        upiQrUrl: existing.upiQrUrl?.trim()
          ? existing.upiQrUrl
          : existing.invoiceQrUrl || INITIAL_STORE_SETTINGS.upiQrUrl,
      });
      await migRef.set(
        { invoice_defaults_initialized_v1: true, upi_default_qr_sync_v1: true, updatedAt: new Date().toISOString() },
        { merge: true }
      );
    }
  }

  async getOrCreateServerConfig(key: string, generator: () => string): Promise<string> {
    const ref = this.fs.collection('settings').doc('server_config');
    return this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.data() || {};
      const current = data[key];
      if (typeof current === 'string' && current.trim()) {
        return current;
      }
      const next = generator();
      tx.set(ref, { [key]: next, updatedAt: new Date().toISOString() }, { merge: true });
      return next;
    });
  }

  async getServerConfigValue(key: string): Promise<string | null> {
    const snap = await this.fs.collection('settings').doc('server_config').get();
    const val = snap.data()?.[key];
    return typeof val === 'string' && val.trim() ? val : null;
  }

  async setServerConfigValue(key: string, value: string): Promise<void> {
    await this.fs
      .collection('settings')
      .doc('server_config')
      .set({ [key]: value, updatedAt: new Date().toISOString() }, { merge: true });
  }

  // ---- Products & SKU / Barcode Uniqueness ----
  async listProducts(): Promise<Product[]> {
    const now = Date.now();
    if (this.cache.products && this.cache.products.exp > now) {
      return this.cache.products.value;
    }
    const snap = await this.fs.collection('products').get();
    const products = snap.docs
      .map((d) => cleanProductFromData(d.data(), d.id))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.cache.products = { value: products, exp: now + this.cacheTtlMs };
    return products;
  }

  async getProductById(id: string): Promise<Product | null> {
    const snap = await this.fs.collection('products').doc(id).get();
    if (!snap.exists) return null;
    return cleanProductFromData(snap.data() || {}, snap.id);
  }

  async findProductByIdentifier(identifier: string): Promise<Product | null> {
    const needle = identifier.trim();
    if (!needle) return null;
    const direct = await this.getProductById(needle);
    if (direct) return direct;

    const lower = needle.toLowerCase();
    const products = await this.listProducts();
    const exact =
      products.find(
        (p) =>
          p.sku.trim().toLowerCase() === lower ||
          (p.barcode && normalizeBarcodeString(p.barcode).toLowerCase() === lower)
      ) || null;
    if (exact) return exact;

    if (/^\d{12,13}$/.test(needle)) {
      const alt =
        needle.length === 13 && needle.startsWith('0')
          ? needle.slice(1)
          : needle.length === 12
          ? `0${needle}`
          : '';
      if (alt) {
        return (
          products.find((p) => p.barcode && normalizeBarcodeString(p.barcode) === alt) || null
        );
      }
    }
    return null;
  }

  async isSkuTaken(sku: string, excludeProductId?: string): Promise<boolean> {
    const clean = sku.trim().toLowerCase();
    if (!clean) return false;
    const idxSnap = await this.fs.collection('sku_index').doc(clean).get();
    if (idxSnap.exists) {
      const ownerId = String(idxSnap.data()?.productId || '');
      if (!excludeProductId || ownerId !== excludeProductId) return true;
    }
    const products = await this.listProducts();
    return products.some(
      (p) => p.sku.trim().toLowerCase() === clean && p.id !== excludeProductId
    );
  }

  async isBarcodeTaken(barcode: string, excludeProductId?: string): Promise<boolean> {
    const clean = normalizeBarcodeString(barcode).toLowerCase();
    if (!clean) return false;
    const idxSnap = await this.fs.collection('barcode_index').doc(clean).get();
    if (idxSnap.exists) {
      const ownerId = String(idxSnap.data()?.productId || '');
      if (!excludeProductId || ownerId !== excludeProductId) return true;
    }
    const products = await this.listProducts();
    return products.some(
      (p) =>
        p.barcode &&
        normalizeBarcodeString(p.barcode).toLowerCase() === clean &&
        p.id !== excludeProductId
    );
  }

  async generateUniqueSku(categoryId?: string, usedLowerSkus?: Set<string>): Promise<string> {
    const used =
      usedLowerSkus ||
      new Set((await this.listProducts()).map((p) => p.sku.trim().toLowerCase()).filter(Boolean));
    const catPrefix =
      (categoryId || 'PRD')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toUpperCase()
        .slice(0, 3) || 'PRD';

    let seq = used.size + 1;
    while (seq < 1_000_000) {
      const candidate = `TS-${catPrefix}-${String(seq).padStart(4, '0')}`;
      const lower = candidate.toLowerCase();
      if (!used.has(lower)) {
        used.add(lower);
        return candidate;
      }
      seq += 1;
    }
    const fallback = `TS-${catPrefix}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    used.add(fallback.toLowerCase());
    return fallback;
  }

  async generateUniqueCode128Barcode(usedLowerBarcodes?: Set<string>): Promise<string> {
    const used =
      usedLowerBarcodes ||
      new Set(
        (await this.listProducts())
          .map((p) => normalizeBarcodeString(p.barcode || '').toLowerCase())
          .filter(Boolean)
      );

    let maxCounter = 10000000;
    for (const existing of used) {
      const m = existing.match(/^ts(\d{8,10})$/i);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxCounter) maxCounter = n;
      }
    }

    let next = maxCounter + 1;
    while (next < 999999999) {
      const candidate = `TS${String(next).padStart(8, '0')}`;
      const lower = candidate.toLowerCase();
      if (!used.has(lower)) {
        used.add(lower);
        return candidate;
      }
      next += 1;
    }
    const fallback = `TS${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    used.add(fallback.toLowerCase());
    return fallback;
  }

  async upsertProductRow(p: Product): Promise<void> {
    const prodRef = this.fs.collection('products').doc(p.id);
    const nextSkuLower = p.sku.trim().toLowerCase();
    const nextBc = normalizeBarcodeString(p.barcode || '');
    const nextBcLower = nextBc.toLowerCase();

    await this.fs.runTransaction(async (tx) => {
      const existingSnap = await tx.get(prodRef);
      const existingData = existingSnap.exists ? existingSnap.data() : undefined;

      const skuRef = nextSkuLower ? this.fs.collection('sku_index').doc(nextSkuLower) : null;
      const bcRef = nextBcLower ? this.fs.collection('barcode_index').doc(nextBcLower) : null;

      const [skuSnap, bcSnap] = await Promise.all([
        skuRef ? tx.get(skuRef) : Promise.resolve(null),
        bcRef ? tx.get(bcRef) : Promise.resolve(null),
      ]);

      if (skuSnap?.exists && String(skuSnap.data()?.productId || '') !== p.id) {
        throw new DataStoreError(`SKU "${p.sku}" is already assigned to another product.`, 409);
      }
      if (bcSnap?.exists && String(bcSnap.data()?.productId || '') !== p.id) {
        throw new DataStoreError(`Barcode "${nextBc}" is already assigned to another product.`, 409);
      }

      if (existingData) {
        const oldSkuLower = String(existingData.sku || '').trim().toLowerCase();
        if (oldSkuLower && oldSkuLower !== nextSkuLower) {
          tx.delete(this.fs.collection('sku_index').doc(oldSkuLower));
        }
        const oldBcLower = normalizeBarcodeString(String(existingData.barcode || '')).toLowerCase();
        if (oldBcLower && oldBcLower !== nextBcLower) {
          tx.delete(this.fs.collection('barcode_index').doc(oldBcLower));
        }
      }

      const payload: Product = {
        ...p,
        barcode: nextBc || undefined,
        gstRate:
          p.gstRate !== undefined && p.gstRate !== null
            ? normalizeGstRate(p.gstRate, 18)
            : p.needsDetailsCompletion
            ? undefined
            : 18,
        deliveryChargeInr: normalizeDeliveryCharge(p.deliveryChargeInr, 0),
        freeDelivery: Boolean(p.freeDelivery),
      };
      tx.set(prodRef, stripUndefined({ ...payload }));

      if (skuRef) {
        tx.set(skuRef, { productId: p.id, sku: p.sku.trim(), updatedAt: p.updatedAt });
      }
      if (bcRef) {
        tx.set(bcRef, { productId: p.id, barcode: nextBc, updatedAt: p.updatedAt });
      }
    });

    this.invalidateCache('products');
  }

  async batchUpsertProducts(products: Product[]): Promise<void> {
    if (products.length === 0) return;
    // Fast Firestore batch path for bulk-imported draft products without SKU/barcode index writes
    const bulkDrafts = products.filter(
      (p) => !p.sku.trim() && !normalizeBarcodeString(p.barcode || '')
    );
    const indexedProducts = products.filter(
      (p) => Boolean(p.sku.trim() || normalizeBarcodeString(p.barcode || ''))
    );

    for (let i = 0; i < bulkDrafts.length; i += 350) {
      const chunk = bulkDrafts.slice(i, i + 350);
      const batch = this.fs.batch();
      for (const p of chunk) {
        const payload: Product = {
          ...p,
          sku: '',
          barcode: undefined,
          gstRate:
            p.gstRate !== undefined && p.gstRate !== null
              ? normalizeGstRate(p.gstRate, 18)
              : p.needsDetailsCompletion
              ? undefined
              : 18,
          deliveryChargeInr: normalizeDeliveryCharge(p.deliveryChargeInr, 0),
          freeDelivery: Boolean(p.freeDelivery),
        };
        batch.set(this.fs.collection('products').doc(p.id), stripUndefined({ ...payload }));
        batch.set(
          this.fs.collection('inventory').doc(p.id),
          stripUndefined({
            productId: p.id,
            sku: '',
            totalQuantity: Math.max(0, Math.floor(Number(p.stockQuantity || 0))),
            reservedQuantity: 0,
            availableQuantity: Math.max(0, Math.floor(Number(p.stockQuantity || 0))),
            minThreshold: 5,
            status: computeInventoryStatus(
              Math.max(0, Math.floor(Number(p.stockQuantity || 0))),
              5,
              p.availability
            ),
            lastUpdatedBy: 'bulk_import',
            updatedAt: p.updatedAt,
          }),
          { merge: true }
        );
      }
      await batch.commit();
    }

    for (const p of indexedProducts) {
      await this.upsertProductRow(p);
    }

    this.invalidateCache('products');
  }

  async deleteProductRow(id: string): Promise<void> {
    const prodRef = this.fs.collection('products').doc(id);
    const invRef = this.fs.collection('inventory').doc(id);
    await this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(prodRef);
      if (snap.exists) {
        const data = snap.data() || {};
        const skuLower = String(data.sku || '').trim().toLowerCase();
        const bcLower = normalizeBarcodeString(String(data.barcode || '')).toLowerCase();
        if (skuLower) tx.delete(this.fs.collection('sku_index').doc(skuLower));
        if (bcLower) tx.delete(this.fs.collection('barcode_index').doc(bcLower));
      }
      tx.delete(prodRef);
      tx.delete(invRef);
    });
    this.invalidateCache('products');
  }

  async ensureAllProductsHaveSkusAndBarcodes(): Promise<{
    generatedSkus: number;
    generatedBarcodes: number;
  }> {
    const products = (await this.listProducts()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
    );
    const usedSkus = new Set<string>();
    const usedBarcodes = new Set<string>();

    for (const p of products) {
      const s = p.sku.trim().toLowerCase();
      if (s) usedSkus.add(s);
      const b = normalizeBarcodeString(p.barcode || '').toLowerCase();
      if (b) usedBarcodes.add(b);
    }

    let generatedSkus = 0;
    let generatedBarcodes = 0;
    const seenSkus = new Set<string>();
    const seenBarcodes = new Set<string>();

    for (const p of products) {
      // Never auto-invent SKUs or barcodes for bulk-imported draft items awaiting owner details
      if (p.needsDetailsCompletion) continue;
      let nextSku = p.sku.trim();
      let nextBc = normalizeBarcodeString(p.barcode || '');
      let changed = false;

      if (!nextSku || seenSkus.has(nextSku.toLowerCase())) {
        nextSku = await this.generateUniqueSku(p.categoryId, usedSkus);
        generatedSkus += 1;
        changed = true;
      }
      seenSkus.add(nextSku.toLowerCase());

      if (!nextBc || seenBarcodes.has(nextBc.toLowerCase())) {
        nextBc = await this.generateUniqueCode128Barcode(usedBarcodes);
        generatedBarcodes += 1;
        changed = true;
      } else if (nextBc !== (p.barcode || '')) {
        changed = true;
      }
      seenBarcodes.add(nextBc.toLowerCase());

      if (changed) {
        await this.upsertProductRow({
          ...p,
          sku: nextSku,
          barcode: nextBc,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    return { generatedSkus, generatedBarcodes };
  }

  async regenerateProductBarcodes(productIds: string[]): Promise<number> {
    let regeneratedCount = 0;
    const usedBarcodes = new Set(
      (await this.listProducts())
        .map((p) => normalizeBarcodeString(p.barcode || '').toLowerCase())
        .filter(Boolean)
    );
    for (const rawId of productIds.slice(0, 200)) {
      const existing = await this.getProductById(String(rawId));
      if (!existing) continue;
      const nextBc = await this.generateUniqueCode128Barcode(usedBarcodes);
      await this.upsertProductRow({
        ...existing,
        barcode: nextBc,
        updatedAt: new Date().toISOString(),
      });
      regeneratedCount += 1;
    }
    return regeneratedCount;
  }

  // ---- Categories, Banners, Reviews ----
  async listCategories(): Promise<Category[]> {
    const now = Date.now();
    if (this.cache.categories && this.cache.categories.exp > now) {
      return this.cache.categories.value;
    }
    const snap = await this.fs.collection('categories').get();
    const list = snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          name: String(r.name || ''),
          slug: String(r.slug || ''),
          description: r.description ? String(r.description) : '',
          displayOrder: Number(r.displayOrder ?? 0),
          isActive: Boolean(r.isActive),
        } as Category;
      })
      .sort((a, b) => a.displayOrder - b.displayOrder);
    this.cache.categories = { value: list, exp: now + this.cacheTtlMs };
    return list;
  }

  async upsertCategoryRow(c: Category): Promise<void> {
    await this.fs.collection('categories').doc(c.id).set(stripUndefined({ ...c }));
    this.invalidateCache('categories');
  }

  async deleteCategoryRow(id: string): Promise<void> {
    await this.fs.collection('categories').doc(id).delete();
    this.invalidateCache('categories');
  }

  async listBanners(): Promise<Banner[]> {
    const now = Date.now();
    if (this.cache.banners && this.cache.banners.exp > now) {
      return this.cache.banners.value;
    }
    const snap = await this.fs.collection('banners').get();
    const list = snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          title: String(r.title || ''),
          subtitle: String(r.subtitle || ''),
          ctaLabel: String(r.ctaLabel || ''),
          targetCategory: r.targetCategory ? String(r.targetCategory) : undefined,
          isActive: Boolean(r.isActive),
          updatedAt: String(r.updatedAt || ''),
        } as Banner;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.cache.banners = { value: list, exp: now + this.cacheTtlMs };
    return list;
  }

  async upsertBannerRow(b: Banner): Promise<void> {
    await this.fs.collection('banners').doc(b.id).set(stripUndefined({ ...b }));
    this.invalidateCache('banners');
  }

  async deleteBannerRow(id: string): Promise<void> {
    await this.fs.collection('banners').doc(id).delete();
    this.invalidateCache('banners');
  }

  async listReviews(): Promise<Review[]> {
    const now = Date.now();
    if (this.cache.reviews && this.cache.reviews.exp > now) {
      return this.cache.reviews.value;
    }
    const snap = await this.fs.collection('reviews').get();
    const list = snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          productId: r.productId ? String(r.productId) : undefined,
          userId: String(r.userId || ''),
          authorName: String(r.authorName || ''),
          organization: r.organization ? String(r.organization) : undefined,
          rating: Number(r.rating ?? 5),
          comment: String(r.comment || ''),
          isSampleData: Boolean(r.isSampleData),
          createdAt: String(r.createdAt || ''),
        } as Review;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    this.cache.reviews = { value: list, exp: now + this.cacheTtlMs };
    return list;
  }

  async insertReviewRow(r: Review): Promise<void> {
    await this.fs.collection('reviews').doc(r.id).set(stripUndefined({ ...r }));
    this.invalidateCache('reviews');
  }

  // ---- Settings & Website & AI ----
  async getStoreSettingsRow(): Promise<StoreSettings> {
    const now = Date.now();
    if (this.cache.settings && this.cache.settings.exp > now) {
      return this.cache.settings.value;
    }
    const snap = await this.fs.collection('settings').doc('store').get();
    const settings = cleanStoreSettingsFromData(snap.exists ? snap.data() : undefined);
    this.cache.settings = { value: settings, exp: now + this.cacheTtlMs };
    return settings;
  }

  async saveStoreSettingsRow(s: StoreSettings): Promise<void> {
    await this.fs.collection('settings').doc('store').set(stripUndefined({ ...s }));
    this.invalidateCache('settings');
  }

  async getWebsiteContentRow(): Promise<WebsiteContent> {
    const now = Date.now();
    if (this.cache.website && this.cache.website.exp > now) {
      return this.cache.website.value;
    }
    const snap = await this.fs.collection('settings').doc('website').get();
    if (!snap.exists) {
      return { ...DEFAULT_WEBSITE_CONTENT };
    }
    const r = snap.data() || {};
    const rawTheme = String(r.defaultTheme || 'system');
    const defaultTheme =
      rawTheme === 'light' || rawTheme === 'dark' || rawTheme === 'system' ? rawTheme : 'system';
    const content: WebsiteContent = {
      logoUrl: String(r.logoUrl || ''),
      defaultTheme,
      aboutHeading: String(r.aboutHeading || DEFAULT_WEBSITE_CONTENT.aboutHeading),
      aboutStory: String(r.aboutStory || DEFAULT_WEBSITE_CONTENT.aboutStory),
      aboutHighlights: String(r.aboutHighlights || DEFAULT_WEBSITE_CONTENT.aboutHighlights),
      faqs: Array.isArray(r.faqs) ? (r.faqs as WebsiteContent['faqs']) : DEFAULT_FAQS,
      shippingPolicy: String(r.shippingPolicy || DEFAULT_WEBSITE_CONTENT.shippingPolicy),
      returnsPolicy: String(r.returnsPolicy || DEFAULT_WEBSITE_CONTENT.returnsPolicy),
      privacyPolicy: String(r.privacyPolicy || DEFAULT_WEBSITE_CONTENT.privacyPolicy),
      termsPolicy: String(r.termsPolicy || DEFAULT_WEBSITE_CONTENT.termsPolicy),
      updatedAt: String(r.updatedAt || DEFAULT_WEBSITE_CONTENT.updatedAt),
    };
    this.cache.website = { value: content, exp: now + this.cacheTtlMs };
    return content;
  }

  async saveWebsiteContentRow(w: WebsiteContent): Promise<void> {
    const cleanTheme =
      w.defaultTheme === 'light' || w.defaultTheme === 'dark' || w.defaultTheme === 'system'
        ? w.defaultTheme
        : 'system';
    await this.fs
      .collection('settings')
      .doc('website')
      .set(stripUndefined({ ...w, defaultTheme: cleanTheme }));
    this.invalidateCache('website');
  }

  async getAiSettingsRow(): Promise<AiSettings> {
    const now = Date.now();
    if (this.cache.ai && this.cache.ai.exp > now) {
      return this.cache.ai.value;
    }
    const snap = await this.fs.collection('settings').doc('ai').get();
    if (!snap.exists) {
      return { ...DEFAULT_AI_SETTINGS };
    }
    const r = snap.data() || {};
    const ai: AiSettings = {
      enabled: r.enabled === undefined ? true : Boolean(r.enabled),
      customInstructions: String(r.customInstructions || DEFAULT_AI_SETTINGS.customInstructions),
      strictVerifiedOnly: Boolean(r.strictVerifiedOnly),
      updatedAt: String(r.updatedAt || DEFAULT_AI_SETTINGS.updatedAt),
    };
    this.cache.ai = { value: ai, exp: now + this.cacheTtlMs };
    return ai;
  }

  async saveAiSettingsRow(a: AiSettings): Promise<void> {
    await this.fs.collection('settings').doc('ai').set(stripUndefined({ ...a }));
    this.invalidateCache('ai');
  }

  async insertUnansweredQuestion(q: UnansweredQuestion): Promise<void> {
    await this.fs.collection('ai_unanswered_questions').doc(q.id).set(stripUndefined({ ...q }));
  }

  async listUnansweredQuestions(): Promise<UnansweredQuestion[]> {
    const snap = await this.fs
      .collection('ai_unanswered_questions')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        question: String(r.question || ''),
        userEmail: r.userEmail ? String(r.userEmail) : undefined,
        status: String(r.status || 'open') as 'open' | 'resolved',
        createdAt: String(r.createdAt || ''),
      };
    });
  }

  async resolveUnansweredQuestion(id: string, status: 'open' | 'resolved'): Promise<void> {
    await this.fs.collection('ai_unanswered_questions').doc(id).update({ status });
  }

  // ---- Enquiries ----
  async insertEnquiry(e: CustomerEnquiry): Promise<void> {
    await this.fs.collection('enquiries').doc(e.id).set(stripUndefined({ ...e }));
  }

  async listEnquiries(): Promise<CustomerEnquiry[]> {
    const snap = await this.fs.collection('enquiries').orderBy('createdAt', 'desc').limit(200).get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        name: String(r.name || ''),
        email: String(r.email || ''),
        phone: r.phone ? String(r.phone) : undefined,
        subject: String(r.subject || ''),
        message: String(r.message || ''),
        status: String(r.status || 'new') as CustomerEnquiry['status'],
        adminNotes: r.adminNotes ? String(r.adminNotes) : undefined,
        createdAt: String(r.createdAt || ''),
        updatedAt: String(r.updatedAt || ''),
      };
    });
  }

  async updateEnquiryRow(
    id: string,
    status: CustomerEnquiry['status'],
    adminNotes: string
  ): Promise<void> {
    await this.fs.collection('enquiries').doc(id).update({
      status,
      adminNotes,
      updatedAt: new Date().toISOString(),
    });
  }

  // ---- Customers (users collection) ----
  async getCustomerByUid(uid: string): Promise<UserProfile | null> {
    const snap = await this.fs.collection('users').doc(uid).get();
    if (!snap.exists) return null;
    const r = snap.data() || {};
    return {
      uid: String(r.uid || snap.id),
      displayName: String(r.displayName || ''),
      email: String(r.email || ''),
      phone: r.phone ? String(r.phone) : undefined,
      institutionName: r.institutionName ? String(r.institutionName) : undefined,
      gstNumber: r.gstNumber ? String(r.gstNumber) : undefined,
      isDisabled: Boolean(r.isDisabled),
      createdAt: String(r.createdAt || ''),
      updatedAt: String(r.updatedAt || ''),
    };
  }

  async upsertCustomerRow(c: UserProfile): Promise<void> {
    const ref = this.fs.collection('users').doc(c.uid);
    await this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const prev = snap.exists ? snap.data() || {} : {};
      tx.set(
        ref,
        stripUndefined({
          uid: c.uid,
          displayName: c.displayName || prev.displayName || 'Customer',
          email: c.email || prev.email || '',
          phone: c.phone?.trim() ? c.phone.trim() : prev.phone || undefined,
          institutionName: c.institutionName?.trim()
            ? c.institutionName.trim()
            : prev.institutionName || undefined,
          gstNumber: c.gstNumber?.trim() ? c.gstNumber.trim() : prev.gstNumber || undefined,
          isDisabled:
            c.isDisabled !== undefined ? Boolean(c.isDisabled) : Boolean(prev.isDisabled),
          createdAt: String(prev.createdAt || c.createdAt || new Date().toISOString()),
          updatedAt: c.updatedAt || new Date().toISOString(),
        }),
        { merge: true }
      );
    });
  }

  async listCustomers(): Promise<UserProfile[]> {
    const snap = await this.fs.collection('users').get();
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          uid: String(r.uid || d.id),
          displayName: String(r.displayName || ''),
          email: String(r.email || ''),
          phone: r.phone ? String(r.phone) : undefined,
          institutionName: r.institutionName ? String(r.institutionName) : undefined,
          gstNumber: r.gstNumber ? String(r.gstNumber) : undefined,
          isDisabled: Boolean(r.isDisabled),
          createdAt: String(r.createdAt || ''),
          updatedAt: String(r.updatedAt || ''),
        } as UserProfile;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async setCustomerDisabled(uid: string, disabled: boolean): Promise<void> {
    await this.fs.collection('users').doc(uid).set(
      {
        uid,
        isDisabled: disabled,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }

  async updateCustomerProfileFields(
    uid: string,
    updates: {
      displayName: string;
      email: string;
      phone?: string;
      institutionName?: string;
      gstNumber?: string;
    }
  ): Promise<UserProfile> {
    const ref = this.fs.collection('users').doc(uid);
    const now = new Date().toISOString();
    return this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const prev = snap.exists ? snap.data() || {} : {};
      const nextProfile: UserProfile = {
        uid,
        displayName: updates.displayName.trim() || String(prev.displayName || 'Customer'),
        email: updates.email.trim() || String(prev.email || ''),
        phone: (updates.phone ?? '').trim() || undefined,
        institutionName: (updates.institutionName ?? '').trim() || undefined,
        gstNumber: (updates.gstNumber ?? '').trim() || undefined,
        isDisabled: Boolean(prev.isDisabled),
        createdAt: String(prev.createdAt || now),
        updatedAt: now,
      };
      tx.set(
        ref,
        {
          uid: nextProfile.uid,
          displayName: nextProfile.displayName,
          email: nextProfile.email,
          phone: nextProfile.phone ?? '',
          institutionName: nextProfile.institutionName ?? '',
          gstNumber: nextProfile.gstNumber ?? '',
          isDisabled: nextProfile.isDisabled,
          createdAt: nextProfile.createdAt,
          updatedAt: nextProfile.updatedAt,
        },
        { merge: true }
      );
      return nextProfile;
    });
  }

  async listUserAddresses(uid: string): Promise<SavedAddress[]> {
    const snap = await this.fs.collection('users').doc(uid).collection('addresses').get();
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          userId: String(r.userId || uid),
          label: String(r.label || ''),
          recipientName: String(r.recipientName || ''),
          phone: String(r.phone || ''),
          line1: String(r.line1 || ''),
          line2: r.line2 ? String(r.line2) : undefined,
          city: String(r.city || ''),
          state: String(r.state || ''),
          pinCode: String(r.pinCode || ''),
          isDefault: Boolean(r.isDefault),
          createdAt: String(r.createdAt || ''),
        } as SavedAddress;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async saveUserAddress(uid: string, address: SavedAddress): Promise<SavedAddress> {
    const cleanId = address.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || `addr-${Date.now()}`;
    const record: SavedAddress = {
      ...address,
      id: cleanId,
      userId: uid,
      createdAt: address.createdAt || new Date().toISOString(),
    };
    await this.fs
      .collection('users')
      .doc(uid)
      .collection('addresses')
      .doc(cleanId)
      .set(stripUndefined({ ...record }));
    return record;
  }

  async deleteUserAddress(uid: string, addressId: string): Promise<void> {
    const cleanId = addressId.replace(/[^a-zA-Z0-9_-]/g, '-');
    if (!cleanId) return;
    await this.fs.collection('users').doc(uid).collection('addresses').doc(cleanId).delete();
  }

  async listUserCart(uid: string): Promise<CartItem[]> {
    const snap = await this.fs.collection('users').doc(uid).collection('cart').get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        productId: String(r.productId || d.id),
        quantity: Math.max(1, Math.floor(Number(r.quantity) || 1)),
        updatedAt: String(r.updatedAt || ''),
      } as CartItem;
    });
  }

  async setUserCartItem(uid: string, productId: string, quantity: number): Promise<void> {
    const cleanProdId = productId.replace(/[^a-zA-Z0-9_-]/g, '-');
    if (!cleanProdId) return;
    const ref = this.fs.collection('users').doc(uid).collection('cart').doc(cleanProdId);
    if (quantity <= 0) {
      await ref.delete();
      return;
    }
    await ref.set({
      productId: cleanProdId,
      quantity: Math.min(999, Math.max(1, Math.floor(quantity))),
      updatedAt: new Date().toISOString(),
    });
  }

  async clearUserCart(uid: string): Promise<void> {
    const snap = await this.fs.collection('users').doc(uid).collection('cart').get();
    if (snap.empty) return;
    const batch = this.fs.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  // ---- Orders & Invoices ----
  async isInvoiceNumberTaken(
    invoiceNumber: string,
    excludeOrderId?: string,
    excludeOfflineSaleId?: string
  ): Promise<boolean> {
    const clean = invoiceNumber.trim().toLowerCase();
    if (!clean) return false;
    const idxSnap = await this.fs.collection('invoice_number_index').doc(clean).get();
    if (idxSnap.exists) {
      const ownerOrderId = String(idxSnap.data()?.orderId || '');
      const ownerOffId = String(idxSnap.data()?.offlineSaleId || '');
      const matchesExcludedOrder = Boolean(excludeOrderId && ownerOrderId === excludeOrderId);
      const matchesExcludedOffline = Boolean(
        excludeOfflineSaleId && ownerOffId === excludeOfflineSaleId
      );
      if (!matchesExcludedOrder && !matchesExcludedOffline) return true;
    }
    const orders = await this.listOrders();
    if (
      orders.some(
        (o) => (o.invoiceNumber || '').trim().toLowerCase() === clean && o.id !== excludeOrderId
      )
    ) {
      return true;
    }
    const offlineSales = await this.listOfflineSales(500);
    return offlineSales.some(
      (s) =>
        (s.invoiceNumber || '').trim().toLowerCase() === clean && s.id !== excludeOfflineSaleId
    );
  }

  async listInvoiceAuditLogs(orderId: string): Promise<InvoiceAuditEntry[]> {
    const snap = await this.fs
      .collection('orders')
      .doc(orderId)
      .collection('invoice_audit_logs')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        orderId: String(r.orderId || orderId),
        invoiceNumber: String(r.invoiceNumber || ''),
        editedBy: String(r.editedBy || ''),
        summary: String(r.summary || ''),
        previousData: (r.previousData || {}) as Record<string, unknown>,
        newData: (r.newData || {}) as Record<string, unknown>,
        createdAt: String(r.createdAt || ''),
      };
    });
  }

  async insertInvoiceAuditLog(entry: InvoiceAuditEntry): Promise<void> {
    await this.fs
      .collection('orders')
      .doc(entry.orderId)
      .collection('invoice_audit_logs')
      .doc(entry.id)
      .set(stripUndefined({ ...entry }));
  }

  async listOrders(userId?: string): Promise<OrderRecordWithProofFile[]> {
    const snap = userId
      ? await this.fs.collection('orders').where('userId', '==', userId).get()
      : await this.fs.collection('orders').get();
    const list = snap.docs
      .map((d) => cleanOrderFromData(d.data(), d.id))
      .filter((ord) => (userId ? !ord.isDeleted : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    if (!userId) {
      // Populate invoiceAuditHistory cleanly for admin dashboard/invoice viewer
      await Promise.all(
        list.map(async (ord) => {
          ord.invoiceAuditHistory = await this.listInvoiceAuditLogs(ord.id);
        })
      );
    }
    return list;
  }

  async getOrderById(id: string): Promise<OrderRecordWithProofFile | null> {
    const snap = await this.fs.collection('orders').doc(id).get();
    if (!snap.exists) return null;
    const ord = cleanOrderFromData(snap.data() || {}, snap.id);
    ord.invoiceAuditHistory = await this.listInvoiceAuditLogs(id);
    return ord;
  }

  async placeOrderAtomic(
    order: Order,
    customerProfile: UserProfile
  ): Promise<OrderRecordWithProofFile> {
    const orderRef = this.fs.collection('orders').doc(order.id);
    const custRef = this.fs.collection('users').doc(customerProfile.uid);
    const invNumClean = (order.invoiceNumber || order.orderNumber).trim();
    const invIdxRef = this.fs
      .collection('invoice_number_index')
      .doc(invNumClean.toLowerCase());

    await this.fs.runTransaction(async (tx) => {
      // 1. ALL READS FIRST
      const [custSnap, invIdxSnap, ...itemReads] = await Promise.all([
        tx.get(custRef),
        tx.get(invIdxRef),
        ...order.items.map(async (item) => {
          const prodRef = this.fs.collection('products').doc(item.productId);
          const invRef = this.fs.collection('inventory').doc(item.productId);
          const [prodSnap, invSnap] = await Promise.all([tx.get(prodRef), tx.get(invRef)]);
          return { item, prodRef, invRef, prodSnap, invSnap };
        }),
      ]);

      if (invIdxSnap.exists) {
        throw new DataStoreError(
          `Invoice Number "${invNumClean}" is already assigned. Please retry.`,
          409
        );
      }

      // 2. VALIDATE ALL STOCK
      const now = order.createdAt || new Date().toISOString();
      const pendingWrites: Array<() => void> = [];

      for (const read of itemReads) {
        if (!read.prodSnap.exists) {
          throw new DataStoreError(
            `Product "${read.item.name}" (${read.item.productId}) not found.`,
            404
          );
        }
        const prod = cleanProductFromData(read.prodSnap.data() || {}, read.item.productId);
        const inv = buildOrderFromItemInventory(
          prod,
          read.invSnap.exists ? read.invSnap.data() : undefined
        );
        if (read.item.quantity > inv.availableQuantity) {
          throw new DataStoreError(
            `Insufficient available stock for ${prod.name} (${prod.sku}). Requested ${read.item.quantity}, available ${inv.availableQuantity}.`,
            400
          );
        }

        const newTotal = Math.max(0, inv.totalQuantity - read.item.quantity);
        const newAvailable = Math.max(0, newTotal - inv.reservedQuantity);
        const nextStatus = computeInventoryStatus(newAvailable, inv.minThreshold);

        pendingWrites.push(() => {
          tx.set(
            read.invRef,
            {
              productId: prod.id,
              sku: prod.sku,
              totalQuantity: newTotal,
              reservedQuantity: inv.reservedQuantity,
              availableQuantity: newAvailable,
              minThreshold: inv.minThreshold,
              status: nextStatus,
              lastUpdatedBy: order.customerEmail || 'customer',
              updatedAt: now,
            },
            { merge: true }
          );
          tx.update(read.prodRef, {
            stockQuantity: newAvailable,
            availability: nextStatus,
            updatedAt: now,
          });

          const mov: StockMovement = {
            id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
            productId: prod.id,
            sku: prod.sku,
            productName: prod.name,
            movementType: 'order_deduction',
            quantityDelta: -read.item.quantity,
            previousTotal: inv.totalQuantity,
            newTotal,
            previousAvailable: inv.availableQuantity,
            newAvailable,
            reason: `Order ${order.orderNumber} placed`,
            referenceId: order.orderNumber,
            source: 'customer_order',
            performedBy: order.customerEmail || 'customer',
            createdAt: now,
          };
          tx.set(this.fs.collection('stock_movements').doc(mov.id), stripUndefined({ ...mov }));
        });
      }

      // 3. EXECUTE ALL WRITES
      for (const writeOp of pendingWrites) {
        writeOp();
      }

      tx.set(
        invIdxRef,
        { orderId: order.id, invoiceNumber: invNumClean, createdAt: now }
      );
      tx.set(orderRef, stripUndefined({ ...order, invoiceNumber: invNumClean }));

      const prevCust = custSnap.exists ? custSnap.data() || {} : {};
      tx.set(
        custRef,
        stripUndefined({
          uid: customerProfile.uid,
          displayName: customerProfile.displayName || prevCust.displayName || 'Customer',
          email: customerProfile.email || prevCust.email || '',
          phone: customerProfile.phone || prevCust.phone || undefined,
          institutionName: prevCust.institutionName || undefined,
          gstNumber: prevCust.gstNumber || undefined,
          isDisabled: Boolean(prevCust.isDisabled),
          createdAt: String(prevCust.createdAt || now),
          updatedAt: now,
        }),
        { merge: true }
      );
    });

    this.invalidateCache('products');
    return { ...order, invoiceNumber: invNumClean };
  }

  async updateOrderStatusAtomic(
    id: string,
    updates: {
      status: OrderStatus;
      paymentStatus?: Order['paymentStatus'];
      paymentVerificationNote?: string;
      trackingNumber?: string;
      carrierName?: string;
      trackingUrl?: string;
    },
    actorEmail: string
  ): Promise<OrderRecordWithProofFile> {
    const orderRef = this.fs.collection('orders').doc(id);

    const resultOrder = await this.fs.runTransaction<OrderRecordWithProofFile>(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) {
        throw new DataStoreError('Order not found.', 404);
      }
      const existing = cleanOrderFromData(orderSnap.data() || {}, id);
      const nextStatus = updates.status;

      const stockOp: 'restore' | 'deduct' | 'none' =
        existing.status !== 'Cancelled' && nextStatus === 'Cancelled'
          ? 'restore'
          : existing.status === 'Cancelled' && nextStatus !== 'Cancelled'
          ? 'deduct'
          : 'none';

      const itemReads =
        stockOp === 'none'
          ? []
          : await Promise.all(
              existing.items.map(async (item) => {
                const prodRef = this.fs.collection('products').doc(item.productId);
                const invRef = this.fs.collection('inventory').doc(item.productId);
                const [prodSnap, invSnap] = await Promise.all([tx.get(prodRef), tx.get(invRef)]);
                return { item, prodRef, invRef, prodSnap, invSnap };
              })
            );

      const now = new Date().toISOString();
      const pendingWrites: Array<() => void> = [];

      for (const read of itemReads) {
        if (!read.prodSnap.exists) continue;
        const prod = cleanProductFromData(read.prodSnap.data() || {}, read.item.productId);
        const inv = buildOrderFromItemInventory(
          prod,
          read.invSnap.exists ? read.invSnap.data() : undefined
        );

        let newTotal = inv.totalQuantity;
        if (stockOp === 'restore') {
          newTotal = inv.totalQuantity + read.item.quantity;
        } else {
          if (read.item.quantity > inv.availableQuantity) {
            throw new DataStoreError(
              `Insufficient available stock to reactivate order for ${prod.name} (${prod.sku}).`,
              400
            );
          }
          newTotal = inv.totalQuantity - read.item.quantity;
        }
        const newAvailable = Math.max(0, newTotal - inv.reservedQuantity);
        const nextProdStatus = computeInventoryStatus(newAvailable, inv.minThreshold);

        pendingWrites.push(() => {
          tx.set(
            read.invRef,
            {
              productId: prod.id,
              sku: prod.sku,
              totalQuantity: newTotal,
              reservedQuantity: inv.reservedQuantity,
              availableQuantity: newAvailable,
              minThreshold: inv.minThreshold,
              status: nextProdStatus,
              lastUpdatedBy: actorEmail,
              updatedAt: now,
            },
            { merge: true }
          );
          tx.update(read.prodRef, {
            stockQuantity: newAvailable,
            availability: nextProdStatus,
            updatedAt: now,
          });
          const mov: StockMovement = {
            id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
            productId: prod.id,
            sku: prod.sku,
            productName: prod.name,
            movementType: stockOp === 'restore' ? 'order_restore' : 'order_deduction',
            quantityDelta: newTotal - inv.totalQuantity,
            previousTotal: inv.totalQuantity,
            newTotal,
            previousAvailable: inv.availableQuantity,
            newAvailable,
            reason:
              stockOp === 'restore'
                ? `Order ${existing.orderNumber} cancelled`
                : `Order ${existing.orderNumber} placed`,
            referenceId: existing.orderNumber,
            source: 'customer_order',
            performedBy: actorEmail,
            createdAt: now,
          };
          tx.set(this.fs.collection('stock_movements').doc(mov.id), stripUndefined({ ...mov }));
        });
      }

      for (const writeOp of pendingWrites) writeOp();

      const updatedFields = stripUndefined({
        status: nextStatus,
        paymentStatus: updates.paymentStatus ?? existing.paymentStatus,
        paymentVerificationNote:
          updates.paymentVerificationNote !== undefined
            ? updates.paymentVerificationNote
            : existing.paymentVerificationNote,
        trackingNumber:
          updates.trackingNumber !== undefined ? updates.trackingNumber : existing.trackingNumber,
        carrierName:
          updates.carrierName !== undefined ? updates.carrierName : existing.carrierName,
        trackingUrl:
          updates.trackingUrl !== undefined ? updates.trackingUrl : existing.trackingUrl,
        updatedAt: now,
      });

      tx.update(orderRef, updatedFields);
      return { ...existing, ...updatedFields } as OrderRecordWithProofFile;
    });

    this.invalidateCache('products');
    resultOrder.invoiceAuditHistory = await this.listInvoiceAuditLogs(id);
    return resultOrder;
  }

  async updateOrderInvoiceAtomic(
    id: string,
    updates: {
      invoiceNumber: string;
      invoiceDate: string;
      poNumber?: string;
      poDate?: string;
      billingName?: string;
      billingAddress?: Order['billingAddress'];
      shippingAddress: Order['shippingAddress'];
      customerGstin?: string;
      customerState?: string;
      placeOfSupply?: string;
      taxMode: 'auto' | 'intra_state' | 'inter_state';
      items: Order['items'];
      subtotalInr: number;
      gstInr: number;
      gstBreakdown: Order['gstBreakdown'];
      deliveryChargeInr: number;
      roundOffInr: number;
      totalInr: number;
      receivedAmountInr?: number;
      youSavedInr?: number;
      invoiceTerms?: string;
    },
    auditEntry: InvoiceAuditEntry
  ): Promise<OrderRecordWithProofFile> {
    const orderRef = this.fs.collection('orders').doc(id);
    const nextInv = updates.invoiceNumber.trim();
    const nextInvLower = nextInv.toLowerCase();
    const nextIdxRef = this.fs.collection('invoice_number_index').doc(nextInvLower);

    await this.fs.runTransaction(async (tx) => {
      const [orderSnap, nextIdxSnap] = await Promise.all([tx.get(orderRef), tx.get(nextIdxRef)]);
      if (!orderSnap.exists) throw new DataStoreError('Order not found.', 404);
      const existing = cleanOrderFromData(orderSnap.data() || {}, id);

      if (nextIdxSnap.exists && String(nextIdxSnap.data()?.orderId || '') !== id) {
        throw new DataStoreError(
          `Invoice Number "${nextInv}" is already assigned to another order.`,
          409
        );
      }

      const oldInvLower = (existing.invoiceNumber || existing.orderNumber || '').trim().toLowerCase();
      if (oldInvLower && oldInvLower !== nextInvLower) {
        tx.delete(this.fs.collection('invoice_number_index').doc(oldInvLower));
      }
      tx.set(nextIdxRef, { orderId: id, invoiceNumber: nextInv, updatedAt: auditEntry.createdAt });

      tx.update(
        orderRef,
        stripUndefined({
          invoiceNumber: nextInv,
          invoiceDate: updates.invoiceDate,
          poNumber: updates.poNumber || '',
          poDate: updates.poDate || '',
          billingName: updates.billingName || '',
          billingAddress: updates.billingAddress,
          shippingAddress: updates.shippingAddress,
          customerGstin: updates.customerGstin || '',
          customerState: updates.customerState || '',
          placeOfSupply: updates.placeOfSupply || '',
          taxMode: updates.taxMode,
          items: updates.items,
          subtotalInr: updates.subtotalInr,
          gstInr: updates.gstInr,
          gstBreakdown: updates.gstBreakdown || [],
          deliveryChargeInr: updates.deliveryChargeInr,
          roundOffInr: updates.roundOffInr,
          totalInr: updates.totalInr,
          receivedAmountInr: updates.receivedAmountInr,
          youSavedInr: updates.youSavedInr,
          invoiceTerms: updates.invoiceTerms ?? '',
          updatedAt: new Date().toISOString(),
        })
      );

      tx.set(
        orderRef.collection('invoice_audit_logs').doc(auditEntry.id),
        stripUndefined({ ...auditEntry })
      );
    });

    const updated = await this.getOrderById(id);
    if (!updated) throw new DataStoreError('Order not found after update.', 404);
    return updated;
  }

  async getOrderPaymentProofFile(id: string): Promise<string | null> {
    const snap = await this.fs.collection('orders').doc(id).get();
    if (!snap.exists) return null;
    const f = snap.data()?.paymentProofFile;
    return f ? String(f) : null;
  }

  async attachOrderPaymentProof(
    id: string,
    updates: {
      paymentReferenceId?: string;
      paymentProofUrl: string;
      paymentProofFile: string;
      paymentProofUploadedAt: string;
    }
  ): Promise<void> {
    const orderRef = this.fs.collection('orders').doc(id);
    await this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) throw new DataStoreError('Order not found.', 404);
      const data = snap.data() || {};
      tx.update(
        orderRef,
        stripUndefined({
          paymentReferenceId:
            updates.paymentReferenceId?.trim() || data.paymentReferenceId || '',
          paymentProofUrl: updates.paymentProofUrl,
          paymentProofFile: updates.paymentProofFile,
          paymentProofUploadedAt: updates.paymentProofUploadedAt,
          paymentStatus: 'payment_verification_pending',
          updatedAt: new Date().toISOString(),
        })
      );
    });
  }

  async updateOrderPaymentStatusManual(
    id: string,
    updates: {
      paymentStatus: Order['paymentStatus'];
      paymentVerificationNote?: string;
    }
  ): Promise<void> {
    await this.fs
      .collection('orders')
      .doc(id)
      .update(
        stripUndefined({
          paymentStatus: updates.paymentStatus,
          paymentVerificationNote: updates.paymentVerificationNote,
          updatedAt: new Date().toISOString(),
        })
      );
  }

  async softDeleteOrderAtomic(
    id: string,
    adminEmail: string,
    reason = ''
  ): Promise<OrderRecordWithProofFile> {
    const orderRef = this.fs.collection('orders').doc(id);
    const resultOrder = await this.fs.runTransaction<OrderRecordWithProofFile>(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) {
        throw new DataStoreError('Order not found.', 404);
      }
      const existing = cleanOrderFromData(snap.data() || {}, id);
      if (existing.isDeleted) {
        throw new DataStoreError('Order is already archived/deleted.', 400);
      }
      const now = new Date().toISOString();
      const cleanReason = reason.trim().slice(0, 300) || undefined;
      const updates = stripUndefined({
        isDeleted: true,
        deletedAt: now,
        deletedBy: adminEmail,
        deleteReason: cleanReason || '',
        updatedAt: now,
      });
      tx.update(orderRef, updates);
      return {
        ...existing,
        isDeleted: true,
        deletedAt: now,
        deletedBy: adminEmail,
        deleteReason: cleanReason,
        updatedAt: now,
      };
    });
    resultOrder.invoiceAuditHistory = await this.listInvoiceAuditLogs(id);
    return resultOrder;
  }

  async restoreOrderAtomic(id: string, adminEmail: string): Promise<OrderRecordWithProofFile> {
    const orderRef = this.fs.collection('orders').doc(id);
    const resultOrder = await this.fs.runTransaction<OrderRecordWithProofFile>(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) {
        throw new DataStoreError('Order not found.', 404);
      }
      const existing = cleanOrderFromData(snap.data() || {}, id);
      if (!existing.isDeleted) {
        throw new DataStoreError('Order is already active.', 400);
      }
      const now = new Date().toISOString();
      tx.update(orderRef, {
        isDeleted: false,
        restoredAt: now,
        restoredBy: adminEmail,
        updatedAt: now,
      });
      return {
        ...existing,
        isDeleted: false,
        restoredAt: now,
        restoredBy: adminEmail,
        updatedAt: now,
      };
    });
    resultOrder.invoiceAuditHistory = await this.listInvoiceAuditLogs(id);
    return resultOrder;
  }

  // ---- Inventory, Stock Movements & Import Batches ----
  async syncMissingInventoryRows(): Promise<void> {
    const [prodSnap, invSnap] = await Promise.all([
      this.fs.collection('products').get(),
      this.fs.collection('inventory').get(),
    ]);
    const existingIds = new Set(invSnap.docs.map((d) => d.id));
    const missing = prodSnap.docs.filter((d) => !existingIds.has(d.id));
    if (missing.length === 0) return;

    const batch = this.fs.batch();
    for (const d of missing) {
      const p = cleanProductFromData(d.data(), d.id);
      const qty = Math.max(0, Math.floor(Number(p.stockQuantity) || 0));
      const status = computeInventoryStatus(qty, 5, p.availability);
      batch.set(this.fs.collection('inventory').doc(p.id), {
        productId: p.id,
        sku: p.sku,
        totalQuantity: qty,
        reservedQuantity: 0,
        availableQuantity: qty,
        minThreshold: 5,
        status,
        lastUpdatedBy: 'system_sync',
        updatedAt: p.updatedAt || new Date().toISOString(),
      });
    }
    await batch.commit();
  }

  async listInventoryWithProducts(): Promise<InventoryItem[]> {
    const [products, invSnap] = await Promise.all([
      this.listProducts(),
      this.fs.collection('inventory').get(),
    ]);
    const invMap = new Map<string, Record<string, unknown>>();
    for (const d of invSnap.docs) invMap.set(d.id, d.data());

    return products
      .map((p) => buildOrderFromItemInventory(p, invMap.get(p.id)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.productName.localeCompare(b.productName));
  }

  async getInventoryByProductOrSku(identifier: string): Promise<InventoryItem | null> {
    const prod = await this.findProductByIdentifier(identifier);
    if (!prod) return null;
    const invSnap = await this.fs.collection('inventory').doc(prod.id).get();
    return buildOrderFromItemInventory(prod, invSnap.exists ? invSnap.data() : undefined);
  }

  async getInventorySummary(): Promise<InventorySummary> {
    const items = await this.listInventoryWithProducts();
    let totalUnits = 0;
    let totalAvailableUnits = 0;
    let totalReservedUnits = 0;
    let inStockCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let unconfirmedCount = 0;

    for (const item of items) {
      totalUnits += item.totalQuantity;
      totalAvailableUnits += item.availableQuantity;
      totalReservedUnits += item.reservedQuantity;
      if (item.status === 'in_stock') inStockCount++;
      else if (item.status === 'low_stock') lowStockCount++;
      else if (item.status === 'unconfirmed') unconfirmedCount++;
      else outOfStockCount++;
    }

    return {
      totalSkus: items.length,
      totalUnits,
      totalAvailableUnits,
      totalReservedUnits,
      inStockCount,
      lowStockCount,
      outOfStockCount,
      unconfirmedCount,
    };
  }

  async listStockMovements(limit = 200, productId?: string): Promise<StockMovement[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    let snap: QuerySnapshotLike;
    if (productId) {
      snap = await this.fs
        .collection('stock_movements')
        .where('productId', '==', productId)
        .get();
    } else {
      snap = await this.fs
        .collection('stock_movements')
        .orderBy('createdAt', 'desc')
        .limit(safeLimit)
        .get();
    }
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          productId: String(r.productId || ''),
          sku: String(r.sku || ''),
          productName: String(r.productName || ''),
          movementType: String(r.movementType || 'adjustment') as StockMovementType,
          quantityDelta: Number(r.quantityDelta || 0),
          previousTotal: Number(r.previousTotal || 0),
          newTotal: Number(r.newTotal || 0),
          previousAvailable: Number(r.previousAvailable || 0),
          newAvailable: Number(r.newAvailable || 0),
          reason: String(r.reason || ''),
          referenceId: r.referenceId ? String(r.referenceId) : undefined,
          source: String(r.source || 'manual') as StockMovementSource,
          performedBy: String(r.performedBy || 'system'),
          createdAt: String(r.createdAt || ''),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, safeLimit);
  }

  async applyInventoryMutation(params: {
    productIdOrSku: string;
    operation: 'stock_in' | 'stock_out' | 'set_quantity' | 'set_threshold';
    quantity: number;
    minThreshold?: number;
    reason?: string;
    referenceId?: string;
    source: StockMovementSource;
    performedBy: string;
    movementTypeOverride?: StockMovementType;
  }): Promise<{ item: InventoryItem; movement: StockMovement }> {
    const {
      productIdOrSku,
      operation,
      quantity,
      minThreshold,
      reason = '',
      referenceId = '',
      source,
      performedBy,
      movementTypeOverride,
    } = params;

    if (!Number.isFinite(quantity)) {
      throw new DataStoreError('Quantity must be a valid finite number.', 400);
    }
    const intQty = Math.floor(quantity);
    if (intQty < 0) {
      throw new DataStoreError('Quantity cannot be negative.', 400);
    }
    if ((operation === 'stock_in' || operation === 'stock_out') && intQty <= 0) {
      throw new DataStoreError('Stock-In and Stock-Out quantities must be positive integers.', 400);
    }
    if (minThreshold !== undefined && (!Number.isFinite(minThreshold) || minThreshold < 0)) {
      throw new DataStoreError('Minimum threshold must be a non-negative integer.', 400);
    }

    const foundProd = await this.findProductByIdentifier(productIdOrSku);
    if (!foundProd) {
      throw new DataStoreError(`Product "${productIdOrSku}" not found in database.`, 404);
    }

    const prodRef = this.fs.collection('products').doc(foundProd.id);
    const invRef = this.fs.collection('inventory').doc(foundProd.id);

    let out: { item: InventoryItem; movement: StockMovement } | null = null;

    await this.fs.runTransaction(async (tx) => {
      const [prodSnap, invSnap] = await Promise.all([tx.get(prodRef), tx.get(invRef)]);
      if (!prodSnap.exists) {
        throw new DataStoreError(`Product "${productIdOrSku}" not found in database.`, 404);
      }
      const prod = cleanProductFromData(prodSnap.data() || {}, foundProd.id);
      const existing = buildOrderFromItemInventory(
        prod,
        invSnap.exists ? invSnap.data() : undefined
      );

      const prevTotal = existing.totalQuantity;
      const prevAvailable = existing.availableQuantity;
      const reserved = existing.reservedQuantity;
      let nextThreshold =
        minThreshold !== undefined ? Math.floor(minThreshold) : existing.minThreshold;
      let newTotal = prevTotal;
      let movementType: StockMovementType = movementTypeOverride || 'adjustment';

      if (operation === 'stock_in') {
        newTotal = prevTotal + intQty;
        movementType = movementTypeOverride || 'stock_in';
      } else if (operation === 'stock_out') {
        if (intQty > prevAvailable) {
          throw new DataStoreError(
            `Insufficient available stock for ${existing.productName} (${existing.sku}). Requested ${intQty}, available ${prevAvailable}.`,
            400
          );
        }
        newTotal = prevTotal - intQty;
        movementType = movementTypeOverride || 'stock_out';
      } else if (operation === 'set_quantity') {
        if (intQty < reserved) {
          throw new DataStoreError(
            `Total stock cannot be less than reserved quantity (${reserved}) for ${existing.sku}.`,
            400
          );
        }
        newTotal = intQty;
        movementType = movementTypeOverride || 'adjustment';
      } else if (operation === 'set_threshold') {
        nextThreshold = intQty;
        movementType = movementTypeOverride || 'threshold_update';
      } else {
        throw new DataStoreError(`Unsupported inventory operation: ${operation}`, 400);
      }

      const newAvailable = Math.max(0, newTotal - reserved);
      const nextStatus = computeInventoryStatus(
        newAvailable,
        nextThreshold,
        operation === 'set_threshold' ? existing.status : undefined
      );
      const now = new Date().toISOString();

      tx.set(invRef, {
        productId: prod.id,
        sku: prod.sku,
        totalQuantity: newTotal,
        reservedQuantity: reserved,
        availableQuantity: newAvailable,
        minThreshold: nextThreshold,
        status: nextStatus,
        lastUpdatedBy: performedBy,
        updatedAt: now,
      });

      tx.update(prodRef, {
        stockQuantity: newAvailable,
        availability: nextStatus,
        updatedAt: now,
      });

      const movement: StockMovement = {
        id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        movementType,
        quantityDelta: newTotal - prevTotal,
        previousTotal: prevTotal,
        newTotal,
        previousAvailable: prevAvailable,
        newAvailable,
        reason: reason.trim().slice(0, 300),
        referenceId: referenceId.trim().slice(0, 120) || undefined,
        source,
        performedBy,
        createdAt: now,
      };

      tx.set(this.fs.collection('stock_movements').doc(movement.id), stripUndefined({ ...movement }));

      out = {
        item: {
          ...existing,
          totalQuantity: newTotal,
          reservedQuantity: reserved,
          availableQuantity: newAvailable,
          minThreshold: nextThreshold,
          status: nextStatus,
          lastUpdatedBy: performedBy,
          updatedAt: now,
        },
        movement,
      };
    });

    this.invalidateCache('products');
    if (!out) throw new DataStoreError('Inventory mutation failed.', 500);
    return out;
  }

  async syncProductInventoryOnSave(
    product: Product,
    performedBy: string,
    source: StockMovementSource = 'manual'
  ): Promise<void> {
    const invRef = this.fs.collection('inventory').doc(product.id);
    await this.fs.runTransaction(async (tx) => {
      const invSnap = await tx.get(invRef);
      const targetQty = Math.max(0, Math.floor(Number(product.stockQuantity) || 0));
      const now = new Date().toISOString();

      if (!invSnap.exists) {
        const status = computeInventoryStatus(targetQty, 5, product.availability);
        tx.set(invRef, {
          productId: product.id,
          sku: product.sku,
          totalQuantity: targetQty,
          reservedQuantity: 0,
          availableQuantity: targetQty,
          minThreshold: 5,
          status,
          lastUpdatedBy: performedBy,
          updatedAt: now,
        });
        const mov: StockMovement = {
          id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          productId: product.id,
          sku: product.sku,
          productName: product.name,
          movementType: source === 'catalogue_import' ? 'import_initial' : 'stock_in',
          quantityDelta: targetQty,
          previousTotal: 0,
          newTotal: targetQty,
          previousAvailable: 0,
          newAvailable: targetQty,
          reason:
            source === 'catalogue_import'
              ? 'Initial stock from catalogue import'
              : 'Initial stock on product creation',
          source,
          performedBy,
          createdAt: now,
        };
        tx.set(this.fs.collection('stock_movements').doc(mov.id), stripUndefined({ ...mov }));
        return;
      }

      const existingInv = invSnap.data() || {};
      const reserved = Math.max(0, Number(existingInv.reservedQuantity || 0));
      const minThreshold = Math.max(0, Number(existingInv.minThreshold ?? 5));
      const newTotal = targetQty + reserved;
      const newAvailable = targetQty;
      const status = computeInventoryStatus(newAvailable, minThreshold, product.availability);

      tx.update(invRef, {
        sku: product.sku,
        totalQuantity: newTotal,
        availableQuantity: newAvailable,
        status,
        lastUpdatedBy: performedBy,
        updatedAt: now,
      });

      const prevAvailable = Number(existingInv.availableQuantity || 0);
      if (prevAvailable !== newAvailable) {
        const mov: StockMovement = {
          id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          productId: product.id,
          sku: product.sku,
          productName: product.name,
          movementType: 'adjustment',
          quantityDelta: newTotal - Number(existingInv.totalQuantity || 0),
          previousTotal: Number(existingInv.totalQuantity || 0),
          newTotal,
          previousAvailable: prevAvailable,
          newAvailable,
          reason: 'Product catalogue record stock updated',
          source,
          performedBy,
          createdAt: now,
        };
        tx.set(this.fs.collection('stock_movements').doc(mov.id), stripUndefined({ ...mov }));
      }
    });
  }

  // ---- Offline Sales ----
  async getOfflineSaleById(id: string): Promise<OfflineSaleRecord | null> {
    const snap = await this.fs.collection('offline_sales').doc(id).get();
    if (!snap.exists) return null;
    return cleanOfflineSaleFromData(snap.data() || {}, snap.id);
  }

  async listOfflineSales(limit = 200): Promise<OfflineSaleRecord[]> {
    const safeLimit = Math.max(1, Math.min(5000, Math.floor(limit)));
    const snap = await this.fs
      .collection('offline_sales')
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((d) => cleanOfflineSaleFromData(d.data(), d.id));
  }

  async recordOfflineSaleAtomic(params: {
    productIdOrSkuOrBarcode?: string;
    quantity?: number;
    items?: Array<{ productIdOrSkuOrBarcode: string; quantity: number }>;
    transactionType: OfflineSaleTransactionType;
    correctionDirection?: 'add' | 'deduct';
    paymentMode?: OfflinePaymentMode;
    reason?: string;
    customerNote?: string;
    relatedSaleId?: string;
    adminEmail: string;
    adminUsername?: string;
    discountPercent?: number;
    applyGst?: boolean;
    generateInvoice?: boolean;
    customerName?: string;
    customerPhone?: string;
    customerEmail?: string;
    customerGstin?: string;
    customerAddress?: string;
    customerState?: string;
  }): Promise<{
    saleRecord: OfflineSaleRecord;
    item: InventoryItem;
    items?: InventoryItem[];
    movement: StockMovement;
    movements?: StockMovement[];
  }> {
    const {
      productIdOrSkuOrBarcode = '',
      quantity = 0,
      items: rawItems,
      transactionType,
      correctionDirection = 'add',
      paymentMode = 'cash',
      reason = '',
      customerNote = '',
      relatedSaleId = '',
      adminEmail,
      adminUsername = '',
      discountPercent = 0,
      applyGst = false,
      generateInvoice = false,
      customerName = '',
      customerPhone = '',
      customerEmail = '',
      customerGstin = '',
      customerAddress = '',
      customerState = '',
    } = params;

    if (!['sale', 'return', 'correction'].includes(transactionType)) {
      throw new DataStoreError('Invalid offline transaction type.', 400);
    }

    const inputEntries =
      Array.isArray(rawItems) && rawItems.length > 0
        ? rawItems
        : [{ productIdOrSkuOrBarcode, quantity }];

    if (inputEntries.length === 0) {
      throw new DataStoreError('Add at least one product to record this transaction.', 400);
    }
    if (inputEntries.length > 200) {
      throw new DataStoreError('Maximum 200 line entries per offline transaction.', 400);
    }

    const mergedByProductId = new Map<string, { prod: Product; quantity: number }>();
    for (const entry of inputEntries) {
      const ident = String(entry?.productIdOrSkuOrBarcode || '').trim();
      const qty = Number(entry?.quantity);
      if (!ident) {
        throw new DataStoreError('Each line item must specify a product SKU, barcode, or ID.', 400);
      }
      if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
        throw new DataStoreError('Quantity for every product must be a positive whole number.', 400);
      }
      if (qty > 100000) {
        throw new DataStoreError('Quantity exceeds maximum single transaction limit.', 400);
      }
      const foundProd = await this.findProductByIdentifier(ident);
      if (!foundProd) {
        throw new DataStoreError(`Product "${ident}" not found in database.`, 404);
      }
      const existingEntry = mergedByProductId.get(foundProd.id);
      if (existingEntry) {
        const nextMergedQty = existingEntry.quantity + qty;
        if (nextMergedQty > 100000) {
          throw new DataStoreError(
            `Combined quantity for ${foundProd.name} (${foundProd.sku}) exceeds limit.`,
            400
          );
        }
        existingEntry.quantity = nextMergedQty;
      } else {
        mergedByProductId.set(foundProd.id, { prod: foundProd, quantity: qty });
      }
    }

    const mergedLines = Array.from(mergedByProductId.values());
    if (mergedLines.length > 120) {
      throw new DataStoreError(
        'Maximum 120 distinct products allowed per single atomic counter invoice.',
        400
      );
    }
    if (transactionType !== 'sale' && mergedLines.length > 1) {
      throw new DataStoreError(
        'Returns and stock corrections must be recorded one SKU at a time.',
        400
      );
    }

    const cleanDiscPct =
      transactionType === 'sale'
        ? roundCurrency(Math.max(0, Math.min(100, Number(discountPercent) || 0)))
        : 0;

    const operation =
      transactionType === 'sale'
        ? 'stock_out'
        : transactionType === 'return'
        ? 'stock_in'
        : correctionDirection === 'deduct'
        ? 'stock_out'
        : 'stock_in';

    const movementType: StockMovementType =
      transactionType === 'sale'
        ? 'offline_sale'
        : transactionType === 'return'
        ? 'offline_return'
        : 'offline_correction';

    const prefix =
      transactionType === 'sale' ? 'OFF' : transactionType === 'return' ? 'RET' : 'COR';
    const receiptNumber = `${prefix}-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}${Math.floor(10 + Math.random() * 89)}`;

    const shouldGenInvoice = Boolean(generateInvoice && transactionType === 'sale');
    const candidateInvoiceNumber = shouldGenInvoice
      ? `OFF-INV-${formatIstDateCompact()}-${String(Math.floor(1000 + Math.random() * 9000))}`
      : '';

    let out: {
      saleRecord: OfflineSaleRecord;
      item: InventoryItem;
      items: InventoryItem[];
      movement: StockMovement;
      movements: StockMovement[];
    } | null = null;

    await this.fs.runTransaction(async (tx) => {
      const prodRefs = mergedLines.map((line) => this.fs.collection('products').doc(line.prod.id));
      const invRefs = mergedLines.map((line) => this.fs.collection('inventory').doc(line.prod.id));
      const refSaleRef = relatedSaleId.trim()
        ? this.fs.collection('offline_sales').doc(relatedSaleId.trim())
        : null;
      const invIdxRef = candidateInvoiceNumber
        ? this.fs.collection('invoice_number_index').doc(candidateInvoiceNumber.toLowerCase())
        : null;

      // Firestore requires ALL tx.get() calls to complete before any writes.
      const [prodSnaps, invSnaps, refSaleSnap, invIdxSnap] = await Promise.all([
        Promise.all(prodRefs.map((ref) => tx.get(ref))),
        Promise.all(invRefs.map((ref) => tx.get(ref))),
        refSaleRef ? tx.get(refSaleRef) : Promise.resolve(null),
        invIdxRef ? tx.get(invIdxRef) : Promise.resolve(null),
      ]);

      if (refSaleRef && !refSaleSnap?.exists) {
        throw new DataStoreError('Referenced offline sale record not found.', 404);
      }
      if (invIdxSnap?.exists) {
        throw new DataStoreError(
          `Generated invoice number "${candidateInvoiceNumber}" collided; please retry.`,
          409
        );
      }

      const relatedReceipt = refSaleSnap?.data()?.receiptNumber
        ? String(refSaleSnap.data()!.receiptNumber)
        : '';

      const preparedLines: Array<{
        prod: Product;
        prodRef: (typeof prodRefs)[number];
        invRef: (typeof invRefs)[number];
        existing: InventoryItem;
        lineQty: number;
        newTotal: number;
        newAvailable: number;
        nextStatus: Product['availability'];
      }> = [];

      // Validate every single product and stock sufficiency before performing any write.
      for (let i = 0; i < mergedLines.length; i++) {
        const line = mergedLines[i];
        const prodSnap = prodSnaps[i];
        const invSnap = invSnaps[i];
        if (!prodSnap.exists) {
          throw new DataStoreError(
            `Product "${line.prod.name}" (${line.prod.sku}) was not found.`,
            404
          );
        }

        const prod = cleanProductFromData(prodSnap.data() || {}, line.prod.id);
        const existing = buildOrderFromItemInventory(
          prod,
          invSnap.exists ? invSnap.data() : undefined
        );

        let newTotal = existing.totalQuantity;
        if (operation === 'stock_out') {
          if (line.quantity > existing.availableQuantity) {
            throw new DataStoreError(
              `Insufficient available stock for ${existing.productName} (${existing.sku}). Requested ${line.quantity}, available ${existing.availableQuantity}.`,
              400
            );
          }
          newTotal = existing.totalQuantity - line.quantity;
        } else {
          newTotal = existing.totalQuantity + line.quantity;
        }

        const newAvailable = Math.max(0, newTotal - existing.reservedQuantity);
        const nextStatus = computeInventoryStatus(newAvailable, existing.minThreshold);

        preparedLines.push({
          prod,
          prodRef: prodRefs[i],
          invRef: invRefs[i],
          existing,
          lineQty: line.quantity,
          newTotal,
          newAvailable,
          nextStatus,
        });
      }

      const now = new Date().toISOString();
      const performedBy = adminUsername ? `${adminUsername} (${adminEmail})` : adminEmail;
      const totalQty = preparedLines.reduce((acc, l) => acc + l.lineQty, 0);
      const isMulti = preparedLines.length > 1;

      const cleanReason =
        reason.trim() ||
        (transactionType === 'sale'
          ? isMulti
            ? `Quick Offline Sale (${paymentMode.toUpperCase()} · ${preparedLines.length} SKUs)`
            : `Quick Offline Sale (${paymentMode.toUpperCase()})`
          : transactionType === 'return'
          ? relatedReceipt
            ? `Customer return for ${relatedReceipt}`
            : 'Offline customer return'
          : `Stock mistake correction (${correctionDirection === 'deduct' ? '-' : '+'}${totalQty})`);

      const updatedItems: InventoryItem[] = [];
      const createdMovements: StockMovement[] = [];
      const lineSnapshots: OfflineSaleLineSnapshot[] = [];

      let totalGrossInr = 0;
      let totalDiscountAmountInr = 0;
      let totalSubtotalInr = 0;
      let totalGstInr = 0;
      let totalPrevAvailable = 0;
      let totalNewAvailable = 0;
      let totalStockDelta = 0;
      const effectiveGstApplied = Boolean(applyGst && transactionType === 'sale');

      for (const prep of preparedLines) {
        const { prod, prodRef, invRef, existing, lineQty, newTotal, newAvailable, nextStatus } = prep;

        tx.set(invRef, {
          productId: prod.id,
          sku: prod.sku,
          totalQuantity: newTotal,
          reservedQuantity: existing.reservedQuantity,
          availableQuantity: newAvailable,
          minThreshold: existing.minThreshold,
          status: nextStatus,
          lastUpdatedBy: performedBy,
          updatedAt: now,
        });
        tx.update(prodRef, {
          stockQuantity: newAvailable,
          availability: nextStatus,
          updatedAt: now,
        });

        const movement: StockMovement = {
          id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          movementType,
          quantityDelta: newTotal - existing.totalQuantity,
          previousTotal: existing.totalQuantity,
          newTotal,
          previousAvailable: existing.availableQuantity,
          newAvailable,
          reason: cleanReason.slice(0, 300),
          referenceId: receiptNumber,
          source: 'offline_sale',
          performedBy,
          createdAt: now,
        };
        tx.set(this.fs.collection('stock_movements').doc(movement.id), stripUndefined({ ...movement }));

        updatedItems.push({
          ...existing,
          totalQuantity: newTotal,
          availableQuantity: newAvailable,
          status: nextStatus,
          lastUpdatedBy: performedBy,
          updatedAt: now,
        });
        createdMovements.push(movement);

        const unitPriceInr = roundCurrency(Math.max(0, prod.priceInr));
        const grossInr = roundCurrency(unitPriceInr * lineQty);
        const lineDiscAmt =
          cleanDiscPct > 0 ? roundCurrency((grossInr * cleanDiscPct) / 100) : 0;
        const lineTaxableInr =
          transactionType === 'correction'
            ? 0
            : roundCurrency(Math.max(0, grossInr - lineDiscAmt));
        const lineGstRate = effectiveGstApplied ? normalizeGstRate(prod.gstRate, 0) : 0;
        const lineGstInr =
          effectiveGstApplied && lineGstRate > 0 && transactionType === 'sale'
            ? roundCurrency((lineTaxableInr * lineGstRate) / 100)
            : 0;

        totalGrossInr = roundCurrency(totalGrossInr + grossInr);
        totalDiscountAmountInr = roundCurrency(totalDiscountAmountInr + lineDiscAmt);
        totalSubtotalInr = roundCurrency(totalSubtotalInr + lineTaxableInr);
        totalGstInr = roundCurrency(totalGstInr + lineGstInr);
        totalPrevAvailable += existing.availableQuantity;
        totalNewAvailable += newAvailable;
        totalStockDelta += movement.quantityDelta;

        if (transactionType !== 'correction') {
          lineSnapshots.push({
            productId: prod.id,
            sku: prod.sku,
            hsnCode: prod.hsnCode || undefined,
            name: prod.name,
            brand: prod.brand || '-',
            packagingSize: prod.packagingSize || '1 PK',
            quantity: lineQty,
            unitPriceInr,
            discountPercent: cleanDiscPct,
            discountAmountInr: lineDiscAmt,
            taxableAmountInr: lineTaxableInr,
            gstRate: lineGstRate,
            gstAmountInr: lineGstInr,
            lineTotalInr: roundCurrency(lineTaxableInr + lineGstInr),
          });
        }
      }

      const rawTotal = roundCurrency(totalSubtotalInr + totalGstInr);
      const finalTotalInr = transactionType === 'correction' ? 0 : Math.round(rawTotal);
      const roundOffInr =
        transactionType === 'correction' ? 0 : roundCurrency(finalTotalInr - rawTotal);

      const distinctGstRates = Array.from(
        new Set(lineSnapshots.filter((l) => l.gstRate > 0).map((l) => l.gstRate))
      );
      const summaryGstRate = !effectiveGstApplied
        ? 0
        : distinctGstRates.length === 1
        ? distinctGstRates[0]
        : totalSubtotalInr > 0
        ? roundCurrency((totalGstInr / totalSubtotalInr) * 100)
        : 0;

      const primary = preparedLines[0];
      const saleId = `offsale-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      if (invIdxRef && candidateInvoiceNumber) {
        tx.set(invIdxRef, {
          offlineSaleId: saleId,
          invoiceNumber: candidateInvoiceNumber,
          createdAt: now,
        });
      }

      const summaryProductName = isMulti
        ? `${primary.prod.name} + ${preparedLines.length - 1} more item${
            preparedLines.length - 1 === 1 ? '' : 's'
          }`
        : primary.prod.name;
      const summarySku = isMulti
        ? `MULTI (${preparedLines.length} SKUs)`
        : primary.prod.sku;
      const summaryUnitPrice = isMulti
        ? totalQty > 0
          ? roundCurrency(totalGrossInr / totalQty)
          : 0
        : roundCurrency(Math.max(0, primary.prod.priceInr));

      const saleRecord: OfflineSaleRecord = {
        id: saleId,
        receiptNumber,
        transactionType,
        productId: primary.prod.id,
        sku: summarySku,
        barcode: isMulti ? undefined : primary.prod.barcode,
        productName: summaryProductName,
        unitPriceInr: summaryUnitPrice,
        quantity: totalQty,
        totalAmountInr: transactionType === 'correction' ? 0 : finalTotalInr,
        previousAvailable: isMulti ? totalPrevAvailable : primary.existing.availableQuantity,
        newAvailable: isMulti ? totalNewAvailable : primary.newAvailable,
        stockDelta: totalStockDelta,
        reason: cleanReason.slice(0, 300),
        customerNote: customerNote.trim().slice(0, 160) || undefined,
        paymentMode: transactionType === 'correction' ? 'adjustment' : paymentMode,
        relatedSaleId: relatedSaleId.trim() || undefined,
        adminEmail,
        adminUsername: adminUsername || undefined,
        invoiceNumber: candidateInvoiceNumber || undefined,
        invoiceDate: candidateInvoiceNumber ? now : undefined,
        invoiceGeneratedAt: candidateInvoiceNumber ? now : undefined,
        invoiceGeneratedBy: candidateInvoiceNumber ? performedBy : undefined,
        customerName: customerName.trim().slice(0, 120) || undefined,
        customerPhone: customerPhone.trim().slice(0, 30) || undefined,
        customerEmail: customerEmail.trim().slice(0, 120) || undefined,
        customerGstin: customerGstin.trim().toUpperCase().slice(0, 20) || undefined,
        customerAddress: customerAddress.trim().slice(0, 240) || undefined,
        customerState: customerState.trim().slice(0, 60) || undefined,
        discountPercent: cleanDiscPct,
        discountAmountInr: totalDiscountAmountInr,
        subtotalInr: totalSubtotalInr,
        gstRate: summaryGstRate,
        gstApplied: effectiveGstApplied,
        gstInr: totalGstInr,
        roundOffInr,
        finalTotalInr,
        itemsSnapshot: transactionType === 'correction' ? [] : lineSnapshots,
        createdAt: now,
      };
      tx.set(this.fs.collection('offline_sales').doc(saleRecord.id), stripUndefined({ ...saleRecord }));

      out = {
        saleRecord,
        item: updatedItems[0],
        items: updatedItems,
        movement: createdMovements[0],
        movements: createdMovements,
      };
    });

    this.invalidateCache('products');
    if (!out) throw new DataStoreError('Offline transaction failed.', 500);
    return out;
  }

  async ensureOfflineSaleInvoiceAtomic(
    saleId: string,
    adminEmail: string
  ): Promise<{ sale: OfflineSaleRecord; created: boolean }> {
    const cleanId = saleId.trim();
    if (!cleanId) throw new DataStoreError('Offline sale ID is required.', 400);

    const saleRef = this.fs.collection('offline_sales').doc(cleanId);
    const existingPre = await this.getOfflineSaleById(cleanId);
    if (!existingPre) throw new DataStoreError('Offline sale record not found.', 404);
    if (existingPre.invoiceNumber?.trim()) {
      return { sale: existingPre, created: false };
    }
    if (existingPre.transactionType !== 'sale') {
      throw new DataStoreError(
        'Invoices can only be generated for completed offline sale transactions.',
        400
      );
    }

    const candidateNumber = `OFF-INV-${formatIstDateCompact(existingPre.createdAt)}-${String(
      Math.floor(1000 + Math.random() * 9000)
    )}`;
    const idxRef = this.fs
      .collection('invoice_number_index')
      .doc(candidateNumber.toLowerCase());

    let updated: OfflineSaleRecord | null = null;
    let created = false;

    await this.fs.runTransaction(async (tx) => {
      const [saleSnap, idxSnap] = await Promise.all([tx.get(saleRef), tx.get(idxRef)]);
      if (!saleSnap.exists) throw new DataStoreError('Offline sale record not found.', 404);
      const current = cleanOfflineSaleFromData(saleSnap.data() || {}, cleanId);
      if (current.invoiceNumber?.trim()) {
        updated = current;
        created = false;
        return;
      }
      if (current.transactionType !== 'sale') {
        throw new DataStoreError(
          'Invoices can only be generated for completed offline sale transactions.',
          400
        );
      }
      if (idxSnap.exists) {
        throw new DataStoreError('Generated invoice number collided; please retry.', 409);
      }

      const now = new Date().toISOString();
      const invoiceDate = current.createdAt || now;
      const itemsSnapshot: OfflineSaleLineSnapshot[] =
        Array.isArray(current.itemsSnapshot) && current.itemsSnapshot.length > 0
          ? current.itemsSnapshot
          : [
              {
                productId: current.productId,
                sku: current.sku,
                name: current.productName,
                brand: '-',
                packagingSize: '1 PK',
                quantity: current.quantity,
                unitPriceInr: current.unitPriceInr,
                discountPercent: current.discountPercent || 0,
                discountAmountInr: current.discountAmountInr || 0,
                taxableAmountInr:
                  current.subtotalInr !== undefined ? current.subtotalInr : current.totalAmountInr,
                gstRate: current.gstApplied ? current.gstRate || 0 : 0,
                gstAmountInr: current.gstInr || 0,
                lineTotalInr:
                  current.finalTotalInr !== undefined
                    ? current.finalTotalInr
                    : current.totalAmountInr,
              },
            ];

      tx.set(idxRef, {
        offlineSaleId: current.id,
        invoiceNumber: candidateNumber,
        createdAt: now,
      });
      tx.update(
        saleRef,
        stripUndefined({
          invoiceNumber: candidateNumber,
          invoiceDate,
          invoiceGeneratedAt: now,
          invoiceGeneratedBy: adminEmail,
          itemsSnapshot,
        })
      );

      updated = {
        ...current,
        invoiceNumber: candidateNumber,
        invoiceDate,
        invoiceGeneratedAt: now,
        invoiceGeneratedBy: adminEmail,
        itemsSnapshot,
      };
      created = true;
    });

    if (!updated) throw new DataStoreError('Failed to generate offline invoice.', 500);
    return { sale: updated, created };
  }

  async setOfflineSaleInvoicePdfKey(saleId: string, storageKey: string): Promise<void> {
    await this.fs.collection('offline_sales').doc(saleId).update({
      invoicePdfStorageKey: storageKey,
    });
  }

  // ---- Stock Import Batches ----
  async getExistingImportBatchByHash(fileHash: string): Promise<StockImportBatchRecord | null> {
    const snap = await this.fs.collection('inventory_import_batches').doc(fileHash).get();
    if (!snap.exists) return null;
    const r = snap.data() || {};
    return {
      id: String(r.id || snap.id),
      fileHash: String(r.fileHash || fileHash),
      filename: String(r.filename || ''),
      rowCount: Number(r.rowCount || 0),
      updatedCount: Number(r.updatedCount || 0),
      importedBy: String(r.importedBy || ''),
      createdAt: String(r.createdAt || ''),
    };
  }

  async listRecentInventoryImportBatches(): Promise<StockImportBatchRecord[]> {
    const snap = await this.fs
      .collection('inventory_import_batches')
      .orderBy('createdAt', 'desc')
      .limit(20)
      .get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        fileHash: String(r.fileHash || d.id),
        filename: String(r.filename || ''),
        rowCount: Number(r.rowCount || 0),
        updatedCount: Number(r.updatedCount || 0),
        importedBy: String(r.importedBy || ''),
        createdAt: String(r.createdAt || ''),
      };
    });
  }

  async commitStockImportAtomic(params: {
    fileHash: string;
    filename: string;
    rows: StockImportPreviewRow[];
    performedBy: string;
  }): Promise<{ updatedCount: number; movements: StockMovement[]; batchId: string }> {
    const { fileHash, filename, rows, performedBy } = params;
    if (!fileHash) {
      throw new DataStoreError('Missing import file verification hash.', 400);
    }
    const selectedRows = rows.filter((r) => r.selected && r.valid);
    if (selectedRows.length === 0) {
      throw new DataStoreError('No valid rows selected to import.', 400);
    }

    const batchRef = this.fs.collection('inventory_import_batches').doc(fileHash);
    const batchId = `invbat-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const movements: StockMovement[] = [];

    await this.fs.runTransaction(async (tx) => {
      const batchSnap = await tx.get(batchRef);
      if (batchSnap.exists) {
        const dup = batchSnap.data() || {};
        throw new DataStoreError(
          `Duplicate stock import blocked: "${dup.filename}" was already imported on ${new Date(String(dup.createdAt || '')).toLocaleString('en-IN')} by ${dup.importedBy}.`,
          409
        );
      }

      const uniqueProdIds = Array.from(
        new Set(selectedRows.map((r) => r.productId).filter(Boolean))
      );
      const reads = await Promise.all(
        uniqueProdIds.map(async (pid) => {
          const prodRef = this.fs.collection('products').doc(pid);
          const invRef = this.fs.collection('inventory').doc(pid);
          const [prodSnap, invSnap] = await Promise.all([tx.get(prodRef), tx.get(invRef)]);
          return { pid, prodRef, invRef, prodSnap, invSnap };
        })
      );

      const stateMap = new Map<
        string,
        {
          prod: Product;
          inv: InventoryItem;
          prodRef: DocRefLike;
          invRef: DocRefLike;
        }
      >();

      for (const r of reads) {
        if (!r.prodSnap.exists) continue;
        const prod = cleanProductFromData(r.prodSnap.data() || {}, r.pid);
        const inv = buildOrderFromItemInventory(
          prod,
          r.invSnap.exists ? r.invSnap.data() : undefined
        );
        stateMap.set(r.pid, { prod, inv, prodRef: r.prodRef, invRef: r.invRef });
      }

      const now = new Date().toISOString();
      for (const row of selectedRows) {
        const st = stateMap.get(row.productId);
        if (!st) {
          throw new DataStoreError(`Product "${row.sku}" not found.`, 404);
        }
        const prevTotal = st.inv.totalQuantity;
        const prevAvailable = st.inv.availableQuantity;
        const reserved = st.inv.reservedQuantity;
        const nextThresh =
          row.minThreshold !== null && row.minThreshold !== undefined
            ? Math.floor(row.minThreshold)
            : st.inv.minThreshold;
        let newTotal = prevTotal;

        if (row.operation === 'stock_in') {
          newTotal = prevTotal + row.quantity;
        } else if (row.operation === 'stock_out') {
          if (row.quantity > prevAvailable) {
            throw new DataStoreError(
              `Insufficient available stock for ${st.prod.name} (${st.prod.sku}).`,
              400
            );
          }
          newTotal = prevTotal - row.quantity;
        } else {
          if (row.quantity < reserved) {
            throw new DataStoreError(
              `Total stock cannot be below reserved units (${reserved}) for ${st.prod.sku}.`,
              400
            );
          }
          newTotal = row.quantity;
        }

        const newAvailable = Math.max(0, newTotal - reserved);
        const nextStatus = computeInventoryStatus(newAvailable, nextThresh);

        st.inv.totalQuantity = newTotal;
        st.inv.availableQuantity = newAvailable;
        st.inv.minThreshold = nextThresh;
        st.inv.status = nextStatus;

        const mov: StockMovement = {
          id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          productId: st.prod.id,
          sku: st.prod.sku,
          productName: st.prod.name,
          movementType: 'import_batch',
          quantityDelta: newTotal - prevTotal,
          previousTotal: prevTotal,
          newTotal,
          previousAvailable: prevAvailable,
          newAvailable,
          reason: row.reason || `Batch stock import (${filename})`,
          referenceId: filename,
          source: 'csv_excel_import',
          performedBy,
          createdAt: now,
        };
        movements.push(mov);
        tx.set(this.fs.collection('stock_movements').doc(mov.id), stripUndefined({ ...mov }));
      }

      for (const st of stateMap.values()) {
        tx.set(st.invRef, {
          productId: st.prod.id,
          sku: st.prod.sku,
          totalQuantity: st.inv.totalQuantity,
          reservedQuantity: st.inv.reservedQuantity,
          availableQuantity: st.inv.availableQuantity,
          minThreshold: st.inv.minThreshold,
          status: st.inv.status,
          lastUpdatedBy: performedBy,
          updatedAt: now,
        });
        tx.update(st.prodRef, {
          stockQuantity: st.inv.availableQuantity,
          availability: st.inv.status,
          updatedAt: now,
        });
      }

      tx.set(batchRef, {
        id: batchId,
        fileHash,
        filename: filename.slice(0, 180),
        rowCount: rows.length,
        updatedCount: movements.length,
        importedBy: performedBy,
        createdAt: now,
      });
    });

    this.invalidateCache('products');
    return { updatedCount: movements.length, movements, batchId };
  }

  // ---- AI Stock Proposals ----
  async insertAiStockProposal(proposal: AiStockProposal): Promise<void> {
    await this.fs.collection('ai_stock_proposals').doc(proposal.id).set(stripUndefined({ ...proposal }));
  }

  async confirmAiStockProposalAtomic(
    proposalId: string,
    adminEmail: string
  ): Promise<{ proposal: AiStockProposal; item: InventoryItem; movement: StockMovement }> {
    const cleanId = proposalId.trim();
    if (!cleanId) throw new DataStoreError('Proposal ID is required.', 400);

    const propRef = this.fs.collection('ai_stock_proposals').doc(cleanId);
    let result: { proposal: AiStockProposal; item: InventoryItem; movement: StockMovement } | null =
      null;
    let expiredProposal = false;

    await this.fs.runTransaction(async (tx) => {
      const propSnap = await tx.get(propRef);
      if (!propSnap.exists) throw new DataStoreError('Stock proposal not found.', 404);
      const r = propSnap.data() || {};
      const proposal: AiStockProposal = {
        id: String(r.id || propSnap.id),
        productId: String(r.productId || ''),
        sku: String(r.sku || ''),
        productName: String(r.productName || ''),
        operation: String(r.operation) as AiStockProposal['operation'],
        quantity: Number(r.quantity || 0),
        currentTotal: Number(r.currentTotal || 0),
        currentAvailable: Number(r.currentAvailable || 0),
        proposedTotal: Number(r.proposedTotal || 0),
        proposedAvailable: Number(r.proposedAvailable || 0),
        currentThreshold: Number(r.currentThreshold || 5),
        proposedThreshold: Number(r.proposedThreshold || 5),
        reason: String(r.reason || ''),
        status: String(r.status || 'pending') as AiStockProposal['status'],
        proposedBy: String(r.proposedBy || ''),
        createdAt: String(r.createdAt || ''),
        expiresAt: String(r.expiresAt || ''),
        confirmedAt: r.confirmedAt ? String(r.confirmedAt) : undefined,
        confirmedBy: r.confirmedBy ? String(r.confirmedBy) : undefined,
      };

      if (proposal.status !== 'pending') {
        throw new DataStoreError(`This proposal has already been ${proposal.status}.`, 400);
      }
      if (new Date(proposal.expiresAt).getTime() <= Date.now()) {
        tx.update(propRef, { status: 'expired' });
        expiredProposal = true;
        return;
      }

      const prodRef = this.fs.collection('products').doc(proposal.productId);
      const invRef = this.fs.collection('inventory').doc(proposal.productId);
      const [prodSnap, invSnap] = await Promise.all([tx.get(prodRef), tx.get(invRef)]);
      if (!prodSnap.exists) {
        throw new DataStoreError(`Product "${proposal.productId}" not found.`, 404);
      }
      const prod = cleanProductFromData(prodSnap.data() || {}, proposal.productId);
      const existing = buildOrderFromItemInventory(
        prod,
        invSnap.exists ? invSnap.data() : undefined
      );

      let newTotal = existing.totalQuantity;
      let nextThreshold = existing.minThreshold;
      if (proposal.operation === 'stock_in') {
        newTotal = existing.totalQuantity + proposal.quantity;
      } else if (proposal.operation === 'stock_out') {
        if (proposal.quantity > existing.availableQuantity) {
          throw new DataStoreError(
            `Insufficient available stock for ${existing.productName} (${existing.sku}).`,
            400
          );
        }
        newTotal = existing.totalQuantity - proposal.quantity;
      } else if (proposal.operation === 'set_quantity') {
        if (proposal.quantity < existing.reservedQuantity) {
          throw new DataStoreError(
            `Total stock cannot be below reserved units (${existing.reservedQuantity}).`,
            400
          );
        }
        newTotal = proposal.quantity;
      } else if (proposal.operation === 'set_threshold') {
        nextThreshold = proposal.quantity;
      }

      const newAvailable = Math.max(0, newTotal - existing.reservedQuantity);
      const nextStatus = computeInventoryStatus(
        newAvailable,
        nextThreshold,
        proposal.operation === 'set_threshold' ? existing.status : undefined
      );
      const now = new Date().toISOString();

      tx.set(invRef, {
        productId: prod.id,
        sku: prod.sku,
        totalQuantity: newTotal,
        reservedQuantity: existing.reservedQuantity,
        availableQuantity: newAvailable,
        minThreshold: nextThreshold,
        status: nextStatus,
        lastUpdatedBy: adminEmail,
        updatedAt: now,
      });
      tx.update(prodRef, {
        stockQuantity: newAvailable,
        availability: nextStatus,
        updatedAt: now,
      });

      const movement: StockMovement = {
        id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        movementType: 'ai_confirmed',
        quantityDelta: newTotal - existing.totalQuantity,
        previousTotal: existing.totalQuantity,
        newTotal,
        previousAvailable: existing.availableQuantity,
        newAvailable,
        reason: proposal.reason,
        referenceId: proposal.id,
        source: 'ai_stock_manager',
        performedBy: adminEmail,
        createdAt: now,
      };
      tx.set(this.fs.collection('stock_movements').doc(movement.id), stripUndefined({ ...movement }));
      tx.update(propRef, { status: 'confirmed', confirmedAt: now, confirmedBy: adminEmail });

      result = {
        proposal: { ...proposal, status: 'confirmed', confirmedAt: now, confirmedBy: adminEmail },
        item: {
          ...existing,
          totalQuantity: newTotal,
          availableQuantity: newAvailable,
          minThreshold: nextThreshold,
          status: nextStatus,
          lastUpdatedBy: adminEmail,
          updatedAt: now,
        },
        movement,
      };
    });

    if (expiredProposal) {
      throw new DataStoreError(
        'This stock proposal expired (15-minute confirmation window). Ask Tharun AI Assistant to create a fresh proposal.',
        400
      );
    }
    this.invalidateCache('products');
    if (!result) throw new DataStoreError('Failed to confirm stock proposal.', 500);
    return result;
  }

  async cancelAiStockProposal(proposalId: string): Promise<AiStockProposal> {
    const cleanId = proposalId.trim();
    const ref = this.fs.collection('ai_stock_proposals').doc(cleanId);
    const snap = await ref.get();
    if (!snap.exists) throw new DataStoreError('Stock proposal not found.', 404);
    const r = snap.data() || {};
    const proposal: AiStockProposal = {
      id: String(r.id || snap.id),
      productId: String(r.productId || ''),
      sku: String(r.sku || ''),
      productName: String(r.productName || ''),
      operation: String(r.operation) as AiStockProposal['operation'],
      quantity: Number(r.quantity || 0),
      currentTotal: Number(r.currentTotal || 0),
      currentAvailable: Number(r.currentAvailable || 0),
      proposedTotal: Number(r.proposedTotal || 0),
      proposedAvailable: Number(r.proposedAvailable || 0),
      currentThreshold: Number(r.currentThreshold || 5),
      proposedThreshold: Number(r.proposedThreshold || 5),
      reason: String(r.reason || ''),
      status: String(r.status || 'pending') as AiStockProposal['status'],
      proposedBy: String(r.proposedBy || ''),
      createdAt: String(r.createdAt || ''),
      expiresAt: String(r.expiresAt || ''),
      confirmedAt: r.confirmedAt ? String(r.confirmedAt) : undefined,
      confirmedBy: r.confirmedBy ? String(r.confirmedBy) : undefined,
    };
    if (proposal.status === 'pending') {
      await ref.update({ status: 'cancelled' });
      proposal.status = 'cancelled';
    }
    return proposal;
  }

  // ---- AI Admin Actions (Add/Update Product, Delete/Restore/Status Order) ----
  async insertAiAdminAction(action: AiAdminAction): Promise<void> {
    await this.fs.collection('ai_admin_actions').doc(action.id).set(stripUndefined({ ...action }));
  }

  async getAiAdminAction(actionId: string): Promise<AiAdminAction | null> {
    const snap = await this.fs.collection('ai_admin_actions').doc(actionId).get();
    if (!snap.exists) return null;
    const r = snap.data() || {};
    return {
      id: String(r.id || snap.id),
      actionType: String(r.actionType) as AiAdminAction['actionType'],
      title: String(r.title || ''),
      summary: String(r.summary || ''),
      targetId: r.targetId ? String(r.targetId) : undefined,
      targetLabel: r.targetLabel ? String(r.targetLabel) : undefined,
      payload: (r.payload || {}) as Record<string, unknown>,
      previewBefore: (r.previewBefore || undefined) as Record<string, unknown> | undefined,
      previewAfter: (r.previewAfter || undefined) as Record<string, unknown> | undefined,
      status: String(r.status || 'pending') as AiAdminAction['status'],
      proposedBy: String(r.proposedBy || ''),
      createdAt: String(r.createdAt || ''),
      expiresAt: String(r.expiresAt || ''),
      confirmedAt: r.confirmedAt ? String(r.confirmedAt) : undefined,
      confirmedBy: r.confirmedBy ? String(r.confirmedBy) : undefined,
      result: (r.result || undefined) as Record<string, unknown> | undefined,
    };
  }

  async confirmAiAdminActionAtomic(
    actionId: string,
    adminEmail: string
  ): Promise<{ action: AiAdminAction; product?: Product; order?: OrderRecordWithProofFile }> {
    const cleanId = actionId.trim();
    if (!cleanId) throw new DataStoreError('Action ID is required.', 400);

    const actionRef = this.fs.collection('ai_admin_actions').doc(cleanId);
    const pre = await this.getAiAdminAction(cleanId);
    if (!pre) throw new DataStoreError('AI admin action not found.', 404);
    if (pre.status !== 'pending') {
      throw new DataStoreError(`This action has already been ${pre.status}.`, 400);
    }
    if (new Date(pre.expiresAt).getTime() <= Date.now()) {
      await actionRef.update({ status: 'expired' });
      throw new DataStoreError(
        'This AI action proposal expired (15-minute confirmation window). Ask Tharun AI Assistant to prepare a fresh one.',
        400
      );
    }

    if (pre.actionType === 'update_order_status') {
      const targetOrderId = String(pre.targetId || pre.payload.orderId || '').trim();
      const nextStatus = String(pre.payload.status || '').trim() as OrderStatus;
      if (!targetOrderId || !nextStatus) {
        throw new DataStoreError('Invalid order status action payload.', 400);
      }
      const updatedOrder = await this.updateOrderStatusAtomic(
        targetOrderId,
        { status: nextStatus },
        adminEmail
      );
      const now = new Date().toISOString();
      const confirmedAction: AiAdminAction = {
        ...pre,
        status: 'confirmed',
        confirmedAt: now,
        confirmedBy: adminEmail,
        result: { orderId: updatedOrder.id, orderNumber: updatedOrder.orderNumber, status: updatedOrder.status },
      };
      await actionRef.update(stripUndefined({ ...confirmedAction }));
      return { action: confirmedAction, order: updatedOrder };
    }

    if (pre.actionType === 'delete_order') {
      const targetOrderId = String(pre.targetId || pre.payload.orderId || '').trim();
      if (!targetOrderId) throw new DataStoreError('Missing target order ID.', 400);
      const deletedOrder = await this.softDeleteOrderAtomic(
        targetOrderId,
        adminEmail,
        String(pre.payload.reason || '')
      );
      const now = new Date().toISOString();
      const confirmedAction: AiAdminAction = {
        ...pre,
        status: 'confirmed',
        confirmedAt: now,
        confirmedBy: adminEmail,
        result: {
          orderId: deletedOrder.id,
          orderNumber: deletedOrder.orderNumber,
          isDeleted: true,
        },
      };
      await actionRef.update(stripUndefined({ ...confirmedAction }));
      return { action: confirmedAction, order: deletedOrder };
    }

    if (pre.actionType === 'restore_order') {
      const targetOrderId = String(pre.targetId || pre.payload.orderId || '').trim();
      if (!targetOrderId) throw new DataStoreError('Missing target order ID.', 400);
      const restoredOrder = await this.restoreOrderAtomic(targetOrderId, adminEmail);
      const now = new Date().toISOString();
      const confirmedAction: AiAdminAction = {
        ...pre,
        status: 'confirmed',
        confirmedAt: now,
        confirmedBy: adminEmail,
        result: {
          orderId: restoredOrder.id,
          orderNumber: restoredOrder.orderNumber,
          isDeleted: false,
        },
      };
      await actionRef.update(stripUndefined({ ...confirmedAction }));
      return { action: confirmedAction, order: restoredOrder };
    }

    if (pre.actionType === 'add_product') {
      const p = pre.payload;
      const generatedBarcode =
        normalizeBarcodeString(String(p.barcode || '')) ||
        (await this.generateUniqueCode128Barcode());
      const now = new Date().toISOString();
      const productId = `prod-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`;
      const name = String(p.name || '').trim();
      const sku = String(p.sku || '').trim();
      const priceInr = roundCurrency(Math.max(0, Number(p.priceInr) || 0));
      const stockQuantity = Math.max(0, Math.floor(Number(p.stockQuantity) || 0));
      const gstRate = normalizeGstRate(p.gstRate, 18);
      const categoryId = String(p.categoryId || '').trim();
      const categoryName = String(p.categoryName || '').trim();
      const slugBase = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 64);

      const newProduct: Product = {
        id: productId,
        slug: `${slugBase || 'product'}-${productId.slice(-4)}`,
        sku,
        barcode: generatedBarcode,
        hsnCode: p.hsnCode ? String(p.hsnCode).trim() : undefined,
        name,
        brand: String(p.brand || 'Tharun Scientific').trim(),
        manufacturer: p.manufacturer ? String(p.manufacturer).trim() : undefined,
        categoryId,
        categoryName,
        description: String(p.description || '').trim(),
        priceInr,
        mrpInr:
          p.mrpInr !== undefined && p.mrpInr !== null && Number(p.mrpInr) > 0
            ? roundCurrency(Number(p.mrpInr))
            : undefined,
        gstRate,
        deliveryChargeInr: normalizeDeliveryCharge(p.deliveryChargeInr, 0),
        freeDelivery: Boolean(p.freeDelivery),
        packagingSize: p.packagingSize ? String(p.packagingSize).trim() : undefined,
        specifications:
          p.specifications && typeof p.specifications === 'object'
            ? (p.specifications as Record<string, string>)
            : {},
        stockQuantity,
        availability: computeInventoryStatus(stockQuantity, 5),
        safetyClass: 'standard',
        requiresDocumentation: false,
        isSampleData: false,
        isFeatured: Boolean(p.isFeatured),
        isBestSeller: Boolean(p.isBestSeller),
        isNewArrival: Boolean(p.isNewArrival ?? true),
        isOffer: Boolean(p.isOffer),
        images: [],
        keywords: [],
        createdAt: now,
        updatedAt: now,
      };

      await this.upsertProductRow(newProduct);
      await this.syncProductInventoryOnSave(newProduct, adminEmail, 'manual');

      const confirmedAction: AiAdminAction = {
        ...pre,
        targetId: newProduct.id,
        status: 'confirmed',
        confirmedAt: now,
        confirmedBy: adminEmail,
        result: {
          productId: newProduct.id,
          sku: newProduct.sku,
          barcode: newProduct.barcode,
          name: newProduct.name,
          priceInr: newProduct.priceInr,
          stockQuantity: newProduct.stockQuantity,
        },
      };
      await actionRef.update(stripUndefined({ ...confirmedAction }));
      return { action: confirmedAction, product: newProduct };
    }

    if (pre.actionType === 'update_product') {
      const productId = String(pre.targetId || pre.payload.productId || '').trim();
      if (!productId) throw new DataStoreError('Missing target product ID.', 400);
      const existing = await this.getProductById(productId);
      if (!existing) throw new DataStoreError('Target product no longer exists.', 404);

      const u = pre.payload;
      const now = new Date().toISOString();
      const updatedProduct: Product = {
        ...existing,
        name: u.name !== undefined ? String(u.name).trim() : existing.name,
        priceInr:
          u.priceInr !== undefined ? roundCurrency(Math.max(0, Number(u.priceInr) || 0)) : existing.priceInr,
        mrpInr:
          u.mrpInr !== undefined
            ? Number(u.mrpInr) > 0
              ? roundCurrency(Number(u.mrpInr))
              : undefined
            : existing.mrpInr,
        gstRate: u.gstRate !== undefined ? normalizeGstRate(u.gstRate, existing.gstRate) : existing.gstRate,
        description: u.description !== undefined ? String(u.description).trim() : existing.description,
        packagingSize:
          u.packagingSize !== undefined
            ? String(u.packagingSize).trim() || undefined
            : existing.packagingSize,
        hsnCode:
          u.hsnCode !== undefined ? String(u.hsnCode).trim() || undefined : existing.hsnCode,
        brand: u.brand !== undefined ? String(u.brand).trim() || existing.brand : existing.brand,
        categoryId:
          u.categoryId !== undefined ? String(u.categoryId).trim() : existing.categoryId,
        categoryName:
          u.categoryName !== undefined ? String(u.categoryName).trim() : existing.categoryName,
        deliveryChargeInr:
          u.deliveryChargeInr !== undefined
            ? normalizeDeliveryCharge(u.deliveryChargeInr, existing.deliveryChargeInr)
            : existing.deliveryChargeInr,
        freeDelivery:
          u.freeDelivery !== undefined ? Boolean(u.freeDelivery) : existing.freeDelivery,
        updatedAt: now,
      };

      await this.upsertProductRow(updatedProduct);
      const confirmedAction: AiAdminAction = {
        ...pre,
        status: 'confirmed',
        confirmedAt: now,
        confirmedBy: adminEmail,
        result: {
          productId: updatedProduct.id,
          sku: updatedProduct.sku,
          name: updatedProduct.name,
          priceInr: updatedProduct.priceInr,
          gstRate: updatedProduct.gstRate,
        },
      };
      await actionRef.update(stripUndefined({ ...confirmedAction }));
      return { action: confirmedAction, product: updatedProduct };
    }

    throw new DataStoreError(`Unsupported AI admin action type: ${pre.actionType}`, 400);
  }

  async cancelAiAdminAction(actionId: string): Promise<AiAdminAction> {
    const cleanId = actionId.trim();
    const action = await this.getAiAdminAction(cleanId);
    if (!action) throw new DataStoreError('AI admin action not found.', 404);
    if (action.status === 'pending') {
      await this.fs.collection('ai_admin_actions').doc(cleanId).update({ status: 'cancelled' });
      return { ...action, status: 'cancelled' };
    }
    return action;
  }

  // ---- Catalogue Documents & Uploaded Media Assets ----
  async insertCatalogueDocument(doc: CatalogueDocWithStorageKey): Promise<void> {
    await this.fs.collection('catalogue_documents').doc(doc.id).set(stripUndefined({ ...doc }));
  }

  async getCatalogueDocumentById(id: string): Promise<CatalogueDocWithStorageKey | null> {
    const snap = await this.fs.collection('catalogue_documents').doc(id).get();
    if (!snap.exists) return null;
    const r = snap.data() || {};
    return {
      id: String(r.id || snap.id),
      filename: String(r.filename || ''),
      mimeType: String(r.mimeType || ''),
      sizeBytes: Number(r.sizeBytes || 0),
      fileUrl: String(r.fileUrl || ''),
      storageKey: r.storageKey ? String(r.storageKey) : undefined,
      bucketType: r.bucketType ? (String(r.bucketType) as 'public' | 'private' | 'local') : undefined,
      extractedCount: Number(r.extractedCount || 0),
      flaggedCount: Number(r.flaggedCount || 0),
      pageCount: Number(r.pageCount || 0),
      importedCount: Number(r.importedCount || 0),
      duplicateCount: Number(r.duplicateCount || 0),
      failedCount: Number(r.failedCount || 0),
      verificationSummary: String(r.verificationSummary || ''),
      status: String(r.status || 'previewed') as CatalogueDocumentRecord['status'],
      uploadedBy: String(r.uploadedBy || ''),
      createdAt: String(r.createdAt || ''),
    };
  }

  async updateCatalogueDocumentMeta(
    id: string,
    updates: {
      extractedCount?: number;
      flaggedCount?: number;
      importedCount?: number;
      duplicateCount?: number;
      failedCount?: number;
      status?: CatalogueDocumentRecord['status'];
      verificationSummary?: string;
    }
  ): Promise<void> {
    await this.fs
      .collection('catalogue_documents')
      .doc(id)
      .update(stripUndefined({ ...updates }));
  }

  async listCatalogueDocuments(): Promise<CatalogueDocWithStorageKey[]> {
    const snap = await this.fs
      .collection('catalogue_documents')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        filename: String(r.filename || ''),
        mimeType: String(r.mimeType || ''),
        sizeBytes: Number(r.sizeBytes || 0),
        fileUrl: String(r.fileUrl || ''),
        storageKey: r.storageKey ? String(r.storageKey) : undefined,
        bucketType: r.bucketType ? (String(r.bucketType) as 'public' | 'private' | 'local') : undefined,
        extractedCount: Number(r.extractedCount || 0),
        flaggedCount: Number(r.flaggedCount || 0),
        pageCount: Number(r.pageCount || 0),
        importedCount: Number(r.importedCount || 0),
        duplicateCount: Number(r.duplicateCount || 0),
        failedCount: Number(r.failedCount || 0),
        verificationSummary: String(r.verificationSummary || ''),
        status: String(r.status || 'previewed') as CatalogueDocumentRecord['status'],
        uploadedBy: String(r.uploadedBy || ''),
        createdAt: String(r.createdAt || ''),
      };
    });
  }

  async insertUploadedAsset(asset: UploadedAssetWithStorageKey): Promise<void> {
    await this.fs.collection('uploaded_assets').doc(asset.id).set(stripUndefined({ ...asset }));
  }

  async getUploadedAssetById(id: string): Promise<UploadedAssetWithStorageKey | null> {
    const snap = await this.fs.collection('uploaded_assets').doc(id).get();
    if (!snap.exists) return null;
    const r = snap.data() || {};
    return {
      id: String(r.id || snap.id),
      filename: String(r.filename || ''),
      mimeType: String(r.mimeType || ''),
      sizeBytes: Number(r.sizeBytes || 0),
      fileUrl: String(r.fileUrl || ''),
      storageKey: r.storageKey ? String(r.storageKey) : undefined,
      bucketType: r.bucketType ? (String(r.bucketType) as 'public' | 'private' | 'local') : undefined,
      kind: String(r.kind || 'product_image') as UploadedMediaAsset['kind'],
      verified: Boolean(r.verified),
      verificationNote: String(r.verificationNote || ''),
      uploadedBy: String(r.uploadedBy || ''),
      createdAt: String(r.createdAt || ''),
    };
  }

  async listUploadedAssets(kind?: UploadedMediaAsset['kind']): Promise<UploadedAssetWithStorageKey[]> {
    const snap = await this.fs.collection('uploaded_assets').get();
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          filename: String(r.filename || ''),
          mimeType: String(r.mimeType || ''),
          sizeBytes: Number(r.sizeBytes || 0),
          fileUrl: String(r.fileUrl || ''),
          storageKey: r.storageKey ? String(r.storageKey) : undefined,
          bucketType: r.bucketType ? (String(r.bucketType) as 'public' | 'private' | 'local') : undefined,
          kind: String(r.kind || 'product_image') as UploadedMediaAsset['kind'],
          verified: Boolean(r.verified),
          verificationNote: String(r.verificationNote || ''),
          uploadedBy: String(r.uploadedBy || ''),
          createdAt: String(r.createdAt || ''),
        };
      })
      .filter((a) => (!kind ? true : a.kind === kind))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 300);
  }

  async deleteUploadedAsset(id: string): Promise<void> {
    await this.fs.collection('uploaded_assets').doc(id).delete();
  }

  // ---- Admin Accounts, Sessions & Audit Logs ----
  async getClaimedAdminAccount(): Promise<AdminAccountRecord | undefined> {
    const snap = await this.fs.collection('admin_accounts').get();
    if (snap.empty) return undefined;
    const accounts = snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          username: String(r.username || ''),
          email: String(r.email || ''),
          passwordHash: String(r.passwordHash || ''),
          role: String(r.role || 'owner_admin'),
          createdAt: String(r.createdAt || ''),
          updatedAt: String(r.updatedAt || ''),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return accounts[0];
  }

  async saveAdminAccountAtomic(
    account: AdminAccountRecord,
    rotateSessions: boolean
  ): Promise<void> {
    const accRef = this.fs.collection('admin_accounts').doc(account.id);
    const existingAccounts = await this.fs.collection('admin_accounts').get();
    const existingSessions = rotateSessions
      ? await this.fs.collection('admin_sessions').get()
      : null;

    const batch = this.fs.batch();
    for (const d of existingAccounts.docs) {
      if (d.id !== account.id) batch.delete(d.ref);
    }
    if (existingSessions) {
      for (const s of existingSessions.docs) batch.delete(s.ref);
    }
    batch.set(accRef, stripUndefined({ ...account }));
    await batch.commit();
  }

  async insertAdminSession(session: AdminSessionRecord): Promise<void> {
    await this.fs.collection('admin_sessions').doc(session.tokenHash).set({ ...session });
  }

  async getAdminSession(tokenHash: string): Promise<AdminSessionRecord | null> {
    const snap = await this.fs.collection('admin_sessions').doc(tokenHash).get();
    if (!snap.exists) return null;
    const r = snap.data() || {};
    return {
      tokenHash: String(r.tokenHash || snap.id),
      email: String(r.email || ''),
      role: String(r.role || 'owner_admin'),
      expiresAt: String(r.expiresAt || ''),
      createdAt: String(r.createdAt || ''),
    };
  }

  async deleteAdminSession(tokenHash: string): Promise<void> {
    await this.fs.collection('admin_sessions').doc(tokenHash).delete();
  }

  async clearAllAdminSessions(): Promise<void> {
    const snap = await this.fs.collection('admin_sessions').get();
    if (snap.empty) return;
    const batch = this.fs.batch();
    for (const d of snap.docs) batch.delete(d.ref);
    await batch.commit();
  }

  async insertAuditLog(entry: AuditLogEntry): Promise<void> {
    await this.fs.collection('audit_logs').doc(entry.id).set(stripUndefined({ ...entry }));
  }

  async listAuditLogs(): Promise<AuditLogEntry[]> {
    const snap = await this.fs.collection('audit_logs').orderBy('createdAt', 'desc').limit(250).get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        actorEmail: String(r.actorEmail || ''),
        action: String(r.action || ''),
        targetType: String(r.targetType || ''),
        targetId: String(r.targetId || ''),
        details: String(r.details || ''),
        ipAddress: String(r.ipAddress || ''),
        createdAt: String(r.createdAt || ''),
      };
    });
  }

  // ---- Google Drive Auth (Encrypted Only), OAuth State, Backup Lock & Backup Logs ----
  async getGoogleDriveAuthRecord(): Promise<EncryptedGoogleDriveAuthRecord | null> {
    const snap = await this.fs.collection('settings').doc('google_drive_auth').get();
    if (!snap.exists) return null;
    const r = snap.data() || {};
    if (!r.encryptedRefreshToken || !r.iv || !r.authTag) return null;
    return {
      ownerEmail: String(r.ownerEmail || ''),
      encryptedRefreshToken: String(r.encryptedRefreshToken),
      iv: String(r.iv),
      authTag: String(r.authTag),
      keyVersion: String(r.keyVersion || 'v1'),
      rootFolderId: r.rootFolderId ? String(r.rootFolderId) : undefined,
      rootFolderUrl: r.rootFolderUrl ? String(r.rootFolderUrl) : undefined,
      authorizedAt: String(r.authorizedAt || ''),
      connectedByAdmin: String(r.connectedByAdmin || ''),
      updatedAt: String(r.updatedAt || ''),
    };
  }

  async saveGoogleDriveAuthRecord(record: EncryptedGoogleDriveAuthRecord): Promise<void> {
    await this.fs.collection('settings').doc('google_drive_auth').set(stripUndefined({ ...record }));
  }

  async deleteGoogleDriveAuthRecord(): Promise<void> {
    await this.fs.collection('settings').doc('google_drive_auth').delete();
  }

  async saveBackupOAuthState(record: BackupOAuthStateRecord): Promise<void> {
    await this.fs.collection('backup_oauth_states').doc(record.nonce).set({ ...record });
  }

  async consumeBackupOAuthState(nonce: string): Promise<BackupOAuthStateRecord | null> {
    const ref = this.fs.collection('backup_oauth_states').doc(nonce);
    return this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const r = snap.data() || {};
      tx.delete(ref);
      return {
        nonce: String(r.nonce || snap.id),
        adminEmail: String(r.adminEmail || ''),
        sig: String(r.sig || ''),
        expiresAt: String(r.expiresAt || ''),
        createdAt: String(r.createdAt || ''),
      };
    });
  }

  async acquireBackupLock(holder: string, ttlMs = 15 * 60 * 1000): Promise<boolean> {
    const lockRef = this.fs.collection('settings').doc('backup_lock');
    return this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(lockRef);
      const now = Date.now();
      if (snap.exists) {
        const d = snap.data() || {};
        const expMs = new Date(String(d.expiresAt || 0)).getTime();
        if (d.locked === true && Number.isFinite(expMs) && expMs > now) {
          return false;
        }
      }
      tx.set(lockRef, {
        locked: true,
        holder,
        acquiredAt: new Date(now).toISOString(),
        expiresAt: new Date(now + ttlMs).toISOString(),
      });
      return true;
    });
  }

  async releaseBackupLock(holder: string): Promise<void> {
    const lockRef = this.fs.collection('settings').doc('backup_lock');
    await this.fs.runTransaction(async (tx) => {
      const snap = await tx.get(lockRef);
      if (!snap.exists) return;
      if (String(snap.data()?.holder || '') === holder) {
        tx.set(lockRef, {
          locked: false,
          holder: '',
          acquiredAt: '',
          expiresAt: '',
        });
      }
    });
  }

  async getBackupLockStatus(): Promise<BackupLockRecord | null> {
    const snap = await this.fs.collection('settings').doc('backup_lock').get();
    if (!snap.exists) return null;
    const d = snap.data() || {};
    const expMs = new Date(String(d.expiresAt || 0)).getTime();
    const active = Boolean(d.locked) && Number.isFinite(expMs) && expMs > Date.now();
    return {
      locked: active,
      holder: active ? String(d.holder || '') : '',
      acquiredAt: String(d.acquiredAt || ''),
      expiresAt: String(d.expiresAt || ''),
    };
  }

  async saveBackupLog(entry: BackupLogEntry): Promise<void> {
    await this.fs.collection('backup_logs').doc(entry.id).set(stripUndefined({ ...entry }));
  }

  async listBackupLogs(limit = 30): Promise<BackupLogEntry[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const snap = await this.fs
      .collection('backup_logs')
      .orderBy('startedAt', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        trigger: (r.trigger === 'scheduled' ? 'scheduled' : 'manual') as 'manual' | 'scheduled',
        triggeredBy: String(r.triggeredBy || ''),
        status: String(r.status || 'failed') as BackupLogEntry['status'],
        startedAt: String(r.startedAt || ''),
        completedAt: r.completedAt ? String(r.completedAt) : undefined,
        durationMs: r.durationMs !== undefined ? Number(r.durationMs) : undefined,
        ownerEmail: r.ownerEmail ? String(r.ownerEmail) : undefined,
        driveRootFolderId: r.driveRootFolderId ? String(r.driveRootFolderId) : undefined,
        driveRootFolderUrl: r.driveRootFolderUrl ? String(r.driveRootFolderUrl) : undefined,
        firestoreExportFilename: r.firestoreExportFilename
          ? String(r.firestoreExportFilename)
          : undefined,
        firestoreExportFileId: r.firestoreExportFileId
          ? String(r.firestoreExportFileId)
          : undefined,
        firestoreExportSha256: r.firestoreExportSha256
          ? String(r.firestoreExportSha256)
          : undefined,
        firestoreExportBytes:
          r.firestoreExportBytes !== undefined ? Number(r.firestoreExportBytes) : undefined,
        firestoreCollectionCounts:
          r.firestoreCollectionCounts && typeof r.firestoreCollectionCounts === 'object'
            ? (r.firestoreCollectionCounts as Record<string, number>)
            : undefined,
        invoicesArchivedCount: Number(r.invoicesArchivedCount || 0),
        invoicesSkippedCount: Number(r.invoicesSkippedCount || 0),
        cataloguesArchivedCount: Number(r.cataloguesArchivedCount || 0),
        r2PublicFilesArchivedCount: Number(r.r2PublicFilesArchivedCount || 0),
        r2PrivateFilesArchivedCount: Number(r.r2PrivateFilesArchivedCount || 0),
        r2SkippedUnchangedCount: Number(r.r2SkippedUnchangedCount || 0),
        businessDocsArchivedCount: Number(r.businessDocsArchivedCount || 0),
        totalUploadedBytes: Number(r.totalUploadedBytes || 0),
        errors: Array.isArray(r.errors) ? r.errors.map(String) : [],
      };
    });
  }

  // ---- Export & Restore (NEVER includes ephemeral sessions or encrypted OAuth tokens) ----
  async exportAllBusinessData(projectId: string, databaseId: string): Promise<FullBackupSnapshot> {
    const [
      products,
      categories,
      banners,
      reviews,
      enquiries,
      users,
      orders,
      invSnap,
      movements,
      batchesSnap,
      proposalsSnap,
      offlineSales,
      unanswered,
      catalogueDocs,
      uploadedAssets,
      adminAccountsSnap,
      auditLogs,
      storeSettings,
      websiteContent,
      aiSettings,
      orderTasks,
      purchaseOrders,
    ] = await Promise.all([
      this.listProducts(),
      this.listCategories(),
      this.listBanners(),
      this.listReviews(),
      this.listEnquiries(),
      this.listCustomers(),
      this.listOrders(),
      this.fs.collection('inventory').get(),
      this.listStockMovements(500),
      this.fs.collection('inventory_import_batches').get(),
      this.fs.collection('ai_stock_proposals').get(),
      this.listOfflineSales(500),
      this.listUnansweredQuestions(),
      this.listCatalogueDocuments(),
      this.listUploadedAssets(),
      this.fs.collection('admin_accounts').get(),
      this.listAuditLogs(),
      this.getStoreSettingsRow(),
      this.getWebsiteContentRow(),
      this.getAiSettingsRow(),
      this.listOrderTasks(),
      this.listPurchaseOrders(),
    ]);

    const invoiceAuditLogs: InvoiceAuditEntry[] = [];
    for (const o of orders) {
      if (Array.isArray(o.invoiceAuditHistory)) {
        invoiceAuditLogs.push(...o.invoiceAuditHistory);
      }
    }

    const inventory = invSnap.docs.map((d) => {
      const r = d.data();
      return {
        productId: String(r.productId || d.id),
        sku: String(r.sku || ''),
        totalQuantity: Number(r.totalQuantity || 0),
        reservedQuantity: Number(r.reservedQuantity || 0),
        availableQuantity: Number(r.availableQuantity || 0),
        minThreshold: Number(r.minThreshold ?? 5),
        status: String(r.status || 'out_of_stock'),
        lastUpdatedBy: String(r.lastUpdatedBy || 'system'),
        updatedAt: String(r.updatedAt || ''),
      };
    });

    const batches = batchesSnap.docs.map((d) => {
      const r = d.data();
      return {
        id: String(r.id || d.id),
        fileHash: String(r.fileHash || d.id),
        filename: String(r.filename || ''),
        rowCount: Number(r.rowCount || 0),
        updatedCount: Number(r.updatedCount || 0),
        importedBy: String(r.importedBy || ''),
        createdAt: String(r.createdAt || ''),
      };
    });

    const proposals = proposalsSnap.docs.map((d) => d.data() as unknown as AiStockProposal);
    const adminAccounts = adminAccountsSnap.docs.map((d) => d.data() as unknown as AdminAccountRecord);

    const counts: Record<string, number> = {
      products: products.length,
      categories: categories.length,
      banners: banners.length,
      reviews: reviews.length,
      enquiries: enquiries.length,
      users: users.length,
      orders: orders.length,
      invoice_audit_logs: invoiceAuditLogs.length,
      inventory: inventory.length,
      stock_movements: movements.length,
      inventory_import_batches: batches.length,
      ai_stock_proposals: proposals.length,
      offline_sales: offlineSales.length,
      ai_unanswered_questions: unanswered.length,
      catalogue_documents: catalogueDocs.length,
      uploaded_assets: uploadedAssets.length,
      admin_accounts: adminAccounts.length,
      audit_logs: auditLogs.length,
      order_tasks: orderTasks.length,
      purchase_orders: purchaseOrders.length,
      settings: 3,
    };

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      projectId,
      databaseId,
      counts,
      collections: {
        products,
        categories,
        banners,
        reviews,
        enquiries,
        users,
        orders: orders.map((o) => {
          const copy = { ...o };
          delete copy.invoiceAuditHistory;
          return copy;
        }),
        invoice_audit_logs: invoiceAuditLogs,
        inventory,
        stock_movements: movements,
        inventory_import_batches: batches,
        ai_stock_proposals: proposals,
        offline_sales: offlineSales,
        ai_unanswered_questions: unanswered,
        catalogue_documents: catalogueDocs,
        uploaded_assets: uploadedAssets,
        admin_accounts: adminAccounts,
        audit_logs: auditLogs,
        order_tasks: orderTasks,
        purchase_orders: purchaseOrders,
        settings: {
          store: storeSettings,
          website: websiteContent,
          ai: aiSettings,
        },
      },
    };
  }

  async restoreBusinessSnapshot(
    snapshot: FullBackupSnapshot,
    opts?: { includeAdminAccounts?: boolean }
  ): Promise<{ restoredCounts: Record<string, number> }> {
    const ops: Array<{ ref: DocRefLike; data: Record<string, unknown> }> = [];
    const c = snapshot.collections;

    for (const p of c.products || []) {
      ops.push({ ref: this.fs.collection('products').doc(p.id), data: stripUndefined({ ...p }) });
      if (p.sku?.trim()) {
        ops.push({
          ref: this.fs.collection('sku_index').doc(p.sku.trim().toLowerCase()),
          data: { productId: p.id, sku: p.sku.trim(), updatedAt: p.updatedAt },
        });
      }
      if (p.barcode?.trim()) {
        const cleanBc = normalizeBarcodeString(p.barcode);
        if (cleanBc) {
          ops.push({
            ref: this.fs.collection('barcode_index').doc(cleanBc.toLowerCase()),
            data: { productId: p.id, barcode: cleanBc, updatedAt: p.updatedAt },
          });
        }
      }
    }

    for (const cat of c.categories || []) {
      ops.push({ ref: this.fs.collection('categories').doc(cat.id), data: stripUndefined({ ...cat }) });
    }
    for (const b of c.banners || []) {
      ops.push({ ref: this.fs.collection('banners').doc(b.id), data: stripUndefined({ ...b }) });
    }
    for (const rev of c.reviews || []) {
      ops.push({ ref: this.fs.collection('reviews').doc(rev.id), data: stripUndefined({ ...rev }) });
    }
    for (const enq of c.enquiries || []) {
      ops.push({ ref: this.fs.collection('enquiries').doc(enq.id), data: stripUndefined({ ...enq }) });
    }
    for (const u of c.users || []) {
      ops.push({ ref: this.fs.collection('users').doc(u.uid), data: stripUndefined({ ...u }) });
    }
    for (const ord of c.orders || []) {
      const invNum = (ord.invoiceNumber || ord.orderNumber || '').trim();
      ops.push({
        ref: this.fs.collection('orders').doc(ord.id),
        data: stripUndefined({ ...ord, invoiceNumber: invNum }),
      });
      if (invNum) {
        ops.push({
          ref: this.fs.collection('invoice_number_index').doc(invNum.toLowerCase()),
          data: { orderId: ord.id, invoiceNumber: invNum, updatedAt: ord.updatedAt },
        });
      }
    }
    for (const log of c.invoice_audit_logs || []) {
      ops.push({
        ref: this.fs
          .collection('orders')
          .doc(log.orderId)
          .collection('invoice_audit_logs')
          .doc(log.id),
        data: stripUndefined({ ...log }),
      });
    }
    for (const inv of c.inventory || []) {
      ops.push({ ref: this.fs.collection('inventory').doc(inv.productId), data: stripUndefined({ ...inv }) });
    }
    for (const mov of c.stock_movements || []) {
      ops.push({ ref: this.fs.collection('stock_movements').doc(mov.id), data: stripUndefined({ ...mov }) });
    }
    for (const bat of c.inventory_import_batches || []) {
      ops.push({
        ref: this.fs.collection('inventory_import_batches').doc(bat.fileHash),
        data: stripUndefined({ ...bat }),
      });
    }
    for (const prop of c.ai_stock_proposals || []) {
      ops.push({
        ref: this.fs.collection('ai_stock_proposals').doc(prop.id),
        data: stripUndefined({ ...prop }),
      });
    }
    for (const off of c.offline_sales || []) {
      ops.push({ ref: this.fs.collection('offline_sales').doc(off.id), data: stripUndefined({ ...off }) });
      if (off.invoiceNumber?.trim()) {
        ops.push({
          ref: this.fs.collection('invoice_number_index').doc(off.invoiceNumber.trim().toLowerCase()),
          data: {
            offlineSaleId: off.id,
            invoiceNumber: off.invoiceNumber.trim(),
            updatedAt: off.invoiceGeneratedAt || off.createdAt,
          },
        });
      }
    }
    for (const q of c.ai_unanswered_questions || []) {
      ops.push({
        ref: this.fs.collection('ai_unanswered_questions').doc(q.id),
        data: stripUndefined({ ...q }),
      });
    }
    for (const cd of c.catalogue_documents || []) {
      ops.push({
        ref: this.fs.collection('catalogue_documents').doc(cd.id),
        data: stripUndefined({ ...cd }),
      });
    }
    for (const ua of c.uploaded_assets || []) {
      ops.push({ ref: this.fs.collection('uploaded_assets').doc(ua.id), data: stripUndefined({ ...ua }) });
    }
    for (const aud of c.audit_logs || []) {
      ops.push({ ref: this.fs.collection('audit_logs').doc(aud.id), data: stripUndefined({ ...aud }) });
    }
    for (const task of c.order_tasks || []) {
      ops.push({ ref: this.fs.collection('order_tasks').doc(task.id), data: stripUndefined({ ...task }) });
    }
    for (const po of c.purchase_orders || []) {
      ops.push({ ref: this.fs.collection('purchase_orders').doc(po.id), data: stripUndefined({ ...po }) });
    }
    if (opts?.includeAdminAccounts) {
      for (const acc of c.admin_accounts || []) {
        ops.push({
          ref: this.fs.collection('admin_accounts').doc(acc.id),
          data: stripUndefined({ ...acc }),
        });
      }
    }

    if (c.settings?.store) {
      ops.push({ ref: this.fs.collection('settings').doc('store'), data: stripUndefined({ ...c.settings.store }) });
    }
    if (c.settings?.website) {
      ops.push({ ref: this.fs.collection('settings').doc('website'), data: stripUndefined({ ...c.settings.website }) });
    }
    if (c.settings?.ai) {
      ops.push({ ref: this.fs.collection('settings').doc('ai'), data: stripUndefined({ ...c.settings.ai }) });
    }

    // Commit in batches of <= 400 (well under Firestore 500 batch limit)
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = this.fs.batch();
      for (const item of chunk) {
        batch.set(item.ref, item.data);
      }
      await batch.commit();
    }

    this.invalidateCache();

    return {
      restoredCounts: {
        products: (c.products || []).length,
        categories: (c.categories || []).length,
        banners: (c.banners || []).length,
        reviews: (c.reviews || []).length,
        enquiries: (c.enquiries || []).length,
        users: (c.users || []).length,
        orders: (c.orders || []).length,
        inventory: (c.inventory || []).length,
        stock_movements: (c.stock_movements || []).length,
        offline_sales: (c.offline_sales || []).length,
        catalogue_documents: (c.catalogue_documents || []).length,
        uploaded_assets: (c.uploaded_assets || []).length,
        order_tasks: (c.order_tasks || []).length,
        purchase_orders: (c.purchase_orders || []).length,
      },
    };
  }

  // ---- Cloudflare R2 Cleanup Tasks ----
  async saveR2CleanupTask(task: R2CleanupTask): Promise<void> {
    await this.fs.collection('r2_cleanup_tasks').doc(task.id).set(stripUndefined({ ...task }));
  }

  async getR2CleanupTaskById(id: string): Promise<R2CleanupTask | null> {
    const snap = await this.fs.collection('r2_cleanup_tasks').doc(id).get();
    if (!snap.exists) return null;
    const d = snap.data() || {};
    return { ...(d as unknown as R2CleanupTask), id: String(d.id || snap.id) };
  }

  async getPendingR2CleanupTaskByProductId(productId: string): Promise<R2CleanupTask | null> {
    const snap = await this.fs
      .collection('r2_cleanup_tasks')
      .where('productId', '==', productId)
      .get();
    const pending = snap.docs
      .map((d) => ({ ...(d.data() as unknown as R2CleanupTask), id: String(d.data().id || d.id) }))
      .filter((t) => t.status === 'pending_retry')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return pending[0] || null;
  }

  async listR2CleanupTasks(status?: R2CleanupTask['status']): Promise<R2CleanupTask[]> {
    const snap = await this.fs.collection('r2_cleanup_tasks').get();
    return snap.docs
      .map((d) => ({ ...(d.data() as unknown as R2CleanupTask), id: String(d.data().id || d.id) }))
      .filter((t) => (!status ? true : t.status === status))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 200);
  }

  // ---- Order & Delivery Task Management ----
  async listOrderTasks(): Promise<OrderDeliveryTask[]> {
    const snap = await this.fs.collection('order_tasks').get();
    return snap.docs
      .map((d) => ({ ...(d.data() as unknown as OrderDeliveryTask), id: String(d.data().id || d.id) }))
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  }

  async getOrderTaskById(id: string): Promise<OrderDeliveryTask | null> {
    const snap = await this.fs.collection('order_tasks').doc(id).get();
    if (!snap.exists) return null;
    const d = snap.data() || {};
    return { ...(d as unknown as OrderDeliveryTask), id: String(d.id || snap.id) };
  }

  async getOrderTaskByLinkedOrderId(orderId: string): Promise<OrderDeliveryTask | null> {
    const snap = await this.fs
      .collection('order_tasks')
      .where('linkedOrderId', '==', orderId)
      .limit(1)
      .get();
    if (snap.empty) return null;
    const d = snap.docs[0].data() || {};
    return { ...(d as unknown as OrderDeliveryTask), id: String(d.id || snap.docs[0].id) };
  }

  async saveOrderTask(task: OrderDeliveryTask): Promise<void> {
    await this.fs.collection('order_tasks').doc(task.id).set(stripUndefined({ ...task }));
  }

  async deleteOrderTask(id: string): Promise<void> {
    await this.fs.collection('order_tasks').doc(id).delete();
  }

  // ---- Purchase Order (PO) Management ----
  async listPurchaseOrders(): Promise<PurchaseOrder[]> {
    const snap = await this.fs.collection('purchase_orders').get();
    return snap.docs
      .map((d) => ({ ...(d.data() as unknown as PurchaseOrder), id: String(d.data().id || d.id) }))
      .sort((a, b) => String(b.poDate || b.createdAt || '').localeCompare(String(a.poDate || a.createdAt || '')));
  }

  async getPurchaseOrderById(id: string): Promise<PurchaseOrder | null> {
    const snap = await this.fs.collection('purchase_orders').doc(id).get();
    if (!snap.exists) return null;
    const d = snap.data() || {};
    return { ...(d as unknown as PurchaseOrder), id: String(d.id || snap.id) };
  }

  async savePurchaseOrder(po: PurchaseOrder): Promise<void> {
    await this.fs.collection('purchase_orders').doc(po.id).set(stripUndefined({ ...po }));
  }

  async deletePurchaseOrder(id: string): Promise<void> {
    await this.fs.collection('purchase_orders').doc(id).delete();
  }
}
