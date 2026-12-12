export type AvailabilityStatus = 'in_stock' | 'low_stock' | 'out_of_stock' | 'unconfirmed';
export type SafetyClassification = 'standard' | 'hazardous' | 'restricted';
export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Processing'
  | 'Shipped'
  | 'Delivered'
  | 'Cancelled';
export type PaymentMethod =
  | 'upi_qr'
  | 'cod'
  | 'quote_request';
export type PaymentStatus =
  | 'payment_verification_pending'
  | 'paid_verified'
  | 'payment_rejected'
  | 'pending_cod'
  | 'quote_requested';

export interface Product {
  id: string;
  name: string;
  slug: string;
  sku: string;
  barcode?: string;
  hsnCode?: string;
  brand: string;
  manufacturer?: string;
  categoryId: string;
  categoryName: string;
  description: string;
  priceInr: number;
  mrpInr?: number;
  gstRate?: number;
  deliveryChargeInr?: number;
  freeDelivery?: boolean;
  packagingSize?: string;
  specifications?: Record<string, string>;
  stockQuantity: number;
  availability: AvailabilityStatus;
  safetyClass: SafetyClassification;
  restrictionNotice?: string;
  requiresDocumentation: boolean;
  isSampleData: boolean;
  isFeatured?: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
  isOffer?: boolean;
  images?: string[];
  keywords?: string[];
  chemicalFormula?: string;
  casNumber?: string;
  needsDetailsCompletion?: boolean;
  bulkImportedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string;
  displayOrder: number;
  isActive: boolean;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  institutionName?: string;
  gstNumber?: string;
  isDisabled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SavedAddress {
  id: string;
  userId: string;
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  pinCode: string;
  isDefault: boolean;
  createdAt: string;
}

export interface CartItem {
  productId: string;
  quantity: number;
  updatedAt: string;
}

export interface OrderItem {
  productId: string;
  sku: string;
  hsnCode?: string;
  name: string;
  brand: string;
  packagingSize: string;
  safetyClass: SafetyClassification;
  requiresDocumentation: boolean;
  unitPriceInr: number;
  mrpInr?: number;
  quantity: number;
  discountPercent?: number;
  discountAmountInr?: number;
  taxableAmountInr?: number;
  lineTotalInr: number;
  gstRate?: number;
  gstAmountInr?: number;
  cgstRate?: number;
  cgstAmountInr?: number;
  sgstRate?: number;
  sgstAmountInr?: number;
  igstRate?: number;
  igstAmountInr?: number;
  deliveryChargeInr?: number;
  freeDelivery?: boolean;
}

export interface OrderGstBreakdownItem {
  hsnCode?: string;
  gstRate: number;
  taxableAmountInr: number;
  gstAmountInr: number;
  cgstRate?: number;
  cgstAmountInr?: number;
  sgstRate?: number;
  sgstAmountInr?: number;
  igstRate?: number;
  igstAmountInr?: number;
}

export interface ShippingAddressSnapshot {
  recipientName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  pinCode: string;
}

export interface InvoiceAuditEntry {
  id: string;
  orderId: string;
  invoiceNumber: string;
  editedBy: string;
  summary: string;
  previousData: Record<string, unknown>;
  newData: Record<string, unknown>;
  createdAt: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  poNumber?: string;
  poDate?: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  billingName?: string;
  billingAddress?: ShippingAddressSnapshot;
  shippingAddress: ShippingAddressSnapshot;
  customerGstin?: string;
  customerState?: string;
  placeOfSupply?: string;
  taxMode?: 'auto' | 'intra_state' | 'inter_state';
  items: OrderItem[];
  subtotalInr: number;
  gstInr: number;
  gstBreakdown?: OrderGstBreakdownItem[];
  deliveryChargeInr: number;
  roundOffInr?: number;
  totalInr: number;
  receivedAmountInr?: number;
  youSavedInr?: number;
  invoiceTerms?: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentReferenceId?: string;
  paymentProofUrl?: string;
  paymentProofUploadedAt?: string;
  paymentVerificationNote?: string;
  status: OrderStatus;
  trackingNumber?: string;
  carrierName?: string;
  trackingUrl?: string;
  complianceDocumentRef?: string;
  notes?: string;
  invoiceAuditHistory?: InvoiceAuditEntry[];
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
  restoredAt?: string;
  restoredBy?: string;
  isOfflineInvoice?: boolean;
  offlinePaymentMode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Review {
  id: string;
  productId?: string;
  userId: string;
  authorName: string;
  organization?: string;
  rating: number;
  comment: string;
  isSampleData: boolean;
  createdAt: string;
}

export interface Banner {
  id: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  targetCategory?: string;
  isActive: boolean;
  updatedAt: string;
}

export interface StoreSettings {
  businessName: string;
  contactPerson?: string;
  address: string;
  city?: string;
  state?: string;
  pinCode?: string;
  phone: string;
  secondaryPhone?: string;
  email: string;
  gstin?: string;
  openingHours: string;
  gstPercent: number;
  freeDeliveryThresholdInr: number;
  standardDeliveryFeeInr: number;
  codEnabled: boolean;
  quoteRequestEnabled: boolean;
  upiPaymentEnabled?: boolean;
  upiQrUrl?: string;
  upiId?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  invoiceTerms?: string;
  invoiceQrUrl?: string;
  invoiceStampUrl?: string;
  invoiceSignatureUrl?: string;
  isPlaceholderContact?: boolean;
  updatedAt: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export type ThemeMode = 'light' | 'dark' | 'system';

export interface WebsiteContent {
  logoUrl: string;
  defaultTheme?: ThemeMode;
  aboutHeading: string;
  aboutStory: string;
  aboutHighlights: string;
  faqs: FaqItem[];
  shippingPolicy: string;
  returnsPolicy: string;
  privacyPolicy: string;
  termsPolicy: string;
  updatedAt: string;
}

export interface AiSettings {
  enabled: boolean;
  customInstructions: string;
  strictVerifiedOnly: boolean;
  updatedAt: string;
}

export interface UnansweredQuestion {
  id: string;
  question: string;
  userEmail?: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

export interface CustomerEnquiry {
  id: string;
  name: string;
  email: string;
  phone?: string;
  subject: string;
  message: string;
  status: 'new' | 'in_progress' | 'resolved';
  adminNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogueDocumentRecord {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  fileUrl: string;
  extractedCount: number;
  flaggedCount: number;
  pageCount?: number;
  importedCount?: number;
  duplicateCount?: number;
  failedCount?: number;
  verificationSummary?: string;
  status: 'uploaded' | 'previewed' | 'partial' | 'published';
  uploadedBy: string;
  createdAt: string;
}

export interface UploadedMediaAsset {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  fileUrl: string;
  kind: 'product_image' | 'brand_logo' | 'upi_qr' | 'invoice_stamp' | 'invoice_signature';
  verified: boolean;
  verificationNote: string;
  uploadedBy: string;
  createdAt: string;
}

export interface FileUploadVerification {
  id: string;
  originalName: string;
  kind: 'pdf' | 'spreadsheet' | 'image';
  mimeType: string;
  sizeBytes: number;
  fileUrl: string;
  readable: boolean;
  verificationSummary: string;
  pageCount?: number;
  sheetNames?: string[];
  estimatedRows?: number;
  autoMatchedSkus?: string[];
  error?: string;
}

export interface ImportPreviewRow {
  rowId: string;
  name: string;
  sku: string;
  brand: string;
  manufacturer?: string;
  categoryName: string;
  categoryId: string;
  priceInr: number | null;
  gstRate?: number;
  deliveryChargeInr?: number;
  freeDelivery?: boolean;
  packagingSize: string;
  description: string;
  specifications: Record<string, string>;
  stockQuantity: number | null;
  stockUnconfirmed?: boolean;
  safetyClass: SafetyClassification;
  images?: string[];
  sourceFile?: string;
  sourcePage?: string;
  flags: string[];
  status: 'verified' | 'flagged';
  selected: boolean;
}

export interface AuditLogEntry {
  id: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  ipAddress: string;
  createdAt: string;
}

export interface InventoryItem {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  brand: string;
  categoryName: string;
  packagingSize?: string;
  priceInr: number;
  totalQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  minThreshold: number;
  status: AvailabilityStatus;
  lastUpdatedBy: string;
  updatedAt: string;
}

export type StockMovementType =
  | 'stock_in'
  | 'stock_out'
  | 'adjustment'
  | 'threshold_update'
  | 'order_deduction'
  | 'order_restore'
  | 'offline_sale'
  | 'offline_return'
  | 'offline_correction'
  | 'import_initial'
  | 'import_batch'
  | 'ai_confirmed';

export type StockMovementSource =
  | 'manual'
  | 'offline_sale'
  | 'ai_stock_manager'
  | 'csv_excel_import'
  | 'catalogue_import'
  | 'customer_order'
  | 'system';

export interface StockMovement {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  movementType: StockMovementType;
  quantityDelta: number;
  previousTotal: number;
  newTotal: number;
  previousAvailable: number;
  newAvailable: number;
  reason: string;
  referenceId?: string;
  source: StockMovementSource;
  performedBy: string;
  createdAt: string;
}

export interface InventorySummary {
  totalSkus: number;
  totalUnits: number;
  totalAvailableUnits: number;
  totalReservedUnits: number;
  inStockCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  unconfirmedCount: number;
}

export interface StockImportPreviewRow {
  rowId: string;
  rowNumber: number;
  sku: string;
  productId: string;
  productName: string;
  operation: 'stock_in' | 'stock_out' | 'set_quantity';
  quantity: number;
  minThreshold?: number | null;
  reason: string;
  currentTotal: number;
  currentAvailable: number;
  proposedTotal: number;
  proposedAvailable: number;
  valid: boolean;
  error?: string;
  selected: boolean;
}

export interface AiStockProposal {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  operation: 'stock_in' | 'stock_out' | 'set_quantity' | 'set_threshold';
  quantity: number;
  currentTotal: number;
  currentAvailable: number;
  proposedTotal: number;
  proposedAvailable: number;
  currentThreshold: number;
  proposedThreshold: number;
  reason: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'expired';
  proposedBy: string;
  createdAt: string;
  expiresAt: string;
  confirmedAt?: string;
  confirmedBy?: string;
}

export type OfflineSaleTransactionType = 'sale' | 'return' | 'correction';
export type OfflinePaymentMode = 'cash' | 'upi' | 'card' | 'adjustment';

export interface OfflineSaleLineSnapshot {
  productId: string;
  sku: string;
  hsnCode?: string;
  name: string;
  brand: string;
  packagingSize: string;
  quantity: number;
  unitPriceInr: number;
  discountPercent?: number;
  discountAmountInr?: number;
  taxableAmountInr: number;
  gstRate: number;
  gstAmountInr: number;
  lineTotalInr: number;
}

export interface OfflineSaleRecord {
  id: string;
  receiptNumber: string;
  transactionType: OfflineSaleTransactionType;
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  unitPriceInr: number;
  quantity: number;
  totalAmountInr: number;
  previousAvailable: number;
  newAvailable: number;
  stockDelta: number;
  reason: string;
  customerNote?: string;
  paymentMode: OfflinePaymentMode;
  relatedSaleId?: string;
  adminEmail: string;
  adminUsername?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  invoiceGeneratedAt?: string;
  invoiceGeneratedBy?: string;
  invoicePdfStorageKey?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  customerGstin?: string;
  customerAddress?: string;
  customerState?: string;
  discountPercent?: number;
  discountAmountInr?: number;
  subtotalInr?: number;
  gstRate?: number;
  gstApplied?: boolean;
  gstInr?: number;
  roundOffInr?: number;
  finalTotalInr?: number;
  itemsSnapshot?: OfflineSaleLineSnapshot[];
  createdAt: string;
}

export type AiAdminActionType =
  | 'add_product'
  | 'update_product'
  | 'delete_order'
  | 'restore_order'
  | 'update_order_status';

export interface AiAdminAction {
  id: string;
  actionType: AiAdminActionType;
  title: string;
  summary: string;
  targetId?: string;
  targetLabel?: string;
  payload: Record<string, unknown>;
  previewBefore?: Record<string, unknown>;
  previewAfter?: Record<string, unknown>;
  status: 'pending' | 'confirmed' | 'cancelled' | 'expired';
  proposedBy: string;
  createdAt: string;
  expiresAt: string;
  confirmedAt?: string;
  confirmedBy?: string;
  result?: Record<string, unknown>;
}

export interface AiInvoiceReference {
  kind: 'online_order' | 'offline_sale';
  targetId: string;
  invoiceNumber: string;
  referenceNumber: string;
  date: string;
  customerName: string;
  totalInr: number;
  taxInr: number;
  status: string;
  pdfUrl: string;
}

export type AppRoute =
  | 'home'
  | 'catalog'
  | 'product'
  | 'cart'
  | 'checkout'
  | 'account'
  | 'admin'
  | 'admin-login'
  | 'about'
  | 'contact'
  | 'faqs'
  | 'shipping'
  | 'returns'
  | 'privacy'
  | 'terms';

export interface StorageBucketStats {
  bucketName: string;
  configured: boolean;
  accessible: boolean;
  objectCount: number;
  totalBytes: number;
  error?: string;
}

export interface BackupLogEntry {
  id: string;
  trigger: 'manual' | 'scheduled';
  triggeredBy: string;
  status: 'running' | 'completed' | 'partial' | 'failed';
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  ownerEmail?: string;
  driveRootFolderId?: string;
  driveRootFolderUrl?: string;
  firestoreExportFilename?: string;
  firestoreExportFileId?: string;
  firestoreExportSha256?: string;
  firestoreExportBytes?: number;
  firestoreCollectionCounts?: Record<string, number>;
  invoicesArchivedCount: number;
  invoicesSkippedCount: number;
  cataloguesArchivedCount: number;
  r2PublicFilesArchivedCount: number;
  r2PrivateFilesArchivedCount: number;
  r2SkippedUnchangedCount: number;
  businessDocsArchivedCount: number;
  totalUploadedBytes: number;
  errors: string[];
}

export interface GoogleDriveBackupFileEntry {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdTime: string;
  modifiedTime: string;
  sha256?: string;
  folderName: string;
  webViewLink?: string;
}

export interface BackupStorageStatus {
  firebase: {
    configured: boolean;
    connected: boolean;
    projectId: string;
    databaseId: string;
    credentialSource: string;
    mode: 'firestore' | 'sqlite_preview_fallback' | 'misconfigured_production';
    error?: string;
  };
  r2: {
    configured: boolean;
    publicBaseUrl?: string;
    signedUrlTtlSeconds: number;
    publicBucket: StorageBucketStats;
    privateBucket: StorageBucketStats;
  };
  googleDrive: {
    oauthConfigured: boolean;
    encryptionKeyConfigured: boolean;
    connected: boolean;
    tokenSource: 'encrypted_firestore' | 'env_refresh_token' | 'none';
    requiredOwnerEmail: string;
    connectedEmail?: string;
    authorizedAt?: string;
    connectedByAdmin?: string;
    rootFolderId?: string;
    rootFolderUrl?: string;
    storageQuota?: {
      limitBytes: number;
      usageBytes: number;
      usageInDriveBytes: number;
    };
    error?: string;
  };
  scheduler: {
    cronSecretConfigured: boolean;
    inProcessEnabled: boolean;
    cronTimeUtc: string;
    renderFreeSleepWarning: boolean;
    backupRunning: boolean;
    lockHolder?: string;
    lockExpiresAt?: string;
  };
  lastSuccessfulBackup: BackupLogEntry | null;
  backupHistory: BackupLogEntry[];
}

export interface R2ObjectTarget {
  bucketType: 'public' | 'private';
  storageKey: string;
  sourceUrl?: string;
  assetId?: string;
  lastError?: string;
}

export interface R2SkippedSharedObject extends R2ObjectTarget {
  reason: string;
}

export interface R2CleanupTask {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
  status: 'pending_retry' | 'resolved';
  pendingObjects: R2ObjectTarget[];
  deletedObjects: R2ObjectTarget[];
  skippedSharedObjects: R2SkippedSharedObject[];
  attemptCount: number;
  lastError?: string;
  requestedBy: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

// ---- Bulk Product Import (Catalog Import) ----
export interface BulkCatalogExtractedItem {
  rowId: string;
  name: string;
  normalizedName: string;
  sourceLocation?: string;
  isDuplicateInFile: boolean;
  existsInCatalog: boolean;
  existingProductId?: string;
  selected: boolean;
}

export interface BulkCatalogExtractionResponse {
  filename: string;
  fileType: 'pdf' | 'xlsx' | 'xls' | 'csv';
  extractionMethod: 'spreadsheet' | 'pdf_text' | 'pdf_ocr_gemini' | 'pdf_hybrid';
  totalExtracted: number;
  uniqueInFileCount: number;
  duplicateInFileCount: number;
  alreadyInCatalogCount: number;
  warnings: string[];
  items: BulkCatalogExtractedItem[];
}

export interface BulkCatalogImportSummary {
  importedCount: number;
  duplicateSkippedCount: number;
  errorCount: number;
  createdProductIds: string[];
  errors: Array<{ name: string; reason: string }>;
}

// ---- Order & Delivery Task Management ----
export type OrderTaskStatus =
  | 'New'
  | 'Processing'
  | 'Ready for Dispatch'
  | 'Dispatched'
  | 'Delivered'
  | 'Partially Delivered'
  | 'Cancelled';

export interface OrderTaskChecklistItem {
  id: string;
  label: string;
  completed: boolean;
  completedAt?: string;
  completedBy?: string;
}

export interface OrderTaskLineItem {
  id: string;
  productId?: string;
  sku?: string;
  productName: string;
  quantity: number;
  unitPriceInr: number;
  deliveredQuantity: number;
  remainingQuantity: number;
  lineTotalInr: number;
}

export interface OrderDeliveryLogEntry {
  id: string;
  date: string;
  items: Array<{
    lineId: string;
    productId?: string;
    productName: string;
    quantityDelivered: number;
    stockDeducted: boolean;
  }>;
  note?: string;
  recordedBy: string;
  createdAt: string;
}

export interface OrderDeliveryTask {
  id: string;
  source: 'online' | 'offline';
  linkedOrderId?: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  orderDate: string;
  deliveryDate?: string;
  deliveryInstructions?: string;
  assignedStaff?: string;
  status: OrderTaskStatus;
  items: OrderTaskLineItem[];
  totalAmountInr: number;
  advancePaidInr: number;
  balanceDueInr: number;
  checklist: OrderTaskChecklistItem[];
  deliveryHistory: OrderDeliveryLogEntry[];
  notes?: string;
  createdBy: string;
  updatedBy?: string;
  createdAt: string;
  updatedAt: string;
}

// ---- Purchase Order (PO) Management ----
export type PurchaseOrderStatus =
  | 'Draft'
  | 'Received'
  | 'Confirmed'
  | 'Processing'
  | 'Partially Delivered'
  | 'Fully Delivered'
  | 'Partially Paid'
  | 'Fully Paid'
  | 'Cancelled';

export type PurchaseOrderPaymentMethod =
  | 'Cash'
  | 'UPI'
  | 'Bank Transfer / NEFT'
  | 'Cheque'
  | 'Card'
  | 'Other';

export interface PurchaseOrderItem {
  id: string;
  productId?: string;
  productName: string;
  sku: string;
  description: string;
  orderedQuantity: number;
  unit: string;
  rateInr: number;
  gstPercent: number;
  discountPercent: number;
  discountAmountInr: number;
  taxableAmountInr: number;
  gstAmountInr: number;
  totalAmountInr: number;
  deliveredQuantity: number;
  remainingQuantity: number;
}

export interface PurchaseOrderPayment {
  id: string;
  date: string;
  amountInr: number;
  method: PurchaseOrderPaymentMethod;
  reference?: string;
  notes?: string;
  recordedBy: string;
  createdAt: string;
}

export interface PurchaseOrderDeliveryEntry {
  id: string;
  date: string;
  items: Array<{
    itemId: string;
    productName: string;
    quantityDelivered: number;
  }>;
  challanOrRef?: string;
  note?: string;
  recordedBy: string;
  createdAt: string;
}

export interface PurchaseOrderAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  storageKey?: string;
  bucketType?: 'private' | 'local';
  uploadedAt: string;
  uploadedBy: string;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  poDate: string;
  quotationNumber: string;
  quotationDate: string;
  linkedQuoteOrderId?: string;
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
  items: PurchaseOrderItem[];
  subtotalInr: number;
  totalDiscountInr: number;
  totalGstInr: number;
  grandTotalInr: number;
  amountReceivedInr: number;
  balanceDueInr: number;
  payments: PurchaseOrderPayment[];
  deliveries: PurchaseOrderDeliveryEntry[];
  attachments: PurchaseOrderAttachment[];
  createdBy: string;
  updatedBy?: string;
  createdAt: string;
  updatedAt: string;
}


