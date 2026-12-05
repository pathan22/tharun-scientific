import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  type FunctionDeclaration,
  type GenerateContentResponse,
  Type,
} from '@google/genai';
import {
  attachOrderPaymentProof,
  batchUpsertProducts,
  db,
  deleteBannerRow,
  deleteCategoryRow,
  deleteProductRow,
  deleteUploadedAsset,
  ensureAllProductsHaveSkusAndBarcodes,
  findProductByIdentifier,
  generateUniqueCode128Barcode,
  generateUniqueSku,
  getAiSettingsRow,
  getCatalogueDocumentById,
  getOrderById,
  getOrderPaymentProofFile,
  getProductById,
  getStoreSettingsRow,
  getWebsiteContentRow,
  insertAuditLog,
  insertCatalogueDocument,
  insertEnquiry,
  insertOrderRow,
  insertReviewRow,
  insertUnansweredQuestion,
  insertUploadedAsset,
  isBarcodeTaken,
  isSkuTaken,
  listAuditLogs,
  listBanners,
  listCatalogueDocuments,
  listCategories,
  listCustomers,
  listEnquiries,
  listOfflineSales,
  listOrders,
  listProducts,
  listReviews,
  listUnansweredQuestions,
  listUploadedAssets,
  normalizeBarcodeString,
  resolveUnansweredQuestion,
  saveAiSettingsRow,
  saveStoreSettingsRow,
  saveWebsiteContentRow,
  seedDatabaseIfEmpty,
  setCustomerDisabled,
  updateCatalogueDocumentMeta,
  updateEnquiryRow,
  updateOrderAdminRow,
  updateOrderPaymentStatusManual,
  upsertBannerRow,
  upsertCategoryRow,
  upsertCustomerRow,
  upsertProductRow,
} from './server/db.ts';
import {
  buildBarcodeLabelsPdf,
  type BarcodeLabelLayout,
  type PrintableBarcodeItem,
} from './server/barcodePdf.ts';
import { encodeCode128B } from './src/utils/code128.ts';
import {
  clearAdminSessionCookie,
  constantTimeEqualString,
  createAdminSession,
  createRateLimiter,
  extractSessionToken,
  getClientIp,
  hashPasswordScrypt,
  recordAuditLog,
  requireAdminAuth,
  revokeAdminSessionToken,
  setAdminSessionCookie,
  verifyAdminSessionToken,
  verifyCsrfProtection,
  verifyPasswordScrypt,
  type AdminRequest,
} from './server/security.ts';
import {
  buildValidatedImportPreview,
  extractRowsFromPdfWithGemini,
  extractRowsFromSpreadsheet,
  matchAssetUrlsForRow,
  resolveSafePaymentProofPath,
  resolveSafeUploadPath,
  saveOriginalCatalogueDocument,
  savePaymentProofImage,
  saveUploadedImageFile,
  UPLOADS_ROOT_DIR,
  verifyStoredImageReadable,
  verifyStoredPdfReadable,
  verifyStoredSpreadsheetReadable,
} from './server/catalogueImport.ts';
import {
  formatGeminiHttpError,
  generateContentWithFallback,
  getServerGeminiClient,
  normalizeChatHistory,
} from './server/aiUtils.ts';
import {
  cancelAiStockProposal,
  confirmAiStockProposal,
  runAdminAiStockChat,
} from './server/aiInventory.ts';
import {
  applyInventoryMutation,
  commitStockImportRows,
  deductInventoryForOrderInTx,
  getInventoryByProductOrSku,
  getInventorySummary,
  InventoryError,
  type InventoryOperation,
  listInventoryWithProducts,
  listRecentInventoryImportBatches,
  listStockMovements,
  previewStockImportSpreadsheet,
  recordOfflineSaleOrAdjustmentTransaction,
  restoreInventoryForOrderInTx,
  syncProductInventoryOnSave,
} from './server/inventory.ts';
import type {
  AiSettings,
  AvailabilityStatus,
  Banner,
  Category,
  FileUploadVerification,
  ImportPreviewRow,
  OfflinePaymentMode,
  OfflineSaleTransactionType,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  SafetyClassification,
  StockImportPreviewRow,
  StoreSettings,
  ThemeMode,
  UploadedMediaAsset,
  WebsiteContent,
} from './src/types/store.ts';
import { searchProducts } from './src/utils/search.ts';

dotenv.config();
seedDatabaseIfEmpty();

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = process.cwd();
const UPLOADS_DIR = UPLOADS_ROOT_DIR;
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const MAX_CATALOGUE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_LOGO_BYTES = 10 * 1024 * 1024;

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CATALOGUE_BYTES,
    files: 20,
  },
});

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  try {
    const raw = fs.readFileSync(path.resolve(ROOT_DIR, 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw) as FirebaseAppletConfig;
  } catch {
    return null;
  }
}

const fbConfig = loadFirebaseConfig();
const BOOTSTRAP_OWNER_EMAIL = 'pathanadil2004@gmail.com';

async function verifyFirebaseCustomerToken(authHeader?: string): Promise<{
  ok: boolean;
  uid?: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
}> {
  if (!authHeader?.startsWith('Bearer ') || !fbConfig?.apiKey) return { ok: false };
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) return { ok: false };
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${fbConfig.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return { ok: false };
    const data = (await resp.json()) as {
      users?: Array<{
        localId: string;
        email?: string;
        displayName?: string;
        emailVerified?: boolean;
      }>;
    };
    const u = data.users?.[0];
    if (!u) return { ok: false };
    return {
      ok: true,
      uid: u.localId,
      email: u.email,
      displayName: u.displayName,
      emailVerified: Boolean(u.emailVerified),
    };
  } catch {
    return { ok: false };
  }
}

function getEnvAdminCredentials(): { email: string; passcode: string } | null {
  const passcode = (process.env.ADMIN_PASSCODE || '').trim();
  if (!passcode) return null;
  const email = (process.env.ADMIN_EMAIL || BOOTSTRAP_OWNER_EMAIL).trim().toLowerCase();
  return { email, passcode };
}

function getClaimedAdminAccount():
  | { id: string; username: string; email: string; passwordHash: string; role: string }
  | undefined {
  return db
    .prepare('SELECT id, username, email, passwordHash, role FROM admin_accounts ORDER BY updatedAt DESC LIMIT 1')
    .get() as
    | { id: string; username: string; email: string; passwordHash: string; role: string }
    | undefined;
}

const MAX_PAYMENT_PROOF_BYTES = 8 * 1024 * 1024;

const searchCatalogTool: FunctionDeclaration = {
  name: 'search_catalog',
  description:
    'Search the verified Tharun Scientific product catalogue by keyword, product name, chemical name, brand, SKU, or category.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'Search keywords, chemical name, brand, or SKU.' },
      category: { type: Type.STRING, description: 'Optional category name or ID.' },
      onlyInStock: { type: Type.BOOLEAN, description: 'Return only in-stock or low-stock items.' },
    },
    required: ['query'],
  },
};

const getProductDetailsTool: FunctionDeclaration = {
  name: 'get_product_details',
  description:
    'Retrieve verified price, stock availability, specifications, packaging size, and safety classification for a product by ID or SKU.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      productIdOrSku: { type: Type.STRING, description: 'Product ID or SKU.' },
    },
    required: ['productIdOrSku'],
  },
};

const compareProductsTool: FunctionDeclaration = {
  name: 'compare_products',
  description: 'Compare two or more products side-by-side from verified catalogue data.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      identifiers: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'List of product IDs or SKUs.',
      },
    },
    required: ['identifiers'],
  },
};

const getStoreInfoTool: FunctionDeclaration = {
  name: 'get_store_info',
  description: 'Get verified Tharun Scientific business details, timings, categories, and ordering process.',
  parameters: {
    type: Type.OBJECT,
    properties: { topic: { type: Type.STRING } },
  },
};

const logUnansweredQuestionTool: FunctionDeclaration = {
  name: 'log_unanswered_question',
  description:
    'Log a customer question that could not be answered from the verified Tharun Scientific catalogue so the store owner can follow up.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      question: { type: Type.STRING },
    },
    required: ['question'],
  },
};

function sanitizeProductForAi(p: Product) {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    brand: p.brand,
    manufacturer: p.manufacturer,
    categoryId: p.categoryId,
    categoryName: p.categoryName,
    priceInr: p.priceInr,
    packagingSize: p.packagingSize,
    specifications: p.specifications,
    stockQuantity: p.stockQuantity,
    availability: p.availability,
    safetyClass: p.safetyClass,
    requiresDocumentation: p.requiresDocumentation,
    restrictionNotice: p.restrictionNotice,
    isSampleData: p.isSampleData,
    chemicalFormula: p.chemicalFormula,
    casNumber: p.casNumber,
    productUrl: `#/product/${p.id}`,
  };
}

