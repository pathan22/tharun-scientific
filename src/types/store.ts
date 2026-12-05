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
  brand: string;
  manufacturer?: string;
  categoryId: string;
  categoryName: string;
  description: string;
  priceInr: number;
  mrpInr?: number;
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
  name: string;
  brand: string;
  packagingSize: string;
  safetyClass: SafetyClassification;
  requiresDocumentation: boolean;
  unitPriceInr: number;
  quantity: number;
  lineTotalInr: number;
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

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: ShippingAddressSnapshot;
  items: OrderItem[];
  subtotalInr: number;
  gstInr: number;
  deliveryChargeInr: number;
  totalInr: number;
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
  kind: 'product_image' | 'brand_logo' | 'upi_qr';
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
  createdAt: string;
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
