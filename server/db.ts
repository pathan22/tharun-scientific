import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import {
  INITIAL_BANNERS,
  INITIAL_CATEGORIES,
  INITIAL_STORE_SETTINGS,
} from '../src/data/storeDefaults.ts';
import {
  normalizeDeliveryCharge,
  normalizeGstRate,
  roundCurrency,
} from '../src/utils/pricing.ts';
import type {
  AiAdminAction,
  AiSettings,
  AuditLogEntry,
  Banner,
  CatalogueDocumentRecord,
  Category,
  CustomerEnquiry,
  InvoiceAuditEntry,
  OfflineSaleLineSnapshot,
  OfflineSaleRecord,
  Order,
  Product,
  R2CleanupTask,
  Review,
  StoreSettings,
  UnansweredQuestion,
  UploadedMediaAsset,
  UserProfile,
  WebsiteContent,
} from '../src/types/store.ts';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.resolve(DATA_DIR, 'tharun_scientific.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    sku TEXT NOT NULL,
    barcode TEXT DEFAULT '',
    hsnCode TEXT DEFAULT '',
    name TEXT NOT NULL,
    brand TEXT NOT NULL,
    manufacturer TEXT DEFAULT '',
    categoryId TEXT NOT NULL,
    categoryName TEXT NOT NULL,
    description TEXT NOT NULL,
    priceInr REAL NOT NULL,
    mrpInr REAL,
    gstRate REAL NOT NULL DEFAULT 18,
    deliveryChargeInr REAL NOT NULL DEFAULT 0,
    freeDelivery INTEGER NOT NULL DEFAULT 0,
    packagingSize TEXT DEFAULT '',
    specificationsJson TEXT DEFAULT '{}',
    stockQuantity INTEGER NOT NULL DEFAULT 0,
    availability TEXT NOT NULL,
    safetyClass TEXT NOT NULL DEFAULT 'standard',
    restrictionNotice TEXT DEFAULT '',
    requiresDocumentation INTEGER NOT NULL DEFAULT 0,
    isSampleData INTEGER NOT NULL DEFAULT 0,
    isFeatured INTEGER NOT NULL DEFAULT 0,
    isBestSeller INTEGER NOT NULL DEFAULT 0,
    isNewArrival INTEGER NOT NULL DEFAULT 0,
    isOffer INTEGER NOT NULL DEFAULT 0,
    imagesJson TEXT DEFAULT '[]',
    keywordsJson TEXT DEFAULT '[]',
    chemicalFormula TEXT DEFAULT '',
    casNumber TEXT DEFAULT '',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    description TEXT DEFAULT '',
    displayOrder INTEGER NOT NULL DEFAULT 0,
    isActive INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS banners (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    ctaLabel TEXT NOT NULL,
    targetCategory TEXT DEFAULT '',
    isActive INTEGER NOT NULL DEFAULT 1,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    productId TEXT DEFAULT '',
    userId TEXT NOT NULL,
    authorName TEXT NOT NULL,
    organization TEXT DEFAULT '',
    rating INTEGER NOT NULL,
    comment TEXT NOT NULL,
    isSampleData INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS store_settings (
    id TEXT PRIMARY KEY,
    businessName TEXT NOT NULL,
    contactPerson TEXT DEFAULT 'V. Sreenivas',
    address TEXT NOT NULL,
    city TEXT DEFAULT 'Kadapa',
    state TEXT DEFAULT 'Andhra Pradesh',
    pinCode TEXT DEFAULT '516001',
    phone TEXT NOT NULL,
    secondaryPhone TEXT DEFAULT '',
    email TEXT NOT NULL,
    gstin TEXT DEFAULT '',
    openingHours TEXT NOT NULL,
    gstPercent REAL NOT NULL DEFAULT 18,
    freeDeliveryThresholdInr REAL NOT NULL DEFAULT 5000,
    standardDeliveryFeeInr REAL NOT NULL DEFAULT 180,
    codEnabled INTEGER NOT NULL DEFAULT 1,
    quoteRequestEnabled INTEGER NOT NULL DEFAULT 1,
    upiPaymentEnabled INTEGER NOT NULL DEFAULT 1,
    upiQrUrl TEXT DEFAULT '',
    upiId TEXT DEFAULT '',
    bankName TEXT DEFAULT '',
    bankAccountNumber TEXT DEFAULT '',
    bankIfsc TEXT DEFAULT '',
    invoiceTerms TEXT DEFAULT 'Thanks for doing business with us!',
    invoiceQrUrl TEXT DEFAULT '',
    invoiceStampUrl TEXT DEFAULT '',
    invoiceSignatureUrl TEXT DEFAULT '',
    isPlaceholderContact INTEGER NOT NULL DEFAULT 1,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS website_content (
    id TEXT PRIMARY KEY,
    logoUrl TEXT DEFAULT '',
    defaultTheme TEXT DEFAULT 'system',
    aboutHeading TEXT NOT NULL,
    aboutStory TEXT NOT NULL,
    aboutHighlights TEXT NOT NULL,
    faqsJson TEXT NOT NULL,
    shippingPolicy TEXT NOT NULL,
    returnsPolicy TEXT NOT NULL,
    privacyPolicy TEXT NOT NULL,
    termsPolicy TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_settings (
    id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1,
    customInstructions TEXT NOT NULL,
    strictVerifiedOnly INTEGER NOT NULL DEFAULT 0,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_unanswered_questions (
    id TEXT PRIMARY KEY,
    question TEXT NOT NULL,
    userEmail TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS enquiries (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT DEFAULT '',
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    adminNotes TEXT DEFAULT '',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS customers (
    uid TEXT PRIMARY KEY,
    displayName TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT DEFAULT '',
    institutionName TEXT DEFAULT '',
    gstNumber TEXT DEFAULT '',
    isDisabled INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    orderNumber TEXT NOT NULL,
    invoiceNumber TEXT DEFAULT '',
    invoiceDate TEXT DEFAULT '',
    poNumber TEXT DEFAULT '',
    poDate TEXT DEFAULT '',
    userId TEXT NOT NULL,
    customerName TEXT NOT NULL,
    customerEmail TEXT NOT NULL,
    customerPhone TEXT NOT NULL,
    billingName TEXT DEFAULT '',
    billingAddressJson TEXT DEFAULT '',
    shippingAddressJson TEXT NOT NULL,
    customerGstin TEXT DEFAULT '',
    customerState TEXT DEFAULT '',
    placeOfSupply TEXT DEFAULT '',
    taxMode TEXT DEFAULT 'auto',
    itemsJson TEXT NOT NULL,
    subtotalInr REAL NOT NULL,
    gstInr REAL NOT NULL,
    gstBreakdownJson TEXT DEFAULT '[]',
    deliveryChargeInr REAL NOT NULL,
    roundOffInr REAL,
    totalInr REAL NOT NULL,
    receivedAmountInr REAL,
    youSavedInr REAL,
    invoiceTerms TEXT DEFAULT '',
    paymentMethod TEXT NOT NULL,
    paymentStatus TEXT NOT NULL,
    paymentReferenceId TEXT DEFAULT '',
    paymentProofUrl TEXT DEFAULT '',
    paymentProofFile TEXT DEFAULT '',
    paymentProofUploadedAt TEXT DEFAULT '',
    paymentVerificationNote TEXT DEFAULT '',
    status TEXT NOT NULL,
    trackingNumber TEXT DEFAULT '',
    carrierName TEXT DEFAULT '',
    trackingUrl TEXT DEFAULT '',
    complianceDocumentRef TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    isDeleted INTEGER NOT NULL DEFAULT 0,
    deletedAt TEXT DEFAULT '',
    deletedBy TEXT DEFAULT '',
    deleteReason TEXT DEFAULT '',
    restoredAt TEXT DEFAULT '',
    restoredBy TEXT DEFAULT '',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS invoice_audit_logs (
    id TEXT PRIMARY KEY,
    orderId TEXT NOT NULL,
    invoiceNumber TEXT NOT NULL,
    editedBy TEXT NOT NULL,
    summary TEXT NOT NULL,
    previousJson TEXT NOT NULL,
    newJson TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_invoice_audit_order ON invoice_audit_logs(orderId, createdAt DESC);

  CREATE TABLE IF NOT EXISTS catalogue_documents (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mimeType TEXT NOT NULL,
    sizeBytes INTEGER NOT NULL,
    fileUrl TEXT NOT NULL,
    extractedCount INTEGER NOT NULL DEFAULT 0,
    flaggedCount INTEGER NOT NULL DEFAULT 0,
    pageCount INTEGER NOT NULL DEFAULT 0,
    importedCount INTEGER NOT NULL DEFAULT 0,
    duplicateCount INTEGER NOT NULL DEFAULT 0,
    failedCount INTEGER NOT NULL DEFAULT 0,
    verificationSummary TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'previewed',
    uploadedBy TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS uploaded_assets (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mimeType TEXT NOT NULL,
    sizeBytes INTEGER NOT NULL,
    fileUrl TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'product_image',
    verified INTEGER NOT NULL DEFAULT 1,
    verificationNote TEXT DEFAULT '',
    uploadedBy TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_accounts (
    id TEXT PRIMARY KEY,
    username TEXT DEFAULT '',
    email TEXT NOT NULL UNIQUE,
    passwordHash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner_admin',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_sessions (
    tokenHash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    expiresAt TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actorEmail TEXT NOT NULL,
    action TEXT NOT NULL,
    targetType TEXT NOT NULL,
    targetId TEXT NOT NULL,
    details TEXT NOT NULL,
    ipAddress TEXT DEFAULT '',
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS server_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS r2_cleanup_tasks (
    id TEXT PRIMARY KEY,
    productId TEXT NOT NULL,
    status TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    jsonPayload TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS inventory (
    productId TEXT PRIMARY KEY,
    sku TEXT NOT NULL,
    totalQuantity INTEGER NOT NULL DEFAULT 0,
    reservedQuantity INTEGER NOT NULL DEFAULT 0,
    availableQuantity INTEGER NOT NULL DEFAULT 0,
    minThreshold INTEGER NOT NULL DEFAULT 5,
    status TEXT NOT NULL DEFAULT 'out_of_stock',
    lastUpdatedBy TEXT NOT NULL DEFAULT 'system',
    updatedAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_inventory_sku ON inventory(sku);

  CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY,
    productId TEXT NOT NULL,
    sku TEXT NOT NULL,
    productName TEXT NOT NULL,
    movementType TEXT NOT NULL,
    quantityDelta INTEGER NOT NULL,
    previousTotal INTEGER NOT NULL,
    newTotal INTEGER NOT NULL,
    previousAvailable INTEGER NOT NULL,
    newAvailable INTEGER NOT NULL,
    reason TEXT DEFAULT '',
    referenceId TEXT DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    performedBy TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(productId, createdAt DESC);

  CREATE TABLE IF NOT EXISTS inventory_import_batches (
    id TEXT PRIMARY KEY,
    fileHash TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    rowCount INTEGER NOT NULL,
    updatedCount INTEGER NOT NULL,
    importedBy TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_stock_proposals (
    id TEXT PRIMARY KEY,
    productId TEXT NOT NULL,
    sku TEXT NOT NULL,
    productName TEXT NOT NULL,
    operation TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    currentTotal INTEGER NOT NULL,
    currentAvailable INTEGER NOT NULL,
    proposedTotal INTEGER NOT NULL,
    proposedAvailable INTEGER NOT NULL,
    currentThreshold INTEGER NOT NULL,
    proposedThreshold INTEGER NOT NULL,
    reason TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    proposedBy TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    expiresAt TEXT NOT NULL,
    confirmedAt TEXT DEFAULT '',
    confirmedBy TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS offline_sales (
    id TEXT PRIMARY KEY,
    receiptNumber TEXT NOT NULL,
    transactionType TEXT NOT NULL,
    productId TEXT NOT NULL,
    sku TEXT NOT NULL,
    barcode TEXT DEFAULT '',
    productName TEXT NOT NULL,
    unitPriceInr REAL NOT NULL,
    quantity INTEGER NOT NULL,
    totalAmountInr REAL NOT NULL,
    previousAvailable INTEGER NOT NULL,
    newAvailable INTEGER NOT NULL,
    stockDelta INTEGER NOT NULL,
    reason TEXT DEFAULT '',
    customerNote TEXT DEFAULT '',
    paymentMode TEXT NOT NULL DEFAULT 'cash',
    relatedSaleId TEXT DEFAULT '',
    adminEmail TEXT NOT NULL,
    adminUsername TEXT DEFAULT '',
    invoiceNumber TEXT DEFAULT '',
    invoiceDate TEXT DEFAULT '',
    invoiceGeneratedAt TEXT DEFAULT '',
    invoiceGeneratedBy TEXT DEFAULT '',
    invoicePdfStorageKey TEXT DEFAULT '',
    customerName TEXT DEFAULT '',
    customerPhone TEXT DEFAULT '',
    customerEmail TEXT DEFAULT '',
    customerGstin TEXT DEFAULT '',
    customerAddress TEXT DEFAULT '',
    customerState TEXT DEFAULT '',
    discountPercent REAL DEFAULT 0,
    discountAmountInr REAL DEFAULT 0,
    subtotalInr REAL DEFAULT 0,
    gstRate REAL DEFAULT 0,
    gstApplied INTEGER NOT NULL DEFAULT 0,
    gstInr REAL DEFAULT 0,
    roundOffInr REAL DEFAULT 0,
    finalTotalInr REAL DEFAULT 0,
    itemsSnapshotJson TEXT DEFAULT '[]',
    createdAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_offline_sales_created ON offline_sales(createdAt DESC);

  CREATE TABLE IF NOT EXISTS ai_admin_actions (
    id TEXT PRIMARY KEY,
    actionType TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    createdAt TEXT NOT NULL,
    expiresAt TEXT NOT NULL,
    jsonPayload TEXT NOT NULL
  );
`);

try {
  db.exec(`ALTER TABLE website_content ADD COLUMN defaultTheme TEXT DEFAULT 'system';`);
} catch {
  // Column already exists
}
for (const alterSql of [
  `ALTER TABLE catalogue_documents ADD COLUMN pageCount INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE catalogue_documents ADD COLUMN importedCount INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE catalogue_documents ADD COLUMN duplicateCount INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE catalogue_documents ADD COLUMN failedCount INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE catalogue_documents ADD COLUMN verificationSummary TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN contactPerson TEXT DEFAULT 'V. Sreenivas';`,
  `ALTER TABLE store_settings ADD COLUMN secondaryPhone TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN gstin TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN upiPaymentEnabled INTEGER NOT NULL DEFAULT 1;`,
  `ALTER TABLE store_settings ADD COLUMN upiQrUrl TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN upiId TEXT DEFAULT '';`,
  `ALTER TABLE admin_accounts ADD COLUMN username TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN paymentReferenceId TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN paymentProofUrl TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN paymentProofFile TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN paymentProofUploadedAt TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN paymentVerificationNote TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN gstBreakdownJson TEXT DEFAULT '[]';`,
  `ALTER TABLE orders ADD COLUMN invoiceNumber TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN invoiceDate TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN poNumber TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN poDate TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN billingName TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN billingAddressJson TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN customerGstin TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN customerState TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN placeOfSupply TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN taxMode TEXT DEFAULT 'auto';`,
  `ALTER TABLE orders ADD COLUMN roundOffInr REAL;`,
  `ALTER TABLE orders ADD COLUMN receivedAmountInr REAL;`,
  `ALTER TABLE orders ADD COLUMN youSavedInr REAL;`,
  `ALTER TABLE orders ADD COLUMN invoiceTerms TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN bankName TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN bankAccountNumber TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN bankIfsc TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN invoiceTerms TEXT DEFAULT 'Thanks for doing business with us!';`,
  `ALTER TABLE store_settings ADD COLUMN invoiceQrUrl TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN invoiceStampUrl TEXT DEFAULT '';`,
  `ALTER TABLE store_settings ADD COLUMN invoiceSignatureUrl TEXT DEFAULT '';`,
  `ALTER TABLE products ADD COLUMN barcode TEXT DEFAULT '';`,
  `ALTER TABLE products ADD COLUMN hsnCode TEXT DEFAULT '';`,
  `ALTER TABLE products ADD COLUMN gstRate REAL NOT NULL DEFAULT 18;`,
  `ALTER TABLE products ADD COLUMN deliveryChargeInr REAL NOT NULL DEFAULT 0;`,
  `ALTER TABLE products ADD COLUMN freeDelivery INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE orders ADD COLUMN isDeleted INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE orders ADD COLUMN deletedAt TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN deletedBy TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN deleteReason TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN restoredAt TEXT DEFAULT '';`,
  `ALTER TABLE orders ADD COLUMN restoredBy TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN invoiceNumber TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN invoiceDate TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN invoiceGeneratedAt TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN invoiceGeneratedBy TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN invoicePdfStorageKey TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN customerName TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN customerPhone TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN customerEmail TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN customerGstin TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN customerAddress TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN customerState TEXT DEFAULT '';`,
  `ALTER TABLE offline_sales ADD COLUMN discountPercent REAL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN discountAmountInr REAL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN subtotalInr REAL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN gstRate REAL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN gstApplied INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN gstInr REAL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN roundOffInr REAL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN finalTotalInr REAL DEFAULT 0;`,
  `ALTER TABLE offline_sales ADD COLUMN itemsSnapshotJson TEXT DEFAULT '[]';`,
  `ALTER TABLE products ADD COLUMN needsDetailsCompletion INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE products ADD COLUMN bulkImportedAt TEXT DEFAULT '';`,
]) {
  try {
    db.exec(alterSql);
  } catch {
    // Column already exists
  }
}

const DEFAULT_FAQS = [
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

const DEFAULT_WEBSITE_CONTENT: WebsiteContent = {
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

const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: true,
  customInstructions:
    'Be polite, accurate, and concise. Prioritize Kadapa institutional and academic customers and always ground answers in live catalogue availability.',
  strictVerifiedOnly: false,
  updatedAt: new Date().toISOString(),
};

export function seedDatabaseIfEmpty() {
  const catCount = (db.prepare('SELECT COUNT(*) as cnt FROM categories').get() as { cnt: number }).cnt;
  if (catCount === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (id, name, slug, description, displayOrder, isActive) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const c of INITIAL_CATEGORIES) {
      insertCat.run(c.id, c.name, c.slug, c.description || '', c.displayOrder, c.isActive ? 1 : 0);
    }
  }

  const bannerCount = (db.prepare('SELECT COUNT(*) as cnt FROM banners').get() as { cnt: number }).cnt;
  if (bannerCount === 0) {
    const insertBanner = db.prepare(
      'INSERT INTO banners (id, title, subtitle, ctaLabel, targetCategory, isActive, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const b of INITIAL_BANNERS) {
      insertBanner.run(
        b.id,
        b.title,
        b.subtitle,
        b.ctaLabel,
        b.targetCategory || '',
        b.isActive ? 1 : 0,
        b.updatedAt
      );
    }
  }

  const settingsRow = db
    .prepare('SELECT id, isPlaceholderContact FROM store_settings WHERE id = ?')
    .get('store') as { id: string; isPlaceholderContact: number } | undefined;
  if (!settingsRow) {
    saveStoreSettingsRow(INITIAL_STORE_SETTINGS);
  } else if (settingsRow.isPlaceholderContact === 1) {
    const existing = getStoreSettingsRow();
    saveStoreSettingsRow({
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

  const webRow = db.prepare('SELECT id FROM website_content WHERE id = ?').get('main');
  if (!webRow) {
    saveWebsiteContentRow(DEFAULT_WEBSITE_CONTENT);
  }

  const aiRow = db.prepare('SELECT id FROM ai_settings WHERE id = ?').get('main');
  if (!aiRow) {
    saveAiSettingsRow(DEFAULT_AI_SETTINGS);
  }

  ensureAllProductsHaveSkusAndBarcodes();
  ensureInvoiceMigrationsAndDefaults();
  syncMissingInventoryRows();
}

export function ensureInvoiceMigrationsAndDefaults(): void {
  const initializedRow = db
    .prepare('SELECT value FROM server_config WHERE key = ?')
    .get('invoice_defaults_initialized_v1') as { value: string } | undefined;

  if (!initializedRow) {
    const storeRow = db
      .prepare('SELECT * FROM store_settings WHERE id = ?')
      .get('store') as Record<string, unknown> | undefined;
    if (storeRow) {
      const existing = getStoreSettingsRow();
      saveStoreSettingsRow({
        ...existing,
        bankName: existing.bankName || INITIAL_STORE_SETTINGS.bankName,
        bankAccountNumber: existing.bankAccountNumber || INITIAL_STORE_SETTINGS.bankAccountNumber,
        bankIfsc: existing.bankIfsc || INITIAL_STORE_SETTINGS.bankIfsc,
        invoiceTerms: existing.invoiceTerms || INITIAL_STORE_SETTINGS.invoiceTerms,
        invoiceQrUrl: existing.invoiceQrUrl || existing.upiQrUrl || INITIAL_STORE_SETTINGS.invoiceQrUrl,
        invoiceStampUrl: existing.invoiceStampUrl || INITIAL_STORE_SETTINGS.invoiceStampUrl,
      });
    }
    db.prepare('INSERT OR REPLACE INTO server_config (key, value) VALUES (?, ?)').run(
      'invoice_defaults_initialized_v1',
      '1'
    );
  }

  const upiSyncRow = db
    .prepare('SELECT value FROM server_config WHERE key = ?')
    .get('upi_default_qr_sync_v1') as { value: string } | undefined;

  if (!upiSyncRow) {
    const storeRow = db
      .prepare('SELECT * FROM store_settings WHERE id = ?')
      .get('store') as Record<string, unknown> | undefined;
    if (storeRow) {
      const existing = getStoreSettingsRow();
      if (!existing.upiQrUrl?.trim()) {
        saveStoreSettingsRow({
          ...existing,
          upiQrUrl: (existing.invoiceQrUrl || '').trim() || INITIAL_STORE_SETTINGS.upiQrUrl,
        });
      }
    }
    db.prepare('INSERT OR REPLACE INTO server_config (key, value) VALUES (?, ?)').run(
      'upi_default_qr_sync_v1',
      '1'
    );
  }

  // Backfill missing invoiceNumber on any historical orders safely without colliding
  const ordersRows = db
    .prepare('SELECT id, orderNumber, invoiceNumber, createdAt FROM orders ORDER BY createdAt ASC, id ASC')
    .all() as Array<{ id: string; orderNumber: string; invoiceNumber?: string; createdAt: string }>;
  const usedInv = new Set<string>();
  const updateInvStmt = db.prepare(
    'UPDATE orders SET invoiceNumber = ?, invoiceDate = CASE WHEN TRIM(COALESCE(invoiceDate, \'\')) = \'\' THEN ? ELSE invoiceDate END WHERE id = ?'
  );

  for (const row of ordersRows) {
    const rawInv = String(row.invoiceNumber || '').trim();
    if (rawInv && !usedInv.has(rawInv.toLowerCase())) {
      usedInv.add(rawInv.toLowerCase());
    }
  }

  for (const row of ordersRows) {
    const rawInv = String(row.invoiceNumber || '').trim();
    if (!rawInv) {
      let candidate = String(row.orderNumber || row.id).trim();
      let suffix = 1;
      while (usedInv.has(candidate.toLowerCase())) {
        candidate = `${row.orderNumber}-${suffix}`;
        suffix += 1;
      }
      usedInv.add(candidate.toLowerCase());
      updateInvStmt.run(candidate, row.createdAt, row.id);
    }
  }

  try {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_invoice_number_unique
        ON orders(LOWER(TRIM(invoiceNumber))) WHERE TRIM(COALESCE(invoiceNumber, '')) != '';
    `);
  } catch {
    // Ignore if duplicate already existed from external modification
  }
}

export function getOrCreateServerConfig(key: string, generator: () => string): string {
  const row = db.prepare('SELECT value FROM server_config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (row?.value) return row.value;
  const generated = generator();
  db.prepare('INSERT OR IGNORE INTO server_config (key, value) VALUES (?, ?)').run(key, generated);
  const after = db.prepare('SELECT value FROM server_config WHERE key = ?').get(key) as { value: string };
  return after.value;
}

export function computeInventoryStatus(
  availableQuantity: number,
  minThreshold: number,
  currentAvailability?: string
): 'in_stock' | 'low_stock' | 'out_of_stock' | 'unconfirmed' {
  if (currentAvailability === 'unconfirmed' && availableQuantity <= 0) {
    return 'unconfirmed';
  }
  if (availableQuantity <= 0) return 'out_of_stock';
  if (availableQuantity <= Math.max(0, minThreshold)) return 'low_stock';
  return 'in_stock';
}

export function syncMissingInventoryRows(): void {
  const products = db
    .prepare('SELECT id, sku, name, stockQuantity, availability, updatedAt FROM products')
    .all() as Array<{
    id: string;
    sku: string;
    name: string;
    stockQuantity: number;
    availability: string;
    updatedAt: string;
  }>;
  const insertInv = db.prepare(`
    INSERT OR IGNORE INTO inventory (
      productId, sku, totalQuantity, reservedQuantity, availableQuantity,
      minThreshold, status, lastUpdatedBy, updatedAt
    ) VALUES (?, ?, ?, 0, ?, 5, ?, 'system_sync', ?)
  `);
  for (const p of products) {
    const qty = Math.max(0, Math.floor(Number(p.stockQuantity) || 0));
    const status = computeInventoryStatus(qty, 5, p.availability);
    insertInv.run(p.id, p.sku, qty, qty, status, p.updatedAt || new Date().toISOString());
  }
}

function rowToProduct(r: Record<string, unknown>): Product {
  return {
    id: String(r.id),
    slug: String(r.slug),
    sku: String(r.sku),
    barcode: r.barcode ? String(r.barcode) : undefined,
    hsnCode: r.hsnCode ? String(r.hsnCode) : undefined,
    name: String(r.name),
    brand: String(r.brand),
    manufacturer: r.manufacturer ? String(r.manufacturer) : undefined,
    categoryId: String(r.categoryId),
    categoryName: String(r.categoryName),
    description: String(r.description),
    priceInr: Number(r.priceInr),
    mrpInr: r.mrpInr != null ? Number(r.mrpInr) : undefined,
    gstRate: Number(r.gstRate) < 0 ? undefined : normalizeGstRate(r.gstRate, 18),
    deliveryChargeInr: normalizeDeliveryCharge(r.deliveryChargeInr, 0),
    freeDelivery: Boolean(r.freeDelivery),
    packagingSize: r.packagingSize ? String(r.packagingSize) : undefined,
    specifications: JSON.parse(String(r.specificationsJson || '{}')),
    stockQuantity: Number(r.stockQuantity),
    availability: String(r.availability) as Product['availability'],
    safetyClass: String(r.safetyClass) as Product['safetyClass'],
    restrictionNotice: r.restrictionNotice ? String(r.restrictionNotice) : undefined,
    requiresDocumentation: Boolean(r.requiresDocumentation),
    isSampleData: Boolean(r.isSampleData),
    isFeatured: Boolean(r.isFeatured),
    isBestSeller: Boolean(r.isBestSeller),
    isNewArrival: Boolean(r.isNewArrival),
    isOffer: Boolean(r.isOffer),
    images: JSON.parse(String(r.imagesJson || '[]')),
    keywords: JSON.parse(String(r.keywordsJson || '[]')),
    chemicalFormula: r.chemicalFormula ? String(r.chemicalFormula) : undefined,
    casNumber: r.casNumber ? String(r.casNumber) : undefined,
    needsDetailsCompletion: Boolean(r.needsDetailsCompletion) || undefined,
    bulkImportedAt: r.bulkImportedAt ? String(r.bulkImportedAt) : undefined,
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  };
}

export function listProducts(): Product[] {
  const rows = db.prepare('SELECT * FROM products ORDER BY updatedAt DESC').all() as Record<string, unknown>[];
  return rows.map(rowToProduct);
}

export function getProductById(id: string): Product | null {
  const row = db.prepare('SELECT * FROM products WHERE id = ? LIMIT 1').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToProduct(row) : null;
}

export function findProductByIdentifier(identifier: string): Product | null {
  const needle = identifier.trim();
  if (!needle) return null;
  const row = db
    .prepare(
      `SELECT * FROM products
       WHERE id = ?
          OR LOWER(TRIM(sku)) = LOWER(?)
          OR (TRIM(COALESCE(barcode, '')) != '' AND LOWER(TRIM(barcode)) = LOWER(?))
       LIMIT 1`
    )
    .get(needle, needle, needle) as Record<string, unknown> | undefined;
  if (row) return rowToProduct(row);

  if (/^\d{12,13}$/.test(needle)) {
    const alt = needle.length === 13 && needle.startsWith('0') ? needle.slice(1) : needle.length === 12 ? `0${needle}` : '';
    if (alt) {
      const altRow = db
        .prepare(
          `SELECT * FROM products
           WHERE (TRIM(COALESCE(barcode, '')) != '' AND TRIM(barcode) = ?)
           LIMIT 1`
        )
        .get(alt) as Record<string, unknown> | undefined;
      if (altRow) return rowToProduct(altRow);
    }
  }
  return null;
}

export function normalizeBarcodeString(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^\x20-\x7E]/g, '')
    .slice(0, 64);
}

export function isSkuTaken(sku: string, excludeProductId?: string): boolean {
  const clean = sku.trim();
  if (!clean) return false;
  const row = excludeProductId
    ? (db
        .prepare('SELECT id FROM products WHERE LOWER(TRIM(sku)) = LOWER(?) AND id != ? LIMIT 1')
        .get(clean, excludeProductId) as { id: string } | undefined)
    : (db
        .prepare('SELECT id FROM products WHERE LOWER(TRIM(sku)) = LOWER(?) LIMIT 1')
        .get(clean) as { id: string } | undefined);
  return Boolean(row);
}

export function isBarcodeTaken(barcode: string, excludeProductId?: string): boolean {
  const clean = normalizeBarcodeString(barcode);
  if (!clean) return false;
  const row = excludeProductId
    ? (db
        .prepare(
          "SELECT id FROM products WHERE TRIM(COALESCE(barcode, '')) != '' AND LOWER(TRIM(barcode)) = LOWER(?) AND id != ? LIMIT 1"
        )
        .get(clean, excludeProductId) as { id: string } | undefined)
    : (db
        .prepare(
          "SELECT id FROM products WHERE TRIM(COALESCE(barcode, '')) != '' AND LOWER(TRIM(barcode)) = LOWER(?) LIMIT 1"
        )
        .get(clean) as { id: string } | undefined);
  return Boolean(row);
}

export function generateUniqueSku(categoryId?: string, usedLowerSkus?: Set<string>): string {
  const used =
    usedLowerSkus ||
    new Set(
      (db.prepare('SELECT sku FROM products').all() as Array<{ sku: string }>).map((r) =>
        String(r.sku || '')
          .trim()
          .toLowerCase()
      )
    );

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

export function generateUniqueCode128Barcode(usedLowerBarcodes?: Set<string>): string {
  const used =
    usedLowerBarcodes ||
    new Set(
      (
        db
          .prepare("SELECT barcode FROM products WHERE TRIM(COALESCE(barcode, '')) != ''")
          .all() as Array<{ barcode: string }>
      ).map((r) => normalizeBarcodeString(r.barcode).toLowerCase())
    );

  let maxCounter = 10000000;
  for (const existing of used) {
    const m = existing.match(/^ts(\d{8,10})$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxCounter) {
        maxCounter = n;
      }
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

export function ensureAllProductsHaveSkusAndBarcodes(): {
  generatedSkus: number;
  generatedBarcodes: number;
} {
  const rows = db
    .prepare(
      'SELECT id, sku, barcode, categoryId, needsDetailsCompletion FROM products ORDER BY createdAt ASC, id ASC'
    )
    .all() as Array<{
    id: string;
    sku: string;
    barcode: string;
    categoryId: string;
    needsDetailsCompletion?: number;
  }>;

  const usedSkus = new Set<string>();
  const usedBarcodes = new Set<string>();

  for (const r of rows) {
    const skuClean = String(r.sku || '').trim().toLowerCase();
    if (skuClean && !usedSkus.has(skuClean)) {
      usedSkus.add(skuClean);
    }
    const bcClean = normalizeBarcodeString(String(r.barcode || '')).toLowerCase();
    if (bcClean && !usedBarcodes.has(bcClean)) {
      usedBarcodes.add(bcClean);
    }
  }

  let generatedSkus = 0;
  let generatedBarcodes = 0;

  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();

  db.exec('BEGIN IMMEDIATE');
  try {
    const updateSkuStmt = db.prepare('UPDATE products SET sku = ? WHERE id = ?');
    const updateInvSkuStmt = db.prepare('UPDATE inventory SET sku = ? WHERE productId = ?');
    const updateBarcodeStmt = db.prepare('UPDATE products SET barcode = ? WHERE id = ?');

    for (const r of rows) {
      if (Number(r.needsDetailsCompletion || 0) === 1) continue;
      const currentSku = String(r.sku || '').trim();
      const currentSkuLower = currentSku.toLowerCase();
      if (!currentSku || seenSkus.has(currentSkuLower)) {
        const nextSku = generateUniqueSku(r.categoryId, usedSkus);
        updateSkuStmt.run(nextSku, r.id);
        updateInvSkuStmt.run(nextSku, r.id);
        seenSkus.add(nextSku.toLowerCase());
        generatedSkus += 1;
      } else {
        seenSkus.add(currentSkuLower);
      }

      const currentBc = normalizeBarcodeString(String(r.barcode || ''));
      const currentBcLower = currentBc.toLowerCase();
      if (!currentBc || seenBarcodes.has(currentBcLower)) {
        const nextBc = generateUniqueCode128Barcode(usedBarcodes);
        updateBarcodeStmt.run(nextBc, r.id);
        seenBarcodes.add(nextBc.toLowerCase());
        generatedBarcodes += 1;
      } else {
        if (currentBc !== String(r.barcode || '')) {
          updateBarcodeStmt.run(currentBc, r.id);
        }
        seenBarcodes.add(currentBcLower);
      }
    }

    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_unique
        ON products(LOWER(TRIM(sku))) WHERE TRIM(sku) != '';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode_unique
        ON products(LOWER(TRIM(barcode))) WHERE TRIM(COALESCE(barcode, '')) != '';
    `);

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }

  return { generatedSkus, generatedBarcodes };
}

export function upsertProductRow(p: Product): void {
  const gstVal =
    p.gstRate !== undefined && p.gstRate !== null
      ? normalizeGstRate(p.gstRate, 18)
      : p.needsDetailsCompletion
      ? -1
      : 18;
  db.prepare(`
    INSERT INTO products (
      id, slug, sku, barcode, hsnCode, name, brand, manufacturer, categoryId, categoryName,
      description, priceInr, mrpInr, gstRate, deliveryChargeInr, freeDelivery, packagingSize, specificationsJson,
      stockQuantity, availability, safetyClass, restrictionNotice,
      requiresDocumentation, isSampleData, isFeatured, isBestSeller,
      isNewArrival, isOffer, imagesJson, keywordsJson, chemicalFormula,
      casNumber, needsDetailsCompletion, bulkImportedAt, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      slug=excluded.slug, sku=excluded.sku, barcode=excluded.barcode, hsnCode=excluded.hsnCode, name=excluded.name, brand=excluded.brand,
      manufacturer=excluded.manufacturer, categoryId=excluded.categoryId,
      categoryName=excluded.categoryName, description=excluded.description,
      priceInr=excluded.priceInr, mrpInr=excluded.mrpInr,
      gstRate=excluded.gstRate, deliveryChargeInr=excluded.deliveryChargeInr, freeDelivery=excluded.freeDelivery,
      packagingSize=excluded.packagingSize,
      specificationsJson=excluded.specificationsJson, stockQuantity=excluded.stockQuantity,
      availability=excluded.availability, safetyClass=excluded.safetyClass,
      restrictionNotice=excluded.restrictionNotice, requiresDocumentation=excluded.requiresDocumentation,
      isSampleData=excluded.isSampleData, isFeatured=excluded.isFeatured,
      isBestSeller=excluded.isBestSeller, isNewArrival=excluded.isNewArrival,
      isOffer=excluded.isOffer, imagesJson=excluded.imagesJson,
      keywordsJson=excluded.keywordsJson, chemicalFormula=excluded.chemicalFormula,
      casNumber=excluded.casNumber, needsDetailsCompletion=excluded.needsDetailsCompletion,
      bulkImportedAt=excluded.bulkImportedAt, updatedAt=excluded.updatedAt
  `).run(
    p.id,
    p.slug,
    p.sku,
    p.barcode || '',
    p.hsnCode || '',
    p.name,
    p.brand,
    p.manufacturer || '',
    p.categoryId,
    p.categoryName,
    p.description,
    p.priceInr,
    p.mrpInr ?? p.priceInr,
    gstVal,
    normalizeDeliveryCharge(p.deliveryChargeInr, 0),
    p.freeDelivery ? 1 : 0,
    p.packagingSize || '',
    JSON.stringify(p.specifications || {}),
    p.stockQuantity,
    p.availability,
    p.safetyClass,
    p.restrictionNotice || '',
    p.requiresDocumentation ? 1 : 0,
    p.isSampleData ? 1 : 0,
    p.isFeatured ? 1 : 0,
    p.isBestSeller ? 1 : 0,
    p.isNewArrival ? 1 : 0,
    p.isOffer ? 1 : 0,
    JSON.stringify(p.images || []),
    JSON.stringify(p.keywords || []),
    p.chemicalFormula || '',
    p.casNumber || '',
    p.needsDetailsCompletion ? 1 : 0,
    p.bulkImportedAt || '',
    p.createdAt,
    p.updatedAt
  );
}

export function batchUpsertProducts(products: Product[]): void {
  if (products.length === 0) return;
  db.exec('BEGIN');
  try {
    for (const p of products) {
      upsertProductRow(p);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteProductRow(id: string): void {
  db.prepare('DELETE FROM products WHERE id = ?').run(id);
}

export function listCategories(): Category[] {
  const rows = db.prepare('SELECT * FROM categories ORDER BY displayOrder ASC').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    description: r.description ? String(r.description) : '',
    displayOrder: Number(r.displayOrder),
    isActive: Boolean(r.isActive),
  }));
}

export function upsertCategoryRow(c: Category): void {
  db.prepare(`
    INSERT INTO categories (id, name, slug, description, displayOrder, isActive)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, slug=excluded.slug, description=excluded.description,
      displayOrder=excluded.displayOrder, isActive=excluded.isActive
  `).run(c.id, c.name, c.slug, c.description || '', c.displayOrder, c.isActive ? 1 : 0);
}

export function deleteCategoryRow(id: string): void {
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
}

export function listBanners(): Banner[] {
  const rows = db.prepare('SELECT * FROM banners ORDER BY updatedAt DESC').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    subtitle: String(r.subtitle),
    ctaLabel: String(r.ctaLabel),
    targetCategory: r.targetCategory ? String(r.targetCategory) : undefined,
    isActive: Boolean(r.isActive),
    updatedAt: String(r.updatedAt),
  }));
}

export function upsertBannerRow(b: Banner): void {
  db.prepare(`
    INSERT INTO banners (id, title, subtitle, ctaLabel, targetCategory, isActive, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title=excluded.title, subtitle=excluded.subtitle, ctaLabel=excluded.ctaLabel,
      targetCategory=excluded.targetCategory, isActive=excluded.isActive, updatedAt=excluded.updatedAt
  `).run(b.id, b.title, b.subtitle, b.ctaLabel, b.targetCategory || '', b.isActive ? 1 : 0, b.updatedAt);
}

export function deleteBannerRow(id: string): void {
  db.prepare('DELETE FROM banners WHERE id = ?').run(id);
}

export function listReviews(): Review[] {
  const rows = db.prepare('SELECT * FROM reviews ORDER BY createdAt DESC').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    productId: r.productId ? String(r.productId) : undefined,
    userId: String(r.userId),
    authorName: String(r.authorName),
    organization: r.organization ? String(r.organization) : undefined,
    rating: Number(r.rating),
    comment: String(r.comment),
    isSampleData: Boolean(r.isSampleData),
    createdAt: String(r.createdAt),
  }));
}

export function insertReviewRow(r: Review): void {
  db.prepare(`
    INSERT INTO reviews (id, productId, userId, authorName, organization, rating, comment, isSampleData, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    r.id,
    r.productId || '',
    r.userId,
    r.authorName,
    r.organization || '',
    r.rating,
    r.comment,
    r.isSampleData ? 1 : 0,
    r.createdAt
  );
}

export function getStoreSettingsRow(): StoreSettings {
  const r = db.prepare('SELECT * FROM store_settings WHERE id = ?').get('store') as Record<string, unknown> | undefined;
  if (!r) return INITIAL_STORE_SETTINGS;
  return {
    businessName: String(r.businessName),
    contactPerson: String(r.contactPerson || 'V. Sreenivas'),
    address: String(r.address),
    city: String(r.city || 'Kadapa'),
    state: String(r.state || 'Andhra Pradesh'),
    pinCode: String(r.pinCode || '516001'),
    phone: String(r.phone),
    secondaryPhone: String(r.secondaryPhone || ''),
    email: String(r.email),
    gstin: String(r.gstin || ''),
    openingHours: String(r.openingHours),
    gstPercent: Number(r.gstPercent),
    freeDeliveryThresholdInr: Number(r.freeDeliveryThresholdInr),
    standardDeliveryFeeInr: Number(r.standardDeliveryFeeInr),
    codEnabled: Boolean(r.codEnabled),
    quoteRequestEnabled: Boolean(r.quoteRequestEnabled),
    upiPaymentEnabled:
      r.upiPaymentEnabled === undefined ? true : Boolean(r.upiPaymentEnabled),
    upiQrUrl: String(r.upiQrUrl || ''),
    upiId: String(r.upiId || ''),
    bankName: r.bankName !== undefined ? String(r.bankName || '') : INITIAL_STORE_SETTINGS.bankName,
    bankAccountNumber:
      r.bankAccountNumber !== undefined
        ? String(r.bankAccountNumber || '')
        : INITIAL_STORE_SETTINGS.bankAccountNumber,
    bankIfsc: r.bankIfsc !== undefined ? String(r.bankIfsc || '') : INITIAL_STORE_SETTINGS.bankIfsc,
    invoiceTerms:
      r.invoiceTerms !== undefined
        ? String(r.invoiceTerms || '')
        : INITIAL_STORE_SETTINGS.invoiceTerms,
    invoiceQrUrl:
      r.invoiceQrUrl !== undefined ? String(r.invoiceQrUrl || '') : INITIAL_STORE_SETTINGS.invoiceQrUrl,
    invoiceStampUrl:
      r.invoiceStampUrl !== undefined
        ? String(r.invoiceStampUrl || '')
        : INITIAL_STORE_SETTINGS.invoiceStampUrl,
    invoiceSignatureUrl:
      r.invoiceSignatureUrl !== undefined ? String(r.invoiceSignatureUrl || '') : '',
    isPlaceholderContact: Boolean(r.isPlaceholderContact),
    updatedAt: String(r.updatedAt),
  };
}

export function saveStoreSettingsRow(s: StoreSettings): void {
  db.prepare(`
    INSERT INTO store_settings (
      id, businessName, contactPerson, address, city, state, pinCode, phone, secondaryPhone,
      email, gstin, openingHours, gstPercent, freeDeliveryThresholdInr, standardDeliveryFeeInr,
      codEnabled, quoteRequestEnabled, upiPaymentEnabled, upiQrUrl, upiId,
      bankName, bankAccountNumber, bankIfsc, invoiceTerms, invoiceQrUrl, invoiceStampUrl, invoiceSignatureUrl,
      isPlaceholderContact, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      businessName=excluded.businessName, contactPerson=excluded.contactPerson, address=excluded.address,
      city=excluded.city, state=excluded.state, pinCode=excluded.pinCode, phone=excluded.phone,
      secondaryPhone=excluded.secondaryPhone, email=excluded.email, gstin=excluded.gstin,
      openingHours=excluded.openingHours, gstPercent=excluded.gstPercent,
      freeDeliveryThresholdInr=excluded.freeDeliveryThresholdInr,
      standardDeliveryFeeInr=excluded.standardDeliveryFeeInr,
      codEnabled=excluded.codEnabled, quoteRequestEnabled=excluded.quoteRequestEnabled,
      upiPaymentEnabled=excluded.upiPaymentEnabled, upiQrUrl=excluded.upiQrUrl, upiId=excluded.upiId,
      bankName=excluded.bankName, bankAccountNumber=excluded.bankAccountNumber, bankIfsc=excluded.bankIfsc,
      invoiceTerms=excluded.invoiceTerms, invoiceQrUrl=excluded.invoiceQrUrl,
      invoiceStampUrl=excluded.invoiceStampUrl, invoiceSignatureUrl=excluded.invoiceSignatureUrl,
      isPlaceholderContact=excluded.isPlaceholderContact, updatedAt=excluded.updatedAt
  `).run(
    'store',
    s.businessName,
    s.contactPerson || '',
    s.address,
    s.city || 'Kadapa',
    s.state || 'Andhra Pradesh',
    s.pinCode || '516001',
    s.phone,
    s.secondaryPhone || '',
    s.email,
    s.gstin || '',
    s.openingHours,
    s.gstPercent,
    s.freeDeliveryThresholdInr,
    s.standardDeliveryFeeInr,
    s.codEnabled ? 1 : 0,
    s.quoteRequestEnabled ? 1 : 0,
    s.upiPaymentEnabled !== false ? 1 : 0,
    s.upiQrUrl || '',
    s.upiId || '',
    s.bankName || '',
    s.bankAccountNumber || '',
    s.bankIfsc || '',
    s.invoiceTerms ?? 'Thanks for doing business with us!',
    s.invoiceQrUrl ?? '',
    s.invoiceStampUrl ?? '',
    s.invoiceSignatureUrl ?? '',
    s.isPlaceholderContact ? 1 : 0,
    s.updatedAt
  );
}

export function getWebsiteContentRow(): WebsiteContent {
  const r = db.prepare('SELECT * FROM website_content WHERE id = ?').get('main') as Record<string, unknown> | undefined;
  if (!r) return DEFAULT_WEBSITE_CONTENT;
  const rawTheme = String(r.defaultTheme || 'system');
  const defaultTheme =
    rawTheme === 'light' || rawTheme === 'dark' || rawTheme === 'system' ? rawTheme : 'system';
  return {
    logoUrl: String(r.logoUrl || ''),
    defaultTheme,
    aboutHeading: String(r.aboutHeading),
    aboutStory: String(r.aboutStory),
    aboutHighlights: String(r.aboutHighlights),
    faqs: JSON.parse(String(r.faqsJson || '[]')),
    shippingPolicy: String(r.shippingPolicy),
    returnsPolicy: String(r.returnsPolicy),
    privacyPolicy: String(r.privacyPolicy),
    termsPolicy: String(r.termsPolicy),
    updatedAt: String(r.updatedAt),
  };
}

export function saveWebsiteContentRow(w: WebsiteContent): void {
  const cleanTheme =
    w.defaultTheme === 'light' || w.defaultTheme === 'dark' || w.defaultTheme === 'system'
      ? w.defaultTheme
      : 'system';
  db.prepare(`
    INSERT INTO website_content (
      id, logoUrl, defaultTheme, aboutHeading, aboutStory, aboutHighlights, faqsJson,
      shippingPolicy, returnsPolicy, privacyPolicy, termsPolicy, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      logoUrl=excluded.logoUrl, defaultTheme=excluded.defaultTheme, aboutHeading=excluded.aboutHeading, aboutStory=excluded.aboutStory,
      aboutHighlights=excluded.aboutHighlights, faqsJson=excluded.faqsJson,
      shippingPolicy=excluded.shippingPolicy, returnsPolicy=excluded.returnsPolicy,
      privacyPolicy=excluded.privacyPolicy, termsPolicy=excluded.termsPolicy, updatedAt=excluded.updatedAt
  `).run(
    'main',
    w.logoUrl || '',
    cleanTheme,
    w.aboutHeading,
    w.aboutStory,
    w.aboutHighlights,
    JSON.stringify(w.faqs || []),
    w.shippingPolicy,
    w.returnsPolicy,
    w.privacyPolicy,
    w.termsPolicy,
    w.updatedAt
  );
}

export function getAiSettingsRow(): AiSettings {
  const r = db.prepare('SELECT * FROM ai_settings WHERE id = ?').get('main') as Record<string, unknown> | undefined;
  if (!r) return DEFAULT_AI_SETTINGS;
  return {
    enabled: Boolean(r.enabled),
    customInstructions: String(r.customInstructions),
    strictVerifiedOnly: Boolean(r.strictVerifiedOnly),
    updatedAt: String(r.updatedAt),
  };
}

export function saveAiSettingsRow(a: AiSettings): void {
  db.prepare(`
    INSERT INTO ai_settings (id, enabled, customInstructions, strictVerifiedOnly, updatedAt)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      enabled=excluded.enabled, customInstructions=excluded.customInstructions,
      strictVerifiedOnly=excluded.strictVerifiedOnly, updatedAt=excluded.updatedAt
  `).run('main', a.enabled ? 1 : 0, a.customInstructions, a.strictVerifiedOnly ? 1 : 0, a.updatedAt);
}

export function insertUnansweredQuestion(q: UnansweredQuestion): void {
  db.prepare(
    'INSERT INTO ai_unanswered_questions (id, question, userEmail, status, createdAt) VALUES (?, ?, ?, ?, ?)'
  ).run(q.id, q.question, q.userEmail || '', q.status, q.createdAt);
}

export function listUnansweredQuestions(): UnansweredQuestion[] {
  const rows = db
    .prepare('SELECT * FROM ai_unanswered_questions ORDER BY createdAt DESC LIMIT 100')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    question: String(r.question),
    userEmail: r.userEmail ? String(r.userEmail) : undefined,
    status: String(r.status) as 'open' | 'resolved',
    createdAt: String(r.createdAt),
  }));
}

export function resolveUnansweredQuestion(id: string, status: 'open' | 'resolved'): void {
  db.prepare('UPDATE ai_unanswered_questions SET status = ? WHERE id = ?').run(status, id);
}

export function insertEnquiry(e: CustomerEnquiry): void {
  db.prepare(`
    INSERT INTO enquiries (id, name, email, phone, subject, message, status, adminNotes, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(e.id, e.name, e.email, e.phone || '', e.subject, e.message, e.status, e.adminNotes || '', e.createdAt, e.updatedAt);
}

export function listEnquiries(): CustomerEnquiry[] {
  const rows = db.prepare('SELECT * FROM enquiries ORDER BY createdAt DESC LIMIT 200').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    email: String(r.email),
    phone: r.phone ? String(r.phone) : undefined,
    subject: String(r.subject),
    message: String(r.message),
    status: String(r.status) as CustomerEnquiry['status'],
    adminNotes: r.adminNotes ? String(r.adminNotes) : undefined,
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  }));
}

export function updateEnquiryRow(id: string, status: CustomerEnquiry['status'], adminNotes: string): void {
  db.prepare('UPDATE enquiries SET status = ?, adminNotes = ?, updatedAt = ? WHERE id = ?').run(
    status,
    adminNotes,
    new Date().toISOString(),
    id
  );
}

export function upsertCustomerRow(c: UserProfile): void {
  db.prepare(`
    INSERT INTO customers (uid, displayName, email, phone, institutionName, gstNumber, isDisabled, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      displayName=excluded.displayName, email=excluded.email,
      phone=CASE WHEN excluded.phone != '' THEN excluded.phone ELSE customers.phone END,
      institutionName=CASE WHEN excluded.institutionName != '' THEN excluded.institutionName ELSE customers.institutionName END,
      gstNumber=CASE WHEN excluded.gstNumber != '' THEN excluded.gstNumber ELSE customers.gstNumber END,
      updatedAt=excluded.updatedAt
  `).run(
    c.uid,
    c.displayName,
    c.email,
    c.phone || '',
    c.institutionName || '',
    c.gstNumber || '',
    c.isDisabled ? 1 : 0,
    c.createdAt,
    c.updatedAt
  );
}

export function listCustomers(): UserProfile[] {
  const rows = db.prepare('SELECT * FROM customers ORDER BY updatedAt DESC').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    uid: String(r.uid),
    displayName: String(r.displayName),
    email: String(r.email),
    phone: r.phone ? String(r.phone) : undefined,
    institutionName: r.institutionName ? String(r.institutionName) : undefined,
    gstNumber: r.gstNumber ? String(r.gstNumber) : undefined,
    isDisabled: Boolean(r.isDisabled),
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  }));
}

export function setCustomerDisabled(uid: string, disabled: boolean): void {
  db.prepare('UPDATE customers SET isDisabled = ?, updatedAt = ? WHERE uid = ?').run(
    disabled ? 1 : 0,
    new Date().toISOString(),
    uid
  );
}

function rowToOrder(r: Record<string, unknown>, includeAudit = false): Order {
  let gstBreakdown: Order['gstBreakdown'];
  try {
    const parsed = JSON.parse(String(r.gstBreakdownJson || '[]'));
    if (Array.isArray(parsed) && parsed.length > 0) {
      gstBreakdown = parsed;
    }
  } catch {
    gstBreakdown = undefined;
  }

  let billingAddress: Order['billingAddress'];
  try {
    const rawBill = String(r.billingAddressJson || '').trim();
    if (rawBill) {
      billingAddress = JSON.parse(rawBill);
    }
  } catch {
    billingAddress = undefined;
  }

  const rawTaxMode = String(r.taxMode || 'auto');
  const taxMode: Order['taxMode'] =
    rawTaxMode === 'intra_state' || rawTaxMode === 'inter_state' ? rawTaxMode : 'auto';

  const id = String(r.id);
  return {
    id,
    orderNumber: String(r.orderNumber),
    invoiceNumber: r.invoiceNumber ? String(r.invoiceNumber) : String(r.orderNumber),
    invoiceDate: r.invoiceDate ? String(r.invoiceDate) : String(r.createdAt),
    poNumber: r.poNumber ? String(r.poNumber) : undefined,
    poDate: r.poDate ? String(r.poDate) : undefined,
    userId: String(r.userId),
    customerName: String(r.customerName),
    customerEmail: String(r.customerEmail),
    customerPhone: String(r.customerPhone),
    billingName: r.billingName ? String(r.billingName) : undefined,
    billingAddress,
    shippingAddress: JSON.parse(String(r.shippingAddressJson)),
    customerGstin: r.customerGstin ? String(r.customerGstin) : undefined,
    customerState: r.customerState ? String(r.customerState) : undefined,
    placeOfSupply: r.placeOfSupply ? String(r.placeOfSupply) : undefined,
    taxMode,
    items: JSON.parse(String(r.itemsJson)),
    subtotalInr: Number(r.subtotalInr),
    gstInr: Number(r.gstInr),
    gstBreakdown,
    deliveryChargeInr: Number(r.deliveryChargeInr),
    roundOffInr: r.roundOffInr !== null && r.roundOffInr !== undefined ? Number(r.roundOffInr) : undefined,
    totalInr: Number(r.totalInr),
    receivedAmountInr:
      r.receivedAmountInr !== null && r.receivedAmountInr !== undefined
        ? Number(r.receivedAmountInr)
        : undefined,
    youSavedInr:
      r.youSavedInr !== null && r.youSavedInr !== undefined ? Number(r.youSavedInr) : undefined,
    invoiceTerms: r.invoiceTerms ? String(r.invoiceTerms) : undefined,
    paymentMethod: String(r.paymentMethod) as Order['paymentMethod'],
    paymentStatus: String(r.paymentStatus) as Order['paymentStatus'],
    paymentReferenceId: r.paymentReferenceId ? String(r.paymentReferenceId) : undefined,
    paymentProofUrl: r.paymentProofUrl ? String(r.paymentProofUrl) : undefined,
    paymentProofUploadedAt: r.paymentProofUploadedAt ? String(r.paymentProofUploadedAt) : undefined,
    paymentVerificationNote: r.paymentVerificationNote ? String(r.paymentVerificationNote) : undefined,
    status: String(r.status) as Order['status'],
    trackingNumber: r.trackingNumber ? String(r.trackingNumber) : undefined,
    carrierName: r.carrierName ? String(r.carrierName) : undefined,
    trackingUrl: r.trackingUrl ? String(r.trackingUrl) : undefined,
    complianceDocumentRef: r.complianceDocumentRef ? String(r.complianceDocumentRef) : undefined,
    notes: r.notes ? String(r.notes) : undefined,
    isDeleted: Boolean(r.isDeleted),
    deletedAt: r.deletedAt ? String(r.deletedAt) : undefined,
    deletedBy: r.deletedBy ? String(r.deletedBy) : undefined,
    deleteReason: r.deleteReason ? String(r.deleteReason) : undefined,
    restoredAt: r.restoredAt ? String(r.restoredAt) : undefined,
    restoredBy: r.restoredBy ? String(r.restoredBy) : undefined,
    invoiceAuditHistory: includeAudit ? listInvoiceAuditLogs(id) : undefined,
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  };
}

export function isInvoiceNumberTaken(
  invoiceNumber: string,
  excludeOrderId?: string,
  excludeOfflineSaleId?: string
): boolean {
  const clean = invoiceNumber.trim();
  if (!clean) return false;
  const orderRow = excludeOrderId
    ? (db
        .prepare(
          "SELECT id FROM orders WHERE TRIM(COALESCE(invoiceNumber, '')) != '' AND LOWER(TRIM(invoiceNumber)) = LOWER(?) AND id != ? LIMIT 1"
        )
        .get(clean, excludeOrderId) as { id: string } | undefined)
    : (db
        .prepare(
          "SELECT id FROM orders WHERE TRIM(COALESCE(invoiceNumber, '')) != '' AND LOWER(TRIM(invoiceNumber)) = LOWER(?) LIMIT 1"
        )
        .get(clean) as { id: string } | undefined);
  if (orderRow) return true;

  const offRow = excludeOfflineSaleId
    ? (db
        .prepare(
          "SELECT id FROM offline_sales WHERE TRIM(COALESCE(invoiceNumber, '')) != '' AND LOWER(TRIM(invoiceNumber)) = LOWER(?) AND id != ? LIMIT 1"
        )
        .get(clean, excludeOfflineSaleId) as { id: string } | undefined)
    : (db
        .prepare(
          "SELECT id FROM offline_sales WHERE TRIM(COALESCE(invoiceNumber, '')) != '' AND LOWER(TRIM(invoiceNumber)) = LOWER(?) LIMIT 1"
        )
        .get(clean) as { id: string } | undefined);
  return Boolean(offRow);
}

export function insertOrderRow(o: Order): void {
  db.prepare(`
    INSERT INTO orders (
      id, orderNumber, invoiceNumber, invoiceDate, poNumber, poDate,
      userId, customerName, customerEmail, customerPhone,
      billingName, billingAddressJson, shippingAddressJson,
      customerGstin, customerState, placeOfSupply, taxMode,
      itemsJson, subtotalInr, gstInr, gstBreakdownJson, deliveryChargeInr,
      roundOffInr, totalInr, receivedAmountInr, youSavedInr, invoiceTerms,
      paymentMethod, paymentStatus, paymentReferenceId, paymentProofUrl,
      paymentProofFile, paymentProofUploadedAt, paymentVerificationNote, status,
      trackingNumber, carrierName, trackingUrl, complianceDocumentRef, notes,
      isDeleted, deletedAt, deletedBy, deleteReason, restoredAt, restoredBy,
      createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    o.id,
    o.orderNumber,
    (o.invoiceNumber || o.orderNumber).trim(),
    o.invoiceDate || o.createdAt,
    o.poNumber || '',
    o.poDate || '',
    o.userId,
    o.customerName,
    o.customerEmail,
    o.customerPhone,
    o.billingName || '',
    o.billingAddress ? JSON.stringify(o.billingAddress) : '',
    JSON.stringify(o.shippingAddress),
    o.customerGstin || '',
    o.customerState || '',
    o.placeOfSupply || '',
    o.taxMode || 'auto',
    JSON.stringify(o.items),
    o.subtotalInr,
    o.gstInr,
    JSON.stringify(o.gstBreakdown || []),
    o.deliveryChargeInr,
    o.roundOffInr ?? null,
    o.totalInr,
    o.receivedAmountInr ?? null,
    o.youSavedInr ?? null,
    o.invoiceTerms || '',
    o.paymentMethod,
    o.paymentStatus,
    o.paymentReferenceId || '',
    o.paymentProofUrl || '',
    '',
    o.paymentProofUploadedAt || '',
    o.paymentVerificationNote || '',
    o.status,
    o.trackingNumber || '',
    o.carrierName || '',
    o.trackingUrl || '',
    o.complianceDocumentRef || '',
    o.notes || '',
    o.isDeleted ? 1 : 0,
    o.deletedAt || '',
    o.deletedBy || '',
    o.deleteReason || '',
    o.restoredAt || '',
    o.restoredBy || '',
    o.createdAt || new Date().toISOString(),
    o.updatedAt || o.createdAt || new Date().toISOString()
  );
}

export function listOrders(userId?: string): Order[] {
  const rows = userId
    ? (db
        .prepare('SELECT * FROM orders WHERE userId = ? AND COALESCE(isDeleted, 0) = 0 ORDER BY createdAt DESC')
        .all(userId) as Record<string, unknown>[])
    : (db.prepare('SELECT * FROM orders ORDER BY createdAt DESC').all() as Record<string, unknown>[]);
  return rows.map((r) => rowToOrder(r, !userId));
}

export function getOrderById(id: string): Order | null {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToOrder(row, true) : null;
}

export function listInvoiceAuditLogs(orderId: string): InvoiceAuditEntry[] {
  const rows = db
    .prepare('SELECT * FROM invoice_audit_logs WHERE orderId = ? ORDER BY createdAt DESC LIMIT 100')
    .all(orderId) as Record<string, unknown>[];
  return rows.map((r) => {
    let previousData: Record<string, unknown> = {};
    let newData: Record<string, unknown> = {};
    try {
      previousData = JSON.parse(String(r.previousJson || '{}'));
    } catch {
      previousData = {};
    }
    try {
      newData = JSON.parse(String(r.newJson || '{}'));
    } catch {
      newData = {};
    }
    return {
      id: String(r.id),
      orderId: String(r.orderId),
      invoiceNumber: String(r.invoiceNumber),
      editedBy: String(r.editedBy),
      summary: String(r.summary),
      previousData,
      newData,
      createdAt: String(r.createdAt),
    };
  });
}

export function insertInvoiceAuditLog(entry: InvoiceAuditEntry): void {
  db.prepare(`
    INSERT INTO invoice_audit_logs (
      id, orderId, invoiceNumber, editedBy, summary, previousJson, newJson, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.id,
    entry.orderId,
    entry.invoiceNumber,
    entry.editedBy,
    entry.summary,
    JSON.stringify(entry.previousData || {}),
    JSON.stringify(entry.newData || {}),
    entry.createdAt
  );
}

export function updateOrderInvoiceRow(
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
  }
): void {
  db.prepare(`
    UPDATE orders SET
      invoiceNumber = ?,
      invoiceDate = ?,
      poNumber = ?,
      poDate = ?,
      billingName = ?,
      billingAddressJson = ?,
      shippingAddressJson = ?,
      customerGstin = ?,
      customerState = ?,
      placeOfSupply = ?,
      taxMode = ?,
      itemsJson = ?,
      subtotalInr = ?,
      gstInr = ?,
      gstBreakdownJson = ?,
      deliveryChargeInr = ?,
      roundOffInr = ?,
      totalInr = ?,
      receivedAmountInr = ?,
      youSavedInr = ?,
      invoiceTerms = ?,
      updatedAt = ?
    WHERE id = ?
  `).run(
    updates.invoiceNumber.trim(),
    updates.invoiceDate,
    updates.poNumber || '',
    updates.poDate || '',
    updates.billingName || '',
    updates.billingAddress ? JSON.stringify(updates.billingAddress) : '',
    JSON.stringify(updates.shippingAddress),
    updates.customerGstin || '',
    updates.customerState || '',
    updates.placeOfSupply || '',
    updates.taxMode,
    JSON.stringify(updates.items),
    updates.subtotalInr,
    updates.gstInr,
    JSON.stringify(updates.gstBreakdown || []),
    updates.deliveryChargeInr,
    updates.roundOffInr,
    updates.totalInr,
    updates.receivedAmountInr ?? null,
    updates.youSavedInr ?? null,
    updates.invoiceTerms ?? '',
    new Date().toISOString(),
    id
  );
}

export function getOrderPaymentProofFile(id: string): string | null {
  const row = db
    .prepare('SELECT paymentProofFile FROM orders WHERE id = ?')
    .get(id) as { paymentProofFile?: string } | undefined;
  return row?.paymentProofFile ? String(row.paymentProofFile) : null;
}

export function attachOrderPaymentProof(
  id: string,
  updates: {
    paymentReferenceId?: string;
    paymentProofUrl: string;
    paymentProofFile: string;
    paymentProofUploadedAt: string;
  }
): void {
  // IMPORTANT: Attaching payment proof NEVER marks an order paid_verified and NEVER alters fulfillment status.
  db.prepare(`
    UPDATE orders SET
      paymentReferenceId = CASE WHEN ? != '' THEN ? ELSE paymentReferenceId END,
      paymentProofUrl = ?,
      paymentProofFile = ?,
      paymentProofUploadedAt = ?,
      paymentStatus = 'payment_verification_pending',
      updatedAt = ?
    WHERE id = ?
  `).run(
    updates.paymentReferenceId || '',
    updates.paymentReferenceId || '',
    updates.paymentProofUrl,
    updates.paymentProofFile,
    updates.paymentProofUploadedAt,
    new Date().toISOString(),
    id
  );
}

export function updateOrderPaymentStatusManual(
  id: string,
  updates: {
    paymentStatus: Order['paymentStatus'];
    paymentVerificationNote?: string;
  }
): void {
  // Keeps paymentStatus completely independent from fulfillment order.status
  db.prepare(`
    UPDATE orders SET
      paymentStatus = ?,
      paymentVerificationNote = COALESCE(?, paymentVerificationNote),
      updatedAt = ?
    WHERE id = ?
  `).run(
    updates.paymentStatus,
    updates.paymentVerificationNote ?? null,
    new Date().toISOString(),
    id
  );
}

export function updateOrderAdminRow(
  id: string,
  updates: {
    status: Order['status'];
    paymentStatus?: Order['paymentStatus'];
    paymentVerificationNote?: string;
    trackingNumber?: string;
    carrierName?: string;
    trackingUrl?: string;
  }
): void {
  db.prepare(`
    UPDATE orders SET
      status = ?,
      paymentStatus = COALESCE(?, paymentStatus),
      paymentVerificationNote = COALESCE(?, paymentVerificationNote),
      trackingNumber = COALESCE(?, trackingNumber),
      carrierName = COALESCE(?, carrierName),
      trackingUrl = COALESCE(?, trackingUrl),
      updatedAt = ?
    WHERE id = ?
  `).run(
    updates.status,
    updates.paymentStatus ?? null,
    updates.paymentVerificationNote ?? null,
    updates.trackingNumber ?? null,
    updates.carrierName ?? null,
    updates.trackingUrl ?? null,
    new Date().toISOString(),
    id
  );
}

export function softDeleteOrderRow(id: string, adminEmail: string, reason = ''): void {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE orders SET
      isDeleted = 1,
      deletedAt = ?,
      deletedBy = ?,
      deleteReason = ?,
      updatedAt = ?
    WHERE id = ?
  `).run(now, adminEmail, reason.trim().slice(0, 300), now, id);
}

export function restoreOrderRow(id: string, adminEmail: string): void {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE orders SET
      isDeleted = 0,
      restoredAt = ?,
      restoredBy = ?,
      updatedAt = ?
    WHERE id = ?
  `).run(now, adminEmail, now, id);
}

export function insertCatalogueDocument(doc: CatalogueDocumentRecord): void {
  db.prepare(`
    INSERT INTO catalogue_documents (
      id, filename, mimeType, sizeBytes, fileUrl, extractedCount, flaggedCount,
      pageCount, importedCount, duplicateCount, failedCount, verificationSummary,
      status, uploadedBy, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    doc.id,
    doc.filename,
    doc.mimeType,
    doc.sizeBytes,
    doc.fileUrl,
    doc.extractedCount,
    doc.flaggedCount,
    doc.pageCount ?? 0,
    doc.importedCount ?? 0,
    doc.duplicateCount ?? 0,
    doc.failedCount ?? 0,
    doc.verificationSummary || '',
    doc.status,
    doc.uploadedBy,
    doc.createdAt
  );
}

export function getCatalogueDocumentById(id: string): CatalogueDocumentRecord | null {
  const r = db.prepare('SELECT * FROM catalogue_documents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    filename: String(r.filename),
    mimeType: String(r.mimeType),
    sizeBytes: Number(r.sizeBytes),
    fileUrl: String(r.fileUrl),
    extractedCount: Number(r.extractedCount),
    flaggedCount: Number(r.flaggedCount),
    pageCount: Number(r.pageCount || 0),
    importedCount: Number(r.importedCount || 0),
    duplicateCount: Number(r.duplicateCount || 0),
    failedCount: Number(r.failedCount || 0),
    verificationSummary: String(r.verificationSummary || ''),
    status: String(r.status) as CatalogueDocumentRecord['status'],
    uploadedBy: String(r.uploadedBy),
    createdAt: String(r.createdAt),
  };
}

export function updateCatalogueDocumentMeta(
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
): void {
  db.prepare(`
    UPDATE catalogue_documents SET
      extractedCount = COALESCE(?, extractedCount),
      flaggedCount = COALESCE(?, flaggedCount),
      importedCount = COALESCE(?, importedCount),
      duplicateCount = COALESCE(?, duplicateCount),
      failedCount = COALESCE(?, failedCount),
      status = COALESCE(?, status),
      verificationSummary = COALESCE(?, verificationSummary)
    WHERE id = ?
  `).run(
    updates.extractedCount ?? null,
    updates.flaggedCount ?? null,
    updates.importedCount ?? null,
    updates.duplicateCount ?? null,
    updates.failedCount ?? null,
    updates.status ?? null,
    updates.verificationSummary ?? null,
    id
  );
}

export function markCatalogueDocumentPublished(id: string): void {
  db.prepare('UPDATE catalogue_documents SET status = ? WHERE id = ?').run('published', id);
}

export function listCatalogueDocuments(): CatalogueDocumentRecord[] {
  const rows = db.prepare('SELECT * FROM catalogue_documents ORDER BY createdAt DESC').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    filename: String(r.filename),
    mimeType: String(r.mimeType),
    sizeBytes: Number(r.sizeBytes),
    fileUrl: String(r.fileUrl),
    extractedCount: Number(r.extractedCount),
    flaggedCount: Number(r.flaggedCount),
    pageCount: Number(r.pageCount || 0),
    importedCount: Number(r.importedCount || 0),
    duplicateCount: Number(r.duplicateCount || 0),
    failedCount: Number(r.failedCount || 0),
    verificationSummary: String(r.verificationSummary || ''),
    status: String(r.status) as CatalogueDocumentRecord['status'],
    uploadedBy: String(r.uploadedBy),
    createdAt: String(r.createdAt),
  }));
}

export function insertUploadedAsset(asset: UploadedMediaAsset): void {
  db.prepare(`
    INSERT INTO uploaded_assets (id, filename, mimeType, sizeBytes, fileUrl, kind, verified, verificationNote, uploadedBy, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    asset.id,
    asset.filename,
    asset.mimeType,
    asset.sizeBytes,
    asset.fileUrl,
    asset.kind,
    asset.verified ? 1 : 0,
    asset.verificationNote,
    asset.uploadedBy,
    asset.createdAt
  );
}

export function listUploadedAssets(kind?: UploadedMediaAsset['kind']): UploadedMediaAsset[] {
  const rows = kind
    ? (db.prepare('SELECT * FROM uploaded_assets WHERE kind = ? ORDER BY createdAt DESC LIMIT 300').all(kind) as Record<string, unknown>[])
    : (db.prepare('SELECT * FROM uploaded_assets ORDER BY createdAt DESC LIMIT 300').all() as Record<string, unknown>[]);
  return rows.map((r) => ({
    id: String(r.id),
    filename: String(r.filename),
    mimeType: String(r.mimeType),
    sizeBytes: Number(r.sizeBytes),
    fileUrl: String(r.fileUrl),
    kind: String(r.kind) as UploadedMediaAsset['kind'],
    verified: Boolean(r.verified),
    verificationNote: String(r.verificationNote || ''),
    uploadedBy: String(r.uploadedBy),
    createdAt: String(r.createdAt),
  }));
}

export function deleteUploadedAsset(id: string): void {
  db.prepare('DELETE FROM uploaded_assets WHERE id = ?').run(id);
}

export function insertAuditLog(entry: AuditLogEntry): void {
  db.prepare(`
    INSERT INTO audit_logs (id, actorEmail, action, targetType, targetId, details, ipAddress, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.id,
    entry.actorEmail,
    entry.action,
    entry.targetType,
    entry.targetId,
    entry.details,
    entry.ipAddress,
    entry.createdAt
  );
}

export function listAuditLogs(): AuditLogEntry[] {
  const rows = db.prepare('SELECT * FROM audit_logs ORDER BY createdAt DESC LIMIT 250').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    actorEmail: String(r.actorEmail),
    action: String(r.action),
    targetType: String(r.targetType),
    targetId: String(r.targetId),
    details: String(r.details),
    ipAddress: String(r.ipAddress || ''),
    createdAt: String(r.createdAt),
  }));
}

function rowToOfflineSale(r: Record<string, unknown>): OfflineSaleRecord {
  let itemsSnapshot: OfflineSaleLineSnapshot[] | undefined;
  try {
    const parsed = JSON.parse(String(r.itemsSnapshotJson || '[]'));
    if (Array.isArray(parsed) && parsed.length > 0) {
      itemsSnapshot = parsed as OfflineSaleLineSnapshot[];
    }
  } catch {
    itemsSnapshot = undefined;
  }

  return {
    id: String(r.id),
    receiptNumber: String(r.receiptNumber),
    transactionType: String(r.transactionType) as OfflineSaleRecord['transactionType'],
    productId: String(r.productId),
    sku: String(r.sku),
    barcode: r.barcode ? String(r.barcode) : undefined,
    productName: String(r.productName),
    unitPriceInr: Number(r.unitPriceInr),
    quantity: Number(r.quantity),
    totalAmountInr: Number(r.totalAmountInr),
    previousAvailable: Number(r.previousAvailable),
    newAvailable: Number(r.newAvailable),
    stockDelta: Number(r.stockDelta),
    reason: String(r.reason || ''),
    customerNote: r.customerNote ? String(r.customerNote) : undefined,
    paymentMode: String(r.paymentMode || 'cash') as OfflineSaleRecord['paymentMode'],
    relatedSaleId: r.relatedSaleId ? String(r.relatedSaleId) : undefined,
    adminEmail: String(r.adminEmail),
    adminUsername: r.adminUsername ? String(r.adminUsername) : undefined,
    invoiceNumber: r.invoiceNumber ? String(r.invoiceNumber) : undefined,
    invoiceDate: r.invoiceDate ? String(r.invoiceDate) : undefined,
    invoiceGeneratedAt: r.invoiceGeneratedAt ? String(r.invoiceGeneratedAt) : undefined,
    invoiceGeneratedBy: r.invoiceGeneratedBy ? String(r.invoiceGeneratedBy) : undefined,
    invoicePdfStorageKey: r.invoicePdfStorageKey ? String(r.invoicePdfStorageKey) : undefined,
    customerName: r.customerName ? String(r.customerName) : undefined,
    customerPhone: r.customerPhone ? String(r.customerPhone) : undefined,
    customerEmail: r.customerEmail ? String(r.customerEmail) : undefined,
    customerGstin: r.customerGstin ? String(r.customerGstin) : undefined,
    customerAddress: r.customerAddress ? String(r.customerAddress) : undefined,
    customerState: r.customerState ? String(r.customerState) : undefined,
    discountPercent:
      r.discountPercent !== null && r.discountPercent !== undefined
        ? Number(r.discountPercent)
        : undefined,
    discountAmountInr:
      r.discountAmountInr !== null && r.discountAmountInr !== undefined
        ? Number(r.discountAmountInr)
        : undefined,
    subtotalInr:
      r.subtotalInr !== null && r.subtotalInr !== undefined ? Number(r.subtotalInr) : undefined,
    gstRate: r.gstRate !== null && r.gstRate !== undefined ? Number(r.gstRate) : undefined,
    gstApplied: Boolean(r.gstApplied),
    gstInr: r.gstInr !== null && r.gstInr !== undefined ? Number(r.gstInr) : undefined,
    roundOffInr:
      r.roundOffInr !== null && r.roundOffInr !== undefined ? Number(r.roundOffInr) : undefined,
    finalTotalInr:
      r.finalTotalInr !== null && r.finalTotalInr !== undefined
        ? Number(r.finalTotalInr)
        : undefined,
    itemsSnapshot,
    createdAt: String(r.createdAt),
  };
}

export function insertOfflineSaleRow(s: OfflineSaleRecord): void {
  db.prepare(`
    INSERT INTO offline_sales (
      id, receiptNumber, transactionType, productId, sku, barcode, productName,
      unitPriceInr, quantity, totalAmountInr, previousAvailable, newAvailable,
      stockDelta, reason, customerNote, paymentMode, relatedSaleId,
      adminEmail, adminUsername,
      invoiceNumber, invoiceDate, invoiceGeneratedAt, invoiceGeneratedBy, invoicePdfStorageKey,
      customerName, customerPhone, customerEmail, customerGstin, customerAddress, customerState,
      discountPercent, discountAmountInr, subtotalInr, gstRate, gstApplied, gstInr,
      roundOffInr, finalTotalInr, itemsSnapshotJson,
      createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    s.id,
    s.receiptNumber,
    s.transactionType,
    s.productId,
    s.sku,
    s.barcode || '',
    s.productName,
    s.unitPriceInr,
    s.quantity,
    s.totalAmountInr,
    s.previousAvailable,
    s.newAvailable,
    s.stockDelta,
    s.reason || '',
    s.customerNote || '',
    s.paymentMode,
    s.relatedSaleId || '',
    s.adminEmail,
    s.adminUsername || '',
    s.invoiceNumber || '',
    s.invoiceDate || '',
    s.invoiceGeneratedAt || '',
    s.invoiceGeneratedBy || '',
    s.invoicePdfStorageKey || '',
    s.customerName || '',
    s.customerPhone || '',
    s.customerEmail || '',
    s.customerGstin || '',
    s.customerAddress || '',
    s.customerState || '',
    roundCurrency(s.discountPercent ?? 0),
    roundCurrency(s.discountAmountInr ?? 0),
    roundCurrency(s.subtotalInr ?? s.totalAmountInr),
    roundCurrency(s.gstRate ?? 0),
    s.gstApplied ? 1 : 0,
    roundCurrency(s.gstInr ?? 0),
    roundCurrency(s.roundOffInr ?? 0),
    roundCurrency(s.finalTotalInr ?? s.totalAmountInr),
    JSON.stringify(s.itemsSnapshot || []),
    s.createdAt
  );
}

export function updateOfflineSaleInvoiceRow(
  id: string,
  updates: {
    invoiceNumber?: string;
    invoiceDate?: string;
    invoiceGeneratedAt?: string;
    invoiceGeneratedBy?: string;
    invoicePdfStorageKey?: string;
    itemsSnapshot?: OfflineSaleLineSnapshot[];
  }
): void {
  db.prepare(`
    UPDATE offline_sales SET
      invoiceNumber = COALESCE(?, invoiceNumber),
      invoiceDate = COALESCE(?, invoiceDate),
      invoiceGeneratedAt = COALESCE(?, invoiceGeneratedAt),
      invoiceGeneratedBy = COALESCE(?, invoiceGeneratedBy),
      invoicePdfStorageKey = COALESCE(?, invoicePdfStorageKey),
      itemsSnapshotJson = COALESCE(?, itemsSnapshotJson)
    WHERE id = ?
  `).run(
    updates.invoiceNumber ?? null,
    updates.invoiceDate ?? null,
    updates.invoiceGeneratedAt ?? null,
    updates.invoiceGeneratedBy ?? null,
    updates.invoicePdfStorageKey ?? null,
    updates.itemsSnapshot ? JSON.stringify(updates.itemsSnapshot) : null,
    id
  );
}

export function listOfflineSales(limit = 200): OfflineSaleRecord[] {
  const safeLimit = Math.max(1, Math.min(5000, Math.floor(limit)));
  const rows = db
    .prepare('SELECT * FROM offline_sales ORDER BY createdAt DESC LIMIT ?')
    .all(safeLimit) as Record<string, unknown>[];
  return rows.map(rowToOfflineSale);
}

export function getOfflineSaleById(id: string): OfflineSaleRecord | null {
  const row = db
    .prepare('SELECT * FROM offline_sales WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? rowToOfflineSale(row) : null;
}

export function insertAiAdminActionRow(action: AiAdminAction): void {
  db.prepare(`
    INSERT INTO ai_admin_actions (id, actionType, status, createdAt, expiresAt, jsonPayload)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    action.id,
    action.actionType,
    action.status,
    action.createdAt,
    action.expiresAt,
    JSON.stringify(action)
  );
}

export function getAiAdminActionRow(id: string): AiAdminAction | null {
  const r = db
    .prepare('SELECT jsonPayload FROM ai_admin_actions WHERE id = ? LIMIT 1')
    .get(id) as { jsonPayload?: string } | undefined;
  if (!r?.jsonPayload) return null;
  try {
    return JSON.parse(r.jsonPayload) as AiAdminAction;
  } catch {
    return null;
  }
}

export function updateAiAdminActionRow(action: AiAdminAction): void {
  db.prepare(`
    UPDATE ai_admin_actions SET status = ?, jsonPayload = ? WHERE id = ?
  `).run(action.status, JSON.stringify(action), action.id);
}

export function saveR2CleanupTaskRow(task: R2CleanupTask): void {
  db.prepare(`
    INSERT INTO r2_cleanup_tasks (id, productId, status, updatedAt, jsonPayload)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      productId = excluded.productId,
      status = excluded.status,
      updatedAt = excluded.updatedAt,
      jsonPayload = excluded.jsonPayload
  `).run(task.id, task.productId, task.status, task.updatedAt, JSON.stringify(task));
}

export function getR2CleanupTaskByIdRow(id: string): R2CleanupTask | null {
  const r = db
    .prepare('SELECT jsonPayload FROM r2_cleanup_tasks WHERE id = ? LIMIT 1')
    .get(id) as { jsonPayload?: string } | undefined;
  if (!r?.jsonPayload) return null;
  try {
    return JSON.parse(r.jsonPayload) as R2CleanupTask;
  } catch {
    return null;
  }
}

export function getPendingR2CleanupTaskByProductIdRow(productId: string): R2CleanupTask | null {
  const r = db
    .prepare(
      `SELECT jsonPayload FROM r2_cleanup_tasks
       WHERE productId = ? AND status = 'pending_retry'
       ORDER BY updatedAt DESC LIMIT 1`
    )
    .get(productId) as { jsonPayload?: string } | undefined;
  if (!r?.jsonPayload) return null;
  try {
    return JSON.parse(r.jsonPayload) as R2CleanupTask;
  } catch {
    return null;
  }
}

export function listR2CleanupTaskRows(status?: R2CleanupTask['status']): R2CleanupTask[] {
  const rows = (
    status
      ? db
          .prepare('SELECT jsonPayload FROM r2_cleanup_tasks WHERE status = ? ORDER BY updatedAt DESC LIMIT 200')
          .all(status)
      : db.prepare('SELECT jsonPayload FROM r2_cleanup_tasks ORDER BY updatedAt DESC LIMIT 200').all()
  ) as Array<{ jsonPayload?: string }>;
  const tasks: R2CleanupTask[] = [];
  for (const r of rows) {
    if (!r.jsonPayload) continue;
    try {
      tasks.push(JSON.parse(r.jsonPayload) as R2CleanupTask);
    } catch {
      // ignore malformed row
    }
  }
  return tasks;
}