function csvEscape(value: unknown): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(
    express.json({
      limit: '12mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      fallthrough: true,
      dotfiles: 'deny',
      index: false,
      setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (filePath.toLowerCase().endsWith('.svg')) {
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; sandbox"
          );
        }
      },
    })
  );
  app.use('/uploads', (_req, res) => {
    res.status(404).json({ error: 'Uploaded file not found.' });
  });

  const authRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 25, prefix: 'admin_auth' });
  const adminApiRateLimit = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 180, prefix: 'admin_api' });
  const aiRateLimit = createRateLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 40, prefix: 'ai_chat' });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'tharun-scientific-api' });
  });

  // ==========================================
  // PUBLIC STOREFRONT & CUSTOMER ROUTES (Live SQLite DB)
  // ==========================================
  app.get('/api/store/bootstrap', (_req, res) => {
    const ai = getAiSettingsRow();
    res.json({
      products: listProducts(),
      categories: listCategories(),
      banners: listBanners(),
      reviews: listReviews(),
      settings: getStoreSettingsRow(),
      websiteContent: getWebsiteContentRow(),
      aiEnabled: ai.enabled,
    });
  });

  app.get('/api/products', (_req, res) => {
    const products = listProducts();
    res.json({ products, total: products.length });
  });

  app.get('/api/products/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
    const brand = typeof req.query.brand === 'string' ? req.query.brand.trim() : 'all';
    const availability =
      typeof req.query.availability === 'string' ? req.query.availability.trim() : 'all';
    const safety = typeof req.query.safety === 'string' ? req.query.safety.trim() : 'all';
    const maxPriceRaw = typeof req.query.maxPrice === 'string' ? req.query.maxPrice.trim() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'relevance';

    const allProducts = listProducts();
    const searched = q ? searchProducts(allProducts, q) : [...allProducts];
    const normalizedCategory = category.toLowerCase();

    const filtered = searched.filter((p) => {
      if (category && normalizedCategory !== 'all') {
        const matchesId = p.categoryId.toLowerCase() === normalizedCategory;
        const matchesName = p.categoryName.toLowerCase() === normalizedCategory;
        if (!matchesId && !matchesName) return false;
      }
      if (brand && brand.toLowerCase() !== 'all' && p.brand.toLowerCase() !== brand.toLowerCase()) {
        return false;
      }
      if (availability && availability !== 'all' && p.availability !== availability) {
        return false;
      }
      if (safety && safety !== 'all' && p.safetyClass !== safety) {
        return false;
      }
      if (maxPriceRaw !== '' && !Number.isNaN(Number(maxPriceRaw)) && p.priceInr > Number(maxPriceRaw)) {
        return false;
      }
      return true;
    });

    let sorted = filtered;
    if (sort === 'price_asc') {
      sorted = [...filtered].sort((a, b) => a.priceInr - b.priceInr);
    } else if (sort === 'price_desc') {
      sorted = [...filtered].sort((a, b) => b.priceInr - a.priceInr);
    } else if (sort === 'popular') {
      sorted = [...filtered].sort(
        (a, b) => Number(Boolean(b.isBestSeller)) - Number(Boolean(a.isBestSeller))
      );
    } else if (sort === 'newest') {
      sorted = [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    res.json({
      products: sorted,
      totalInCatalog: allProducts.length,
      matchCount: sorted.length,
      unfilteredMatchCount: searched.length,
      searchQuery: q,
    });
  });

  app.post('/api/enquiries', verifyCsrfProtection, (req, res) => {
    const { name, email, phone, subject, message } = req.body as Record<string, string>;
    if (!name?.trim() || !email?.trim() || !subject?.trim() || !message?.trim()) {
      res.status(400).json({ error: 'Name, email, subject, and message are required.' });
      return;
    }
    const now = new Date().toISOString();
    const id = `enq-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`;
    insertEnquiry({
      id,
      name: name.trim().slice(0, 120),
      email: email.trim().slice(0, 180),
      phone: (phone || '').trim().slice(0, 24),
      subject: subject.trim().slice(0, 160),
      message: message.trim().slice(0, 2000),
      status: 'new',
      createdAt: now,
      updatedAt: now,
    });
    res.json({ ok: true, id });
  });

  app.post('/api/customers/sync', verifyCsrfProtection, async (req, res) => {
    const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
    if (!verified.ok || !verified.uid || !verified.email) {
      res.status(401).json({ error: 'Valid customer authentication required.' });
      return;
    }
    const { displayName, phone, institutionName, gstNumber } = req.body as Record<string, string>;
    const existing = db
      .prepare('SELECT * FROM customers WHERE uid = ?')
      .get(verified.uid) as { isDisabled?: number; createdAt?: string } | undefined;
    if (existing?.isDisabled) {
      res.status(403).json({ error: 'This customer account has been disabled by the store administrator.' });
      return;
    }
    const now = new Date().toISOString();
    upsertCustomerRow({
      uid: verified.uid,
      displayName: (displayName || verified.displayName || verified.email.split('@')[0]).trim().slice(0, 120),
      email: verified.email,
      phone: (phone || '').trim().slice(0, 24),
      institutionName: (institutionName || '').trim().slice(0, 160),
      gstNumber: (gstNumber || '').trim().slice(0, 32),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    res.json({ ok: true });
  });

  app.get('/api/orders/mine', async (req, res) => {
    const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
    if (!verified.ok || !verified.uid) {
      res.status(401).json({ error: 'Sign in required to view your orders.' });
      return;
    }
    res.json({ orders: listOrders(verified.uid) });
  });

  app.post('/api/orders', verifyCsrfProtection, async (req, res) => {
    const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
    if (!verified.ok || !verified.uid || !verified.emailVerified) {
      res.status(401).json({ error: 'Verified customer sign-in is required to place an order.' });
      return;
    }

    const custRow = db
      .prepare('SELECT isDisabled FROM customers WHERE uid = ?')
      .get(verified.uid) as { isDisabled?: number } | undefined;
    if (custRow?.isDisabled) {
      res.status(403).json({ error: 'Your account is currently disabled. Please contact Tharun Scientific.' });
      return;
    }

    const body = req.body as {
      customerName?: string;
      customerEmail?: string;
      customerPhone?: string;
      shippingAddress?: Order['shippingAddress'];
      items?: Array<{ productId: string; quantity: number }>;
      paymentMethod?: Order['paymentMethod'];
      paymentReferenceId?: string;
      complianceDocumentRef?: string;
      notes?: string;
    };

    if (
      !body.customerName?.trim() ||
      !body.customerPhone?.trim() ||
      !body.shippingAddress?.line1?.trim() ||
      !/^[0-9]{6}$/.test(body.shippingAddress?.pinCode || '') ||
      !Array.isArray(body.items) ||
      body.items.length === 0
    ) {
      res.status(400).json({ error: 'Valid delivery details, 6-digit PIN code, and cart items are required.' });
      return;
    }

    const dbProducts = listProducts();
    const settings = getStoreSettingsRow();
    const orderItems: OrderItem[] = [];
    let subtotalInr = 0;
    let hasRestricted = false;
    let hasHazardous = false;

    for (const reqItem of body.items) {
      const prod = dbProducts.find((p) => p.id === reqItem.productId);
      if (!prod) {
        res.status(400).json({ error: `Product ${reqItem.productId} is no longer available.` });
        return;
      }
      const qty = Math.max(1, Math.min(999, Math.floor(Number(reqItem.quantity) || 1)));
      if (prod.availability === 'unconfirmed') {
        res.status(400).json({ error: `Stock for ${prod.name} is unconfirmed; please submit a quote enquiry.` });
        return;
      }
      if (prod.availability === 'out_of_stock' || prod.stockQuantity < qty) {
        res.status(400).json({ error: `Insufficient stock for ${prod.name}.` });
        return;
      }
      if (prod.safetyClass === 'restricted') hasRestricted = true;
      if (prod.safetyClass === 'hazardous') hasHazardous = true;

      const lineTotal = prod.priceInr * qty;
      subtotalInr += lineTotal;
      orderItems.push({
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        brand: prod.brand,
        packagingSize: prod.packagingSize || 'Standard',
        safetyClass: prod.safetyClass,
        requiresDocumentation: prod.requiresDocumentation,
        unitPriceInr: prod.priceInr,
        quantity: qty,
        lineTotalInr: lineTotal,
      });
    }

    if ((hasRestricted || hasHazardous) && !(body.complianceDocumentRef || '').trim()) {
      res.status(400).json({
        error: 'Compliance documentation reference is required for hazardous or restricted items.',
      });
      return;
    }

    const upiConfigured = settings.upiPaymentEnabled !== false && Boolean(settings.upiQrUrl || settings.upiId);
    let paymentMethod: Order['paymentMethod'] = 'quote_request';
    if (hasRestricted) {
      paymentMethod = 'quote_request';
    } else if (body.paymentMethod === 'upi_qr') {
      if (!upiConfigured) {
        res.status(400).json({
          error: 'Official shop UPI QR code has not been configured yet. Please select Cash on Delivery or Request a Quote, or contact us on WhatsApp.',
        });
        return;
      }
      paymentMethod = 'upi_qr';
    } else if (body.paymentMethod === 'cod' && settings.codEnabled) {
      paymentMethod = 'cod';
    } else if (body.paymentMethod === 'quote_request' && settings.quoteRequestEnabled) {
      paymentMethod = 'quote_request';
    } else if (settings.codEnabled) {
      paymentMethod = 'cod';
    }

    const cleanPaymentRef = (body.paymentReferenceId || '').trim().slice(0, 100);
    if (paymentMethod === 'upi_qr' && cleanPaymentRef.length < 4) {
      res.status(400).json({
        error: 'Please enter a valid UPI Transaction / Reference ID (UTR) before placing your UPI order.',
      });
      return;
    }

    // IMPORTANT: Manual UPI orders ALWAYS start in 'payment_verification_pending' and NEVER auto-mark as paid.
    const initialPaymentStatus: Order['paymentStatus'] =
      paymentMethod === 'upi_qr'
        ? 'payment_verification_pending'
        : paymentMethod === 'cod'
        ? 'pending_cod'
        : 'quote_requested';

    const gstInr = Math.round((subtotalInr * settings.gstPercent) / 100);
    const deliveryChargeInr =
      subtotalInr >= settings.freeDeliveryThresholdInr ? 0 : settings.standardDeliveryFeeInr;
    const totalInr = subtotalInr + gstInr + deliveryChargeInr;

    const now = new Date().toISOString();
    const order: Order = {
      id: `ord-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
      orderNumber: `TS-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`,
      userId: verified.uid,
      customerName: body.customerName.trim().slice(0, 120),
      customerEmail: (body.customerEmail || verified.email || '').trim().slice(0, 180),
      customerPhone: body.customerPhone.trim().slice(0, 24),
      shippingAddress: {
        recipientName: body.customerName.trim().slice(0, 120),
        phone: body.customerPhone.trim().slice(0, 24),
        line1: body.shippingAddress.line1.trim().slice(0, 200),
        line2: body.shippingAddress.line2?.trim().slice(0, 200),
        city: body.shippingAddress.city.trim().slice(0, 80),
        state: body.shippingAddress.state.trim().slice(0, 80),
        pinCode: body.shippingAddress.pinCode.trim(),
      },
      items: orderItems,
      subtotalInr,
      gstInr,
      deliveryChargeInr,
      totalInr,
      paymentMethod,
      paymentStatus: initialPaymentStatus,
      paymentReferenceId: paymentMethod === 'upi_qr' ? cleanPaymentRef : undefined,
      status: 'Pending',
      complianceDocumentRef: body.complianceDocumentRef?.trim().slice(0, 300),
      notes: body.notes?.trim().slice(0, 500),
      createdAt: now,
      updatedAt: now,
    };

    try {
      db.exec('BEGIN IMMEDIATE');
      deductInventoryForOrderInTx(
        orderItems,
        order.orderNumber,
        order.customerEmail || verified.email || 'customer'
      );
      insertOrderRow(order);
      upsertCustomerRow({
        uid: verified.uid,
        displayName: order.customerName,
        email: order.customerEmail,
        phone: order.customerPhone,
        createdAt: now,
        updatedAt: now,
      });
      db.exec('COMMIT');
      res.json({ ok: true, order });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to place order.' });
    }
  });

  // ==========================================
  // MANUAL UPI PAYMENT PROOF ROUTES (Customer Authenticated & Linked to Order)
  // ==========================================
  app.post('/api/orders/:id/payment-proof', verifyCsrfProtection, async (req, res) => {
    const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
    if (!verified.ok || !verified.uid || !verified.emailVerified) {
      res.status(401).json({ error: 'Verified customer authentication is required to upload payment proof.' });
      return;
    }

    const orderId = String(req.params.id);
    const order = getOrderById(orderId);
    if (!order || order.userId !== verified.uid) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.status === 'Cancelled') {
      res.status(400).json({ error: 'Cannot attach payment proof to a cancelled order.' });
      return;
    }
    if (order.paymentStatus === 'paid_verified') {
      res.status(400).json({ error: 'Payment for this order is already confirmed.' });
      return;
    }
    if (order.paymentMethod !== 'upi_qr') {
      res.status(400).json({ error: 'Payment proof uploads apply only to UPI QR Payment orders.' });
      return;
    }

    uploadMemory.fields([
      { name: 'screenshot', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (uploadErr) => {
      if (uploadErr) {
        const msg =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Payment screenshot must be 8 MB or smaller.'
            : uploadErr instanceof Error
            ? uploadErr.message
            : 'Screenshot upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      const fileMap = (req.files as Record<string, Express.Multer.File[]> | undefined) || {};
      const file = fileMap.screenshot?.[0] || fileMap.file?.[0] || req.file;
      if (!file || file.size === 0 || file.size > MAX_PAYMENT_PROOF_BYTES) {
        res.status(400).json({ error: 'Upload a valid payment screenshot image (PNG, JPEG, or WebP, max 8 MB).' });
        return;
      }

      const rawRef = String((req.body as Record<string, unknown> | undefined)?.paymentReferenceId || '')
        .trim()
        .slice(0, 100);
      const nextRef = rawRef || order.paymentReferenceId || '';
      if (nextRef.length < 4) {
        res.status(400).json({ error: 'UPI Transaction / Reference ID (UTR) is required.' });
        return;
      }

      try {
        const origName = path.basename(file.originalname || 'upi-screenshot.png').slice(0, 120);
        const saved = savePaymentProofImage(order.id, origName, file.buffer);
        const check = verifyStoredImageReadable(saved.diskPath);
        if (!check.readable) {
          try {
            fs.unlinkSync(saved.diskPath);
          } catch {
            // ignore cleanup
          }
          res.status(400).json({ error: check.error || 'Uploaded screenshot could not be verified as a readable image.' });
          return;
        }

        const previousFile = getOrderPaymentProofFile(order.id);
        if (previousFile && previousFile !== saved.safeFilename) {
          const prevPath = resolveSafePaymentProofPath(previousFile);
          if (prevPath && fs.existsSync(prevPath)) {
            try {
              fs.unlinkSync(prevPath);
            } catch {
              // ignore cleanup
            }
          }
        }

        const now = new Date().toISOString();
        const proofUrl = `/api/orders/${encodeURIComponent(order.id)}/payment-proof`;
        attachOrderPaymentProof(order.id, {
          paymentReferenceId: nextRef,
          paymentProofUrl: proofUrl,
          paymentProofFile: saved.safeFilename,
          paymentProofUploadedAt: now,
        });

        res.json({
          ok: true,
          order: getOrderById(order.id),
          verificationSummary: check.summary,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to save payment proof screenshot.',
        });
      }
    });
  });

  app.get('/api/orders/:id/payment-proof', async (req, res) => {
    const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
    if (!verified.ok || !verified.uid) {
      res.status(401).json({ error: 'Customer authentication required to view payment proof.' });
      return;
    }

    const order = getOrderById(String(req.params.id));
    if (!order || order.userId !== verified.uid) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const proofFile = getOrderPaymentProofFile(order.id);
    if (!proofFile) {
      res.status(404).json({ error: 'No payment proof uploaded for this order.' });
      return;
    }

    const diskPath = resolveSafePaymentProofPath(proofFile);
    if (!diskPath || !fs.existsSync(diskPath)) {
      res.status(404).json({ error: 'Payment proof file is unavailable.' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(diskPath);
  });

  app.post('/api/orders/:id/cancel', verifyCsrfProtection, async (req, res) => {
    const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
    if (!verified.ok || !verified.uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const order = getOrderById(String(req.params.id));
    if (!order || order.userId !== verified.uid) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.status !== 'Pending') {
      res.status(400).json({ error: 'Only Pending orders can be cancelled by the customer.' });
      return;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      updateOrderAdminRow(order.id, { status: 'Cancelled' });
      restoreInventoryForOrderInTx(
        order.items,
        order.orderNumber,
        verified.email || order.customerEmail || 'customer'
      );
      db.exec('COMMIT');
      res.json({ ok: true });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to cancel order.' });
    }
  });

  app.post('/api/reviews', verifyCsrfProtection, async (req, res) => {
    const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
    if (!verified.ok || !verified.uid || !verified.emailVerified) {
      res.status(401).json({ error: 'Verified customer sign-in required to post a review.' });
      return;
    }
    const { authorName, organization, rating, comment, productId } = req.body as {
      authorName?: string;
      organization?: string;
      rating?: number;
      comment?: string;
      productId?: string;
    };
    if (!comment?.trim() || comment.trim().length < 4) {
      res.status(400).json({ error: 'Review comment must be at least 4 characters.' });
      return;
    }
    const cleanRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    insertReviewRow({
      id: `rev-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
      productId: productId?.trim(),
      userId: verified.uid,
      authorName: (authorName || verified.displayName || 'Verified Customer').trim().slice(0, 100),
      organization: organization?.trim().slice(0, 140),
      rating: cleanRating,
      comment: comment.trim().slice(0, 800),
      isSampleData: false,
      createdAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  // ==========================================
  // ADMIN AUTHENTICATION ROUTES (/api/admin/auth/*)
  // ==========================================
  app.get('/api/admin/auth/status', authRateLimit, (req, res) => {
    const envCreds = getEnvAdminCredentials();
    const claimed = getClaimedAdminAccount();
    const mode = claimed ? 'claimed' : envCreds ? 'env' : 'unclaimed';

    const token = extractSessionToken(req);
    const session = verifyAdminSessionToken(token);

    res.json({
      mode,
      authenticated: session.valid,
      adminEmail: session.valid ? claimed?.email || session.email : undefined,
      adminUsername: session.valid ? claimed?.username || undefined : undefined,
      role: session.valid ? session.role : undefined,
    });
  });

  app.post('/api/admin/auth/setup', authRateLimit, verifyCsrfProtection, (req, res) => {
    if (getEnvAdminCredentials() || getClaimedAdminAccount()) {
      res.status(403).json({
        error: 'Administrator account is already configured. Please sign in at /admin/login.',
      });
      return;
    }

    const { username, email, password } = req.body as {
      username?: string;
      email?: string;
      password?: string;
    };
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanUsername = (username || cleanEmail.split('@')[0] || 'admin')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    if (
      !cleanEmail ||
      !cleanEmail.includes('@') ||
      cleanUsername.length < 3 ||
      typeof password !== 'string' ||
      password.length < 8
    ) {
      res.status(400).json({
        error: 'Enter a valid username (min 3 characters), email, and password (min 8 characters).',
      });
      return;
    }

    const now = new Date().toISOString();
    const passwordHash = hashPasswordScrypt(password);
    db.prepare(
      'INSERT INTO admin_accounts (id, username, email, passwordHash, role, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run('admin-owner', cleanUsername, cleanEmail, passwordHash, 'owner_admin', now, now);

    const { rawToken } = createAdminSession(cleanEmail, 'owner_admin');
    setAdminSessionCookie(res, rawToken);

    insertAuditLog({
      id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      actorEmail: cleanEmail,
      action: 'ADMIN_ACCOUNT_CLAIMED',
      targetType: 'admin_account',
      targetId: 'admin-owner',
      details: `Initial administrator account claimed (${cleanUsername}).`,
      ipAddress: getClientIp(req),
      createdAt: now,
    });

    res.json({ ok: true, email: cleanEmail, username: cleanUsername, sessionToken: rawToken });
  });

  app.post('/api/admin/auth/login', authRateLimit, verifyCsrfProtection, (req, res) => {
    const { identifier, email, username, password } = req.body as {
      identifier?: string;
      email?: string;
      username?: string;
      password?: string;
    };
    const cleanIdentifier = (identifier || email || username || '').trim().toLowerCase();
    if (!cleanIdentifier || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Username or email and password are required.' });
      return;
    }

    const envCreds = getEnvAdminCredentials();
    const claimed = getClaimedAdminAccount();
    let valid = false;
    let role = 'owner_admin';
    let sessionEmail = cleanIdentifier;
    let sessionUsername: string | undefined;

    if (claimed) {
      const matchesEmail = constantTimeEqualString(cleanIdentifier, claimed.email.toLowerCase());
      const matchesUsername =
        Boolean(claimed.username) &&
        constantTimeEqualString(cleanIdentifier, claimed.username.toLowerCase());
      valid = (matchesEmail || matchesUsername) && verifyPasswordScrypt(password, claimed.passwordHash);
      role = claimed.role;
      sessionEmail = claimed.email;
      sessionUsername = claimed.username || undefined;
    } else if (envCreds) {
      valid =
        constantTimeEqualString(cleanIdentifier, envCreds.email) &&
        constantTimeEqualString(password, envCreds.passcode);
      sessionEmail = envCreds.email;
    } else {
      res.status(400).json({ error: 'Admin account not yet initialized. Complete first-run setup.' });
      return;
    }

    if (!valid) {
      insertAuditLog({
        id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        actorEmail: cleanIdentifier,
        action: 'ADMIN_LOGIN_FAILED',
        targetType: 'admin_session',
        targetId: cleanIdentifier,
        details: 'Failed admin login attempt.',
        ipAddress: getClientIp(req),
        createdAt: new Date().toISOString(),
      });
      res.status(401).json({ error: 'Invalid administrator username/email or password.' });
      return;
    }

    const { rawToken } = createAdminSession(sessionEmail, role);
    setAdminSessionCookie(res, rawToken);

    insertAuditLog({
      id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      actorEmail: sessionEmail,
      action: 'ADMIN_LOGIN_SUCCESS',
      targetType: 'admin_session',
      targetId: sessionEmail,
      details: 'Administrator signed in.',
      ipAddress: getClientIp(req),
      createdAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      email: sessionEmail,
      username: sessionUsername,
      role,
      sessionToken: rawToken,
    });
  });

  app.post('/api/admin/auth/reset-with-owner', authRateLimit, verifyCsrfProtection, async (req, res) => {
    const claimed = getClaimedAdminAccount();
    if (getEnvAdminCredentials() && !claimed) {
      res.status(400).json({
        error: 'Admin passcode is managed via server Secrets (ADMIN_PASSCODE). Update it in Settings > Secrets.',
      });
      return;
    }

    const { firebaseIdToken, newEmail, newPassword } = req.body as {
      firebaseIdToken?: string;
      newEmail?: string;
      newPassword?: string;
    };

    if (!firebaseIdToken || typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({
        error: 'Verified Google owner sign-in and a new password (min 8 chars) are required.',
      });
      return;
    }

    const verified = await verifyFirebaseCustomerToken(`Bearer ${firebaseIdToken}`);
    if (
      !verified.ok ||
      !verified.emailVerified ||
      verified.email?.toLowerCase() !== BOOTSTRAP_OWNER_EMAIL.toLowerCase()
    ) {
      res.status(403).json({
        error: 'Owner verification requires signing in with the authorized owner Google account.',
      });
      return;
    }

    const targetEmail = (newEmail || verified.email).trim().toLowerCase();
    const targetUsername = claimed?.username || targetEmail.split('@')[0];
    const passwordHash = hashPasswordScrypt(newPassword);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO admin_accounts (id, username, email, passwordHash, role, createdAt, updatedAt)
      VALUES ('admin-owner', ?, ?, ?, 'owner_admin', ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        username=excluded.username, email=excluded.email, passwordHash=excluded.passwordHash, updatedAt=excluded.updatedAt
    `).run(targetUsername, targetEmail, passwordHash, now, now);

    db.prepare('DELETE FROM admin_sessions').run();

    insertAuditLog({
      id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      actorEmail: targetEmail,
      action: 'ADMIN_PASSWORD_RESET',
      targetType: 'admin_account',
      targetId: 'admin-owner',
      details: 'Administrator password reset via verified Google owner identity.',
      ipAddress: getClientIp(req),
      createdAt: now,
    });

    res.json({ ok: true, email: targetEmail, username: targetUsername });
  });

  app.post('/api/admin/auth/logout', verifyCsrfProtection, (req, res) => {
    const token = extractSessionToken(req);
    const verified = verifyAdminSessionToken(token);
    revokeAdminSessionToken(token);
    clearAdminSessionCookie(res);
    if (verified.valid && verified.email) {
      insertAuditLog({
        id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        actorEmail: verified.email,
        action: 'ADMIN_LOGOUT',
        targetType: 'admin_session',
        targetId: verified.email,
        details: 'Administrator signed out.',
        ipAddress: getClientIp(req),
        createdAt: new Date().toISOString(),
      });
    }
    res.json({ ok: true });
  });

  // ==========================================
  // PROTECTED ADMIN MANAGEMENT APIs (/api/admin/*)
  // ==========================================
  app.use('/api/admin', adminApiRateLimit, verifyCsrfProtection, requireAdminAuth);

  app.post('/api/admin/auth/account', (req: AdminRequest, res) => {
    const { currentPassword, newUsername, newEmail, newPassword } = req.body as {
      currentPassword?: string;
      newUsername?: string;
      newEmail?: string;
      newPassword?: string;
    };

    if (typeof currentPassword !== 'string' || !currentPassword) {
      res.status(400).json({ error: 'Current password is required to update admin credentials.' });
      return;
    }

    const claimed = getClaimedAdminAccount();
    const envCreds = getEnvAdminCredentials();

    let currentValid = false;
    if (claimed) {
      currentValid = verifyPasswordScrypt(currentPassword, claimed.passwordHash);
    } else if (envCreds) {
      currentValid = constantTimeEqualString(currentPassword, envCreds.passcode);
    }

    if (!currentValid) {
      recordAuditLog(
        req,
        'ADMIN_ACCOUNT_UPDATE_FAILED',
        'admin_account',
        claimed?.id || 'admin-owner',
        'Rejected credential update due to invalid current password.'
      );
      res.status(401).json({ error: 'Current password verification failed.' });
      return;
    }

    const targetEmail = (newEmail ?? claimed?.email ?? req.adminUser?.email ?? '').trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }

    const rawUsername = (newUsername ?? claimed?.username ?? '').trim();
    if (rawUsername && !/^[a-zA-Z0-9._-]{3,40}$/.test(rawUsername)) {
      res.status(400).json({
        error: 'Username must be 3–40 characters using only letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    const targetUsername = rawUsername ? rawUsername.toLowerCase() : claimed?.username || '';

    const wantsPasswordChange = typeof newPassword === 'string' && newPassword.length > 0;
    if (wantsPasswordChange && newPassword!.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }

    const nextPasswordHash = wantsPasswordChange
      ? hashPasswordScrypt(newPassword!)
      : claimed
      ? claimed.passwordHash
      : hashPasswordScrypt(currentPassword);

    const now = new Date().toISOString();
    const role = claimed?.role || req.adminUser?.role || 'owner_admin';

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("DELETE FROM admin_accounts WHERE id != 'admin-owner'").run();
      db.prepare(`
        INSERT INTO admin_accounts (id, username, email, passwordHash, role, createdAt, updatedAt)
        VALUES ('admin-owner', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          username=excluded.username,
          email=excluded.email,
          passwordHash=excluded.passwordHash,
          updatedAt=excluded.updatedAt
      `).run(targetUsername, targetEmail, nextPasswordHash, role, now, now);

      const persisted = getClaimedAdminAccount();
      if (
        !persisted ||
        persisted.email.toLowerCase() !== targetEmail ||
        (wantsPasswordChange && !verifyPasswordScrypt(newPassword!, persisted.passwordHash))
      ) {
        throw new Error('Failed to verify persisted administrator credentials.');
      }

      // Rotate active sessions on credential updates and issue a fresh token for the authenticated admin
      db.prepare('DELETE FROM admin_sessions').run();
      const { rawToken } = createAdminSession(targetEmail, role);
      db.exec('COMMIT');

      setAdminSessionCookie(res, rawToken);

      const changes: string[] = [];
      if (targetUsername !== (claimed?.username || '')) changes.push('username');
      if (targetEmail !== (claimed?.email || req.adminUser?.email || '')) changes.push('email');
      if (wantsPasswordChange) changes.push('password');

      recordAuditLog(
        req,
        'ADMIN_ACCOUNT_UPDATED',
        'admin_account',
        'admin-owner',
        `Updated admin credentials (${changes.length > 0 ? changes.join(', ') : 'profile confirmed'}).`,
        targetEmail
      );

      res.json({
        ok: true,
        email: targetEmail,
        username: targetUsername || undefined,
        sessionToken: rawToken,
      });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not persist administrator credentials.',
      });
    }
  });

  app.post('/api/admin/auth/change-password', (req: AdminRequest, res) => {
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    const claimed = getClaimedAdminAccount();
    const envCreds = getEnvAdminCredentials();

    let currentValid = false;
    if (claimed) {
      currentValid = Boolean(currentPassword && verifyPasswordScrypt(currentPassword, claimed.passwordHash));
    } else if (envCreds) {
      currentValid = Boolean(currentPassword && constantTimeEqualString(currentPassword, envCreds.passcode));
    }

    if (!currentValid) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }

    const nextHash = hashPasswordScrypt(newPassword);
    const now = new Date().toISOString();
    const targetEmail = claimed?.email || req.adminUser?.email || BOOTSTRAP_OWNER_EMAIL;
    const targetUsername = claimed?.username || '';
    const role = claimed?.role || 'owner_admin';

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("DELETE FROM admin_accounts WHERE id != 'admin-owner'").run();
      db.prepare(`
        INSERT INTO admin_accounts (id, username, email, passwordHash, role, createdAt, updatedAt)
        VALUES ('admin-owner', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          passwordHash=excluded.passwordHash, updatedAt=excluded.updatedAt
      `).run(targetUsername, targetEmail, nextHash, role, now, now);

      const persisted = getClaimedAdminAccount();
      if (!persisted || !verifyPasswordScrypt(newPassword, persisted.passwordHash)) {
        throw new Error('Failed to verify persisted administrator password.');
      }

      db.prepare('DELETE FROM admin_sessions').run();
      const { rawToken } = createAdminSession(targetEmail, role);
      db.exec('COMMIT');

      setAdminSessionCookie(res, rawToken);
      recordAuditLog(req, 'ADMIN_PASSWORD_CHANGED', 'admin_account', 'admin-owner', 'Password updated.');
      res.json({ ok: true, email: targetEmail, username: targetUsername || undefined, sessionToken: rawToken });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update password.',
      });
    }
  });

  app.get('/api/admin/dashboard', (_req: AdminRequest, res) => {
    const products = listProducts();
    const orders = listOrders();
    const customers = listCustomers();
    const activeOrders = orders.filter((o) => o.status !== 'Cancelled');
    const totalSales = activeOrders.reduce((acc, o) => acc + o.totalInr, 0);
    const pendingOrders = orders.filter((o) => o.status === 'Pending').length;
    const completedOrders = orders.filter((o) => o.status === 'Delivered').length;
    const lowStockProducts = products.filter(
      (p) => p.availability === 'low_stock' || p.availability === 'out_of_stock' || p.stockQuantity <= 5
    );

    const inventory = listInventoryWithProducts();
    const inventorySummary = getInventorySummary();
    const stockMovements = listStockMovements(150);
    const inventoryImportBatches = listRecentInventoryImportBatches();

    res.json({
      metrics: {
        totalProducts: products.length,
        totalCustomers: customers.length,
        totalOrders: orders.length,
        pendingOrders,
        completedOrders,
        totalSales,
        lowStockCount: inventorySummary.lowStockCount + inventorySummary.outOfStockCount,
      },
      lowStockProducts,
      recentOrders: orders.slice(0, 8),
      products,
      categories: listCategories(),
      banners: listBanners(),
      settings: getStoreSettingsRow(),
      websiteContent: getWebsiteContentRow(),
      aiSettings: getAiSettingsRow(),
      unansweredQuestions: listUnansweredQuestions(),
      enquiries: listEnquiries(),
      orders,
      customers,
      catalogueDocuments: listCatalogueDocuments(),
      uploadedAssets: listUploadedAssets(),
      auditLogs: listAuditLogs(),
      inventory,
      inventorySummary,
      stockMovements,
      inventoryImportBatches,
      offlineSales: listOfflineSales(200),
    });
  });

  // Upload multiple catalogue files (PDF, XLSX, XLS, CSV) and product images (PNG, JPEG, WebP)
  app.post('/api/admin/uploads/files', (req: AdminRequest, res) => {
    uploadMemory.array('files', 20)(req, res, async (uploadErr) => {
      if (uploadErr) {
        const msg =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'One or more files exceed the 25 MB upload size limit.'
            : uploadErr instanceof Error
            ? uploadErr.message
            : 'File upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Select at least one file to upload.' });
        return;
      }

      const existingProducts = listProducts();
      const results: FileUploadVerification[] = [];
      const now = new Date().toISOString();

      for (const file of files) {
        const origName = path.basename(file.originalname || 'file').slice(0, 160);
        const ext = path.extname(origName).toLowerCase();
        const isPdf = ext === '.pdf' || file.mimetype === 'application/pdf';
        const isSheet = ['.xlsx', '.xls', '.csv'].includes(ext);
        const isImg =
          ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.jfif'].includes(ext) ||
          (file.mimetype?.startsWith('image/') && !file.mimetype.includes('svg'));

        if (!isPdf && !isSheet && !isImg) {
          results.push({
            id: `err-${crypto.randomUUID().slice(0, 6)}`,
            originalName: origName,
            kind: 'pdf',
            mimeType: file.mimetype || 'application/octet-stream',
            sizeBytes: file.size,
            fileUrl: '',
            readable: false,
            verificationSummary: 'Unsupported file extension',
            error: 'Allowed formats: PDF, XLSX, XLS, CSV, PNG, JPG, JPEG, WebP, GIF, BMP, ICO.',
          });
          continue;
        }

        if (file.size === 0) {
          results.push({
            id: `err-${crypto.randomUUID().slice(0, 6)}`,
            originalName: origName,
            kind: isImg ? 'image' : isPdf ? 'pdf' : 'spreadsheet',
            mimeType: file.mimetype || 'application/octet-stream',
            sizeBytes: 0,
            fileUrl: '',
            readable: false,
            verificationSummary: 'Empty file rejected',
            error: 'File is 0 bytes.',
          });
          continue;
        }

        if (isImg && file.size > MAX_IMAGE_BYTES) {
          results.push({
            id: `err-${crypto.randomUUID().slice(0, 6)}`,
            originalName: origName,
            kind: 'image',
            mimeType: file.mimetype || 'image/png',
            sizeBytes: file.size,
            fileUrl: '',
            readable: false,
            verificationSummary: 'Image exceeds 10 MB limit',
            error: 'Product images must be 10 MB or smaller.',
          });
          continue;
        }

        try {
          if (isImg) {
            const saved = saveUploadedImageFile(origName, file.buffer, 'products');
            const verified = verifyStoredImageReadable(saved.diskPath);
            if (!verified.readable) {
              try {
                fs.unlinkSync(saved.diskPath);
              } catch {
                // ignore cleanup errors
              }
              results.push({
                id: saved.id,
                originalName: origName,
                kind: 'image',
                mimeType: file.mimetype || `image/${saved.format}`,
                sizeBytes: file.size,
                fileUrl: '',
                readable: false,
                verificationSummary: verified.summary,
                error: verified.error || 'Image verification failed.',
              });
              continue;
            }

            const asset: UploadedMediaAsset = {
              id: saved.id,
              filename: origName,
              mimeType: file.mimetype || `image/${saved.format}`,
              sizeBytes: verified.sizeBytes,
              fileUrl: saved.fileUrl,
              kind: 'product_image',
              verified: true,
              verificationNote: verified.summary,
              uploadedBy: req.adminUser?.email || 'admin',
              createdAt: now,
            };
            insertUploadedAsset(asset);

            const matchedSkus: string[] = [];
            for (const prod of existingProducts) {
              if (matchAssetUrlsForRow(prod.sku, prod.name, [asset]).length > 0) {
                matchedSkus.push(prod.sku);
              }
            }

            recordAuditLog(
              req,
              'PRODUCT_IMAGE_UPLOADED',
              'media',
              saved.id,
              `Uploaded & verified ${origName} (${verified.summary})`
            );

            results.push({
              id: saved.id,
              originalName: origName,
              kind: 'image',
              mimeType: asset.mimeType,
              sizeBytes: verified.sizeBytes,
              fileUrl: saved.fileUrl,
              readable: true,
              verificationSummary: verified.summary,
              autoMatchedSkus: matchedSkus,
            });
          } else {
            const savedDoc = saveOriginalCatalogueDocument(origName, file.buffer);
            if (isPdf) {
              const check = await verifyStoredPdfReadable(savedDoc.diskPath);
              if (!check.readable) {
                try {
                  fs.unlinkSync(savedDoc.diskPath);
                } catch {
                  // ignore cleanup errors
                }
                results.push({
                  id: savedDoc.id,
                  originalName: origName,
                  kind: 'pdf',
                  mimeType: file.mimetype || 'application/pdf',
                  sizeBytes: file.size,
                  fileUrl: '',
                  readable: false,
                  verificationSummary: check.summary,
                  error: check.error,
                });
                continue;
              }
              insertCatalogueDocument({
                id: savedDoc.id,
                filename: origName,
                mimeType: file.mimetype || 'application/pdf',
                sizeBytes: file.size,
                fileUrl: savedDoc.fileUrl,
                extractedCount: 0,
                flaggedCount: 0,
                pageCount: check.pageCount,
                importedCount: 0,
                duplicateCount: 0,
                failedCount: 0,
                verificationSummary: check.summary,
                status: 'uploaded',
                uploadedBy: req.adminUser?.email || 'admin',
                createdAt: now,
              });
              recordAuditLog(
                req,
                'CATALOGUE_UPLOADED',
                'catalogue_document',
                savedDoc.id,
                `Uploaded & verified ${origName} (${check.summary})`
              );
              results.push({
                id: savedDoc.id,
                originalName: origName,
                kind: 'pdf',
                mimeType: file.mimetype || 'application/pdf',
                sizeBytes: file.size,
                fileUrl: savedDoc.fileUrl,
                readable: true,
                pageCount: check.pageCount,
                verificationSummary: check.summary,
              });
            } else {
              const check = verifyStoredSpreadsheetReadable(savedDoc.diskPath, origName);
              if (!check.readable) {
                try {
                  fs.unlinkSync(savedDoc.diskPath);
                } catch {
                  // ignore cleanup errors
                }
                results.push({
                  id: savedDoc.id,
                  originalName: origName,
                  kind: 'spreadsheet',
                  mimeType: file.mimetype || ext,
                  sizeBytes: file.size,
                  fileUrl: '',
                  readable: false,
                  verificationSummary: check.summary,
                  error: check.error,
                });
                continue;
              }
              insertCatalogueDocument({
                id: savedDoc.id,
                filename: origName,
                mimeType: file.mimetype || ext,
                sizeBytes: file.size,
                fileUrl: savedDoc.fileUrl,
                extractedCount: check.estimatedRows,
                flaggedCount: 0,
                pageCount: check.sheetNames.length,
                importedCount: 0,
                duplicateCount: 0,
                failedCount: 0,
                verificationSummary: check.summary,
                status: 'uploaded',
                uploadedBy: req.adminUser?.email || 'admin',
                createdAt: now,
              });
              recordAuditLog(
                req,
                'CATALOGUE_UPLOADED',
                'catalogue_document',
                savedDoc.id,
                `Uploaded & verified ${origName} (${check.summary})`
              );
              results.push({
                id: savedDoc.id,
                originalName: origName,
                kind: 'spreadsheet',
                mimeType: file.mimetype || ext,
                sizeBytes: file.size,
                fileUrl: savedDoc.fileUrl,
                readable: true,
                sheetNames: check.sheetNames,
                estimatedRows: check.estimatedRows,
                verificationSummary: check.summary,
              });
            }
          }
        } catch (err) {
          results.push({
            id: `err-${crypto.randomUUID().slice(0, 6)}`,
            originalName: origName,
            kind: isImg ? 'image' : isPdf ? 'pdf' : 'spreadsheet',
            mimeType: file.mimetype || 'application/octet-stream',
            sizeBytes: file.size,
            fileUrl: '',
            readable: false,
            verificationSummary: 'Upload verification failed',
            error: err instanceof Error ? err.message : 'Unable to save or verify file.',
          });
        }
      }

      const verifiedCount = results.filter((r) => r.readable).length;
      const failedCount = results.length - verifiedCount;
      res.json({ ok: verifiedCount > 0, files: results, verifiedCount, failedCount });
    });
  });

  // Auto-match uploaded product images to existing SQLite products by filename vs SKU/Name
  app.post('/api/admin/uploads/assets/match', (req: AdminRequest, res) => {
    const assets = listUploadedAssets('product_image').filter((a) => a.verified);
    const products = listProducts();
    let matchedCount = 0;
    const updatedProducts: Product[] = [];

    for (const prod of products) {
      const hits = matchAssetUrlsForRow(prod.sku, prod.name, assets);
      if (hits.length === 0) continue;
      const currentImgs = Array.isArray(prod.images) ? prod.images : [];
      const merged = Array.from(new Set([...hits, ...currentImgs])).slice(0, 8);
      if (merged.length !== currentImgs.length || merged.some((u, i) => u !== currentImgs[i])) {
        updatedProducts.push({
          ...prod,
          images: merged,
          updatedAt: new Date().toISOString(),
        });
        matchedCount++;
      }
    }

    if (updatedProducts.length > 0) {
      batchUpsertProducts(updatedProducts);
      recordAuditLog(
        req,
        'IMAGES_AUTO_MATCHED',
        'product',
        'batch',
        `Matched uploaded images to ${matchedCount} product(s).`
      );
    }

    res.json({ ok: true, matchedCount });
  });

  app.delete('/api/admin/uploads/assets/:id', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    const asset = listUploadedAssets().find((a) => a.id === id);
    if (asset?.fileUrl) {
      const diskPath = resolveSafeUploadPath(asset.fileUrl);
      if (diskPath && fs.existsSync(diskPath)) {
        try {
          fs.unlinkSync(diskPath);
        } catch {
          // ignore unlink errors
        }
      }
    }
    deleteUploadedAsset(id);
    recordAuditLog(req, 'MEDIA_ASSET_DELETED', 'media', id, `Deleted uploaded asset ${id}`);
    res.json({ ok: true });
  });

  // Dedicated Website Logo multipart upload (PNG/JPEG/WebP/GIF/BMP/ICO/SVG <= 10MB) -> saves to uploads/brand/ and persists to SQLite
  app.post('/api/admin/upload-logo', (req: AdminRequest, res) => {
    uploadMemory.fields([
      { name: 'logo', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (uploadErr) => {
      if (uploadErr) {
        const msg =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Logo image must be 10 MB or smaller.'
            : uploadErr instanceof Error
            ? uploadErr.message
            : 'Logo upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      const fileMap = (req.files as Record<string, Express.Multer.File[]> | undefined) || {};
      const file = fileMap.logo?.[0] || fileMap.file?.[0] || req.file;
      if (!file) {
        res.status(400).json({ error: 'Logo image file is required.' });
        return;
      }
      if (file.size === 0 || file.size > MAX_LOGO_BYTES) {
        res.status(400).json({ error: 'Logo image must be between 1 byte and 10 MB.' });
        return;
      }

      try {
        const origName = path.basename(file.originalname || 'official-logo.png').slice(0, 120);
        const saved = saveUploadedImageFile(origName, file.buffer, 'brand', { allowSvg: true });
        const check = verifyStoredImageReadable(saved.diskPath);
        if (!check.readable) {
          try {
            fs.unlinkSync(saved.diskPath);
          } catch {
            // ignore
          }
          res.status(400).json({ error: check.error || 'Logo file could not be verified on disk.' });
          return;
        }

        const now = new Date().toISOString();
        const currentContent = getWebsiteContentRow();
        saveWebsiteContentRow({
          ...currentContent,
          logoUrl: saved.fileUrl,
          updatedAt: now,
        });

        insertUploadedAsset({
          id: saved.id,
          filename: origName,
          mimeType: file.mimetype || (saved.format === 'svg' ? 'image/svg+xml' : `image/${saved.format}`),
          sizeBytes: check.sizeBytes,
          fileUrl: saved.fileUrl,
          kind: 'brand_logo',
          verified: true,
          verificationNote: check.summary,
          uploadedBy: req.adminUser?.email || 'admin',
          createdAt: now,
        });

        recordAuditLog(
          req,
          'WEBSITE_LOGO_UPDATED',
          'website_content',
          'main',
          `Uploaded & verified official logo ${origName} -> ${saved.fileUrl}`
        );

        res.json({
          ok: true,
          logoUrl: saved.fileUrl,
          filename: origName,
          sizeBytes: check.sizeBytes,
          verificationSummary: check.summary,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid logo image.',
        });
      }
    });
  });

  app.delete('/api/admin/upload-logo', (req: AdminRequest, res) => {
    const current = getWebsiteContentRow();
    saveWebsiteContentRow({
      ...current,
      logoUrl: '',
      updatedAt: new Date().toISOString(),
    });
    recordAuditLog(req, 'WEBSITE_LOGO_REMOVED', 'website_content', 'main', 'Cleared website logo.');
    res.json({ ok: true });
  });

  // Upload product image or logo via base64 JSON (PNG/JPEG/WebP <= 5MB)
  app.post('/api/admin/upload-image', (req: AdminRequest, res) => {
    const { dataUrl, filename } = req.body as { dataUrl?: string; filename?: string };
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'Invalid image data payload.' });
      return;
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Only PNG, JPEG, or WebP images are permitted.' });
      return;
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1] === 'svg+xml' ? 'svg' : match[1];
    if (ext === 'svg') {
      res.status(400).json({ error: 'SVG uploads are disallowed; please upload PNG, JPEG, or WebP.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      res.status(400).json({ error: 'Image size must be 10 MB or smaller.' });
      return;
    }
    try {
      const saved = saveUploadedImageFile(filename || `asset.${ext}`, buffer, 'products');
      const check = verifyStoredImageReadable(saved.diskPath);
      if (!check.readable) {
        res.status(400).json({ error: check.error || 'Image verification failed.' });
        return;
      }
      insertUploadedAsset({
        id: saved.id,
        filename: (filename || saved.safeFilename).slice(0, 120),
        mimeType: `image/${saved.format}`,
        sizeBytes: check.sizeBytes,
        fileUrl: saved.fileUrl,
        kind: 'product_image',
        verified: true,
        verificationNote: check.summary,
        uploadedBy: req.adminUser?.email || 'admin',
        createdAt: new Date().toISOString(),
      });
      recordAuditLog(req, 'IMAGE_UPLOADED', 'media', saved.safeFilename, `Uploaded ${saved.safeFilename}`);
      res.json({ url: saved.fileUrl });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save image.' });
    }
  });

  // Products CRUD
  app.post('/api/admin/products', (req: AdminRequest, res) => {
    const p = req.body as Product;
    if (
      !p?.name?.trim() ||
      typeof p.priceInr !== 'number' ||
      !Number.isFinite(p.priceInr) ||
      p.priceInr < 0 ||
      p.priceInr > 100000000
    ) {
      res.status(400).json({ error: 'Valid product name and finite non-negative price are required.' });
      return;
    }
    const now = new Date().toISOString();
    const id = (p.id || `ts-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '-');
    const existing = getProductById(id);

    const requestedSku = (p.sku || '').trim().slice(0, 64);
    const finalSku = requestedSku || existing?.sku || generateUniqueSku(p.categoryId);
    if (isSkuTaken(finalSku, existing ? id : undefined)) {
      res.status(409).json({
        error: `Duplicate SKU "${finalSku}" is already assigned to another product.`,
      });
      return;
    }

    const requestedBarcode = normalizeBarcodeString(p.barcode || '');
    // Preserve existing barcode when stock/price/details change unless admin explicitly entered a new one
    const finalBarcode =
      requestedBarcode ||
      (existing?.barcode ? normalizeBarcodeString(existing.barcode) : '') ||
      generateUniqueCode128Barcode();

    if (!encodeCode128B(finalBarcode).valid) {
      res.status(400).json({
        error: 'Barcode contains unsupported characters. Use standard Code 128 ASCII letters, digits, or symbols.',
      });
      return;
    }
    if (isBarcodeTaken(finalBarcode, existing ? id : undefined)) {
      res.status(409).json({
        error: `Duplicate barcode "${finalBarcode}" is already assigned to another product.`,
      });
      return;
    }

    const rawStock = Number(p.stockQuantity);
    const stock = Number.isFinite(rawStock) ? Math.max(0, Math.min(1000000, Math.floor(rawStock))) : 0;
    const rawMrp = p.mrpInr !== undefined && p.mrpInr !== null ? Number(p.mrpInr) : undefined;
    const boundedMrp =
      rawMrp !== undefined && Number.isFinite(rawMrp) && rawMrp >= 0 && rawMrp <= 100000000
        ? Math.round(rawMrp * 100) / 100
        : undefined;
    const availability: AvailabilityStatus =
      p.availability === 'unconfirmed'
        ? 'unconfirmed'
        : stock <= 0
        ? 'out_of_stock'
        : stock <= 5
        ? 'low_stock'
        : p.availability || 'in_stock';
    const safetyClass: SafetyClassification = ['standard', 'hazardous', 'restricted'].includes(
      p.safetyClass
    )
      ? p.safetyClass
      : 'standard';

    const cleanProduct: Product = {
      ...p,
      id,
      name: p.name.trim().slice(0, 180),
      sku: finalSku,
      barcode: finalBarcode,
      slug: (p.slug || p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 200),
      brand: (p.brand || 'Tharun Scientifics').trim().slice(0, 100),
      priceInr: Math.round(p.priceInr * 100) / 100,
      mrpInr: boundedMrp,
      stockQuantity: stock,
      availability,
      safetyClass,
      requiresDocumentation: safetyClass === 'restricted' || Boolean(p.requiresDocumentation),
      isSampleData: Boolean(p.isSampleData),
      images: Array.isArray(p.images) ? p.images.slice(0, 8) : [],
      keywords: Array.isArray(p.keywords) ? p.keywords.slice(0, 30) : [],
      createdAt: existing?.createdAt || p.createdAt || now,
      updatedAt: now,
    };

    upsertProductRow(cleanProduct);
    syncProductInventoryOnSave(cleanProduct, req.adminUser?.email || 'admin', 'manual');
    recordAuditLog(
      req,
      'PRODUCT_SAVED',
      'product',
      cleanProduct.id,
      `${cleanProduct.name} (${cleanProduct.sku} | ${cleanProduct.barcode}) ₹${cleanProduct.priceInr} Stock:${cleanProduct.stockQuantity}`
    );
    res.json({ ok: true, product: cleanProduct });
  });

  app.delete('/api/admin/products/:id', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    deleteProductRow(id);
    db.prepare('DELETE FROM inventory WHERE productId = ?').run(id);
    recordAuditLog(req, 'PRODUCT_DELETED', 'product', id, `Deleted product ${id}`);
    res.json({ ok: true });
  });

  // Extract & validate products from an already-uploaded & verified catalogue document on disk
  app.post('/api/admin/import/extract', async (req: AdminRequest, res) => {
    const { documentId, pageStart, pageEnd } = req.body as {
      documentId?: string;
      pageStart?: number;
      pageEnd?: number;
    };
    if (!documentId) {
      res.status(400).json({ error: 'documentId is required.' });
      return;
    }

    const doc = getCatalogueDocumentById(documentId);
    if (!doc) {
      res.status(404).json({ error: 'Uploaded catalogue document not found.' });
      return;
    }

    const diskPath = resolveSafeUploadPath(doc.fileUrl);
    if (!diskPath || !fs.existsSync(diskPath)) {
      res.status(404).json({ error: 'Stored catalogue file is missing on server disk.' });
      return;
    }

    try {
      const buffer = fs.readFileSync(diskPath);
      const ext = path.extname(doc.filename).toLowerCase();
      let rawRows = [];
      let totalPages = doc.pageCount || 0;
      let batchesProcessed = 1;

      if (ext === '.pdf' || doc.mimeType === 'application/pdf') {
        const pdfCheck = await verifyStoredPdfReadable(diskPath);
        if (!pdfCheck.readable) {
          res.status(400).json({ error: pdfCheck.error || 'Stored PDF could not be read.' });
          return;
        }
        const pdfOut = await extractRowsFromPdfWithGemini(buffer, {
          sourceFilename: doc.filename,
          pagesPerBatch: 8,
          pageStart,
          pageEnd,
        });
        rawRows = pdfOut.rows;
        totalPages = pdfOut.totalPages;
        batchesProcessed = pdfOut.batchesProcessed;
      } else if (['.xlsx', '.xls', '.csv'].includes(ext)) {
        const sheetCheck = verifyStoredSpreadsheetReadable(diskPath, doc.filename);
        if (!sheetCheck.readable) {
          res.status(400).json({ error: sheetCheck.error || 'Stored spreadsheet could not be read.' });
          return;
        }
        rawRows = extractRowsFromSpreadsheet(buffer, doc.filename);
      } else {
        res.status(400).json({ error: 'Unsupported catalogue format.' });
        return;
      }

      const previewRows = buildValidatedImportPreview(
        rawRows,
        listProducts(),
        listCategories(),
        listUploadedAssets('product_image')
      );
      const flaggedCount = previewRows.filter((r) => r.status === 'flagged').length;

      updateCatalogueDocumentMeta(doc.id, {
        extractedCount: previewRows.length,
        flaggedCount,
        status: 'previewed',
      });

      recordAuditLog(
        req,
        'CATALOGUE_EXTRACTED',
        'catalogue_document',
        doc.id,
        `Extracted ${previewRows.length} rows from ${doc.filename} (${flaggedCount} flagged, ${batchesProcessed} batch(es))`
      );

      const duplicateCount = previewRows.filter((r) =>
        r.flags.some((f) => f.toLowerCase().includes('duplicate'))
      ).length;
      const errorCount = previewRows.filter((r) =>
        r.flags.some(
          (f) =>
            f.toLowerCase().includes('missing') ||
            f.toLowerCase().includes('unclear') ||
            f.toLowerCase().includes('conflicting')
        )
      ).length;
      const unconfirmedStockCount = previewRows.filter((r) => r.stockUnconfirmed).length;

      res.json({
        documentId: doc.id,
        filename: doc.filename,
        fileUrl: doc.fileUrl,
        totalPages,
        batchesProcessed,
        rows: previewRows,
        summary: {
          totalExtracted: previewRows.length,
          verifiedReady: previewRows.filter((r) => r.status === 'verified').length,
          flaggedNeedsReview: flaggedCount,
          duplicateCount,
          errorCount,
          unconfirmedStockCount,
        },
      });
    } catch (err) {
      const mapped = formatGeminiHttpError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Catalogue Import (PDF / Excel / CSV) -> Parse + Flag + Preview (Legacy base64 JSON fallback)
  app.post('/api/admin/import/parse', async (req: AdminRequest, res) => {
    const { filename, mimeType, base64Data } = req.body as {
      filename?: string;
      mimeType?: string;
      base64Data?: string;
    };
    if (!filename || !base64Data) {
      res.status(400).json({ error: 'Catalogue file is required.' });
      return;
    }

    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_CATALOGUE_BYTES) {
      res.status(400).json({ error: 'File must be between 1 byte and 25 MB.' });
      return;
    }

    try {
      const savedDoc = saveOriginalCatalogueDocument(filename, buffer);
      const ext = path.extname(filename).toLowerCase();

      let rawRows = [];
      let pageCount = 0;
      let verificationSummary = '';
      if (ext === '.pdf' || mimeType === 'application/pdf') {
        const pdfCheck = await verifyStoredPdfReadable(savedDoc.diskPath);
        if (!pdfCheck.readable) {
          res.status(400).json({ error: pdfCheck.error || 'PDF could not be read.' });
          return;
        }
        pageCount = pdfCheck.pageCount;
        verificationSummary = pdfCheck.summary;
        const pdfOut = await extractRowsFromPdfWithGemini(buffer, {
          sourceFilename: filename,
          pagesPerBatch: 8,
        });
        rawRows = pdfOut.rows;
      } else if (['.xlsx', '.xls', '.csv'].includes(ext)) {
        const sheetCheck = verifyStoredSpreadsheetReadable(savedDoc.diskPath, filename);
        if (!sheetCheck.readable) {
          res.status(400).json({ error: sheetCheck.error || 'Spreadsheet could not be read.' });
          return;
        }
        pageCount = sheetCheck.sheetNames.length;
        verificationSummary = sheetCheck.summary;
        rawRows = extractRowsFromSpreadsheet(buffer, filename);
      } else {
        res.status(400).json({ error: 'Unsupported format. Please upload PDF, XLSX, XLS, or CSV.' });
        return;
      }

      const previewRows = buildValidatedImportPreview(
        rawRows,
        listProducts(),
        listCategories(),
        listUploadedAssets('product_image')
      );
      const flaggedCount = previewRows.filter((r) => r.status === 'flagged').length;

      insertCatalogueDocument({
        id: savedDoc.id,
        filename: filename.slice(0, 160),
        mimeType: (mimeType || ext).slice(0, 80),
        sizeBytes: buffer.byteLength,
        fileUrl: savedDoc.fileUrl,
        extractedCount: previewRows.length,
        flaggedCount,
        pageCount,
        importedCount: 0,
        duplicateCount: 0,
        failedCount: 0,
        verificationSummary,
        status: 'previewed',
        uploadedBy: req.adminUser?.email || 'admin',
        createdAt: new Date().toISOString(),
      });

      recordAuditLog(
        req,
        'CATALOGUE_PARSED',
        'catalogue_document',
        savedDoc.id,
        `Parsed ${filename}: ${previewRows.length} rows (${flaggedCount} flagged)`
      );

      const duplicateCount = previewRows.filter((r) =>
        r.flags.some((f) => f.toLowerCase().includes('duplicate'))
      ).length;
      const errorCount = previewRows.filter((r) =>
        r.flags.some((f) => f.toLowerCase().includes('missing') || f.toLowerCase().includes('unclear') || f.toLowerCase().includes('conflicting'))
      ).length;
      const unconfirmedStockCount = previewRows.filter((r) => r.stockUnconfirmed).length;

      res.json({
        documentId: savedDoc.id,
        fileUrl: savedDoc.fileUrl,
        rows: previewRows,
        summary: {
          totalExtracted: previewRows.length,
          verifiedReady: previewRows.filter((r) => r.status === 'verified').length,
          flaggedNeedsReview: flaggedCount,
          duplicateCount,
          errorCount,
          unconfirmedStockCount,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to parse catalogue document.',
      });
    }
  });

  app.post('/api/admin/import/commit', (req: AdminRequest, res) => {
    const {
      documentId,
      rows,
      finalize = true,
      batchIndex = 0,
      cumulativeTotals,
    } = req.body as {
      documentId?: string;
      rows?: ImportPreviewRow[];
      finalize?: boolean;
      batchIndex?: number;
      cumulativeTotals?: {
        importedCount: number;
        duplicateCount: number;
        failedCount: number;
        pendingReviewCount: number;
      };
    };
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'No rows provided for batch import.' });
      return;
    }

    const existing = listProducts();
    const categories = listCategories();
    const assets = listUploadedAssets('product_image');
    const now = new Date().toISOString();
    const productsToUpsert: Product[] = [];
    let importedCount = 0;
    let unconfirmedStockPublished = 0;
    let duplicateSkipped = 0;
    let failedCount = 0;
    let pendingReviewCount = 0;

    for (const r of rows) {
      const hasReviewConflictFlag = Boolean(
        r.flags?.some(
          (f) =>
            f.toLowerCase().includes('across manufacturers') ||
            f.toLowerCase().includes('conflicting')
        )
      );
      const hasDuplicateFlag =
        !hasReviewConflictFlag &&
        Boolean(r.flags?.some((f) => f.toLowerCase().includes('duplicate')));
      const hasMissingError =
        !r.name?.trim() || r.name.trim().length < 3 || !r.sku?.trim() || !r.priceInr || r.priceInr <= 0;

      if (!r.selected) {
        if (hasDuplicateFlag) duplicateSkipped++;
        else if (hasMissingError) failedCount++;
        else pendingReviewCount++;
        continue;
      }

      if (hasMissingError) {
        failedCount++;
        continue;
      }

      const matched = existing.find((p) => p.sku.toLowerCase() === r.sku.trim().toLowerCase());
      const cat = categories.find((c) => c.id === r.categoryId) || categories[0];
      const isUnconfirmed = r.stockUnconfirmed || r.stockQuantity === null || r.stockQuantity === undefined;
      const stock = isUnconfirmed ? 0 : Math.max(0, Math.floor(Number(r.stockQuantity) || 0));
      const availability: AvailabilityStatus = isUnconfirmed
        ? 'unconfirmed'
        : stock <= 0
        ? 'out_of_stock'
        : stock <= 5
        ? 'low_stock'
        : 'in_stock';
      if (isUnconfirmed) unconfirmedStockPublished++;

      const rowImages = Array.isArray(r.images) && r.images.length > 0
        ? r.images
        : matchAssetUrlsForRow(r.sku, r.name, assets);
      const mergedImages = Array.from(
        new Set([...(matched?.images || []), ...rowImages])
      ).slice(0, 8);

      const specs: Record<string, string> = { ...(r.specifications || {}) };
      if (r.sourceFile && !specs['Source File']) specs['Source File'] = r.sourceFile;
      if (r.sourcePage && !specs['Source Reference']) specs['Source Reference'] = r.sourcePage;

      const product: Product = {
        id: matched?.id || `ts-${r.sku.replace(/[^a-zA-Z0-9_-]/g, '-')}-${crypto.randomUUID().slice(0, 4)}`,
        name: r.name.trim().slice(0, 180),
        slug: r.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 200),
        sku: r.sku.trim().slice(0, 64),
        barcode: matched?.barcode || undefined,
        brand: (r.brand || 'Tharun Scientific').trim().slice(0, 100),
        manufacturer: (r.manufacturer || r.brand || '').trim().slice(0, 100),
        categoryId: cat?.id || r.categoryId,
        categoryName: cat?.name || r.categoryName,
        description: (r.description || r.name).trim().slice(0, 4000),
        priceInr: Number(r.priceInr),
        mrpInr: Number(r.priceInr),
        packagingSize: (r.packagingSize || 'Standard').trim().slice(0, 80),
        specifications: specs,
        stockQuantity: stock,
        availability,
        safetyClass: r.safetyClass || 'standard',
        requiresDocumentation: r.safetyClass === 'restricted',
        isSampleData: false,
        images: mergedImages,
        keywords: matched?.keywords || [],
        createdAt: matched?.createdAt || now,
        updatedAt: now,
      };
      productsToUpsert.push(product);
      importedCount++;
    }

    batchUpsertProducts(productsToUpsert);
    ensureAllProductsHaveSkusAndBarcodes();
    for (const prod of productsToUpsert) {
      syncProductInventoryOnSave(prod, req.adminUser?.email || 'admin', 'catalogue_import');
    }

    if (documentId) {
      const existingDoc = getCatalogueDocumentById(documentId);
      const docTotals = cumulativeTotals
        ? cumulativeTotals
        : batchIndex === 0 || !existingDoc
        ? {
            importedCount,
            duplicateCount: duplicateSkipped,
            failedCount,
            pendingReviewCount,
          }
        : {
            importedCount: (existingDoc.importedCount || 0) + importedCount,
            duplicateCount: (existingDoc.duplicateCount || 0) + duplicateSkipped,
            failedCount: (existingDoc.failedCount || 0) + failedCount,
            pendingReviewCount: (existingDoc.flaggedCount || 0) + pendingReviewCount,
          };

      updateCatalogueDocumentMeta(documentId, {
        importedCount: docTotals.importedCount,
        duplicateCount: docTotals.duplicateCount,
        failedCount: docTotals.failedCount,
        flaggedCount: docTotals.pendingReviewCount,
        status: finalize
          ? docTotals.pendingReviewCount > 0
            ? 'partial'
            : 'published'
          : 'previewed',
      });
    }

    recordAuditLog(
      req,
      'CATALOGUE_BATCH_IMPORTED',
      'catalogue_document',
      documentId || 'manual-batch',
      `Batch committed ${importedCount} products (${unconfirmedStockPublished} unconfirmed stock, ${duplicateSkipped} duplicates, ${failedCount} failed, ${pendingReviewCount} pending review).`
    );

    res.json({
      ok: true,
      publishedCount: importedCount,
      importSummary: {
        publishedCount: importedCount,
        importedCount,
        unconfirmedStockPublished,
        duplicateSkipped,
        duplicateCount: duplicateSkipped,
        errorSkipped: failedCount,
        failedCount,
        pendingReviewCount,
      },
    });
  });

  // Categories CRUD
  app.post('/api/admin/categories', (req: AdminRequest, res) => {
    const c = req.body as Category;
    if (!c?.name?.trim()) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const slug = (c.slug || c.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const rawOrder = Number(c.displayOrder);
    const clean: Category = {
      id: (c.id || slug || `cat-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '-'),
      name: c.name.trim().slice(0, 80),
      slug: slug.slice(0, 80),
      description: (c.description || '').trim().slice(0, 400),
      displayOrder: Number.isFinite(rawOrder) ? Math.max(0, Math.min(10000, Math.floor(rawOrder))) : 0,
      isActive: c.isActive !== false,
    };
    upsertCategoryRow(clean);
    recordAuditLog(req, 'CATEGORY_SAVED', 'category', clean.id, `Saved category ${clean.name}`);
    res.json({ ok: true, category: clean });
  });

  app.delete('/api/admin/categories/:id', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    deleteCategoryRow(id);
    recordAuditLog(req, 'CATEGORY_DELETED', 'category', id, `Deleted category ${id}`);
    res.json({ ok: true });
  });

  // Orders Management
  app.post('/api/admin/orders/:id', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    const existing = getOrderById(id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const { status, paymentStatus, trackingNumber, carrierName, trackingUrl } = req.body as {
      status?: OrderStatus;
      paymentStatus?: Order['paymentStatus'];
      trackingNumber?: string;
      carrierName?: string;
      trackingUrl?: string;
    };
    const nextStatus: OrderStatus =
      status && ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'].includes(status)
        ? status
        : existing.status;

    db.exec('BEGIN IMMEDIATE');
    try {
      updateOrderAdminRow(id, {
        status: nextStatus,
        paymentStatus,
        trackingNumber: trackingNumber?.trim().slice(0, 120),
        carrierName: carrierName?.trim().slice(0, 80),
        trackingUrl: trackingUrl?.trim().slice(0, 300),
      });

      if (existing.status !== 'Cancelled' && nextStatus === 'Cancelled') {
        restoreInventoryForOrderInTx(
          existing.items,
          existing.orderNumber,
          req.adminUser?.email || 'admin'
        );
      } else if (existing.status === 'Cancelled' && nextStatus !== 'Cancelled') {
        deductInventoryForOrderInTx(
          existing.items,
          existing.orderNumber,
          req.adminUser?.email || 'admin'
        );
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update order.' });
      return;
    }

    recordAuditLog(
      req,
      'ORDER_UPDATED',
      'order',
      existing.orderNumber,
      `Status -> ${nextStatus}${trackingNumber ? ` · Tracking: ${trackingNumber}` : ''}`
    );
    res.json({ ok: true, order: getOrderById(id) });
  });

  // Admin: View customer uploaded payment screenshot (authenticated admin only)
  app.get('/api/admin/orders/:id/payment-proof', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    const order = getOrderById(id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const proofFile = getOrderPaymentProofFile(id);
    if (!proofFile) {
      res.status(404).json({ error: 'No payment proof uploaded for this order.' });
      return;
    }
    const diskPath = resolveSafePaymentProofPath(proofFile);
    if (!diskPath || !fs.existsSync(diskPath)) {
      res.status(404).json({ error: 'Payment proof file missing from storage.' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(diskPath);
  });

  // Admin: Manually confirm or reject payment verification (keeps order fulfillment status separate)
  app.post('/api/admin/orders/:id/payment-status', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    const existing = getOrderById(id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const { paymentStatus, paymentVerificationNote } = req.body as {
      paymentStatus?: Order['paymentStatus'];
      paymentVerificationNote?: string;
    };

    const allowedStatuses: Order['paymentStatus'][] = [
      'payment_verification_pending',
      'paid_verified',
      'payment_rejected',
      'pending_cod',
      'quote_requested',
    ];
    if (!paymentStatus || !allowedStatuses.includes(paymentStatus)) {
      res.status(400).json({ error: 'Valid payment verification status is required.' });
      return;
    }

    const cleanNote =
      typeof paymentVerificationNote === 'string'
        ? paymentVerificationNote.trim().slice(0, 400)
        : undefined;

    updateOrderPaymentStatusManual(id, {
      paymentStatus,
      paymentVerificationNote: cleanNote,
    });

    const auditAction =
      paymentStatus === 'paid_verified'
        ? 'ORDER_PAYMENT_CONFIRMED'
        : paymentStatus === 'payment_rejected'
        ? 'ORDER_PAYMENT_REJECTED'
        : 'ORDER_PAYMENT_STATUS_UPDATED';

    recordAuditLog(
      req,
      auditAction,
      'order',
      existing.orderNumber,
      `PaymentStatus -> ${paymentStatus}${cleanNote ? ` (${cleanNote})` : ''} [OrderStatus unchanged: ${existing.status}]`
    );

    res.json({ ok: true, order: getOrderById(id) });
  });

  app.get('/api/admin/orders/export', (req: AdminRequest, res) => {
    const orders = listOrders();
    const headers = [
      'OrderNumber',
      'Date',
      'CustomerName',
      'CustomerEmail',
      'CustomerPhone',
      'City',
      'PinCode',
      'PaymentMethod',
      'PaymentStatus',
      'PaymentReferenceID',
      'PaymentVerificationNote',
      'Status',
      'TrackingNumber',
      'SubtotalINR',
      'GSTINR',
      'DeliveryINR',
      'TotalINR',
    ];
    const rows = orders.map((o) =>
      [
        o.orderNumber,
        o.createdAt,
        o.customerName,
        o.customerEmail,
        o.customerPhone,
        o.shippingAddress.city,
        o.shippingAddress.pinCode,
        o.paymentMethod,
        o.paymentStatus,
        o.paymentReferenceId || '',
        o.paymentVerificationNote || '',
        o.status,
        o.trackingNumber || '',
        o.subtotalInr,
        o.gstInr,
        o.deliveryChargeInr,
        o.totalInr,
      ]
        .map(csvEscape)
        .join(',')
    );
    recordAuditLog(req, 'ORDERS_EXPORTED', 'order', 'all', `Exported ${orders.length} orders CSV.`);
    res.setHeader('Content-Type', 'text/csv;charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="tharun-scientific-orders.csv"');
    res.send([headers.join(','), ...rows].join('\n'));
  });

  // Customers & Enquiries Management
  app.patch('/api/admin/customers/:uid', (req: AdminRequest, res) => {
    const uid = String(req.params.uid);
    const { isDisabled } = req.body as { isDisabled?: boolean };
    setCustomerDisabled(uid, Boolean(isDisabled));
    recordAuditLog(
      req,
      isDisabled ? 'CUSTOMER_DISABLED' : 'CUSTOMER_ENABLED',
      'customer',
      uid,
      `Set disabled=${Boolean(isDisabled)}`
    );
    res.json({ ok: true });
  });

  app.patch('/api/admin/enquiries/:id', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    const { status, adminNotes } = req.body as {
      status?: 'new' | 'in_progress' | 'resolved';
      adminNotes?: string;
    };
    const nextStatus = status && ['new', 'in_progress', 'resolved'].includes(status) ? status : 'in_progress';
    updateEnquiryRow(id, nextStatus, (adminNotes || '').slice(0, 1000));
    recordAuditLog(req, 'ENQUIRY_UPDATED', 'enquiry', id, `Status -> ${nextStatus}`);
    res.json({ ok: true });
  });

  // Banners, Store Settings, Website Content, AI Management
  app.post('/api/admin/banners', (req: AdminRequest, res) => {
    const b = req.body as Banner;
    if (!b?.title?.trim() || !b?.subtitle?.trim()) {
      res.status(400).json({ error: 'Banner title and subtitle are required.' });
      return;
    }
    const clean: Banner = {
      id: (b.id || `banner-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '-'),
      title: b.title.trim().slice(0, 120),
      subtitle: b.subtitle.trim().slice(0, 240),
      ctaLabel: (b.ctaLabel || 'Explore').trim().slice(0, 40),
      targetCategory: b.targetCategory || '',
      isActive: b.isActive !== false,
      updatedAt: new Date().toISOString(),
    };
    upsertBannerRow(clean);
    recordAuditLog(req, 'BANNER_SAVED', 'banner', clean.id, `Saved banner ${clean.title}`);
    res.json({ ok: true });
  });

  app.delete('/api/admin/banners/:id', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    deleteBannerRow(id);
    recordAuditLog(req, 'BANNER_DELETED', 'banner', id, `Deleted banner ${id}`);
    res.json({ ok: true });
  });

  app.post('/api/admin/settings/upi-qr', (req: AdminRequest, res) => {
    uploadMemory.fields([
      { name: 'qr', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (uploadErr) => {
      if (uploadErr) {
        const msg =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'UPI QR image must be 10 MB or smaller.'
            : uploadErr instanceof Error
            ? uploadErr.message
            : 'UPI QR upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      const fileMap = (req.files as Record<string, Express.Multer.File[]> | undefined) || {};
      const file = fileMap.qr?.[0] || fileMap.file?.[0] || req.file;
      if (!file || file.size === 0 || file.size > MAX_LOGO_BYTES) {
        res.status(400).json({ error: 'Upload a valid PNG, JPEG, or WebP QR code image (max 10 MB).' });
        return;
      }

      try {
        const origName = path.basename(file.originalname || 'official-upi-qr.png').slice(0, 120);
        const saved = saveUploadedImageFile(origName, file.buffer, 'brand', { allowSvg: false });
        const check = verifyStoredImageReadable(saved.diskPath);
        if (!check.readable) {
          try {
            fs.unlinkSync(saved.diskPath);
          } catch {
            // ignore
          }
          res.status(400).json({ error: check.error || 'UPI QR file could not be verified on disk.' });
          return;
        }

        const now = new Date().toISOString();
        const currentSettings = getStoreSettingsRow();
        saveStoreSettingsRow({
          ...currentSettings,
          upiQrUrl: saved.fileUrl,
          updatedAt: now,
        });

        insertUploadedAsset({
          id: saved.id,
          filename: origName,
          mimeType: file.mimetype || `image/${saved.format}`,
          sizeBytes: check.sizeBytes,
          fileUrl: saved.fileUrl,
          kind: 'upi_qr',
          verified: true,
          verificationNote: check.summary,
          uploadedBy: req.adminUser?.email || 'admin',
          createdAt: now,
        });

        recordAuditLog(
          req,
          'UPI_QR_UPDATED',
          'settings',
          'store',
          `Uploaded official UPI QR code ${origName} -> ${saved.fileUrl}`
        );

        res.json({
          ok: true,
          upiQrUrl: saved.fileUrl,
          filename: origName,
          sizeBytes: check.sizeBytes,
          verificationSummary: check.summary,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid UPI QR image.',
        });
      }
    });
  });

  app.delete('/api/admin/settings/upi-qr', (req: AdminRequest, res) => {
    const current = getStoreSettingsRow();
    saveStoreSettingsRow({
      ...current,
      upiQrUrl: '',
      updatedAt: new Date().toISOString(),
    });
    recordAuditLog(req, 'UPI_QR_REMOVED', 'settings', 'store', 'Cleared official shop UPI QR code.');
    res.json({ ok: true });
  });

  app.put('/api/admin/settings', (req: AdminRequest, res) => {
    const s = req.body as StoreSettings;
    if (!s?.businessName?.trim() || !s?.address?.trim() || !s?.phone?.trim() || !s?.email?.trim()) {
      res.status(400).json({ error: 'Business name, address, phone, and email are required.' });
      return;
    }
    const existing = getStoreSettingsRow();
    const rawQrUrl = typeof s.upiQrUrl === 'string' ? s.upiQrUrl.trim().slice(0, 500) : existing.upiQrUrl || '';
    const cleanQrUrl =
      rawQrUrl === '' || rawQrUrl.startsWith('/uploads/brand/') ? rawQrUrl : existing.upiQrUrl || '';

    const rawGst = Number(s.gstPercent);
    const rawThreshold = Number(s.freeDeliveryThresholdInr);
    const rawDelivery = Number(s.standardDeliveryFeeInr);
    const clean: StoreSettings = {
      businessName: s.businessName.trim().slice(0, 120),
      contactPerson: (s.contactPerson || '').trim().slice(0, 100),
      address: s.address.trim().slice(0, 240),
      city: (s.city || 'Kadapa').trim().slice(0, 80),
      state: (s.state || 'Andhra Pradesh').trim().slice(0, 80),
      pinCode: (s.pinCode || '516001').trim().slice(0, 20),
      phone: s.phone.trim().slice(0, 40),
      secondaryPhone: (s.secondaryPhone || '').trim().slice(0, 40),
      email: s.email.trim().slice(0, 120),
      gstin: (s.gstin || '').trim().toUpperCase().slice(0, 30),
      openingHours: (s.openingHours || 'Mon – Sat: 9:30 AM – 7:00 PM IST').trim().slice(0, 120),
      gstPercent: Number.isFinite(rawGst) ? Math.max(0, Math.min(28, Math.round(rawGst * 100) / 100)) : existing.gstPercent,
      freeDeliveryThresholdInr: Number.isFinite(rawThreshold)
        ? Math.max(0, Math.min(10000000, Math.round(rawThreshold * 100) / 100))
        : existing.freeDeliveryThresholdInr,
      standardDeliveryFeeInr: Number.isFinite(rawDelivery)
        ? Math.max(0, Math.min(100000, Math.round(rawDelivery * 100) / 100))
        : existing.standardDeliveryFeeInr,
      codEnabled: s.codEnabled !== false,
      quoteRequestEnabled: s.quoteRequestEnabled !== false,
      upiPaymentEnabled: s.upiPaymentEnabled !== false,
      upiQrUrl: cleanQrUrl,
      upiId: (s.upiId || '').trim().slice(0, 120),
      isPlaceholderContact: false,
      updatedAt: new Date().toISOString(),
    };
    saveStoreSettingsRow(clean);
    recordAuditLog(req, 'STORE_SETTINGS_UPDATED', 'settings', 'store', 'Updated Kadapa store details, UPI QR settings & tax/delivery rules.');
    res.json({ ok: true, settings: getStoreSettingsRow() });
  });

  app.put('/api/admin/website', (req: AdminRequest, res) => {
    const w = req.body as WebsiteContent & { clearLogo?: boolean };
    const existing = getWebsiteContentRow();
    const defaultTheme: ThemeMode =
      w.defaultTheme === 'light' || w.defaultTheme === 'dark' || w.defaultTheme === 'system'
        ? w.defaultTheme
        : 'system';
    const nextLogoUrl =
      typeof w.logoUrl === 'string' && w.logoUrl.trim()
        ? w.logoUrl.trim().slice(0, 500)
        : w.clearLogo
        ? ''
        : existing.logoUrl;
    const clean: WebsiteContent = {
      logoUrl: nextLogoUrl,
      defaultTheme,
      aboutHeading: (w.aboutHeading || 'About Tharun Scientific').trim().slice(0, 160),
      aboutStory: (w.aboutStory || '').trim().slice(0, 4000),
      aboutHighlights: (w.aboutHighlights || '').trim().slice(0, 2000),
      faqs: Array.isArray(w.faqs) ? w.faqs.slice(0, 40) : [],
      shippingPolicy: (w.shippingPolicy || '').trim().slice(0, 4000),
      returnsPolicy: (w.returnsPolicy || '').trim().slice(0, 4000),
      privacyPolicy: (w.privacyPolicy || '').trim().slice(0, 4000),
      termsPolicy: (w.termsPolicy || '').trim().slice(0, 4000),
      updatedAt: new Date().toISOString(),
    };
    saveWebsiteContentRow(clean);
    recordAuditLog(req, 'WEBSITE_CONTENT_UPDATED', 'website_content', 'main', 'Updated logo, theme, About Us, FAQs, or Policies.');
    res.json({ ok: true, websiteContent: clean });
  });

  app.put('/api/admin/ai', (req: AdminRequest, res) => {
    const a = req.body as AiSettings;
    const clean: AiSettings = {
      enabled: Boolean(a.enabled),
      customInstructions: (a.customInstructions || '').trim().slice(0, 2000),
      strictVerifiedOnly: Boolean(a.strictVerifiedOnly),
      updatedAt: new Date().toISOString(),
    };
    saveAiSettingsRow(clean);
    recordAuditLog(
      req,
      'AI_SETTINGS_UPDATED',
      'ai_settings',
      'main',
      `Enabled=${clean.enabled}, StrictVerifiedOnly=${clean.strictVerifiedOnly}`
    );
    res.json({ ok: true, aiSettings: clean });
  });

  app.patch('/api/admin/ai/questions/:id', (req: AdminRequest, res) => {
    const id = String(req.params.id);
    const { status } = req.body as { status?: 'open' | 'resolved' };
    resolveUnansweredQuestion(id, status === 'resolved' ? 'resolved' : 'open');
    recordAuditLog(req, 'AI_QUESTION_UPDATED', 'ai_question', id, `Status -> ${status}`);
    res.json({ ok: true });
  });

  // ==========================================
  // ADMIN PHYSICAL INVENTORY LEDGER & STOCK IMPORT APIs
  // ==========================================
  app.get('/api/admin/inventory', (req: AdminRequest, res) => {
    const productId = typeof req.query.productId === 'string' ? req.query.productId.trim() : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 200;
    res.json({
      inventory: listInventoryWithProducts(),
      summary: getInventorySummary(),
      movements: listStockMovements(Number.isFinite(limit) ? limit : 200, productId),
      importBatches: listRecentInventoryImportBatches(),
    });
  });

  app.post('/api/admin/inventory/adjust', (req: AdminRequest, res) => {
    const { productId, sku, barcode, identifier: bodyIdentifier, operation, quantity, minThreshold, reason } = req.body as {
      productId?: string;
      sku?: string;
      barcode?: string;
      identifier?: string;
      operation?: InventoryOperation;
      quantity?: number;
      minThreshold?: number;
      reason?: string;
    };

    const identifier = (bodyIdentifier || productId || sku || barcode || '').trim();
    if (!identifier) {
      res.status(400).json({ error: 'Product ID, SKU, or barcode is required.' });
      return;
    }
    if (!operation || !['stock_in', 'stock_out', 'set_quantity', 'set_threshold'].includes(operation)) {
      res.status(400).json({ error: 'Valid operation (stock_in, stock_out, set_quantity, set_threshold) is required.' });
      return;
    }

    try {
      const result = applyInventoryMutation({
        productIdOrSku: identifier,
        operation,
        quantity: Number(quantity),
        minThreshold: minThreshold !== undefined ? Number(minThreshold) : undefined,
        reason: reason || `Manual ${operation.replace('_', ' ')} update`,
        source: 'manual',
        performedBy: req.adminUser?.email || 'admin',
      });

      recordAuditLog(
        req,
        'INVENTORY_UPDATED',
        'inventory',
        result.item.sku,
        `${operation}: ${result.movement.previousAvailable} -> ${result.movement.newAvailable} avail (${result.movement.reason})`
      );

      res.json({
        ok: true,
        item: result.item,
        movement: result.movement,
        summary: getInventorySummary(),
      });
    } catch (err) {
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Inventory update failed.' });
    }
  });

  // Barcode Management System: Lookup, Generate, and Printable Code 128 Sticker PDF
  app.get('/api/admin/barcodes/lookup/:code', (req: AdminRequest, res) => {
    const code = decodeURIComponent(String(req.params.code || '')).trim();
    if (!code) {
      res.status(400).json({ error: 'Barcode or SKU code is required.' });
      return;
    }
    const product = findProductByIdentifier(code);
    const item = getInventoryByProductOrSku(code);
    if (!product || !item) {
      res.status(404).json({ error: `No product found matching barcode or SKU "${code}".` });
      return;
    }
    res.json({ ok: true, product, item });
  });

  app.post('/api/admin/barcodes/generate', (req: AdminRequest, res) => {
    const { productIds, forceRegenerate } = (req.body || {}) as {
      productIds?: string[];
      forceRegenerate?: boolean;
    };

    try {
      const stats = ensureAllProductsHaveSkusAndBarcodes();
      let regeneratedCount = 0;

      if (forceRegenerate && Array.isArray(productIds) && productIds.length > 0) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const updateStmt = db.prepare('UPDATE products SET barcode = ? WHERE id = ?');
          for (const rawId of productIds.slice(0, 200)) {
            const existing = getProductById(String(rawId));
            if (!existing) continue;
            const nextBc = generateUniqueCode128Barcode();
            updateStmt.run(nextBc, existing.id);
            regeneratedCount += 1;
          }
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore
          }
          throw err;
        }
      }

      const totalGenerated = stats.generatedBarcodes + regeneratedCount;
      recordAuditLog(
        req,
        'BARCODES_GENERATED',
        'product',
        'bulk',
        `Generated ${totalGenerated} Code 128 barcode(s) and ${stats.generatedSkus} SKU(s)`
      );

      res.json({
        ok: true,
        generatedBarcodes: totalGenerated,
        generatedSkus: stats.generatedSkus,
        products: listProducts(),
        inventory: listInventoryWithProducts(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate barcodes.',
      });
    }
  });

  app.post('/api/admin/barcodes/print', async (req: AdminRequest, res) => {
    const body = (req.body || {}) as {
      items?: Array<{ productId: string; copies?: number }>;
      layout?: BarcodeLabelLayout;
    };

    const requestedItems = Array.isArray(body.items) ? body.items : [];
    if (requestedItems.length === 0) {
      res.status(400).json({ error: 'Select at least one product to print barcode labels.' });
      return;
    }

    const layout: BarcodeLabelLayout =
      body.layout === 'single_sticker' ? 'single_sticker' : 'a4_sheet';

    try {
      ensureAllProductsHaveSkusAndBarcodes();
      const printable: PrintableBarcodeItem[] = [];

      for (const entry of requestedItems.slice(0, 200)) {
        const prod = getProductById(String(entry.productId || ''));
        if (!prod) continue;
        let barcode = normalizeBarcodeString(prod.barcode || '');
        if (!barcode) {
          barcode = generateUniqueCode128Barcode();
          db.prepare('UPDATE products SET barcode = ? WHERE id = ?').run(barcode, prod.id);
        }
        printable.push({
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          barcode,
          packagingSize: prod.packagingSize,
          priceInr: prod.priceInr,
          copies: Math.min(200, Math.max(1, Math.floor(Number(entry.copies) || 1))),
        });
      }

      if (printable.length === 0) {
        res.status(404).json({ error: 'No matching products found to print barcode labels.' });
        return;
      }

      const pdfBytes = await buildBarcodeLabelsPdf(printable, layout);
      const totalStickers = printable.reduce((acc, item) => acc + item.copies, 0);

      recordAuditLog(
        req,
        'BARCODE_LABELS_PRINTED',
        'product',
        printable.length === 1 ? printable[0].sku : 'bulk',
        `Generated ${totalStickers} Code 128 label(s) for ${printable.length} product(s) [${layout}]`
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="tharun-barcodes-${layout === 'single_sticker' ? 'sticker' : 'sheet'}.pdf"`
      );
      res.send(Buffer.from(pdfBytes));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate barcode label PDF.',
      });
    }
  });

  // Quick Offline Sale / Counter Returns & Mistake Corrections (Uses shared inventory DB)
  app.get('/api/admin/offline-sales', (_req: AdminRequest, res) => {
    res.json({
      offlineSales: listOfflineSales(200),
      summary: getInventorySummary(),
    });
  });

  app.post('/api/admin/offline-sales', (req: AdminRequest, res) => {
    const body = req.body as {
      productId?: string;
      sku?: string;
      barcode?: string;
      identifier?: string;
      transactionType?: OfflineSaleTransactionType;
      quantity?: number;
      correctionDirection?: 'add' | 'deduct';
      paymentMode?: OfflinePaymentMode;
      reason?: string;
      customerNote?: string;
      relatedSaleId?: string;
    };

    const identifier = (
      body.identifier ||
      body.productId ||
      body.sku ||
      body.barcode ||
      ''
    ).trim();
    if (!identifier) {
      res.status(400).json({ error: 'Select a product by name, SKU, or barcode.' });
      return;
    }

    const txType: OfflineSaleTransactionType =
      body.transactionType === 'return' || body.transactionType === 'correction'
        ? body.transactionType
        : 'sale';

    const paymentMode: OfflinePaymentMode =
      body.paymentMode === 'upi' || body.paymentMode === 'card' || body.paymentMode === 'adjustment'
        ? body.paymentMode
        : 'cash';

    const claimed = getClaimedAdminAccount();
    const adminEmail = req.adminUser?.email || 'admin';
    const adminUsername = claimed?.username || '';

    try {
      const result = recordOfflineSaleOrAdjustmentTransaction({
        productIdOrSkuOrBarcode: identifier,
        transactionType: txType,
        quantity: Number(body.quantity),
        correctionDirection: body.correctionDirection === 'deduct' ? 'deduct' : 'add',
        paymentMode,
        reason: body.reason || '',
        customerNote: body.customerNote || '',
        relatedSaleId: body.relatedSaleId || '',
        adminEmail,
        adminUsername,
      });

      const actionLabel =
        txType === 'sale'
          ? 'OFFLINE_SALE_RECORDED'
          : txType === 'return'
          ? 'OFFLINE_RETURN_RECORDED'
          : 'OFFLINE_STOCK_CORRECTION';

      recordAuditLog(
        req,
        actionLabel,
        'offline_sale',
        result.saleRecord.receiptNumber,
        `${result.saleRecord.productName} (${result.saleRecord.sku}) qty:${result.saleRecord.quantity} stock:${result.saleRecord.previousAvailable}->${result.saleRecord.newAvailable} (${result.saleRecord.reason})`
      );

      res.json({
        ok: true,
        saleRecord: result.saleRecord,
        item: result.item,
        movement: result.movement,
        summary: getInventorySummary(),
        offlineSales: listOfflineSales(200),
      });
    } catch (err) {
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to record offline sale transaction.',
      });
    }
  });

  app.post('/api/admin/inventory/import/preview', (req: AdminRequest, res) => {
    uploadMemory.single('file')(req, res, (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({
          error: uploadErr instanceof Error ? uploadErr.message : 'Spreadsheet upload failed.',
        });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Select a CSV or Excel (.xlsx, .xls, .csv) stock file.' });
        return;
      }
      const origName = path.basename(file.originalname || 'stock.csv').slice(0, 160);
      const ext = path.extname(origName).toLowerCase();
      if (!['.csv', '.xlsx', '.xls'].includes(ext)) {
        res.status(400).json({ error: 'Supported stock import formats: CSV, XLSX, XLS.' });
        return;
      }

      const defaultOpRaw = String(req.body?.defaultOperation || 'stock_in');
      const defaultOp: 'stock_in' | 'stock_out' | 'set_quantity' =
        defaultOpRaw === 'stock_out' || defaultOpRaw === 'set_quantity' ? defaultOpRaw : 'stock_in';

      try {
        const preview = previewStockImportSpreadsheet(file.buffer, origName, defaultOp);
        res.json({
          ok: true,
          filename: origName,
          ...preview,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to parse stock spreadsheet.',
        });
      }
    });
  });

  app.post('/api/admin/inventory/import/commit', (req: AdminRequest, res) => {
    const { fileHash, filename, rows } = req.body as {
      fileHash?: string;
      filename?: string;
      rows?: StockImportPreviewRow[];
    };
    if (!fileHash || !Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'Import file hash and validated stock rows are required.' });
      return;
    }

    try {
      const committed = commitStockImportRows({
        fileHash,
        filename: filename || 'stock-import.csv',
        rows,
        performedBy: req.adminUser?.email || 'admin',
      });
      recordAuditLog(
        req,
        'INVENTORY_BATCH_IMPORTED',
        'inventory_import',
        committed.batchId,
        `Imported ${committed.updatedCount} stock movements from ${filename || 'spreadsheet'}`
      );
      res.json({
        ok: true,
        ...committed,
        summary: getInventorySummary(),
      });
    } catch (err) {
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to commit stock import.' });
    }
  });

  app.get('/api/admin/inventory/template', (_req: AdminRequest, res) => {
    const items = listInventoryWithProducts().slice(0, 3);
    const headers = ['SKU', 'Operation', 'Quantity', 'MinThreshold', 'Reason'];
    const sampleRows = items.map((item) =>
      [item.sku, 'stock_in', '10', String(item.minThreshold), 'Supplier restock'].map(csvEscape).join(',')
    );
    res.setHeader('Content-Type', 'text/csv;charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="tharun-stock-import-template.csv"');
    res.send([headers.join(','), ...sampleRows].join('\n'));
  });

  // ==========================================
  // ADMIN-ONLY AI STOCK MANAGER APIs (Backend-authenticated)
  // ==========================================
  app.post('/api/admin/ai-stock/chat', aiRateLimit, async (req: AdminRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const { message, history } = req.body as {
      message?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string; isError?: boolean }>;
    };

    if (typeof message !== 'string' || !message.trim() || message.length > 2000) {
      res.status(400).json({ error: 'Enter an inventory question or command under 2,000 characters.' });
      return;
    }

    try {
      const result = await runAdminAiStockChat({
        message,
        history,
        adminEmail: req.adminUser?.email || 'admin',
      });
      res.json(result);
    } catch (err) {
      const mapped = formatGeminiHttpError(err);
      console.error('Admin AI Stock Manager error:', mapped.message);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      res.status(mapped.status).json({
        error: mapped.message,
        retryAfterSeconds: mapped.retryAfterSeconds,
      });
    }
  });

  app.post('/api/admin/ai-stock/confirm', (req: AdminRequest, res) => {
    const { proposalId } = req.body as { proposalId?: string };
    if (!proposalId) {
      res.status(400).json({ error: 'proposalId is required.' });
      return;
    }
    try {
      const adminEmail = req.adminUser?.email || 'admin';
      const result = confirmAiStockProposal(proposalId, adminEmail);
      recordAuditLog(
        req,
        'AI_STOCK_CHANGE_CONFIRMED',
        'inventory',
        result.item.sku,
        `${result.proposal.operation} qty=${result.proposal.quantity}: ${result.movement.previousAvailable} -> ${result.movement.newAvailable} avail (${result.proposal.reason})`
      );
      res.json({
        ok: true,
        ...result,
        summary: getInventorySummary(),
      });
    } catch (err) {
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to confirm stock change.' });
    }
  });

  app.post('/api/admin/ai-stock/cancel', (req: AdminRequest, res) => {
    const { proposalId } = req.body as { proposalId?: string };
    if (!proposalId) {
      res.status(400).json({ error: 'proposalId is required.' });
      return;
    }
    try {
      const proposal = cancelAiStockProposal(proposalId);
      res.json({ ok: true, proposal });
    } catch (err) {
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to cancel proposal.' });
    }
  });

  // ==========================================
  // THARUN AI ASSISTANT (Grounded in Live SQLite DB + Admin Controls)
  // ==========================================
  app.post('/api/ai/chat', aiRateLimit, async (req, res) => {
    const aiSettings = getAiSettingsRow();
    if (!aiSettings.enabled) {
      res.status(503).json({
        error: 'Tharun AI Assistant is currently disabled by the store administrator.',
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const { message, history } = req.body as {
      message?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string; isError?: boolean }>;
    };

    if (typeof message !== 'string' || !message.trim() || message.length > 2000) {
      res.status(400).json({ error: 'Please enter a valid question under 2,000 characters.' });
      return;
    }

    try {
      const allProducts = listProducts();
      const eligibleProducts = aiSettings.strictVerifiedOnly
        ? allProducts.filter((p) => !p.isSampleData)
        : allProducts;
      const categories = listCategories();
      const settings = getStoreSettingsRow();
      const mentionedProducts = new Map<string, ReturnType<typeof sanitizeProductForAi>>();

      const executeTool = (name: string, args: Record<string, unknown>) => {
        if (name === 'search_catalog') {
          const q = String(args.query || '').trim();
          const catFilter = String(args.category || '').toLowerCase().trim();
          const onlyInStock = Boolean(args.onlyInStock);

          const basePool = eligibleProducts.filter((p) => {
            if (onlyInStock && (p.availability === 'out_of_stock' || p.availability === 'unconfirmed')) return false;
            if (
              catFilter &&
              !p.categoryId.toLowerCase().includes(catFilter) &&
              !p.categoryName.toLowerCase().includes(catFilter)
            ) {
              return false;
            }
            return true;
          });

          const isBroadOverview =
            !q || ['all', '*', 'products', 'product', 'catalogue', 'catalog', 'items', 'inventory'].includes(q.toLowerCase());
          const matches = isBroadOverview ? basePool : searchProducts(basePool, q);

          const limited = matches.slice(0, 8).map(sanitizeProductForAi);
          limited.forEach((item) => mentionedProducts.set(item.id, item));
          return {
            totalFound: matches.length,
            strictVerifiedOnly: aiSettings.strictVerifiedOnly,
            products: limited,
          };
        }

        if (name === 'get_product_details') {
          const needle = String(args.productIdOrSku || '').toLowerCase().trim();
          const found = eligibleProducts.find(
            (p) => p.id.toLowerCase() === needle || p.sku.toLowerCase() === needle
          );
          if (!found) {
            return { found: false, message: 'No matching verified product found in the catalogue.' };
          }
          const sanitized = sanitizeProductForAi(found);
          mentionedProducts.set(sanitized.id, sanitized);
          return { found: true, product: sanitized };
        }

        if (name === 'compare_products') {
          const ids = Array.isArray(args.identifiers) ? args.identifiers.map((x) => String(x).toLowerCase()) : [];
          const found = eligibleProducts
            .filter((p) => ids.includes(p.id.toLowerCase()) || ids.includes(p.sku.toLowerCase()))
            .map(sanitizeProductForAi);
          found.forEach((item) => mentionedProducts.set(item.id, item));
          return { count: found.length, products: found };
        }

        if (name === 'get_store_info') {
          return {
            businessName: settings.businessName,
            contactPerson: settings.contactPerson || 'V. Sreenivas',
            location: `${settings.city || 'Kadapa'}, ${settings.state || 'Andhra Pradesh'}`,
            address: settings.address,
            pinCode: settings.pinCode || '516001',
            phone: settings.phone,
            secondaryPhone: settings.secondaryPhone || undefined,
            email: settings.email,
            gstin: settings.gstin || undefined,
            openingHours: settings.openingHours,
            isPlaceholderContact: Boolean(settings.isPlaceholderContact),
            categories: categories.filter((c) => c.isActive).map((c) => c.name),
            gstPercent: settings.gstPercent,
            freeDeliveryThresholdInr: settings.freeDeliveryThresholdInr,
            standardDeliveryFeeInr: settings.standardDeliveryFeeInr,
            paymentMethods: {
              upiQrPayment: settings.upiPaymentEnabled !== false && Boolean(settings.upiQrUrl || settings.upiId),
              cashOnDelivery: settings.codEnabled,
              requestAQuote: settings.quoteRequestEnabled,
            },
          };
        }

        if (name === 'log_unanswered_question') {
          insertUnansweredQuestion({
            id: `aiq-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
            question: String(args.question || message).slice(0, 500),
            status: 'open',
            createdAt: new Date().toISOString(),
          });
          return { logged: true };
        }

        return { error: 'Unknown tool.' };
      };

      const ai = getServerGeminiClient();

      const activeCategoryNames = categories.filter((c) => c.isActive).map((c) => c.name);
      const isGeneralQuery = ['hours', 'open', 'location', 'address', 'kadapa', 'contact', 'delivery', 'shipping', 'payment', 'cod', 'quote', 'gst', 'gstin', 'restricted', 'chemical'].some((kw) =>
        message.toLowerCase().includes(kw)
      );
      const matchedSnapshot = searchProducts(eligibleProducts, message).slice(0, 12);
      const snapshotPool =
        matchedSnapshot.length > 0
          ? matchedSnapshot
          : eligibleProducts.filter((p) => p.availability !== 'out_of_stock').slice(0, 10);
      const preMatchedSanitized = snapshotPool.map(sanitizeProductForAi);

      const snapshotText = preMatchedSanitized
        .map(
          (p) =>
            `- ${p.sku} | ${p.name} | Brand:${p.brand || 'Tharun'} | INR:${p.priceInr} | Status:${p.availability} | Safety:${p.safetyClass}${p.isSampleData ? ' | SampleDemo' : ''}`
        )
        .join('\n');

      const systemInstruction = `You are "Tharun AI Assistant", the official shopping & catalogue assistant for ${settings.businessName} in Kadapa, Andhra Pradesh, India.
Admin custom instructions: ${aiSettings.customInstructions}

LIVE STORE & CATALOGUE SNAPSHOT (READ RIGHT NOW):
Store: ${settings.businessName} | Contact Person: ${settings.contactPerson || 'V. Sreenivas'} | Location: ${settings.city || 'Kadapa'}, ${settings.state || 'Andhra Pradesh'} - ${settings.pinCode || '516001'}, India | Address: ${settings.address}
Hours: ${settings.openingHours} | Mobile: ${settings.phone}${settings.secondaryPhone ? `, ${settings.secondaryPhone}` : ''} | Email: ${settings.email}${settings.gstin ? ` | GSTIN: ${settings.gstin}` : ''}${settings.isPlaceholderContact ? ' (placeholder contact)' : ''}
GST: ${settings.gstPercent}% | Delivery: INR ${settings.standardDeliveryFeeInr} (free above INR ${settings.freeDeliveryThresholdInr})
Payments: UPI_QR=${settings.upiPaymentEnabled !== false}, COD=${settings.codEnabled}, RequestQuote=${settings.quoteRequestEnabled}
Active Categories: ${activeCategoryNames.join(', ')}
${isGeneralQuery && matchedSnapshot.length === 0 ? 'Catalogue Snapshot' : 'Pre-Matched Catalogue Items'} (strictVerifiedOnly=${aiSettings.strictVerifiedOnly}):
${snapshotText || '(no matching items)'}

STRICT GROUNDING & SAFETY RULES:
1. For questions already answered by the Live Store & Catalogue Snapshot above (hours, Kadapa address, payment/delivery rules, or matched items), answer DIRECTLY and concisely in one turn without redundant tool calls.
2. Call search_catalog, get_product_details, or compare_products ONLY when you need additional products, full specifications, or multi-SKU comparisons not shown above.
3. NEVER invent products, prices, or stock quantities. If a product shows availability "unconfirmed", state that stock quantity is unconfirmed and advise contacting Tharun Scientific or requesting a quote.
4. If strictVerifiedOnly is enabled and no verified non-sample items match, or if a product is missing from the catalogue, call log_unanswered_question and tell the customer honestly that the item/information is not yet available in the verified catalogue.
5. NEVER claim an order has been placed or payment received.
6. NEVER provide unsafe chemical handling instructions or help bypass restricted chemical documentation requirements.`;

      const recentHistory = normalizeChatHistory(history, message, 6);

      const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [
        ...recentHistory,
        { role: 'user', parts: [{ text: message.trim() }] },
      ];

      const tools = [
        {
          functionDeclarations: [
            searchCatalogTool,
            getProductDetailsTool,
            compareProductsTool,
            getStoreInfoTool,
            logUnansweredQuestionTool,
          ],
        },
      ];

      let finalReply = '';
      for (let step = 0; step < 4; step++) {
        const response: GenerateContentResponse = await generateContentWithFallback(ai, (model) => ({
          model,
          contents,
          config: { systemInstruction, tools },
        }));

        const calls = response.functionCalls;
        if (!calls || calls.length === 0) {
          finalReply = (response.text || '').trim();
          break;
        }

        const modelContent = response.candidates?.[0]?.content;
        if (modelContent) {
          contents.push({
            role: 'model',
            parts: (modelContent.parts || []) as Array<Record<string, unknown>>,
          });
        }

        contents.push({
          role: 'user',
          parts: calls.map((call) => ({
            functionResponse: {
              id: call.id,
              name: call.name,
              response: executeTool(call.name || '', (call.args || {}) as Record<string, unknown>),
            },
          })),
        });
      }

      if (!finalReply) {
        const synthesis: GenerateContentResponse = await generateContentWithFallback(ai, (model) => ({
          model,
          contents,
          config: { systemInstruction },
        }));
        finalReply = (synthesis.text || '').trim() || 'Unable to generate a response right now.';
      }

      if (mentionedProducts.size < 4 && finalReply) {
        const lowerReply = finalReply.toLowerCase();
        for (const item of preMatchedSanitized) {
          if (mentionedProducts.size >= 4) break;
          if (
            lowerReply.includes(item.sku.toLowerCase()) ||
            lowerReply.includes(item.name.toLowerCase())
          ) {
            mentionedProducts.set(item.id, item);
          }
        }
      }

      res.json({
        reply: finalReply,
        recommendedProducts: Array.from(mentionedProducts.values()).slice(0, 4),
      });
    } catch (error) {
      const mapped = formatGeminiHttpError(error);
      console.error('Tharun AI Assistant error:', mapped.message);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      res.status(mapped.status).json({
        error: mapped.message,
        retryAfterSeconds: mapped.retryAfterSeconds,
      });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const HOST = process.env.HOST || '0.0.0.0';
  const server = app.listen(PORT, HOST, () => {
    console.log(`Tharun Scientific server listening on http://${HOST}:${PORT}`);
  });

  const shutdown = () => {
    server.close(() => {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
