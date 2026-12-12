import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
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
  DataStoreError,
  getDataStore,
  getDbEngineMode,
  normalizeBarcodeString,
} from './server/dataStore.ts';
import {
  checkFirebaseConnectivity,
  getConfiguredDatabaseId,
  getConfiguredProjectId,
  OWNER_GOOGLE_EMAIL,
  validateFirebaseAdminConfig,
  verifyFirebaseIdToken,
} from './server/firebaseAdmin.ts';
import {
  checkAllR2Health,
  deleteR2Object,
  getPrivateR2SignedUrl,
  getR2Config,
  getR2ObjectBuffer,
  isR2Configured,
  isTrustedPublicR2Url,
  r2ObjectExists,
  resolvePublicR2UrlToStorageKey,
  uploadPrivateFileToR2,
} from './server/r2Storage.ts';
import {
  deleteProductSynchronized,
  retryR2CleanupTask,
} from './server/productCleanup.ts';
import {
  createGoogleDriveAuthUrl,
  disconnectGoogleDrive,
  executeDriveRestore,
  getBackupSchedulerInfo,
  getGoogleDriveConnectionSummary,
  handleGoogleDriveOAuthCallback,
  listDriveBackupFiles,
  REQUIRED_OWNER_DRIVE_EMAIL,
  runFullBackupToGoogleDrive,
  startInProcessBackupScheduler,
  verifyAndPrepareDriveRestore,
} from './server/googleDriveBackup.ts';
import {
  buildBarcodeLabelsPdf,
  type BarcodeLabelLayout,
  type PrintableBarcodeItem,
} from './server/barcodePdf.ts';
import { buildTaxInvoicePdf } from './server/invoicePdf.ts';
import { buildBusinessAnalyticsReportPdf } from './server/reportPdf.ts';
import {
  commitBulkImportedProducts,
  extractBulkCatalogProducts,
} from './server/bulkCatalogImport.ts';
import { buildPurchaseOrderPdf } from './server/purchaseOrderPdf.ts';
import {
  computeBusinessAnalyticsReport,
  type ReportDatePreset,
} from './src/utils/analytics.ts';
import {
  createDefaultOrderTaskChecklist,
  deriveOrderTaskDeliveryStatus,
  normalizeOrderTaskItems,
  ORDER_TASK_STATUSES,
  PURCHASE_ORDER_STATUSES,
  recalculatePurchaseOrderFinancials,
} from './src/utils/purchaseOrders.ts';
import { encodeCode128B } from './src/utils/code128.ts';
import { buildOfflineSaleOrderSnapshot, formatStateWithCode } from './src/utils/invoice.ts';
import {
  calculateOrderPricing,
  normalizeDeliveryCharge,
  normalizeGstRate,
  roundCurrency,
} from './src/utils/pricing.ts';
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
  storeCatalogueDocumentPersistent,
  storePaymentProofPersistent,
  storePublicImageAssetPersistent,
  UPLOADS_ROOT_DIR,
  verifyImageBufferReadable,
  verifyPdfBufferReadable,
  verifySpreadsheetBufferReadable,
} from './server/catalogueImport.ts';
import {
  formatGeminiHttpError,
  generateContentWithFallback,
  getServerGeminiClient,
  normalizeChatHistory,
} from './server/aiUtils.ts';
import {
  cancelAiAdminAction,
  cancelAiStockProposal,
  confirmAiAdminAction,
  confirmAiStockProposal,
  runAdminAiStockChat,
} from './server/aiInventory.ts';
import {
  applyInventoryMutation,
  commitStockImportRows,
  getInventoryByProductOrSku,
  getInventorySummary,
  InventoryError,
  type InventoryOperation,
  listInventoryWithProducts,
  listRecentInventoryImportBatches,
  listStockMovements,
  previewStockImportSpreadsheet,
  recordOfflineSaleOrAdjustmentTransaction,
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
  SavedAddress,
  StockImportPreviewRow,
  StoreSettings,
  ThemeMode,
  UploadedMediaAsset,
  WebsiteContent,
} from './src/types/store.ts';
import { searchProducts } from './src/utils/search.ts';

function readCliArg(name: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === `--${name}` && i + 1 < args.length) {
      return args[i + 1];
    }
    if (arg.startsWith(`--${name}=`)) {
      return arg.slice(name.length + 3);
    }
  }
  return undefined;
}

const PORT = Number(readCliArg('port') || process.env.PORT || 3000);
const CLI_HOST = readCliArg('host');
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
const BOOTSTRAP_OWNER_EMAIL = (process.env.BOOTSTRAP_OWNER_EMAIL || OWNER_GOOGLE_EMAIL)
  .trim()
  .toLowerCase();

async function verifyFirebaseCustomerToken(authHeader?: string): Promise<{
  ok: boolean;
  uid?: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
}> {
  return verifyFirebaseIdToken(
    authHeader,
    process.env.VITE_FIREBASE_API_KEY || fbConfig?.apiKey
  );
}

function getEnvAdminCredentials(): { email: string; passcode: string } | null {
  const passcode = (process.env.ADMIN_PASSCODE || '').trim();
  if (!passcode) return null;
  const email = (process.env.ADMIN_EMAIL || BOOTSTRAP_OWNER_EMAIL).trim().toLowerCase();
  return { email, passcode };
}

async function getClaimedAdminAccount() {
  return getDataStore().getClaimedAdminAccount();
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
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
    gstRate: normalizeGstRate(p.gstRate, 18),
    deliveryChargeInr: normalizeDeliveryCharge(p.deliveryChargeInr, 0),
    freeDelivery: Boolean(p.freeDelivery),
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

  if (getDbEngineMode() !== 'misconfigured_production') {
    await getDataStore().seedDatabaseIfEmpty().catch((err) => {
      console.error(
        `Database bootstrap seed failed (project=${getConfiguredProjectId()}, database=${getConfiguredDatabaseId()}):`,
        err instanceof Error ? err.message : err
      );
    });
  }

  app.get('/api/health', (_req, res) => {
    const dbMode = getDbEngineMode();
    const adminCheck = validateFirebaseAdminConfig();
    const healthy =
      dbMode !== 'misconfigured_production' &&
      (dbMode !== 'firestore' || adminCheck.valid);
    res.status(healthy ? 200 : 503).json({
      ok: healthy,
      service: 'tharun-scientific-api',
      dbMode,
      projectId: getConfiguredProjectId(),
      databaseId: getConfiguredDatabaseId(),
      r2Configured: isR2Configured(),
      ...(adminCheck.valid ? {} : { firebaseConfigError: adminCheck.error }),
    });
  });

  // ==========================================
  // PUBLIC STOREFRONT & CUSTOMER ROUTES (Live Firestore / Fallback DB)
  // ==========================================
  app.get(
    '/api/store/bootstrap',
    asyncHandler(async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const store = getDataStore();
      const [products, categories, banners, reviews, settings, websiteContent, ai] =
        await Promise.all([
          store.listProducts(),
          store.listCategories(),
          store.listBanners(),
          store.listReviews(),
          store.getStoreSettingsRow(),
          store.getWebsiteContentRow(),
          store.getAiSettingsRow(),
        ]);
      res.json({
        products,
        categories,
        banners,
        reviews,
        settings,
        websiteContent,
        aiEnabled: ai.enabled,
      });
    })
  );

  app.get(
    '/api/products',
    asyncHandler(async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const products = await getDataStore().listProducts();
      res.json({ products, total: products.length });
    })
  );

  app.get(
    '/api/products/search',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
      const brand = typeof req.query.brand === 'string' ? req.query.brand.trim() : 'all';
      const availability =
        typeof req.query.availability === 'string' ? req.query.availability.trim() : 'all';
      const safety = typeof req.query.safety === 'string' ? req.query.safety.trim() : 'all';
      const maxPriceRaw = typeof req.query.maxPrice === 'string' ? req.query.maxPrice.trim() : '';
      const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'relevance';

      const allProducts = await getDataStore().listProducts();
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
    })
  );

  app.post(
    '/api/enquiries',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const { name, email, phone, subject, message } = req.body as Record<string, string>;
      if (!name?.trim() || !email?.trim() || !subject?.trim() || !message?.trim()) {
        res.status(400).json({ error: 'Name, email, subject, and message are required.' });
        return;
      }
      const now = new Date().toISOString();
      const id = `enq-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`;
      await getDataStore().insertEnquiry({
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
    })
  );

  app.post(
    '/api/customers/sync',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid || !verified.email) {
        res.status(401).json({ error: 'Valid customer authentication required.' });
        return;
      }
      const store = getDataStore();
      const { displayName, phone, institutionName, gstNumber } = req.body as Record<string, string>;
      const existing = await store.getCustomerByUid(verified.uid);
      if (existing?.isDisabled) {
        res.status(403).json({ error: 'This customer account has been disabled by the store administrator.' });
        return;
      }
      const now = new Date().toISOString();
      const resolvedDisplayName = (
        (typeof displayName === 'string' && displayName.trim()) ||
        existing?.displayName ||
        verified.displayName ||
        verified.email.split('@')[0]
      )
        .trim()
        .slice(0, 120);
      await store.upsertCustomerRow({
        uid: verified.uid,
        displayName: resolvedDisplayName,
        email: verified.email,
        phone: (phone || '').trim().slice(0, 24),
        institutionName: (institutionName || '').trim().slice(0, 160),
        gstNumber: (gstNumber || '').trim().slice(0, 32),
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      });
      res.json({ ok: true, profile: await store.getCustomerByUid(verified.uid) });
    })
  );

  app.put(
    '/api/account/profile',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid || !verified.email) {
        res.status(401).json({ error: 'Valid customer authentication required.' });
        return;
      }
      if (!verified.emailVerified) {
        res.status(403).json({ error: 'Please verify your email address before updating your profile.' });
        return;
      }
      const store = getDataStore();
      const existing = await store.getCustomerByUid(verified.uid);
      if (existing?.isDisabled) {
        res.status(403).json({ error: 'This customer account has been disabled by the store administrator.' });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const displayName = String(body.displayName || '').trim().slice(0, 120);
      if (!displayName) {
        res.status(400).json({ error: 'Full name is required.' });
        return;
      }
      const profile = await store.updateCustomerProfileFields(verified.uid, {
        displayName,
        email: verified.email,
        phone: typeof body.phone === 'string' ? body.phone.trim().slice(0, 24) : undefined,
        institutionName:
          typeof body.institutionName === 'string' ? body.institutionName.trim().slice(0, 160) : undefined,
        gstNumber: typeof body.gstNumber === 'string' ? body.gstNumber.trim().slice(0, 32) : undefined,
      });
      res.json({ ok: true, profile });
    })
  );

  app.get(
    '/api/account/addresses',
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Sign in required to view saved addresses.' });
        return;
      }
      if (!verified.emailVerified) {
        res.json({ ok: true, addresses: [] });
        return;
      }
      res.json({ ok: true, addresses: await getDataStore().listUserAddresses(verified.uid) });
    })
  );

  app.post(
    '/api/account/addresses',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Valid customer authentication required.' });
        return;
      }
      if (!verified.emailVerified) {
        res.status(403).json({ error: 'Please verify your email address before saving delivery addresses.' });
        return;
      }
      const store = getDataStore();
      const existing = await store.getCustomerByUid(verified.uid);
      if (existing?.isDisabled) {
        res.status(403).json({ error: 'This customer account has been disabled by the store administrator.' });
        return;
      }
      const body = req.body as Partial<SavedAddress>;
      const label = String(body.label || '').trim().slice(0, 40);
      const recipientName = String(body.recipientName || '').trim().slice(0, 120);
      const phone = String(body.phone || '').trim().slice(0, 24);
      const line1 = String(body.line1 || '').trim().slice(0, 200);
      const line2 = typeof body.line2 === 'string' ? body.line2.trim().slice(0, 200) : undefined;
      const city = String(body.city || '').trim().slice(0, 80);
      const state = String(body.state || '').trim().slice(0, 80);
      const pinCode = String(body.pinCode || '').trim();
      if (!label || !recipientName || phone.length < 6 || line1.length < 2 || city.length < 2 || state.length < 2) {
        res.status(400).json({ error: 'Please complete all required address fields.' });
        return;
      }
      if (!/^[0-9]{6}$/.test(pinCode)) {
        res.status(400).json({ error: 'PIN Code must be 6 digits.' });
        return;
      }
      const saved = await store.saveUserAddress(verified.uid, {
        id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `addr-${Date.now()}`,
        userId: verified.uid,
        label,
        recipientName,
        phone,
        line1,
        line2: line2 || undefined,
        city,
        state,
        pinCode,
        isDefault: Boolean(body.isDefault),
        createdAt: typeof body.createdAt === 'string' && body.createdAt.trim()
          ? body.createdAt.trim().slice(0, 40)
          : new Date().toISOString(),
      });
      res.json({ ok: true, address: saved });
    })
  );

  app.delete(
    '/api/account/addresses/:addressId',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Valid customer authentication required.' });
        return;
      }
      if (!verified.emailVerified) {
        res.status(403).json({ error: 'Please verify your email address before modifying addresses.' });
        return;
      }
      const addressId = String(req.params.addressId || '').trim();
      if (!addressId) {
        res.status(400).json({ error: 'Address ID is required.' });
        return;
      }
      await getDataStore().deleteUserAddress(verified.uid, addressId);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/account/cart',
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Sign in required to load your cart.' });
        return;
      }
      res.json({ ok: true, items: await getDataStore().listUserCart(verified.uid) });
    })
  );

  app.put(
    '/api/account/cart',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Sign in required to update your cart.' });
        return;
      }
      const body = req.body as { productId?: unknown; quantity?: unknown };
      const productId = String(body.productId || '').trim().slice(0, 128);
      const quantity = Math.floor(Number(body.quantity ?? 0));
      if (!productId || !Number.isFinite(quantity)) {
        res.status(400).json({ error: 'Valid productId and quantity are required.' });
        return;
      }
      await getDataStore().setUserCartItem(verified.uid, productId, quantity);
      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/account/cart',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Sign in required to clear your cart.' });
        return;
      }
      await getDataStore().clearUserCart(verified.uid);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/orders/mine',
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Sign in required to view your orders.' });
        return;
      }
      res.json({ orders: await getDataStore().listOrders(verified.uid) });
    })
  );

  app.post(
    '/api/orders',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid || !verified.emailVerified) {
        res.status(401).json({ error: 'Verified customer sign-in is required to place an order.' });
        return;
      }

      const store = getDataStore();
      const custRow = await store.getCustomerByUid(verified.uid);
      if (custRow?.isDisabled) {
        res.status(403).json({ error: 'Your account is currently disabled. Please contact Tharun Scientific.' });
        return;
      }

      const body = req.body as {
        customerName?: string;
        customerEmail?: string;
        customerPhone?: string;
        customerGstin?: string;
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

      const [dbProducts, settings] = await Promise.all([
        store.listProducts(),
        store.getStoreSettingsRow(),
      ]);
      const pricedEntries: Array<{ product: Product; quantity: number }> = [];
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

        const existingIdx = pricedEntries.findIndex((entry) => entry.product.id === prod.id);
        if (existingIdx >= 0) {
          const mergedQty = Math.min(999, pricedEntries[existingIdx].quantity + qty);
          if (prod.stockQuantity < mergedQty) {
            res.status(400).json({ error: `Insufficient stock for ${prod.name}.` });
            return;
          }
          pricedEntries[existingIdx].quantity = mergedQty;
        } else {
          pricedEntries.push({ product: prod, quantity: qty });
        }
      }

      if ((hasRestricted || hasHazardous) && !(body.complianceDocumentRef || '').trim()) {
        res.status(400).json({
          error: 'Compliance documentation reference is required for hazardous or restricted items.',
        });
        return;
      }

      const isStoreQrAssetAvailable = async (assetUrl: string): Promise<boolean> => {
        const clean = String(assetUrl || '').trim();
        if (!clean) return false;
        const r2Key = resolvePublicR2UrlToStorageKey(clean);
        if (r2Key) {
          return isR2Configured() ? await r2ObjectExists('public', r2Key) : true;
        }
        if (clean.startsWith('/uploads/')) {
          const disk = resolveSafeUploadPath(clean);
          return Boolean(disk && fs.existsSync(disk));
        }
        if (clean.startsWith('/assets/invoice/')) {
          const rel = clean.slice('/assets/invoice/'.length);
          if (!rel || rel.includes('/') || rel.includes('\\') || rel.includes('..')) {
            return false;
          }
          const invoiceAssetsDir = path.resolve(process.cwd(), 'public', 'assets', 'invoice');
          const candidate = path.resolve(invoiceAssetsDir, rel);
          const relative = path.relative(invoiceAssetsDir, candidate);
          if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
            return false;
          }
          return fs.existsSync(candidate);
        }
        return false;
      };

      const hasValidQrAsset = await isStoreQrAssetAvailable(settings.upiQrUrl || '');
      const hasValidUpiId = Boolean(settings.upiId?.trim() && settings.upiId.includes('@'));
      const upiConfigured = settings.upiPaymentEnabled !== false && (hasValidQrAsset || hasValidUpiId);
      let paymentMethod: Order['paymentMethod'] = 'quote_request';
      if (hasRestricted) {
        paymentMethod = 'quote_request';
      } else if (body.paymentMethod === 'upi_qr') {
        if (!upiConfigured) {
          res.status(400).json({
            error:
              'Official shop payment QR code is currently unavailable. Please select Cash on Delivery or Request a Quote, or contact our shop directly.',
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

      const pricing = calculateOrderPricing(pricedEntries);
      const orderItems: OrderItem[] = pricedEntries.map((entry, idx) => {
        const prod = entry.product;
        const calcLine = pricing.lines[idx];
        return {
          productId: prod.id,
          sku: prod.sku,
          hsnCode: prod.hsnCode || calcLine.hsnCode || '',
          name: prod.name,
          brand: prod.brand,
          packagingSize: prod.packagingSize || 'Standard',
          safetyClass: prod.safetyClass,
          requiresDocumentation: prod.requiresDocumentation,
          unitPriceInr: calcLine.unitPriceInr,
          mrpInr: calcLine.mrpInr,
          quantity: calcLine.quantity,
          discountPercent: calcLine.discountPercent,
          discountAmountInr: calcLine.discountAmountInr,
          taxableAmountInr: calcLine.taxableAmountInr,
          lineTotalInr: calcLine.lineTotalInr,
          gstRate: calcLine.gstRate,
          gstAmountInr: calcLine.gstAmountInr,
          deliveryChargeInr: calcLine.deliveryChargeInr,
          freeDelivery: calcLine.freeDelivery,
        };
      });

      const subtotalInr = pricing.subtotalInr;
      const gstInr = pricing.gstInr;
      const deliveryChargeInr = pricing.deliveryChargeInr;
      const totalInr = pricing.totalInr;

      const now = new Date().toISOString();
      const orderNumber = `TS-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
      let invoiceNumber = orderNumber;
      let suffix = 1;
      while (await store.isInvoiceNumberTaken(invoiceNumber)) {
        invoiceNumber = `${orderNumber}-${suffix}`;
        suffix += 1;
      }

      const cleanCustomerGstin = (body.customerGstin || custRow?.gstNumber || '')
        .trim()
        .toUpperCase()
        .slice(0, 25);
      const cleanState = body.shippingAddress.state.trim().slice(0, 80);
      const shippingSnapshot: Order['shippingAddress'] = {
        recipientName: body.customerName.trim().slice(0, 120),
        phone: body.customerPhone.trim().slice(0, 24),
        line1: body.shippingAddress.line1.trim().slice(0, 200),
        line2: body.shippingAddress.line2?.trim().slice(0, 200),
        city: body.shippingAddress.city.trim().slice(0, 80),
        state: cleanState,
        pinCode: body.shippingAddress.pinCode.trim(),
      };
      const stateFormatted = formatStateWithCode(cleanState, cleanCustomerGstin);

      const order: Order = {
        id: `ord-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
        orderNumber,
        invoiceNumber,
        invoiceDate: now,
        userId: verified.uid,
        customerName: body.customerName.trim().slice(0, 120),
        customerEmail: (body.customerEmail || verified.email || '').trim().slice(0, 180),
        customerPhone: body.customerPhone.trim().slice(0, 24),
        billingName: body.customerName.trim().slice(0, 120),
        billingAddress: shippingSnapshot,
        shippingAddress: shippingSnapshot,
        customerGstin: cleanCustomerGstin || undefined,
        customerState: stateFormatted || cleanState,
        placeOfSupply: stateFormatted || cleanState,
        taxMode: 'auto',
        items: orderItems,
        subtotalInr,
        gstInr,
        gstBreakdown: pricing.gstBreakdown,
        deliveryChargeInr,
        roundOffInr: pricing.roundOffInr,
        totalInr,
        receivedAmountInr: 0,
        youSavedInr: pricing.youSavedInr,
        invoiceTerms: settings.invoiceTerms || 'Thanks for doing business with us!',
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
        const placedOrder = await store.placeOrderAtomic(order, {
          uid: verified.uid,
          displayName: order.customerName,
          email: order.customerEmail,
          phone: order.customerPhone,
          createdAt: now,
          updatedAt: now,
        });
        res.json({ ok: true, order: placedOrder });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to place order.' });
      }
    })
  );

  // ==========================================
  // MANUAL UPI PAYMENT PROOF ROUTES (Customer Authenticated & Linked to Order)
  // ==========================================
  app.post(
    '/api/orders/:id/payment-proof',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid || !verified.emailVerified) {
        res.status(401).json({ error: 'Verified customer authentication is required to upload payment proof.' });
        return;
      }

      const store = getDataStore();
      const orderId = String(req.params.id);
      const order = await store.getOrderById(orderId);
      if (!order || order.userId !== verified.uid || order.isDeleted) {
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

      try {
        await new Promise<void>((resolve, reject) => {
          uploadMemory.fields([
            { name: 'screenshot', maxCount: 1 },
            { name: 'file', maxCount: 1 },
          ])(req, res, (uploadErr) => {
            if (uploadErr) reject(uploadErr);
            else resolve();
          });
        });
      } catch (uploadErr) {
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
        const check = verifyImageBufferReadable(file.buffer, origName);
        if (!check.readable) {
          res.status(400).json({
            error: check.error || 'Uploaded screenshot could not be verified as a readable image.',
          });
          return;
        }

        const saved = await storePaymentProofPersistent(order.id, origName, file.buffer);
        const previousFile = await store.getOrderPaymentProofFile(order.id);
        const nextStoredKey = saved.storageKey || saved.safeFilename;
        if (previousFile && previousFile !== nextStoredKey) {
          if (previousFile.startsWith('payment-proofs/')) {
            await deleteR2Object('private', previousFile).catch(() => {});
          } else {
            const prevPath = resolveSafePaymentProofPath(previousFile);
            if (prevPath && fs.existsSync(prevPath)) {
              try {
                fs.unlinkSync(prevPath);
              } catch {
                // ignore cleanup
              }
            }
          }
        }

        const now = new Date().toISOString();
        const proofUrl = `/api/orders/${encodeURIComponent(order.id)}/payment-proof`;
        await store.attachOrderPaymentProof(order.id, {
          paymentReferenceId: nextRef,
          paymentProofUrl: proofUrl,
          paymentProofFile: nextStoredKey,
          paymentProofUploadedAt: now,
        });

        res.json({
          ok: true,
          order: await store.getOrderById(order.id),
          verificationSummary: check.summary,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to save payment proof screenshot.',
        });
      }
    })
  );

  app.get(
    '/api/orders/:id/payment-proof',
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Customer authentication required to view payment proof.' });
        return;
      }

      const store = getDataStore();
      const order = await store.getOrderById(String(req.params.id));
      if (!order || order.userId !== verified.uid || order.isDeleted) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const proofFile = await store.getOrderPaymentProofFile(order.id);
      if (!proofFile) {
        res.status(404).json({ error: 'No payment proof uploaded for this order.' });
        return;
      }

      if (proofFile.startsWith('payment-proofs/')) {
        if (req.query.mode === 'signed_url') {
          const signedUrl = await getPrivateR2SignedUrl(proofFile);
          res.json({ ok: true, signedUrl, expiresInSeconds: getR2Config().signedUrlTtlSeconds });
          return;
        }
        const obj = await getR2ObjectBuffer('private', proofFile);
        res.setHeader('Content-Type', obj.contentType || 'image/png');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(obj.buffer);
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
    })
  );

  // Customer: Download Two-Page A4 Tax Invoice PDF (Authenticated owner only)
  app.get(
    '/api/orders/:id/invoice.pdf',
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Authentication required to download Tax Invoice PDF.' });
        return;
      }

      const store = getDataStore();
      const order = await store.getOrderById(String(req.params.id));
      if (!order || order.userId !== verified.uid || order.isDeleted) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      try {
        const [settings, websiteContent] = await Promise.all([
          store.getStoreSettingsRow(),
          store.getWebsiteContentRow(),
        ]);
        const pdfBytes = await buildTaxInvoicePdf(order, settings, websiteContent);
        const safeFileInv = (order.invoiceNumber || order.orderNumber).replace(/[^a-zA-Z0-9_-]/g, '-');
        const disposition = req.query.disposition === 'inline' ? 'inline' : 'attachment';

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${disposition}; filename="Tax-Invoice-${safeFileInv}.pdf"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(Buffer.from(pdfBytes));
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to generate Tax Invoice PDF.',
        });
      }
    })
  );

  app.post(
    '/api/orders/:id/cancel',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const verified = await verifyFirebaseCustomerToken(req.headers.authorization);
      if (!verified.ok || !verified.uid) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const store = getDataStore();
      const order = await store.getOrderById(String(req.params.id));
      if (!order || order.userId !== verified.uid || order.isDeleted) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (order.status !== 'Pending') {
        res.status(400).json({ error: 'Only Pending orders can be cancelled by the customer.' });
        return;
      }
      try {
        await store.updateOrderStatusAtomic(
          order.id,
          { status: 'Cancelled' },
          verified.email || order.customerEmail || 'customer'
        );
        res.json({ ok: true });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to cancel order.' });
      }
    })
  );

  app.post(
    '/api/reviews',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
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
      await getDataStore().insertReviewRow({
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
    })
  );

  // ==========================================
  // ADMIN AUTHENTICATION ROUTES (/api/admin/auth/*)
  // ==========================================
  app.get(
    '/api/admin/auth/status',
    authRateLimit,
    asyncHandler(async (req, res) => {
      const envCreds = getEnvAdminCredentials();
      const claimed = await getClaimedAdminAccount();
      const mode = claimed ? 'claimed' : envCreds ? 'env' : 'unclaimed';

      const token = extractSessionToken(req);
      const session = await verifyAdminSessionToken(token);

      res.json({
        mode,
        authenticated: session.valid,
        adminEmail: session.valid ? claimed?.email || session.email : undefined,
        adminUsername: session.valid ? claimed?.username || undefined : undefined,
        role: session.valid ? session.role : undefined,
      });
    })
  );

  app.post(
    '/api/admin/auth/setup',
    authRateLimit,
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      if (getEnvAdminCredentials() || (await getClaimedAdminAccount())) {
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

      const store = getDataStore();
      const now = new Date().toISOString();
      const passwordHash = hashPasswordScrypt(password);
      await store.saveAdminAccountAtomic(
        {
          id: 'admin-owner',
          username: cleanUsername,
          email: cleanEmail,
          passwordHash,
          role: 'owner_admin',
          createdAt: now,
          updatedAt: now,
        },
        false
      );

      const { rawToken } = await createAdminSession(cleanEmail, 'owner_admin');
      setAdminSessionCookie(res, rawToken);

      await store.insertAuditLog({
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
    })
  );

  app.post(
    '/api/admin/auth/login',
    authRateLimit,
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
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

      const store = getDataStore();
      const envCreds = getEnvAdminCredentials();
      const claimed = await getClaimedAdminAccount();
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
        await store.insertAuditLog({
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

      const { rawToken } = await createAdminSession(sessionEmail, role);
      setAdminSessionCookie(res, rawToken);

      await store.insertAuditLog({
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
    })
  );

  app.post(
    '/api/admin/auth/reset-with-owner',
    authRateLimit,
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const claimed = await getClaimedAdminAccount();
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

      const store = getDataStore();
      const targetEmail = (newEmail || verified.email).trim().toLowerCase();
      const targetUsername = claimed?.username || targetEmail.split('@')[0];
      const passwordHash = hashPasswordScrypt(newPassword);
      const now = new Date().toISOString();

      await store.saveAdminAccountAtomic(
        {
          id: 'admin-owner',
          username: targetUsername,
          email: targetEmail,
          passwordHash,
          role: 'owner_admin',
          createdAt: claimed?.createdAt || now,
          updatedAt: now,
        },
        true
      );

      await store.insertAuditLog({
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
    })
  );

  app.post(
    '/api/admin/auth/logout',
    verifyCsrfProtection,
    asyncHandler(async (req, res) => {
      const token = extractSessionToken(req);
      const verified = await verifyAdminSessionToken(token);
      await revokeAdminSessionToken(token);
      clearAdminSessionCookie(res);
      if (verified.valid && verified.email) {
        await getDataStore().insertAuditLog({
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
    })
  );

  // Google Drive OAuth 2.0 Callback (MUST remain before requireAdminAuth; verified via single-use signed state)
  app.get(
    '/api/admin/backups/google-drive/callback',
    asyncHandler(async (req, res) => {
      const escapeHtml = (input: string) =>
        input
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');

      const renderCallbackHtml = (params: {
        ok: boolean;
        title: string;
        message: string;
        connectedEmail?: string;
      }) => {
        const payloadJson = JSON.stringify({
          type: 'tharun-drive-oauth',
          ok: params.ok,
          connectedEmail: params.connectedEmail,
          error: params.ok ? undefined : params.message,
        }).replace(/</g, '\\u003c');

        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .card { max-width: 480px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; box-shadow: 0 10px 30px rgba(15,23,42,.08); }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: ${params.ok ? '#dcfce7; color: #166534;' : '#fee2e2; color: #991b1b;'} }
    h1 { font-size: 20px; margin: 12px 0 8px; }
    p { font-size: 14px; line-height: 1.5; color: #475569; margin: 0 0 20px; }
    .btn { display: inline-block; background: #0f172a; color: #fff; text-decoration: none; border: none; padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${params.ok ? 'Google Drive Connected' : 'Authorization Failed'}</span>
    <h1>${escapeHtml(params.title)}</h1>
    <p>${escapeHtml(params.message)}</p>
    <button class="btn" onclick="window.close()">Close Window</button>
    <a class="btn" style="background:#334155;margin-left:8px" href="/#/admin?tab=backups${params.ok ? '&drive=connected' : ''}">Return to Admin</a>
  </div>
  <script>
    (function() {
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(${payloadJson}, window.location.origin);
          ${params.ok ? 'setTimeout(function() { window.close(); }, 1200);' : ''}
        }
      } catch (e) {}
    })();
  </script>
</body>
</html>`;
      };

      const oauthErr = typeof req.query.error === 'string' ? req.query.error.trim() : '';
      if (oauthErr) {
        res.status(400).send(
          renderCallbackHtml({
            ok: false,
            title: 'Google Drive Authorization Cancelled',
            message: `Google returned an authorization error: ${oauthErr}. Only ${REQUIRED_OWNER_DRIVE_EMAIL} can authorize backups.`,
          })
        );
        return;
      }

      const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
      const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
      if (!code || !state) {
        res.status(400).send(
          renderCallbackHtml({
            ok: false,
            title: 'Missing Authorization Parameters',
            message: 'Missing OAuth code or state parameter. Please restart the connection from the Admin Panel.',
          })
        );
        return;
      }

      try {
        const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)
          ?.split(',')[0]
          ?.trim();
        const proto = forwardedProto || req.protocol;
        const host = req.get('host');
        const reqOrigin = host ? `${proto}://${host}` : undefined;
        const result = await handleGoogleDriveOAuthCallback({ code, state, reqOrigin });
        await getDataStore().insertAuditLog({
          id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          actorEmail: result.connectedEmail,
          action: 'GOOGLE_DRIVE_CONNECTED',
          targetType: 'backup_storage',
          targetId: result.rootFolderId,
          details: `Authorized Google Drive backup destination for ${result.connectedEmail}.`,
          ipAddress: getClientIp(req),
          createdAt: new Date().toISOString(),
        });

        res.status(200).send(
          renderCallbackHtml({
            ok: true,
            title: 'Google Drive Backup Destination Authorized',
            message: `Verified owner account ${result.connectedEmail}. Encrypted refresh token stored securely on the backend.`,
            connectedEmail: result.connectedEmail,
          })
        );
      } catch (err) {
        const status = err instanceof DataStoreError ? err.status : 500;
        const message =
          err instanceof Error
            ? err.message
            : 'Failed to authorize Google Drive backup destination.';
        res.status(status).send(
          renderCallbackHtml({
            ok: false,
            title: 'Google Drive Authorization Rejected',
            message,
          })
        );
      }
    })
  );

  // External Cron Backup Trigger (Render Cron Job -> POST /api/cron/backup with Bearer CRON_BACKUP_SECRET)
  app.post(
    '/api/cron/backup',
    asyncHandler(async (req, res) => {
      const expectedSecret = (process.env.CRON_BACKUP_SECRET || '').trim();
      if (!expectedSecret) {
        res.status(503).json({ error: 'CRON_BACKUP_SECRET is not configured on the server.' });
        return;
      }
      const authHeader = req.headers.authorization || '';
      const providedToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
      if (!providedToken || !constantTimeEqualString(providedToken, expectedSecret)) {
        res.status(401).json({ error: 'Unauthorized cron backup request.' });
        return;
      }

      try {
        const backupLog = await runFullBackupToGoogleDrive({
          trigger: 'scheduled',
          triggeredBy: 'cron-endpoint',
        });
        res.json({
          ok: backupLog.status === 'completed' || backupLog.status === 'partial',
          backup: backupLog,
        });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Scheduled backup execution failed.',
        });
      }
    })
  );

  // ==========================================
  // PROTECTED ADMIN MANAGEMENT APIs (/api/admin/*)
  // ==========================================
  app.use('/api/admin', adminApiRateLimit, verifyCsrfProtection, requireAdminAuth);

  app.post(
    '/api/admin/auth/account',
    asyncHandler(async (req: AdminRequest, res) => {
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

      const store = getDataStore();
      const claimed = await getClaimedAdminAccount();
      const envCreds = getEnvAdminCredentials();

      let currentValid = false;
      if (claimed) {
        currentValid = verifyPasswordScrypt(currentPassword, claimed.passwordHash);
      } else if (envCreds) {
        currentValid = constantTimeEqualString(currentPassword, envCreds.passcode);
      }

      if (!currentValid) {
        await recordAuditLog(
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

      try {
        await store.saveAdminAccountAtomic(
          {
            id: 'admin-owner',
            username: targetUsername,
            email: targetEmail,
            passwordHash: nextPasswordHash,
            role,
            createdAt: claimed?.createdAt || now,
            updatedAt: now,
          },
          true
        );

        const persisted = await getClaimedAdminAccount();
        if (
          !persisted ||
          persisted.email.toLowerCase() !== targetEmail ||
          (wantsPasswordChange && !verifyPasswordScrypt(newPassword!, persisted.passwordHash))
        ) {
          throw new Error('Failed to verify persisted administrator credentials.');
        }

        const { rawToken } = await createAdminSession(targetEmail, role);
        setAdminSessionCookie(res, rawToken);

        const changes: string[] = [];
        if (targetUsername !== (claimed?.username || '')) changes.push('username');
        if (targetEmail !== (claimed?.email || req.adminUser?.email || '')) changes.push('email');
        if (wantsPasswordChange) changes.push('password');

        await recordAuditLog(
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
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Could not persist administrator credentials.',
        });
      }
    })
  );

  app.post(
    '/api/admin/auth/change-password',
    asyncHandler(async (req: AdminRequest, res) => {
      const { currentPassword, newPassword } = req.body as {
        currentPassword?: string;
        newPassword?: string;
      };
      const store = getDataStore();
      const claimed = await getClaimedAdminAccount();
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

      try {
        await store.saveAdminAccountAtomic(
          {
            id: 'admin-owner',
            username: targetUsername,
            email: targetEmail,
            passwordHash: nextHash,
            role,
            createdAt: claimed?.createdAt || now,
            updatedAt: now,
          },
          true
        );

        const persisted = await getClaimedAdminAccount();
        if (!persisted || !verifyPasswordScrypt(newPassword, persisted.passwordHash)) {
          throw new Error('Failed to verify persisted administrator password.');
        }

        const { rawToken } = await createAdminSession(targetEmail, role);
        setAdminSessionCookie(res, rawToken);
        await recordAuditLog(req, 'ADMIN_PASSWORD_CHANGED', 'admin_account', 'admin-owner', 'Password updated.');
        res.json({ ok: true, email: targetEmail, username: targetUsername || undefined, sessionToken: rawToken });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to update password.',
        });
      }
    })
  );

  app.get(
    '/api/admin/dashboard',
    asyncHandler(async (_req: AdminRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const store = getDataStore();
      const [
        products,
        orders,
        customers,
        inventory,
        inventorySummary,
        stockMovements,
        inventoryImportBatches,
        categories,
        banners,
        settings,
        websiteContent,
        aiSettings,
        unansweredQuestions,
        enquiries,
        catalogueDocuments,
        uploadedAssets,
        auditLogs,
        offlineSales,
        r2CleanupTasks,
        orderTasks,
        purchaseOrders,
      ] = await Promise.all([
        store.listProducts(),
        store.listOrders(),
        store.listCustomers(),
        listInventoryWithProducts(),
        getInventorySummary(),
        listStockMovements(150),
        listRecentInventoryImportBatches(),
        store.listCategories(),
        store.listBanners(),
        store.getStoreSettingsRow(),
        store.getWebsiteContentRow(),
        store.getAiSettingsRow(),
        store.listUnansweredQuestions(),
        store.listEnquiries(),
        store.listCatalogueDocuments(),
        store.listUploadedAssets(),
        store.listAuditLogs(),
        store.listOfflineSales(2000),
        store.listR2CleanupTasks(),
        store.listOrderTasks(),
        store.listPurchaseOrders(),
      ]);

      const activeOrders = orders.filter((o) => !o.isDeleted);
      const revenueOrders = activeOrders.filter((o) => o.status !== 'Cancelled');
      const totalSales = revenueOrders.reduce((acc, o) => acc + o.totalInr, 0);
      const pendingOrders = activeOrders.filter((o) => o.status === 'Pending').length;
      const completedOrders = activeOrders.filter((o) => o.status === 'Delivered').length;
      const lowStockProducts = products.filter(
        (p) => p.availability === 'low_stock' || p.availability === 'out_of_stock' || p.stockQuantity <= 5
      );

      res.json({
        metrics: {
          totalProducts: products.length,
          totalCustomers: customers.length,
          totalOrders: activeOrders.length,
          pendingOrders,
          completedOrders,
          totalSales,
          lowStockCount: inventorySummary.lowStockCount + inventorySummary.outOfStockCount,
        },
        lowStockProducts,
        recentOrders: activeOrders.slice(0, 8),
        products,
        categories,
        banners,
        settings,
        websiteContent,
        aiSettings,
        unansweredQuestions,
        enquiries,
        orders,
        customers,
        catalogueDocuments,
        uploadedAssets,
        auditLogs,
        inventory,
        inventorySummary,
        stockMovements,
        inventoryImportBatches,
        offlineSales,
        r2CleanupTasks,
        orderTasks,
        purchaseOrders,
      });
    })
  );

  // Upload multiple catalogue files (PDF, XLSX, XLS, CSV) and product images (PNG, JPEG, WebP)
  app.post(
    '/api/admin/uploads/files',
    asyncHandler(async (req: AdminRequest, res) => {
      try {
        await new Promise<void>((resolve, reject) => {
          uploadMemory.array('files', 20)(req, res, (uploadErr) => {
            if (uploadErr) reject(uploadErr);
            else resolve();
          });
        });
      } catch (uploadErr) {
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

      const store = getDataStore();
      const existingProducts = await store.listProducts();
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
            const verified = verifyImageBufferReadable(file.buffer, origName);
            if (!verified.readable) {
              results.push({
                id: `err-${crypto.randomUUID().slice(0, 6)}`,
                originalName: origName,
                kind: 'image',
                mimeType: file.mimetype || 'image/png',
                sizeBytes: file.size,
                fileUrl: '',
                readable: false,
                verificationSummary: verified.summary,
                error: verified.error || 'Image verification failed.',
              });
              continue;
            }

            const saved = await storePublicImageAssetPersistent(origName, file.buffer, 'products');
            const asset: UploadedMediaAsset & {
              storageKey?: string;
              bucketType?: 'public' | 'private' | 'local';
            } = {
              id: saved.id,
              filename: origName,
              mimeType: saved.contentType || file.mimetype || `image/${saved.format}`,
              sizeBytes: saved.sizeBytes,
              fileUrl: saved.fileUrl,
              kind: 'product_image',
              verified: true,
              verificationNote: verified.summary,
              uploadedBy: req.adminUser?.email || 'admin',
              createdAt: now,
              storageKey: saved.storageKey,
              bucketType: saved.bucketType,
            };
            await store.insertUploadedAsset(asset);

            const matchedSkus: string[] = [];
            for (const prod of existingProducts) {
              if (matchAssetUrlsForRow(prod.sku, prod.name, [asset]).length > 0) {
                matchedSkus.push(prod.sku);
              }
            }

            await recordAuditLog(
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
              sizeBytes: saved.sizeBytes,
              fileUrl: saved.fileUrl,
              readable: true,
              verificationSummary: verified.summary,
              autoMatchedSkus: matchedSkus,
            });
          } else if (isPdf) {
            const check = await verifyPdfBufferReadable(file.buffer);
            if (!check.readable) {
              results.push({
                id: `err-${crypto.randomUUID().slice(0, 6)}`,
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

            const savedDoc = await storeCatalogueDocumentPersistent(
              origName,
              file.buffer,
              file.mimetype || 'application/pdf'
            );
            await store.insertCatalogueDocument({
              id: savedDoc.id,
              filename: origName,
              mimeType: file.mimetype || 'application/pdf',
              sizeBytes: file.size,
              fileUrl: savedDoc.fileUrl,
              storageKey: savedDoc.storageKey,
              bucketType: savedDoc.bucketType,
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
            await recordAuditLog(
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
            const check = verifySpreadsheetBufferReadable(file.buffer, origName);
            if (!check.readable) {
              results.push({
                id: `err-${crypto.randomUUID().slice(0, 6)}`,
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

            const savedDoc = await storeCatalogueDocumentPersistent(
              origName,
              file.buffer,
              file.mimetype || 'application/octet-stream'
            );
            await store.insertCatalogueDocument({
              id: savedDoc.id,
              filename: origName,
              mimeType: file.mimetype || ext,
              sizeBytes: file.size,
              fileUrl: savedDoc.fileUrl,
              storageKey: savedDoc.storageKey,
              bucketType: savedDoc.bucketType,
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
            await recordAuditLog(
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
    })
  );

  // Auto-match uploaded product images to existing products by filename vs SKU/Name
  app.post(
    '/api/admin/uploads/assets/match',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const assets = (await store.listUploadedAssets('product_image')).filter((a) => a.verified);
      const products = await store.listProducts();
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
        await store.batchUpsertProducts(updatedProducts);
        await recordAuditLog(
          req,
          'IMAGES_AUTO_MATCHED',
          'product',
          'batch',
          `Matched uploaded images to ${matchedCount} product(s).`
        );
      }

      res.json({ ok: true, matchedCount });
    })
  );

  app.delete(
    '/api/admin/uploads/assets/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const asset = await store.getUploadedAssetById(id);
      if (asset) {
        if (asset.storageKey && (asset.bucketType === 'public' || asset.bucketType === 'private')) {
          await deleteR2Object(asset.bucketType, asset.storageKey).catch(() => {});
        } else if (asset.fileUrl) {
          const r2Key = resolvePublicR2UrlToStorageKey(asset.fileUrl);
          if (r2Key) {
            await deleteR2Object('public', r2Key).catch(() => {});
          } else {
            const diskPath = resolveSafeUploadPath(asset.fileUrl);
            if (diskPath && fs.existsSync(diskPath)) {
              try {
                fs.unlinkSync(diskPath);
              } catch {
                // ignore unlink errors
              }
            }
          }
        }
      }
      await store.deleteUploadedAsset(id);
      await recordAuditLog(req, 'MEDIA_ASSET_DELETED', 'media', id, `Deleted uploaded asset ${id}`);
      res.json({ ok: true });
    })
  );

  // Admin-only retrieval for uploaded supplier catalogue documents (R2 private bucket or local fallback)
  app.get(
    '/api/admin/catalogue-documents/:id/file',
    asyncHandler(async (req: AdminRequest, res) => {
      const doc = await getDataStore().getCatalogueDocumentById(String(req.params.id));
      if (!doc) {
        res.status(404).json({ error: 'Catalogue document not found.' });
        return;
      }
      if (doc.bucketType === 'private' && doc.storageKey) {
        if (req.query.mode === 'signed_url') {
          const signedUrl = await getPrivateR2SignedUrl(doc.storageKey);
          res.json({ ok: true, signedUrl, expiresInSeconds: getR2Config().signedUrlTtlSeconds });
          return;
        }
        const obj = await getR2ObjectBuffer('private', doc.storageKey);
        const safeName = path.basename(doc.filename || 'catalogue.bin').replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', doc.mimeType || obj.contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(obj.buffer);
        return;
      }
      const diskPath = resolveSafeUploadPath(doc.fileUrl);
      if (!diskPath || !fs.existsSync(diskPath)) {
        res.status(404).json({ error: 'Catalogue file is unavailable in storage.' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.sendFile(diskPath);
    })
  );

  // Dedicated Website Logo multipart upload (PNG/JPEG/WebP/GIF/BMP/ICO/SVG <= 10MB) -> Cloudflare R2 / local fallback + Firestore
  app.post(
    '/api/admin/upload-logo',
    asyncHandler(async (req: AdminRequest, res) => {
      try {
        await new Promise<void>((resolve, reject) => {
          uploadMemory.fields([
            { name: 'logo', maxCount: 1 },
            { name: 'file', maxCount: 1 },
          ])(req, res, (uploadErr) => {
            if (uploadErr) reject(uploadErr);
            else resolve();
          });
        });
      } catch (uploadErr) {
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
        const check = verifyImageBufferReadable(file.buffer, origName);
        if (!check.readable) {
          res.status(400).json({ error: check.error || 'Logo file could not be verified.' });
          return;
        }

        const saved = await storePublicImageAssetPersistent(origName, file.buffer, 'brand', {
          allowSvg: true,
        });

        const store = getDataStore();
        const now = new Date().toISOString();
        const currentContent = await store.getWebsiteContentRow();
        await store.saveWebsiteContentRow({
          ...currentContent,
          logoUrl: saved.fileUrl,
          updatedAt: now,
        });

        await store.insertUploadedAsset({
          id: saved.id,
          filename: origName,
          mimeType: saved.contentType || file.mimetype || `image/${saved.format}`,
          sizeBytes: saved.sizeBytes,
          fileUrl: saved.fileUrl,
          storageKey: saved.storageKey,
          bucketType: saved.bucketType,
          kind: 'brand_logo',
          verified: true,
          verificationNote: check.summary,
          uploadedBy: req.adminUser?.email || 'admin',
          createdAt: now,
        });

        await recordAuditLog(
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
          sizeBytes: saved.sizeBytes,
          verificationSummary: check.summary,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid logo image.',
        });
      }
    })
  );

  app.delete(
    '/api/admin/upload-logo',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const current = await store.getWebsiteContentRow();
      await store.saveWebsiteContentRow({
        ...current,
        logoUrl: '',
        updatedAt: new Date().toISOString(),
      });
      await recordAuditLog(req, 'WEBSITE_LOGO_REMOVED', 'website_content', 'main', 'Cleared website logo.');
      res.json({ ok: true });
    })
  );

  // Upload product image or logo via base64 JSON (PNG/JPEG/WebP <= 10MB)
  app.post(
    '/api/admin/upload-image',
    asyncHandler(async (req: AdminRequest, res) => {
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
        const cleanFilename = filename || `asset.${ext}`;
        const check = verifyImageBufferReadable(buffer, cleanFilename);
        if (!check.readable) {
          res.status(400).json({ error: check.error || 'Image verification failed.' });
          return;
        }
        const saved = await storePublicImageAssetPersistent(cleanFilename, buffer, 'products');
        await getDataStore().insertUploadedAsset({
          id: saved.id,
          filename: (filename || saved.safeFilename).slice(0, 120),
          mimeType: saved.contentType || `image/${saved.format}`,
          sizeBytes: saved.sizeBytes,
          fileUrl: saved.fileUrl,
          storageKey: saved.storageKey,
          bucketType: saved.bucketType,
          kind: 'product_image',
          verified: true,
          verificationNote: check.summary,
          uploadedBy: req.adminUser?.email || 'admin',
          createdAt: new Date().toISOString(),
        });
        await recordAuditLog(req, 'IMAGE_UPLOADED', 'media', saved.safeFilename, `Uploaded ${saved.safeFilename}`);
        res.json({ url: saved.fileUrl });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save image.' });
      }
    })
  );

  // Products CRUD
  app.post(
    '/api/admin/products',
    asyncHandler(async (req: AdminRequest, res) => {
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
      const store = getDataStore();
      const now = new Date().toISOString();
      const id = (p.id || `ts-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '-');
      const existing = await store.getProductById(id);

      const requestedSku = (p.sku || '').trim().slice(0, 64);
      const finalSku = requestedSku || existing?.sku || (await store.generateUniqueSku(p.categoryId));
      if (await store.isSkuTaken(finalSku, existing ? id : undefined)) {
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
        (await store.generateUniqueCode128Barcode());

      if (!encodeCode128B(finalBarcode).valid) {
        res.status(400).json({
          error: 'Barcode contains unsupported characters. Use standard Code 128 ASCII letters, digits, or symbols.',
        });
        return;
      }
      if (await store.isBarcodeTaken(finalBarcode, existing ? id : undefined)) {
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

      if (
        p.gstRate !== undefined &&
        p.gstRate !== null &&
        (typeof p.gstRate !== 'number' || !Number.isFinite(p.gstRate) || p.gstRate < 0 || p.gstRate > 100)
      ) {
        res.status(400).json({ error: 'GST rate must be a finite percentage between 0% and 100%.' });
        return;
      }
      if (
        p.deliveryChargeInr !== undefined &&
        p.deliveryChargeInr !== null &&
        (typeof p.deliveryChargeInr !== 'number' ||
          !Number.isFinite(p.deliveryChargeInr) ||
          p.deliveryChargeInr < 0 ||
          p.deliveryChargeInr > 1000000)
      ) {
        res.status(400).json({ error: 'Delivery charge must be a valid non-negative amount.' });
        return;
      }

      const cleanGstRate = normalizeGstRate(p.gstRate, existing?.gstRate ?? 18);
      const cleanDeliveryCharge = normalizeDeliveryCharge(
        p.deliveryChargeInr,
        existing?.deliveryChargeInr ?? 0
      );
      const cleanFreeDelivery =
        p.freeDelivery !== undefined ? Boolean(p.freeDelivery) : Boolean(existing?.freeDelivery);

      const cleanProduct: Product = {
        ...p,
        id,
        name: p.name.trim().slice(0, 180),
        sku: finalSku,
        barcode: finalBarcode,
        hsnCode: (p.hsnCode || '').trim().slice(0, 32),
        slug: (p.slug || p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 200),
        brand: (p.brand || 'Tharun Scientifics').trim().slice(0, 100),
        priceInr: Math.round(p.priceInr * 100) / 100,
        mrpInr: boundedMrp,
        gstRate: cleanGstRate,
        deliveryChargeInr: cleanDeliveryCharge,
        freeDelivery: cleanFreeDelivery,
        stockQuantity: stock,
        availability,
        safetyClass,
        requiresDocumentation: safetyClass === 'restricted' || Boolean(p.requiresDocumentation),
        isSampleData: Boolean(p.isSampleData),
        images: Array.isArray(p.images) ? p.images.slice(0, 8) : [],
        keywords: Array.isArray(p.keywords) ? p.keywords.slice(0, 30) : [],
        needsDetailsCompletion:
          p.priceInr > 0 && finalSku.trim().length > 0
            ? undefined
            : Boolean(existing?.needsDetailsCompletion || p.needsDetailsCompletion) || undefined,
        bulkImportedAt: existing?.bulkImportedAt || p.bulkImportedAt,
        createdAt: existing?.createdAt || p.createdAt || now,
        updatedAt: now,
      };

      await store.upsertProductRow(cleanProduct);
      await syncProductInventoryOnSave(cleanProduct, req.adminUser?.email || 'admin', 'manual');
      await recordAuditLog(
        req,
        'PRODUCT_SAVED',
        'product',
        cleanProduct.id,
        `${cleanProduct.name} (${cleanProduct.sku} | ${cleanProduct.barcode}) ₹${cleanProduct.priceInr} GST:${cleanProduct.gstRate}% Delivery:${cleanProduct.freeDelivery ? 'Free' : `₹${cleanProduct.deliveryChargeInr}`} Stock:${cleanProduct.stockQuantity}`
      );
      res.json({ ok: true, product: cleanProduct });
    })
  );

  app.delete(
    '/api/admin/products/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const id = String(req.params.id || '').trim();
      const adminEmail = req.adminUser?.email || 'admin';
      const result = await deleteProductSynchronized({ productId: id, adminEmail });

      if (result.status === 'not_found') {
        res.status(404).json({ error: result.error || 'Product not found.' });
        return;
      }

      const deletedSummary =
        result.deletedObjects.map((o) => `${o.bucketType}:${o.storageKey}`).join(', ') || 'none';
      const skippedSummary =
        result.skippedSharedObjects.map((s) => `${s.bucketType}:${s.storageKey}`).join(', ') || 'none';

      if (result.status === 'pending_r2_cleanup') {
        const failedSummary = result.failedObjects
          .map((f) => `${f.bucketType}:${f.storageKey} (${f.lastError || 'error'})`)
          .join(', ');
        await recordAuditLog(
          req,
          'PRODUCT_DELETE_R2_FAILED',
          'product',
          id,
          `R2 cleanup failed for ${result.productName} (${result.productSku}). Product preserved pending retry (task ${result.task?.id}). Failed R2 keys: [${failedSummary}] | Deleted R2 keys: [${deletedSummary}] | Shared preserved: [${skippedSummary}]`
        );
        res.status(502).json({
          ok: false,
          status: 'pending_r2_cleanup',
          error: result.error,
          productId: result.productId,
          productName: result.productName,
          productSku: result.productSku,
          deletedObjects: result.deletedObjects,
          skippedSharedObjects: result.skippedSharedObjects,
          failedObjects: result.failedObjects,
          task: result.task,
        });
        return;
      }

      await recordAuditLog(
        req,
        'PRODUCT_DELETED',
        'product',
        id,
        `Deleted product ${result.productName} (${result.productSku}). R2 removed (${result.deletedObjects.length}): [${deletedSummary}] | Shared preserved (${result.skippedSharedObjects.length}): [${skippedSummary}] | Assets cleaned: ${result.deletedAssetIds.length}`
      );
      res.json({
        ok: true,
        status: 'deleted',
        productId: result.productId,
        productName: result.productName,
        productSku: result.productSku,
        deletedObjects: result.deletedObjects,
        skippedSharedObjects: result.skippedSharedObjects,
        deletedAssetIds: result.deletedAssetIds,
        task: result.task,
      });
    })
  );

  app.get(
    '/api/admin/r2-cleanup-tasks',
    asyncHandler(async (req: AdminRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
      const status =
        statusParam === 'pending_retry' || statusParam === 'resolved' ? statusParam : undefined;
      const tasks = await getDataStore().listR2CleanupTasks(status);
      res.json({ ok: true, tasks });
    })
  );

  app.post(
    '/api/admin/r2-cleanup-tasks/:taskId/retry',
    asyncHandler(async (req: AdminRequest, res) => {
      const taskId = String(req.params.taskId || '').trim();
      const adminEmail = req.adminUser?.email || 'admin';
      const result = await retryR2CleanupTask({ taskId, adminEmail });

      if (result.status === 'not_found') {
        res.status(404).json({ error: result.error || 'R2 cleanup task not found.' });
        return;
      }

      const deletedSummary =
        result.deletedObjects.map((o) => `${o.bucketType}:${o.storageKey}`).join(', ') || 'none';
      const skippedSummary =
        result.skippedSharedObjects.map((s) => `${s.bucketType}:${s.storageKey}`).join(', ') || 'none';

      if (result.status === 'pending_r2_cleanup') {
        const failedSummary = result.failedObjects
          .map((f) => `${f.bucketType}:${f.storageKey} (${f.lastError || 'error'})`)
          .join(', ');
        await recordAuditLog(
          req,
          'PRODUCT_R2_CLEANUP_RETRY_FAILED',
          'product',
          result.productId,
          `R2 cleanup retry #${result.task?.attemptCount || 1} failed for ${result.productName} (${result.productSku}). Remaining failed: [${failedSummary}]`
        );
        res.status(502).json({
          ok: false,
          status: 'pending_r2_cleanup',
          error: result.error,
          productId: result.productId,
          productName: result.productName,
          productSku: result.productSku,
          deletedObjects: result.deletedObjects,
          skippedSharedObjects: result.skippedSharedObjects,
          failedObjects: result.failedObjects,
          task: result.task,
        });
        return;
      }

      await recordAuditLog(
        req,
        'PRODUCT_R2_CLEANUP_RETRY_SUCCEEDED',
        'product',
        result.productId,
        `Resolved R2 cleanup task ${taskId} and deleted product ${result.productName} (${result.productSku}). R2 removed (${result.deletedObjects.length}): [${deletedSummary}] | Shared preserved (${result.skippedSharedObjects.length}): [${skippedSummary}]`
      );
      await recordAuditLog(
        req,
        'PRODUCT_DELETED',
        'product',
        result.productId,
        `Deleted product ${result.productName} (${result.productSku}) after R2 cleanup retry ${taskId}.`
      );

      res.json({
        ok: true,
        status: 'deleted',
        productId: result.productId,
        productName: result.productName,
        productSku: result.productSku,
        deletedObjects: result.deletedObjects,
        skippedSharedObjects: result.skippedSharedObjects,
        deletedAssetIds: result.deletedAssetIds,
        task: result.task,
      });
    })
  );

  // Extract & validate products from an already-uploaded & verified catalogue document (R2 or disk fallback)
  app.post(
    '/api/admin/import/extract',
    asyncHandler(async (req: AdminRequest, res) => {
      const { documentId, pageStart, pageEnd } = req.body as {
        documentId?: string;
        pageStart?: number;
        pageEnd?: number;
      };
      if (!documentId) {
        res.status(400).json({ error: 'documentId is required.' });
        return;
      }

      const store = getDataStore();
      const doc = await store.getCatalogueDocumentById(documentId);
      if (!doc) {
        res.status(404).json({ error: 'Uploaded catalogue document not found.' });
        return;
      }

      let buffer: Buffer | null = null;
      if (doc.bucketType === 'private' && doc.storageKey) {
        try {
          const obj = await getR2ObjectBuffer('private', doc.storageKey);
          buffer = obj.buffer;
        } catch {
          buffer = null;
        }
      }
      if (!buffer) {
        const diskPath = resolveSafeUploadPath(doc.fileUrl);
        if (diskPath && fs.existsSync(diskPath)) {
          buffer = fs.readFileSync(diskPath);
        }
      }
      if (!buffer) {
        res.status(404).json({ error: 'Stored catalogue file is unavailable in storage.' });
        return;
      }

      try {
        const ext = path.extname(doc.filename).toLowerCase();
        let rawRows = [];
        let totalPages = doc.pageCount || 0;
        let batchesProcessed = 1;

        if (ext === '.pdf' || doc.mimeType === 'application/pdf') {
          const pdfCheck = await verifyPdfBufferReadable(buffer);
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
          const sheetCheck = verifySpreadsheetBufferReadable(buffer, doc.filename);
          if (!sheetCheck.readable) {
            res.status(400).json({ error: sheetCheck.error || 'Stored spreadsheet could not be read.' });
            return;
          }
          rawRows = extractRowsFromSpreadsheet(buffer, doc.filename);
        } else {
          res.status(400).json({ error: 'Unsupported catalogue format.' });
          return;
        }

        const [existingProducts, existingCategories, productAssets] = await Promise.all([
          store.listProducts(),
          store.listCategories(),
          store.listUploadedAssets('product_image'),
        ]);
        const previewRows = buildValidatedImportPreview(
          rawRows,
          existingProducts,
          existingCategories,
          productAssets
        );
        const flaggedCount = previewRows.filter((r) => r.status === 'flagged').length;

        await store.updateCatalogueDocumentMeta(doc.id, {
          extractedCount: previewRows.length,
          flaggedCount,
          status: 'previewed',
        });

        await recordAuditLog(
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
    })
  );

  // Catalogue Import (PDF / Excel / CSV) -> Parse + Flag + Preview (Legacy base64 JSON fallback)
  app.post(
    '/api/admin/import/parse',
    asyncHandler(async (req: AdminRequest, res) => {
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
        const ext = path.extname(filename).toLowerCase();
        let rawRows = [];
        let pageCount = 0;
        let verificationSummary = '';
        if (ext === '.pdf' || mimeType === 'application/pdf') {
          const pdfCheck = await verifyPdfBufferReadable(buffer);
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
          const sheetCheck = verifySpreadsheetBufferReadable(buffer, filename);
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

        const savedDoc = await storeCatalogueDocumentPersistent(
          filename,
          buffer,
          (mimeType || ext).slice(0, 80)
        );
        const store = getDataStore();
        const [existingProducts, existingCategories, productAssets] = await Promise.all([
          store.listProducts(),
          store.listCategories(),
          store.listUploadedAssets('product_image'),
        ]);

        const previewRows = buildValidatedImportPreview(
          rawRows,
          existingProducts,
          existingCategories,
          productAssets
        );
        const flaggedCount = previewRows.filter((r) => r.status === 'flagged').length;

        await store.insertCatalogueDocument({
          id: savedDoc.id,
          filename: filename.slice(0, 160),
          mimeType: (mimeType || ext).slice(0, 80),
          sizeBytes: buffer.byteLength,
          fileUrl: savedDoc.fileUrl,
          storageKey: savedDoc.storageKey,
          bucketType: savedDoc.bucketType,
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

        await recordAuditLog(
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
    })
  );

  app.post(
    '/api/admin/import/commit',
    asyncHandler(async (req: AdminRequest, res) => {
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

      const store = getDataStore();
      const [existing, categories, assets] = await Promise.all([
        store.listProducts(),
        store.listCategories(),
        store.listUploadedAssets('product_image'),
      ]);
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
          gstRate: normalizeGstRate(r.gstRate, matched?.gstRate ?? 18),
          deliveryChargeInr: normalizeDeliveryCharge(
            r.deliveryChargeInr,
            matched?.deliveryChargeInr ?? 0
          ),
          freeDelivery:
            typeof r.freeDelivery === 'boolean' ? r.freeDelivery : Boolean(matched?.freeDelivery),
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

      await store.batchUpsertProducts(productsToUpsert);
      await store.ensureAllProductsHaveSkusAndBarcodes();
      for (const prod of productsToUpsert) {
        await syncProductInventoryOnSave(prod, req.adminUser?.email || 'admin', 'catalogue_import');
      }

      if (documentId) {
        const existingDoc = await store.getCatalogueDocumentById(documentId);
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

        await store.updateCatalogueDocumentMeta(documentId, {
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

      await recordAuditLog(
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
    })
  );

  // Categories CRUD
  app.post(
    '/api/admin/categories',
    asyncHandler(async (req: AdminRequest, res) => {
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
      await getDataStore().upsertCategoryRow(clean);
      await recordAuditLog(req, 'CATEGORY_SAVED', 'category', clean.id, `Saved category ${clean.name}`);
      res.json({ ok: true, category: clean });
    })
  );

  app.delete(
    '/api/admin/categories/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const id = String(req.params.id);
      await getDataStore().deleteCategoryRow(id);
      await recordAuditLog(req, 'CATEGORY_DELETED', 'category', id, `Deleted category ${id}`);
      res.json({ ok: true });
    })
  );

  // Orders Management
  app.post(
    '/api/admin/orders/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const existing = await store.getOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (existing.isDeleted) {
        res.status(400).json({ error: 'Restore this archived order before modifying its status.' });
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

      try {
        const updatedOrder = await store.updateOrderStatusAtomic(
          id,
          {
            status: nextStatus,
            paymentStatus,
            trackingNumber: trackingNumber?.trim().slice(0, 120),
            carrierName: carrierName?.trim().slice(0, 80),
            trackingUrl: trackingUrl?.trim().slice(0, 300),
          },
          req.adminUser?.email || 'admin'
        );

        await recordAuditLog(
          req,
          'ORDER_UPDATED',
          'order',
          existing.orderNumber,
          `Status -> ${nextStatus}${trackingNumber ? ` · Tracking: ${trackingNumber}` : ''}`
        );
        res.json({ ok: true, order: updatedOrder });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update order.' });
      }
    })
  );

  // Admin: Soft-delete / archive an order (preserves order & invoice record for recovery)
  app.delete(
    '/api/admin/orders/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const reason = String(
        (req.body as { reason?: string } | undefined)?.reason || req.query.reason || ''
      )
        .trim()
        .slice(0, 300);
      const adminEmail = req.adminUser?.email || 'admin';
      try {
        const order = await store.softDeleteOrderAtomic(id, adminEmail, reason);
        await recordAuditLog(
          req,
          'ORDER_SOFT_DELETED',
          'order',
          order.orderNumber,
          `Archived order ${order.orderNumber} (inv ${order.invoiceNumber || order.orderNumber})${reason ? ` · Reason: ${reason}` : ''}`
        );
        res.json({ ok: true, order });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to archive order.' });
      }
    })
  );

  // Admin: Restore a soft-deleted / archived order
  app.post(
    '/api/admin/orders/:id/restore',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const adminEmail = req.adminUser?.email || 'admin';
      try {
        const order = await store.restoreOrderAtomic(id, adminEmail);
        await recordAuditLog(
          req,
          'ORDER_RESTORED',
          'order',
          order.orderNumber,
          `Restored archived order ${order.orderNumber} from bin.`
        );
        res.json({ ok: true, order });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to restore order.' });
      }
    })
  );

  // Admin: View customer uploaded payment screenshot (authenticated admin only)
  app.get(
    '/api/admin/orders/:id/payment-proof',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const order = await store.getOrderById(id);
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const proofFile = await store.getOrderPaymentProofFile(id);
      if (!proofFile) {
        res.status(404).json({ error: 'No payment proof uploaded for this order.' });
        return;
      }

      if (proofFile.startsWith('payment-proofs/')) {
        if (req.query.mode === 'signed_url') {
          const signedUrl = await getPrivateR2SignedUrl(proofFile);
          res.json({ ok: true, signedUrl, expiresInSeconds: getR2Config().signedUrlTtlSeconds });
          return;
        }
        const obj = await getR2ObjectBuffer('private', proofFile);
        res.setHeader('Content-Type', obj.contentType || 'image/png');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(obj.buffer);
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
    })
  );

  // Admin: Manually confirm or reject payment verification (keeps order fulfillment status separate)
  app.post(
    '/api/admin/orders/:id/payment-status',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const existing = await store.getOrderById(id);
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

      await store.updateOrderPaymentStatusManual(id, {
        paymentStatus,
        paymentVerificationNote: cleanNote,
      });

      const auditAction =
        paymentStatus === 'paid_verified'
          ? 'ORDER_PAYMENT_CONFIRMED'
          : paymentStatus === 'payment_rejected'
          ? 'ORDER_PAYMENT_REJECTED'
          : 'ORDER_PAYMENT_STATUS_UPDATED';

      await recordAuditLog(
        req,
        auditAction,
        'order',
        existing.orderNumber,
        `PaymentStatus -> ${paymentStatus}${cleanNote ? ` (${cleanNote})` : ''} [OrderStatus unchanged: ${existing.status}]`
      );

      res.json({ ok: true, order: await store.getOrderById(id) });
    })
  );

  // Admin: Download Two-Page A4 Tax Invoice PDF
  app.get(
    '/api/admin/orders/:id/invoice.pdf',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const order = await store.getOrderById(id);
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      try {
        const [settings, websiteContent] = await Promise.all([
          store.getStoreSettingsRow(),
          store.getWebsiteContentRow(),
        ]);
        const pdfBytes = await buildTaxInvoicePdf(order, settings, websiteContent);
        const safeFileInv = (order.invoiceNumber || order.orderNumber).replace(/[^a-zA-Z0-9_-]/g, '-');
        if (isR2Configured()) {
          uploadPrivateFileToR2({
            storageKey: `invoices/online/${safeFileInv}.pdf`,
            buffer: Buffer.from(pdfBytes),
            contentType: 'application/pdf',
          }).catch(() => {});
        }
        const disposition = req.query.disposition === 'inline' ? 'inline' : 'attachment';

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${disposition}; filename="Tax-Invoice-${safeFileInv}.pdf"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(Buffer.from(pdfBytes));
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to generate Tax Invoice PDF.',
        });
      }
    })
  );

  // Admin: Get Invoice Edit Audit History
  app.get(
    '/api/admin/orders/:id/invoice-audit',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const order = await store.getOrderById(id);
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      res.json({ history: await store.listInvoiceAuditLogs(id) });
    })
  );

  // Admin: Edit Invoice Details (Unique Invoice No., PO No./Date, Billing/Shipping, GSTIN, Place of Supply, Line Items) + Audit Log
  app.put(
    '/api/admin/orders/:id/invoice',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const existing = await store.getOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const body = req.body as {
        invoiceNumber?: string;
        invoiceDate?: string;
        poNumber?: string;
        poDate?: string;
        billingName?: string;
        billingAddress?: Partial<Order['shippingAddress']>;
        shippingAddress?: Partial<Order['shippingAddress']>;
        customerGstin?: string;
        customerState?: string;
        placeOfSupply?: string;
        taxMode?: 'auto' | 'intra_state' | 'inter_state';
        receivedAmountInr?: number;
        invoiceTerms?: string;
        deliveryChargeInr?: number;
        items?: Array<{
          productId?: string;
          sku?: string;
          hsnCode?: string;
          name?: string;
          brand?: string;
          packagingSize?: string;
          unitPriceInr?: number;
          mrpInr?: number;
          quantity?: number;
          discountPercent?: number;
          gstRate?: number;
          deliveryChargeInr?: number;
          freeDelivery?: boolean;
        }>;
      };

      const nextInvoiceNumber = String(
        body.invoiceNumber !== undefined ? body.invoiceNumber : existing.invoiceNumber || existing.orderNumber
      )
        .trim()
        .slice(0, 64);
      if (!nextInvoiceNumber) {
        res.status(400).json({ error: 'Invoice Number cannot be empty.' });
        return;
      }
      if (await store.isInvoiceNumberTaken(nextInvoiceNumber, id)) {
        res.status(409).json({
          error: `Invoice Number "${nextInvoiceNumber}" is already assigned to another order. Each invoice must be unique.`,
        });
        return;
      }

      const nextInvoiceDate = String(body.invoiceDate || existing.invoiceDate || existing.createdAt)
        .trim()
        .slice(0, 40);
      const nextPoNumber =
        body.poNumber !== undefined ? String(body.poNumber).trim().slice(0, 64) : existing.poNumber || '';
      const nextPoDate =
        body.poDate !== undefined ? String(body.poDate).trim().slice(0, 40) : existing.poDate || '';

      const nextTaxMode: 'auto' | 'intra_state' | 'inter_state' =
        body.taxMode === 'intra_state' || body.taxMode === 'inter_state' || body.taxMode === 'auto'
          ? body.taxMode
          : existing.taxMode || 'auto';

      const cleanCustomerGstin =
        body.customerGstin !== undefined
          ? String(body.customerGstin).trim().toUpperCase().slice(0, 25)
          : existing.customerGstin || '';

      const prevBilling = existing.billingAddress || existing.shippingAddress;
      const nextBillingAddress: Order['shippingAddress'] = {
        recipientName: String(
          body.billingAddress?.recipientName ?? body.billingName ?? prevBilling.recipientName ?? existing.customerName
        )
          .trim()
          .slice(0, 120),
        phone: String(body.billingAddress?.phone ?? prevBilling.phone ?? existing.customerPhone)
          .trim()
          .slice(0, 24),
        line1: String(body.billingAddress?.line1 ?? prevBilling.line1 ?? '').trim().slice(0, 200),
        line2: String(body.billingAddress?.line2 ?? prevBilling.line2 ?? '').trim().slice(0, 200),
        city: String(body.billingAddress?.city ?? prevBilling.city ?? '').trim().slice(0, 80),
        state: String(body.billingAddress?.state ?? prevBilling.state ?? '').trim().slice(0, 80),
        pinCode: String(body.billingAddress?.pinCode ?? prevBilling.pinCode ?? '').trim().slice(0, 20),
      };

      const nextShippingAddress: Order['shippingAddress'] = {
        recipientName: String(body.shippingAddress?.recipientName ?? existing.shippingAddress.recipientName)
          .trim()
          .slice(0, 120),
        phone: String(body.shippingAddress?.phone ?? existing.shippingAddress.phone)
          .trim()
          .slice(0, 24),
        line1: String(body.shippingAddress?.line1 ?? existing.shippingAddress.line1).trim().slice(0, 200),
        line2: String(body.shippingAddress?.line2 ?? existing.shippingAddress.line2 ?? '').trim().slice(0, 200),
        city: String(body.shippingAddress?.city ?? existing.shippingAddress.city).trim().slice(0, 80),
        state: String(body.shippingAddress?.state ?? existing.shippingAddress.state).trim().slice(0, 80),
        pinCode: String(body.shippingAddress?.pinCode ?? existing.shippingAddress.pinCode).trim().slice(0, 20),
      };

      const nextBillingName = String(
        body.billingName !== undefined ? body.billingName : existing.billingName || nextBillingAddress.recipientName
      )
        .trim()
        .slice(0, 120);

      const nextCustomerState = String(
        body.customerState !== undefined
          ? body.customerState
          : existing.customerState || formatStateWithCode(nextBillingAddress.state, cleanCustomerGstin)
      )
        .trim()
        .slice(0, 80);

      const nextPlaceOfSupply = String(
        body.placeOfSupply !== undefined
          ? body.placeOfSupply
          : existing.placeOfSupply || formatStateWithCode(nextShippingAddress.state, cleanCustomerGstin)
      )
        .trim()
        .slice(0, 80);

      const sourceItems =
        Array.isArray(body.items) && body.items.length > 0
          ? body.items
          : existing.items;

      const pricedEntries = sourceItems.map((raw, idx) => {
        const fallback = existing.items[idx];
        const unitPrice = Number.isFinite(Number(raw.unitPriceInr))
          ? Math.max(0, Number(raw.unitPriceInr))
          : fallback?.unitPriceInr || 0;
        const mrpInr =
          raw.mrpInr !== undefined && Number.isFinite(Number(raw.mrpInr))
            ? Math.max(unitPrice, Number(raw.mrpInr))
            : fallback?.mrpInr;
        const qty = Number.isFinite(Number(raw.quantity))
          ? Math.max(1, Math.min(9999, Math.floor(Number(raw.quantity))))
          : fallback?.quantity || 1;
        const discountPercent = Number.isFinite(Number(raw.discountPercent))
          ? Math.max(0, Math.min(100, Number(raw.discountPercent)))
          : fallback?.discountPercent || 0;
        const gstRate = normalizeGstRate(raw.gstRate, fallback?.gstRate ?? 18);
        const hsnCode = String(raw.hsnCode !== undefined ? raw.hsnCode : fallback?.hsnCode || '')
          .trim()
          .slice(0, 32);

        return {
          meta: {
            productId: String(raw.productId || fallback?.productId || `custom-${idx + 1}`),
            sku: String(raw.sku || fallback?.sku || '').trim().slice(0, 64),
            hsnCode,
            name: String(raw.name || fallback?.name || 'Item').trim().slice(0, 180),
            brand: String(raw.brand || fallback?.brand || '-').trim().slice(0, 100),
            packagingSize: String(raw.packagingSize || fallback?.packagingSize || '1 PK').trim().slice(0, 60),
            safetyClass: fallback?.safetyClass || ('standard' as const),
            requiresDocumentation: Boolean(fallback?.requiresDocumentation),
          },
          pricingInput: {
            product: {
              id: String(raw.productId || fallback?.productId || `custom-${idx + 1}`),
              hsnCode,
              priceInr: unitPrice,
              mrpInr,
              gstRate,
              discountPercent,
              deliveryChargeInr:
                raw.deliveryChargeInr !== undefined
                  ? normalizeDeliveryCharge(raw.deliveryChargeInr, 0)
                  : fallback?.deliveryChargeInr ?? 0,
              freeDelivery:
                raw.freeDelivery !== undefined ? Boolean(raw.freeDelivery) : Boolean(fallback?.freeDelivery),
            },
            quantity: qty,
          },
        };
      });

      const calculated = calculateOrderPricing(pricedEntries.map((p) => p.pricingInput));
      const overrideDelivery =
        body.deliveryChargeInr !== undefined && Number.isFinite(Number(body.deliveryChargeInr))
          ? normalizeDeliveryCharge(body.deliveryChargeInr, calculated.deliveryChargeInr)
          : Array.isArray(body.items) && body.items.length > 0
          ? calculated.deliveryChargeInr
          : existing.deliveryChargeInr;

      const rawTotal = roundCurrency(calculated.subtotalInr + calculated.gstInr + overrideDelivery);
      const finalTotalInr = Math.round(rawTotal);
      const roundOffInr = roundCurrency(finalTotalInr - rawTotal);

      const updatedItems: OrderItem[] = pricedEntries.map((entry, idx) => {
        const calcLine = calculated.lines[idx];
        return {
          ...entry.meta,
          unitPriceInr: calcLine.unitPriceInr,
          mrpInr: calcLine.mrpInr,
          quantity: calcLine.quantity,
          discountPercent: calcLine.discountPercent,
          discountAmountInr: calcLine.discountAmountInr,
          taxableAmountInr: calcLine.taxableAmountInr,
          lineTotalInr: calcLine.lineTotalInr,
          gstRate: calcLine.gstRate,
          gstAmountInr: calcLine.gstAmountInr,
          deliveryChargeInr: calcLine.deliveryChargeInr,
          freeDelivery: calcLine.freeDelivery,
        };
      });

      const nextReceivedAmountInr =
        body.receivedAmountInr !== undefined && Number.isFinite(Number(body.receivedAmountInr))
          ? roundCurrency(Math.max(0, Number(body.receivedAmountInr)))
          : existing.receivedAmountInr;

      const nextTerms =
        body.invoiceTerms !== undefined
          ? String(body.invoiceTerms).trim().slice(0, 600)
          : existing.invoiceTerms;

      const previousSnapshot = {
        invoiceNumber: existing.invoiceNumber || existing.orderNumber,
        invoiceDate: existing.invoiceDate || existing.createdAt,
        poNumber: existing.poNumber || '',
        poDate: existing.poDate || '',
        billingName: existing.billingName || existing.customerName,
        customerGstin: existing.customerGstin || '',
        placeOfSupply: existing.placeOfSupply || '',
        taxMode: existing.taxMode || 'auto',
        subtotalInr: existing.subtotalInr,
        gstInr: existing.gstInr,
        deliveryChargeInr: existing.deliveryChargeInr,
        totalInr: existing.totalInr,
        receivedAmountInr: existing.receivedAmountInr ?? 0,
      };

      const newSnapshot = {
        invoiceNumber: nextInvoiceNumber,
        invoiceDate: nextInvoiceDate,
        poNumber: nextPoNumber,
        poDate: nextPoDate,
        billingName: nextBillingName,
        customerGstin: cleanCustomerGstin,
        placeOfSupply: nextPlaceOfSupply,
        taxMode: nextTaxMode,
        subtotalInr: calculated.subtotalInr,
        gstInr: calculated.gstInr,
        deliveryChargeInr: overrideDelivery,
        totalInr: finalTotalInr,
        receivedAmountInr: nextReceivedAmountInr ?? 0,
      };

      const changedKeys = (Object.keys(newSnapshot) as Array<keyof typeof newSnapshot>).filter(
        (k) => String(previousSnapshot[k] ?? '') !== String(newSnapshot[k] ?? '')
      );
      const summaryText =
        changedKeys.length > 0
          ? `Updated ${changedKeys.join(', ')}`
          : 'Updated invoice details / line items';

      const now = new Date().toISOString();
      try {
        const updated = await store.updateOrderInvoiceAtomic(
          id,
          {
            invoiceNumber: nextInvoiceNumber,
            invoiceDate: nextInvoiceDate,
            poNumber: nextPoNumber,
            poDate: nextPoDate,
            billingName: nextBillingName,
            billingAddress: nextBillingAddress,
            shippingAddress: nextShippingAddress,
            customerGstin: cleanCustomerGstin,
            customerState: nextCustomerState,
            placeOfSupply: nextPlaceOfSupply,
            taxMode: nextTaxMode,
            items: updatedItems,
            subtotalInr: calculated.subtotalInr,
            gstInr: calculated.gstInr,
            gstBreakdown: calculated.gstBreakdown,
            deliveryChargeInr: overrideDelivery,
            roundOffInr,
            totalInr: finalTotalInr,
            receivedAmountInr: nextReceivedAmountInr,
            youSavedInr: calculated.youSavedInr,
            invoiceTerms: nextTerms,
          },
          {
            id: `invaud-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
            orderId: id,
            invoiceNumber: nextInvoiceNumber,
            editedBy: req.adminUser?.email || 'admin',
            summary: summaryText,
            previousData: previousSnapshot,
            newData: newSnapshot,
            createdAt: now,
          }
        );

        await recordAuditLog(
          req,
          'INVOICE_EDITED',
          'order',
          nextInvoiceNumber,
          `Edited invoice #${nextInvoiceNumber} (${existing.orderNumber}): ${summaryText}`
        );

        res.json({ ok: true, order: updated });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Failed to update invoice.';
        if (msg.toLowerCase().includes('unique')) {
          res.status(409).json({
            error: `Invoice Number "${nextInvoiceNumber}" is already assigned to another order.`,
          });
          return;
        }
        res.status(500).json({ error: msg });
      }
    })
  );

  app.get(
    '/api/admin/orders/export',
    asyncHandler(async (req: AdminRequest, res) => {
      const includeArchived = String(req.query.includeArchived || '').toLowerCase() === 'true';
      const allOrders = await getDataStore().listOrders();
      const orders = includeArchived ? allOrders : allOrders.filter((o) => !o.isDeleted);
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
      await recordAuditLog(req, 'ORDERS_EXPORTED', 'order', 'all', `Exported ${orders.length} orders CSV.`);
      res.setHeader('Content-Type', 'text/csv;charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="tharun-scientific-orders.csv"');
      res.send([headers.join(','), ...rows].join('\n'));
    })
  );

  // Customers & Enquiries Management
  app.patch(
    '/api/admin/customers/:uid',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const uid = String(req.params.uid);
      const { isDisabled } = req.body as { isDisabled?: boolean };
      await store.setCustomerDisabled(uid, Boolean(isDisabled));
      await recordAuditLog(
        req,
        isDisabled ? 'CUSTOMER_DISABLED' : 'CUSTOMER_ENABLED',
        'customer',
        uid,
        `Set disabled=${Boolean(isDisabled)}`
      );
      res.json({ ok: true });
    })
  );

  app.patch(
    '/api/admin/enquiries/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const { status, adminNotes } = req.body as {
        status?: 'new' | 'in_progress' | 'resolved';
        adminNotes?: string;
      };
      const nextStatus =
        status && ['new', 'in_progress', 'resolved'].includes(status) ? status : 'in_progress';
      await store.updateEnquiryRow(id, nextStatus, (adminNotes || '').slice(0, 1000));
      await recordAuditLog(req, 'ENQUIRY_UPDATED', 'enquiry', id, `Status -> ${nextStatus}`);
      res.json({ ok: true });
    })
  );

  // Banners, Store Settings, Website Content, AI Management
  app.post(
    '/api/admin/banners',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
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
      await store.upsertBannerRow(clean);
      await recordAuditLog(req, 'BANNER_SAVED', 'banner', clean.id, `Saved banner ${clean.title}`);
      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/admin/banners/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      await store.deleteBannerRow(id);
      await recordAuditLog(req, 'BANNER_DELETED', 'banner', id, `Deleted banner ${id}`);
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/admin/settings/upi-qr',
    asyncHandler(async (req: AdminRequest, res) => {
      try {
        await new Promise<void>((resolve, reject) => {
          uploadMemory.fields([
            { name: 'qr', maxCount: 1 },
            { name: 'file', maxCount: 1 },
          ])(req, res, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      } catch (uploadErr) {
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
        const store = getDataStore();
        const origName = path.basename(file.originalname || 'official-upi-qr.png').slice(0, 120);
        const check = verifyImageBufferReadable(file.buffer, origName);
        if (!check.readable) {
          res.status(400).json({ error: check.error || 'UPI QR file could not be verified.' });
          return;
        }
        const saved = await storePublicImageAssetPersistent(origName, file.buffer, 'brand', {
          allowSvg: false,
        });

        const now = new Date().toISOString();
        const currentSettings = await store.getStoreSettingsRow();
        await store.saveStoreSettingsRow({
          ...currentSettings,
          upiQrUrl: saved.fileUrl,
          updatedAt: now,
        });

        await store.insertUploadedAsset({
          id: saved.id,
          filename: origName,
          mimeType: file.mimetype || `image/${saved.format}`,
          sizeBytes: check.sizeBytes,
          fileUrl: saved.fileUrl,
          storageKey: saved.storageKey,
          bucketType: saved.bucketType,
          kind: 'upi_qr',
          verified: true,
          verificationNote: check.summary,
          uploadedBy: req.adminUser?.email || 'admin',
          createdAt: now,
        });

        await recordAuditLog(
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
    })
  );

  app.delete(
    '/api/admin/settings/upi-qr',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const current = await store.getStoreSettingsRow();
      await store.saveStoreSettingsRow({
        ...current,
        upiQrUrl: '',
        updatedAt: new Date().toISOString(),
      });
      await recordAuditLog(req, 'UPI_QR_REMOVED', 'settings', 'store', 'Cleared official shop UPI QR code.');
      res.json({ ok: true });
    })
  );

  // Upload or remove Invoice Assets (Payment QR, Company Stamp, Authorized Signature)
  const registerInvoiceAssetRoutes = (
    slug: 'invoice-qr' | 'invoice-stamp' | 'invoice-signature',
    fieldKey: 'invoiceQrUrl' | 'invoiceStampUrl' | 'invoiceSignatureUrl',
    assetKind: UploadedMediaAsset['kind'],
    label: string
  ) => {
    app.post(
      `/api/admin/settings/${slug}`,
      asyncHandler(async (req: AdminRequest, res) => {
        try {
          await new Promise<void>((resolve, reject) => {
            uploadMemory.fields([{ name: 'file', maxCount: 1 }])(req, res, (err) => {
              if (err) reject(err);
              else resolve();
            });
          });
        } catch (uploadErr) {
          res.status(400).json({
            error: uploadErr instanceof Error ? uploadErr.message : `${label} upload failed.`,
          });
          return;
        }

        const fileMap = (req.files as Record<string, Express.Multer.File[]> | undefined) || {};
        const file = fileMap.file?.[0] || req.file;
        if (!file || file.size === 0 || file.size > MAX_LOGO_BYTES) {
          res.status(400).json({ error: `Upload a valid PNG or JPEG ${label} image (max 10 MB).` });
          return;
        }

        try {
          const store = getDataStore();
          const origName = path.basename(file.originalname || `${slug}.png`).slice(0, 120);
          const check = verifyImageBufferReadable(file.buffer, origName);
          if (!check.readable) {
            res.status(400).json({ error: check.error || `${label} file could not be verified.` });
            return;
          }
          const saved = await storePublicImageAssetPersistent(origName, file.buffer, 'brand', {
            allowSvg: false,
          });
          const now = new Date().toISOString();
          const currentSettings = await store.getStoreSettingsRow();
          await store.saveStoreSettingsRow({
            ...currentSettings,
            [fieldKey]: saved.fileUrl,
            updatedAt: now,
          });
          await store.insertUploadedAsset({
            id: saved.id,
            filename: origName,
            mimeType: file.mimetype || `image/${saved.format}`,
            sizeBytes: check.sizeBytes,
            fileUrl: saved.fileUrl,
            storageKey: saved.storageKey,
            bucketType: saved.bucketType,
            kind: assetKind,
            verified: true,
            verificationNote: check.summary,
            uploadedBy: req.adminUser?.email || 'admin',
            createdAt: now,
          });
          await recordAuditLog(
            req,
            `${slug.toUpperCase().replace(/-/g, '_')}_UPDATED`,
            'settings',
            'store',
            `Uploaded ${label} ${origName} -> ${saved.fileUrl}`
          );
          res.json({
            ok: true,
            fileUrl: saved.fileUrl,
            filename: origName,
            sizeBytes: check.sizeBytes,
            verificationSummary: check.summary,
          });
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : `Invalid ${label} image.` });
        }
      })
    );

    app.delete(
      `/api/admin/settings/${slug}`,
      asyncHandler(async (req: AdminRequest, res) => {
        const store = getDataStore();
        const current = await store.getStoreSettingsRow();
        await store.saveStoreSettingsRow({
          ...current,
          [fieldKey]: '',
          updatedAt: new Date().toISOString(),
        });
        await recordAuditLog(
          req,
          `${slug.toUpperCase().replace(/-/g, '_')}_REMOVED`,
          'settings',
          'store',
          `Cleared ${label}.`
        );
        res.json({ ok: true });
      })
    );
  };

  registerInvoiceAssetRoutes('invoice-qr', 'invoiceQrUrl', 'upi_qr', 'Invoice Payment QR');
  registerInvoiceAssetRoutes('invoice-stamp', 'invoiceStampUrl', 'invoice_stamp', 'Company Stamp');
  registerInvoiceAssetRoutes(
    'invoice-signature',
    'invoiceSignatureUrl',
    'invoice_signature',
    'Authorized Signature'
  );

  app.put(
    '/api/admin/settings',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const s = req.body as StoreSettings;
      if (!s?.businessName?.trim() || !s?.address?.trim() || !s?.phone?.trim() || !s?.email?.trim()) {
        res.status(400).json({ error: 'Business name, address, phone, and email are required.' });
        return;
      }
      const existing = await store.getStoreSettingsRow();
      const sanitizeAssetUrl = (incoming: unknown, fallback: string) => {
        if (typeof incoming !== 'string') return fallback;
        const trimmed = incoming.trim().slice(0, 500);
        if (
          trimmed === '' ||
          trimmed.startsWith('/uploads/brand/') ||
          trimmed.startsWith('/assets/invoice/') ||
          isTrustedPublicR2Url(trimmed)
        ) {
          return trimmed;
        }
        return fallback;
      };

      const cleanQrUrl = sanitizeAssetUrl(s.upiQrUrl, existing.upiQrUrl || '');
      const cleanInvoiceQrUrl = sanitizeAssetUrl(s.invoiceQrUrl, existing.invoiceQrUrl || '');
      const cleanInvoiceStampUrl = sanitizeAssetUrl(s.invoiceStampUrl, existing.invoiceStampUrl || '');
      const cleanInvoiceSignatureUrl = sanitizeAssetUrl(
        s.invoiceSignatureUrl,
        existing.invoiceSignatureUrl || ''
      );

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
        gstPercent: Number.isFinite(rawGst)
          ? Math.max(0, Math.min(28, Math.round(rawGst * 100) / 100))
          : existing.gstPercent,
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
        bankName: (s.bankName ?? existing.bankName ?? '').trim().slice(0, 140),
        bankAccountNumber: (s.bankAccountNumber ?? existing.bankAccountNumber ?? '').trim().slice(0, 60),
        bankIfsc: (s.bankIfsc ?? existing.bankIfsc ?? '').trim().toUpperCase().slice(0, 30),
        invoiceTerms: (s.invoiceTerms ?? existing.invoiceTerms ?? 'Thanks for doing business with us!')
          .trim()
          .slice(0, 600),
        invoiceQrUrl: cleanInvoiceQrUrl,
        invoiceStampUrl: cleanInvoiceStampUrl,
        invoiceSignatureUrl: cleanInvoiceSignatureUrl,
        isPlaceholderContact: false,
        updatedAt: new Date().toISOString(),
      };
      await store.saveStoreSettingsRow(clean);
      await recordAuditLog(
        req,
        'STORE_SETTINGS_UPDATED',
        'settings',
        'store',
        'Updated Kadapa store details, bank/invoice settings, UPI QR & tax/delivery rules.'
      );
      res.json({ ok: true, settings: await store.getStoreSettingsRow() });
    })
  );

  app.put(
    '/api/admin/website',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const w = req.body as WebsiteContent & { clearLogo?: boolean };
      const existing = await store.getWebsiteContentRow();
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
      await store.saveWebsiteContentRow(clean);
      await recordAuditLog(
        req,
        'WEBSITE_CONTENT_UPDATED',
        'website_content',
        'main',
        'Updated logo, theme, About Us, FAQs, or Policies.'
      );
      res.json({ ok: true, websiteContent: clean });
    })
  );

  app.put(
    '/api/admin/ai',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const a = req.body as AiSettings;
      const clean: AiSettings = {
        enabled: Boolean(a.enabled),
        customInstructions: (a.customInstructions || '').trim().slice(0, 2000),
        strictVerifiedOnly: Boolean(a.strictVerifiedOnly),
        updatedAt: new Date().toISOString(),
      };
      await store.saveAiSettingsRow(clean);
      await recordAuditLog(
        req,
        'AI_SETTINGS_UPDATED',
        'ai_settings',
        'main',
        `Enabled=${clean.enabled}, StrictVerifiedOnly=${clean.strictVerifiedOnly}`
      );
      res.json({ ok: true, aiSettings: clean });
    })
  );

  app.patch(
    '/api/admin/ai/questions/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id);
      const { status } = req.body as { status?: 'open' | 'resolved' };
      await store.resolveUnansweredQuestion(id, status === 'resolved' ? 'resolved' : 'open');
      await recordAuditLog(req, 'AI_QUESTION_UPDATED', 'ai_question', id, `Status -> ${status}`);
      res.json({ ok: true });
    })
  );

  // ==========================================
  // ADMIN PHYSICAL INVENTORY LEDGER & STOCK IMPORT APIs
  // ==========================================
  app.get(
    '/api/admin/inventory',
    asyncHandler(async (req: AdminRequest, res) => {
      const productId =
        typeof req.query.productId === 'string' ? req.query.productId.trim() : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 200;
      const [inventory, summary, movements, importBatches] = await Promise.all([
        listInventoryWithProducts(),
        getInventorySummary(),
        listStockMovements(Number.isFinite(limit) ? limit : 200, productId),
        listRecentInventoryImportBatches(),
      ]);
      res.json({
        inventory,
        summary,
        movements,
        importBatches,
      });
    })
  );

  app.post(
    '/api/admin/inventory/adjust',
    asyncHandler(async (req: AdminRequest, res) => {
      const {
        productId,
        sku,
        barcode,
        identifier: bodyIdentifier,
        operation,
        quantity,
        minThreshold,
        reason,
      } = req.body as {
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
        res.status(400).json({
          error: 'Valid operation (stock_in, stock_out, set_quantity, set_threshold) is required.',
        });
        return;
      }

      try {
        const result = await applyInventoryMutation({
          productIdOrSku: identifier,
          operation,
          quantity: Number(quantity),
          minThreshold: minThreshold !== undefined ? Number(minThreshold) : undefined,
          reason: reason || `Manual ${operation.replace('_', ' ')} update`,
          source: 'manual',
          performedBy: req.adminUser?.email || 'admin',
        });

        await recordAuditLog(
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
          summary: await getInventorySummary(),
        });
      } catch (err) {
        if (err instanceof InventoryError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Inventory update failed.' });
      }
    })
  );

  // Barcode Management System: Lookup, Generate, and Printable Code 128 Sticker PDF
  app.get(
    '/api/admin/barcodes/lookup/:code',
    asyncHandler(async (req: AdminRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const store = getDataStore();
      const code = decodeURIComponent(String(req.params.code || '')).trim();
      if (!code) {
        res.status(400).json({ error: 'Barcode or SKU code is required.' });
        return;
      }
      const [product, item] = await Promise.all([
        store.findProductByIdentifier(code),
        getInventoryByProductOrSku(code),
      ]);
      if (!product || !item) {
        res.status(404).json({ error: `No product found matching barcode or SKU "${code}".` });
        return;
      }
      res.json({ ok: true, product, item });
    })
  );

  app.post(
    '/api/admin/barcodes/generate',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const { productIds, forceRegenerate } = (req.body || {}) as {
        productIds?: string[];
        forceRegenerate?: boolean;
      };

      try {
        const stats = await store.ensureAllProductsHaveSkusAndBarcodes();
        let regeneratedCount = 0;

        if (forceRegenerate && Array.isArray(productIds) && productIds.length > 0) {
          regeneratedCount = await store.regenerateProductBarcodes(
            productIds.slice(0, 200).map((id) => String(id))
          );
        }

        const totalGenerated = stats.generatedBarcodes + regeneratedCount;
        await recordAuditLog(
          req,
          'BARCODES_GENERATED',
          'product',
          'bulk',
          `Generated ${totalGenerated} Code 128 barcode(s) and ${stats.generatedSkus} SKU(s)`
        );

        const [products, inventory] = await Promise.all([
          store.listProducts(),
          listInventoryWithProducts(),
        ]);

        res.json({
          ok: true,
          generatedBarcodes: totalGenerated,
          generatedSkus: stats.generatedSkus,
          products,
          inventory,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to generate barcodes.',
        });
      }
    })
  );

  app.post(
    '/api/admin/barcodes/print',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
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
        await store.ensureAllProductsHaveSkusAndBarcodes();
        const printable: PrintableBarcodeItem[] = [];

        for (const entry of requestedItems.slice(0, 200)) {
          const prod = await store.getProductById(String(entry.productId || ''));
          if (!prod) continue;
          let barcode = normalizeBarcodeString(prod.barcode || '');
          if (!barcode) {
            barcode = await store.generateUniqueCode128Barcode();
            await store.upsertProductRow({
              ...prod,
              barcode,
              updatedAt: new Date().toISOString(),
            });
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

        await recordAuditLog(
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
    })
  );

  // Quick Offline Sale / Counter Returns & Mistake Corrections (Uses shared inventory ledger)
  app.get(
    '/api/admin/offline-sales',
    asyncHandler(async (_req: AdminRequest, res) => {
      const store = getDataStore();
      const [offlineSales, summary] = await Promise.all([
        store.listOfflineSales(2000),
        getInventorySummary(),
      ]);
      res.json({
        offlineSales,
        summary,
      });
    })
  );

  app.post(
    '/api/admin/offline-sales',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const body = req.body as {
        productId?: string;
        sku?: string;
        barcode?: string;
        identifier?: string;
        quantity?: number;
        items?: Array<{
          productId?: string;
          sku?: string;
          barcode?: string;
          identifier?: string;
          quantity?: number;
        }>;
        transactionType?: OfflineSaleTransactionType;
        correctionDirection?: 'add' | 'deduct';
        paymentMode?: OfflinePaymentMode;
        reason?: string;
        customerNote?: string;
        relatedSaleId?: string;
        discountPercent?: number;
        applyGst?: boolean;
        generateInvoice?: boolean;
        customerName?: string;
        customerPhone?: string;
        customerEmail?: string;
        customerGstin?: string;
        customerAddress?: string;
        customerState?: string;
      };

      const normalizedItems = Array.isArray(body.items)
        ? body.items
            .map((entry) => ({
              productIdOrSkuOrBarcode: (
                entry?.identifier ||
                entry?.productId ||
                entry?.sku ||
                entry?.barcode ||
                ''
              ).trim(),
              quantity: Number(entry?.quantity),
            }))
            .filter((entry) => entry.productIdOrSkuOrBarcode || Number.isFinite(entry.quantity))
        : [];

      const identifier = (
        body.identifier ||
        body.productId ||
        body.sku ||
        body.barcode ||
        ''
      ).trim();

      if (normalizedItems.length === 0 && !identifier) {
        res.status(400).json({ error: 'Select at least one product by name, SKU, or barcode.' });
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

      const claimed = await getClaimedAdminAccount();
      const adminEmail = req.adminUser?.email || 'admin';
      const adminUsername = claimed?.username || '';

      try {
        const result = await recordOfflineSaleOrAdjustmentTransaction({
          productIdOrSkuOrBarcode: identifier || undefined,
          quantity: body.quantity !== undefined ? Number(body.quantity) : undefined,
          items: normalizedItems.length > 0 ? normalizedItems : undefined,
          transactionType: txType,
          correctionDirection: body.correctionDirection === 'deduct' ? 'deduct' : 'add',
          paymentMode,
          reason: body.reason || '',
          customerNote: body.customerNote || '',
          relatedSaleId: body.relatedSaleId || '',
          adminEmail,
          adminUsername,
          discountPercent:
            body.discountPercent !== undefined ? Number(body.discountPercent) : undefined,
          applyGst: Boolean(body.applyGst),
          generateInvoice: body.generateInvoice !== false,
          customerName: body.customerName || '',
          customerPhone: body.customerPhone || '',
          customerEmail: body.customerEmail || '',
          customerGstin: body.customerGstin || '',
          customerAddress: body.customerAddress || '',
          customerState: body.customerState || '',
        });

        const actionLabel =
          txType === 'sale'
            ? 'OFFLINE_SALE_RECORDED'
            : txType === 'return'
            ? 'OFFLINE_RETURN_RECORDED'
            : 'OFFLINE_STOCK_CORRECTION';

        await recordAuditLog(
          req,
          actionLabel,
          'offline_sale',
          result.saleRecord.invoiceNumber || result.saleRecord.receiptNumber,
          `${result.saleRecord.productName} (${result.saleRecord.sku}) qty:${result.saleRecord.quantity} stock:${result.saleRecord.previousAvailable}->${result.saleRecord.newAvailable} (${result.saleRecord.reason})`
        );

        const [summary, offlineSales] = await Promise.all([
          getInventorySummary(),
          store.listOfflineSales(2000),
        ]);

        res.json({
          ok: true,
          saleRecord: result.saleRecord,
          item: result.item,
          items: result.items || [result.item],
          movement: result.movement,
          movements: result.movements || [result.movement],
          summary,
          offlineSales,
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
    })
  );

  // Admin: Generate/retrieve offline sale invoice (idempotent)
  app.post(
    '/api/admin/offline-sales/:id/invoice',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const saleId = String(req.params.id);
      const adminEmail = req.adminUser?.email || 'admin';
      try {
        const { sale, created } = await store.ensureOfflineSaleInvoiceAtomic(saleId, adminEmail);
        if (created) {
          await recordAuditLog(
            req,
            'OFFLINE_INVOICE_GENERATED',
            'offline_sale',
            sale.invoiceNumber || sale.receiptNumber,
            `Generated offline invoice ${sale.invoiceNumber} for ${sale.productName} (qty=${sale.quantity})`
          );
        }
        res.json({ ok: true, sale, created });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to generate offline invoice.',
        });
      }
    })
  );

  // Admin: Download / stream A4 PDF for offline counter sale
  app.get(
    '/api/admin/offline-sales/:id/invoice.pdf',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const saleId = String(req.params.id);
      const adminEmail = req.adminUser?.email || 'admin';
      try {
        const { sale, created } = await store.ensureOfflineSaleInvoiceAtomic(saleId, adminEmail);
        if (created) {
          await recordAuditLog(
            req,
            'OFFLINE_INVOICE_GENERATED',
            'offline_sale',
            sale.invoiceNumber || sale.receiptNumber,
            `Generated offline invoice ${sale.invoiceNumber} on PDF download`
          );
        }
        const [settings, websiteContent] = await Promise.all([
          store.getStoreSettingsRow(),
          store.getWebsiteContentRow(),
        ]);
        const orderSnapshot = buildOfflineSaleOrderSnapshot(sale, settings);
        const pdfBytes = await buildTaxInvoicePdf(orderSnapshot, settings, websiteContent);
        const safeFileInv = (sale.invoiceNumber || sale.receiptNumber).replace(/[^a-zA-Z0-9_-]/g, '-');
        if (isR2Configured() && !sale.invoicePdfStorageKey) {
          const storageKey = `invoices/offline/${safeFileInv}.pdf`;
          uploadPrivateFileToR2({
            storageKey,
            buffer: Buffer.from(pdfBytes),
            contentType: 'application/pdf',
          })
            .then(() => store.setOfflineSaleInvoicePdfKey(sale.id, storageKey))
            .catch(() => {});
        }
        const disposition = req.query.disposition === 'inline' ? 'inline' : 'attachment';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `${disposition}; filename="Invoice-${safeFileInv}.pdf"`
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(Buffer.from(pdfBytes));
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to generate offline invoice PDF.',
        });
      }
    })
  );

  // Admin: Reports & Business Analytics (computed from existing orders, offline_sales, products, inventory, categories)
  const parseReportQuery = (req: AdminRequest): {
    preset: ReportDatePreset;
    startDate?: string;
    endDate?: string;
  } => {
    const rawPreset = String(req.query.preset || 'today').trim();
    const validPresets: ReportDatePreset[] = [
      'today',
      'yesterday',
      'last_7_days',
      'last_30_days',
      'this_month',
      'custom',
    ];
    const preset: ReportDatePreset = (validPresets as string[]).includes(rawPreset)
      ? (rawPreset as ReportDatePreset)
      : 'today';
    const startDate = req.query.startDate ? String(req.query.startDate).trim() : undefined;
    const endDate = req.query.endDate ? String(req.query.endDate).trim() : undefined;
    return { preset, startDate, endDate };
  };

  app.get(
    '/api/admin/reports/analytics',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const { preset, startDate, endDate } = parseReportQuery(req);
      const [orders, offlineSales, products, inventory, categories] = await Promise.all([
        store.listOrders(),
        store.listOfflineSales(5000),
        store.listProducts(),
        listInventoryWithProducts(),
        store.listCategories(),
      ]);
      const report = computeBusinessAnalyticsReport({
        orders,
        offlineSales,
        products,
        inventory,
        categories,
        preset,
        customStart: startDate,
        customEnd: endDate,
      });
      res.json(report);
    })
  );

  app.get(
    '/api/admin/reports/export.pdf',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const { preset, startDate, endDate } = parseReportQuery(req);
      const [orders, offlineSales, products, inventory, categories, settings] = await Promise.all([
        store.listOrders(),
        store.listOfflineSales(5000),
        store.listProducts(),
        listInventoryWithProducts(),
        store.listCategories(),
        store.getStoreSettingsRow(),
      ]);
      const report = computeBusinessAnalyticsReport({
        orders,
        offlineSales,
        products,
        inventory,
        categories,
        preset,
        customStart: startDate,
        customEnd: endDate,
      });
      const pdfBytes = await buildBusinessAnalyticsReportPdf(report, settings);
      const safeStart = report.range.startDate.replace(/[^0-9-]/g, '');
      const safeEnd = report.range.endDate.replace(/[^0-9-]/g, '');
      await recordAuditLog(
        req,
        'REPORT_EXPORTED_PDF',
        'report',
        `${safeStart}_to_${safeEnd}`,
        `Exported business analytics PDF (${report.range.label}, ${report.dailySales.totalInvoices} invoices)`
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Tharun-Scientific-Report-${safeStart}-to-${safeEnd}.pdf"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(Buffer.from(pdfBytes));
    })
  );

  // ==========================================
  // BULK PRODUCT IMPORT (CATALOG EXTRACT & COMMIT)
  // ==========================================
  const bulkCatalogUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  });

  app.post(
    '/api/admin/bulk-import/extract',
    (req, res, next) => {
      bulkCatalogUpload.single('file')(req, res, (err) => {
        if (err) {
          res.status(400).json({
            error:
              err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
                ? 'File exceeds maximum allowed size of 25 MB.'
                : err.message || 'Upload failed.',
          });
          return;
        }
        next();
      });
    },
    asyncHandler(async (req: AdminRequest, res) => {
      const file = req.file;
      if (!file || !file.buffer?.length) {
        res.status(400).json({ error: 'Please upload a PDF, Excel (.xlsx/.xls), or CSV catalog file.' });
        return;
      }

      const filename = String(file.originalname || 'catalog').slice(0, 180);
      const ext = filename.toLowerCase().split('.').pop() || '';
      if (!['pdf', 'xlsx', 'xls', 'csv'].includes(ext)) {
        res.status(400).json({
          error: 'Unsupported file format. Please upload PDF, Excel (.xlsx / .xls), or CSV files only.',
        });
        return;
      }

      if (ext === 'pdf') {
        const pdfCheck = await verifyPdfBufferReadable(file.buffer);
        if (!pdfCheck.readable) {
          res.status(400).json({ error: pdfCheck.error || 'Invalid or unreadable PDF file.' });
          return;
        }
      } else {
        const sheetCheck = verifySpreadsheetBufferReadable(file.buffer, filename);
        if (!sheetCheck.readable) {
          res.status(400).json({ error: sheetCheck.error || 'Invalid or unreadable spreadsheet file.' });
          return;
        }
      }

      const existingProducts = await getDataStore().listProducts();
      const result = await extractBulkCatalogProducts({
        buffer: file.buffer,
        filename,
        mimeType: file.mimetype || '',
        existingProducts,
      });

      res.json({ ok: true, ...result });
    })
  );

  app.post(
    '/api/admin/bulk-import/commit',
    asyncHandler(async (req: AdminRequest, res) => {
      const body = req.body as {
        items?: Array<{ name?: string; categoryId?: string }>;
        defaultCategoryId?: string;
      };
      const items = Array.isArray(body?.items) ? body.items : [];
      if (items.length === 0) {
        res.status(400).json({ error: 'No products selected for import.' });
        return;
      }
      if (items.length > 500) {
        res.status(400).json({
          error: 'Please submit at most 500 products per batch chunk.',
        });
        return;
      }

      const summary = await commitBulkImportedProducts({
        store: getDataStore(),
        items: items.map((it) => ({
          name: String(it?.name || ''),
          categoryId: it?.categoryId ? String(it.categoryId) : undefined,
        })),
        defaultCategoryId: body.defaultCategoryId ? String(body.defaultCategoryId) : undefined,
        adminActor: req.adminUser?.email || 'admin',
      });

      res.json({ ok: true, summary });
    })
  );

  // ==========================================
  // ORDER & DELIVERY TASK MANAGEMENT
  // ==========================================
  app.get(
    '/api/admin/order-tasks',
    asyncHandler(async (_req: AdminRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const tasks = await getDataStore().listOrderTasks();
      res.json({ ok: true, tasks });
    })
  );

  app.post(
    '/api/admin/order-tasks',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const body = req.body as Record<string, unknown>;
      const source = body.source === 'online' ? 'online' : 'offline';
      const linkedOrderId = body.linkedOrderId ? String(body.linkedOrderId).trim() : undefined;
      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';

      // If initializing a task wrapper for an existing online order, reuse existing if present
      if (source === 'online' && linkedOrderId) {
        const existingForOrder = await store.getOrderTaskByLinkedOrderId(linkedOrderId);
        if (existingForOrder) {
          res.json({ ok: true, task: existingForOrder });
          return;
        }
        const onlineOrder = await store.getOrderById(linkedOrderId);
        if (!onlineOrder) {
          res.status(404).json({ error: 'Linked online order not found.' });
          return;
        }

        const addr = onlineOrder.shippingAddress;
        const formattedAddr = [addr?.line1, addr?.line2, addr?.city, addr?.state, addr?.pinCode]
          .filter(Boolean)
          .join(', ');
        const mappedItems = onlineOrder.items.map((it, idx) => ({
          id: `oline-${idx + 1}`,
          productId: it.productId,
          sku: it.sku,
          productName: it.name,
          quantity: it.quantity,
          unitPriceInr: it.unitPriceInr,
          deliveredQuantity: onlineOrder.status === 'Delivered' ? it.quantity : 0,
          remainingQuantity: onlineOrder.status === 'Delivered' ? 0 : it.quantity,
          lineTotalInr: it.lineTotalInr,
        }));
        const mappedStatus =
          onlineOrder.status === 'Delivered'
            ? 'Delivered'
            : onlineOrder.status === 'Shipped'
            ? 'Dispatched'
            : onlineOrder.status === 'Processing' || onlineOrder.status === 'Confirmed'
            ? 'Processing'
            : onlineOrder.status === 'Cancelled'
            ? 'Cancelled'
            : 'New';

        const advancePaid =
          onlineOrder.paymentStatus === 'paid_verified'
            ? onlineOrder.totalInr
            : Number(onlineOrder.receivedAmountInr || 0);

        const task = {
          id: `otask-${crypto.randomUUID().slice(0, 10)}`,
          source: 'online' as const,
          linkedOrderId: onlineOrder.id,
          orderNumber: onlineOrder.orderNumber,
          customerName: onlineOrder.customerName,
          customerPhone: onlineOrder.customerPhone,
          customerAddress: formattedAddr,
          orderDate: onlineOrder.createdAt.slice(0, 10),
          deliveryDate: body.deliveryDate ? String(body.deliveryDate).slice(0, 20) : undefined,
          deliveryInstructions: body.deliveryInstructions
            ? String(body.deliveryInstructions).slice(0, 500)
            : onlineOrder.notes || '',
          assignedStaff: body.assignedStaff ? String(body.assignedStaff).trim().slice(0, 100) : '',
          status: mappedStatus as import('./src/types/store.ts').OrderTaskStatus,
          items: mappedItems,
          totalAmountInr: roundCurrency(onlineOrder.totalInr),
          advancePaidInr: roundCurrency(Math.max(0, advancePaid)),
          balanceDueInr: roundCurrency(Math.max(0, onlineOrder.totalInr - advancePaid)),
          checklist: createDefaultOrderTaskChecklist(),
          deliveryHistory: [],
          notes: onlineOrder.notes || '',
          createdBy: adminActor,
          updatedBy: adminActor,
          createdAt: now,
          updatedAt: now,
        };
        await store.saveOrderTask(task);
        await recordAuditLog(
          req,
          'ORDER_TASK_CREATED',
          'order_task',
          task.id,
          `Created delivery task for online order ${task.orderNumber}`
        );
        res.status(201).json({ ok: true, task });
        return;
      }

      // Manual Offline Order creation — NEVER deducts stock or creates a completed sale!
      const customerName = String(body.customerName || '').trim().slice(0, 140);
      if (!customerName) {
        res.status(400).json({ error: 'Customer name is required.' });
        return;
      }
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const { items, totalAmountInr } = normalizeOrderTaskItems(
        rawItems as Array<Partial<import('./src/types/store.ts').OrderTaskLineItem>>
      );
      if (items.length === 0) {
        res.status(400).json({ error: 'Add at least one product to the offline order.' });
        return;
      }

      const advancePaidInr = roundCurrency(Math.max(0, Number(body.advancePaidInr) || 0));
      const balanceDueInr = roundCurrency(Math.max(0, totalAmountInr - advancePaidInr));
      const requestedStatus = String(body.status || 'New');
      const status = (ORDER_TASK_STATUSES.includes(
        requestedStatus as import('./src/types/store.ts').OrderTaskStatus
      )
        ? requestedStatus
        : 'New') as import('./src/types/store.ts').OrderTaskStatus;

      const orderNumber =
        String(body.orderNumber || '').trim().slice(0, 60) ||
        `OFF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto
          .randomBytes(2)
          .toString('hex')
          .toUpperCase()}`;

      const task = {
        id: `otask-${crypto.randomUUID().slice(0, 10)}`,
        source: 'offline' as const,
        orderNumber,
        customerName,
        customerPhone: String(body.customerPhone || '').trim().slice(0, 40),
        customerAddress: String(body.customerAddress || '').trim().slice(0, 400),
        orderDate: String(body.orderDate || now.slice(0, 10)).slice(0, 20),
        deliveryDate: body.deliveryDate ? String(body.deliveryDate).slice(0, 20) : undefined,
        deliveryInstructions: body.deliveryInstructions
          ? String(body.deliveryInstructions).trim().slice(0, 500)
          : '',
        assignedStaff: body.assignedStaff ? String(body.assignedStaff).trim().slice(0, 100) : '',
        status,
        items,
        totalAmountInr,
        advancePaidInr,
        balanceDueInr,
        checklist:
          Array.isArray(body.checklist) && body.checklist.length > 0
            ? (body.checklist as import('./src/types/store.ts').OrderTaskChecklistItem[])
            : createDefaultOrderTaskChecklist(),
        deliveryHistory: [],
        notes: body.notes ? String(body.notes).trim().slice(0, 800) : '',
        createdBy: adminActor,
        updatedBy: adminActor,
        createdAt: now,
        updatedAt: now,
      };

      await store.saveOrderTask(task);
      await recordAuditLog(
        req,
        'OFFLINE_ORDER_TASK_CREATED',
        'order_task',
        task.id,
        `Created manual offline order ${task.orderNumber} for ${task.customerName} (${task.items.length} items, ₹${task.totalAmountInr}; stock NOT deducted on creation)`
      );
      res.status(201).json({ ok: true, task });
    })
  );

  app.put(
    '/api/admin/order-tasks/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getOrderTaskById(id);
      if (!existing) {
        res.status(404).json({ error: 'Order task not found.' });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';

      const nextItemsResult = Array.isArray(body.items)
        ? normalizeOrderTaskItems(
            body.items as Array<Partial<import('./src/types/store.ts').OrderTaskLineItem>>
          )
        : { items: existing.items, totalAmountInr: existing.totalAmountInr };

      const nextAdvance =
        body.advancePaidInr !== undefined
          ? roundCurrency(Math.max(0, Number(body.advancePaidInr) || 0))
          : existing.advancePaidInr;
      const nextBalance = roundCurrency(Math.max(0, nextItemsResult.totalAmountInr - nextAdvance));

      const requestedStatus = body.status ? String(body.status) : existing.status;
      const nextStatus = (ORDER_TASK_STATUSES.includes(
        requestedStatus as import('./src/types/store.ts').OrderTaskStatus
      )
        ? requestedStatus
        : existing.status) as import('./src/types/store.ts').OrderTaskStatus;

      const prevChecklistMap = new Map(existing.checklist.map((c) => [c.id, c]));
      const nextChecklist = Array.isArray(body.checklist)
        ? (body.checklist as Array<Partial<import('./src/types/store.ts').OrderTaskChecklistItem>>)
            .filter((c) => String(c.label || '').trim().length > 0)
            .map((c, idx) => {
              const cid = String(c.id || `chk-${idx + 1}`);
              const prev = prevChecklistMap.get(cid);
              const completed = Boolean(c.completed);
              return {
                id: cid,
                label: String(c.label || '').trim().slice(0, 160),
                completed,
                completedAt: completed
                  ? prev?.completed
                    ? prev.completedAt || c.completedAt || now
                    : now
                  : undefined,
                completedBy: completed
                  ? prev?.completed
                    ? prev.completedBy || c.completedBy || adminActor
                    : adminActor
                  : undefined,
              };
            })
        : existing.checklist;

      const updated = {
        ...existing,
        customerName:
          body.customerName !== undefined
            ? String(body.customerName).trim().slice(0, 140) || existing.customerName
            : existing.customerName,
        customerPhone:
          body.customerPhone !== undefined
            ? String(body.customerPhone).trim().slice(0, 40)
            : existing.customerPhone,
        customerAddress:
          body.customerAddress !== undefined
            ? String(body.customerAddress).trim().slice(0, 400)
            : existing.customerAddress,
        orderDate:
          body.orderDate !== undefined
            ? String(body.orderDate).slice(0, 20) || existing.orderDate
            : existing.orderDate,
        deliveryDate:
          body.deliveryDate !== undefined
            ? String(body.deliveryDate).slice(0, 20) || undefined
            : existing.deliveryDate,
        deliveryInstructions:
          body.deliveryInstructions !== undefined
            ? String(body.deliveryInstructions).trim().slice(0, 500)
            : existing.deliveryInstructions,
        assignedStaff:
          body.assignedStaff !== undefined
            ? String(body.assignedStaff).trim().slice(0, 100)
            : existing.assignedStaff,
        status: nextStatus,
        items: nextItemsResult.items,
        totalAmountInr: nextItemsResult.totalAmountInr,
        advancePaidInr: nextAdvance,
        balanceDueInr: nextBalance,
        checklist: nextChecklist,
        notes:
          body.notes !== undefined
            ? String(body.notes).trim().slice(0, 800)
            : existing.notes,
        updatedBy: adminActor,
        updatedAt: now,
      };

      await store.saveOrderTask(updated);
      await recordAuditLog(
        req,
        'ORDER_TASK_UPDATED',
        'order_task',
        updated.id,
        `Updated order task ${updated.orderNumber} (status: ${updated.status}, staff: ${updated.assignedStaff || 'unassigned'})`
      );
      res.json({ ok: true, task: updated });
    })
  );

  app.post(
    '/api/admin/order-tasks/:id/deliver',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getOrderTaskById(id);
      if (!existing) {
        res.status(404).json({ error: 'Order task not found.' });
        return;
      }

      const body = req.body as {
        deliveries?: Array<{ lineId?: string; quantityDelivered?: number }>;
        deductStock?: boolean;
        date?: string;
        note?: string;
      };
      const reqDeliveries = Array.isArray(body.deliveries) ? body.deliveries : [];
      if (reqDeliveries.length === 0) {
        res.status(400).json({ error: 'Specify at least one item quantity being delivered.' });
        return;
      }

      const deliveryMap = new Map<string, number>();
      for (const d of reqDeliveries) {
        const lineId = String(d.lineId || '').trim();
        const qty = Math.floor(Number(d.quantityDelivered) || 0);
        if (lineId && qty > 0) {
          deliveryMap.set(lineId, (deliveryMap.get(lineId) || 0) + qty);
        }
      }
      if (deliveryMap.size === 0) {
        res.status(400).json({ error: 'Delivery quantities must be positive numbers.' });
        return;
      }

      const deductStock = Boolean(body.deductStock);
      const adminActor = req.adminUser?.email || 'admin';
      const now = new Date().toISOString();
      const logItems: import('./src/types/store.ts').OrderDeliveryLogEntry['items'] = [];

      // Validate all requested delivery quantities against remainingQuantity first
      for (const line of existing.items) {
        const addQty = deliveryMap.get(line.id) || 0;
        if (addQty <= 0) continue;
        if (addQty > line.remainingQuantity) {
          res.status(400).json({
            error: `Cannot deliver ${addQty} of "${line.productName}" — only ${line.remainingQuantity} remaining.`,
          });
          return;
        }
      }

      const nextItems = [];
      for (const line of existing.items) {
        const addQty = deliveryMap.get(line.id) || 0;
        if (addQty <= 0) {
          nextItems.push(line);
          continue;
        }

        let stockDeducted = false;
        if (deductStock && line.productId && existing.source === 'offline') {
          await applyInventoryMutation({
            productIdOrSku: line.productId,
            operation: 'stock_out',
            quantity: addQty,
            reason: `Offline order delivery (${existing.orderNumber} - ${existing.customerName})`,
            source: 'manual',
            performedBy: adminActor,
            referenceId: existing.id,
          });
          stockDeducted = true;
        }

        const nextDelivered = Math.min(line.quantity, line.deliveredQuantity + addQty);
        const nextRemaining = Math.max(0, line.quantity - nextDelivered);
        nextItems.push({
          ...line,
          deliveredQuantity: nextDelivered,
          remainingQuantity: nextRemaining,
        });
        logItems.push({
          lineId: line.id,
          productId: line.productId,
          productName: line.productName,
          quantityDelivered: addQty,
          stockDeducted,
        });
      }

      const nextStatus = deriveOrderTaskDeliveryStatus(nextItems, existing.status);
      const logEntry: import('./src/types/store.ts').OrderDeliveryLogEntry = {
        id: `del-${crypto.randomUUID().slice(0, 8)}`,
        date: String(body.date || now.slice(0, 10)).slice(0, 20),
        items: logItems,
        note: body.note ? String(body.note).trim().slice(0, 400) : undefined,
        recordedBy: adminActor,
        createdAt: now,
      };

      const updated = {
        ...existing,
        items: nextItems,
        status: nextStatus,
        deliveryHistory: [logEntry, ...(existing.deliveryHistory || [])],
        updatedBy: adminActor,
        updatedAt: now,
      };

      await store.saveOrderTask(updated);
      await recordAuditLog(
        req,
        'ORDER_TASK_DELIVERY_RECORDED',
        'order_task',
        updated.id,
        `Recorded delivery for ${updated.orderNumber}: ${logItems
          .map((i) => `${i.productName} x${i.quantityDelivered}${i.stockDeducted ? ' [stock deducted]' : ''}`)
          .join(', ')}`
      );
      res.json({ ok: true, task: updated });
    })
  );

  app.delete(
    '/api/admin/order-tasks/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getOrderTaskById(id);
      if (!existing) {
        res.status(404).json({ error: 'Order task not found.' });
        return;
      }
      await store.deleteOrderTask(id);
      await recordAuditLog(
        req,
        'ORDER_TASK_DELETED',
        'order_task',
        id,
        `Deleted order task ${existing.orderNumber} (${existing.customerName})`
      );
      res.json({ ok: true });
    })
  );

  // ==========================================
  // PURCHASE ORDER (PO) MANAGEMENT
  // ==========================================
  const poAttachmentUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  });

  app.get(
    '/api/admin/purchase-orders',
    asyncHandler(async (_req: AdminRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const purchaseOrders = await getDataStore().listPurchaseOrders();
      res.json({ ok: true, purchaseOrders });
    })
  );

  app.post(
    '/api/admin/purchase-orders',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const body = req.body as Record<string, unknown>;
      const poNumber = String(body.poNumber || '').trim().slice(0, 80);
      const customerName = String(body.customerName || '').trim().slice(0, 160);
      if (!poNumber) {
        res.status(400).json({ error: 'PO Number is required.' });
        return;
      }
      if (!customerName) {
        res.status(400).json({ error: 'Customer / Organization Name is required.' });
        return;
      }
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Add at least one product line to the Purchase Order.' });
        return;
      }

      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';
      const reqStatus = String(body.status || 'Received');
      const safeStatus = (PURCHASE_ORDER_STATUSES.includes(
        reqStatus as import('./src/types/store.ts').PurchaseOrderStatus
      )
        ? reqStatus
        : 'Received') as import('./src/types/store.ts').PurchaseOrderStatus;

      const calc = recalculatePurchaseOrderFinancials(
        rawItems as Array<Partial<import('./src/types/store.ts').PurchaseOrderItem>>,
        [],
        safeStatus
      );
      if (calc.items.length === 0) {
        res.status(400).json({ error: 'Add at least one valid product name to the Purchase Order.' });
        return;
      }

      const po: import('./src/types/store.ts').PurchaseOrder = {
        id: `po-${crypto.randomUUID().slice(0, 10)}`,
        poNumber,
        poDate: String(body.poDate || now.slice(0, 10)).slice(0, 20),
        quotationNumber: String(body.quotationNumber || '').trim().slice(0, 80),
        quotationDate: String(body.quotationDate || '').trim().slice(0, 20),
        linkedQuoteOrderId: body.linkedQuoteOrderId
          ? String(body.linkedQuoteOrderId).trim().slice(0, 100)
          : undefined,
        customerName,
        customerContact: String(body.customerContact || '').trim().slice(0, 140),
        customerPhone: String(body.customerPhone || '').trim().slice(0, 40),
        customerEmail: String(body.customerEmail || '').trim().slice(0, 140),
        customerGstin: String(body.customerGstin || '').trim().toUpperCase().slice(0, 20),
        deliveryAddress: String(body.deliveryAddress || '').trim().slice(0, 500),
        expectedDeliveryDate: String(body.expectedDeliveryDate || '').trim().slice(0, 20),
        paymentTerms: String(body.paymentTerms || '').trim().slice(0, 240),
        notes: String(body.notes || '').trim().slice(0, 1000),
        status: calc.status,
        items: calc.items,
        subtotalInr: calc.subtotalInr,
        totalDiscountInr: calc.totalDiscountInr,
        totalGstInr: calc.totalGstInr,
        grandTotalInr: calc.grandTotalInr,
        amountReceivedInr: calc.amountReceivedInr,
        balanceDueInr: calc.balanceDueInr,
        payments: [],
        deliveries: [],
        attachments: [],
        createdBy: adminActor,
        updatedBy: adminActor,
        createdAt: now,
        updatedAt: now,
      };

      await store.savePurchaseOrder(po);
      await recordAuditLog(
        req,
        'PURCHASE_ORDER_CREATED',
        'purchase_order',
        po.id,
        `Created PO ${po.poNumber} for ${po.customerName} (${po.items.length} items, Grand Total ₹${po.grandTotalInr})`
      );
      res.status(201).json({ ok: true, purchaseOrder: po });
    })
  );

  app.put(
    '/api/admin/purchase-orders/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';

      const reqStatus = body.status ? String(body.status) : existing.status;
      const safeStatus = (PURCHASE_ORDER_STATUSES.includes(
        reqStatus as import('./src/types/store.ts').PurchaseOrderStatus
      )
        ? reqStatus
        : existing.status) as import('./src/types/store.ts').PurchaseOrderStatus;

      const rawItems = Array.isArray(body.items) ? body.items : existing.items;
      const calc = recalculatePurchaseOrderFinancials(
        rawItems as Array<Partial<import('./src/types/store.ts').PurchaseOrderItem>>,
        existing.payments || [],
        safeStatus
      );
      if (calc.items.length === 0) {
        res.status(400).json({ error: 'Purchase Order must contain at least one product.' });
        return;
      }

      const updated: import('./src/types/store.ts').PurchaseOrder = {
        ...existing,
        poNumber:
          body.poNumber !== undefined
            ? String(body.poNumber).trim().slice(0, 80) || existing.poNumber
            : existing.poNumber,
        poDate:
          body.poDate !== undefined
            ? String(body.poDate).trim().slice(0, 20) || existing.poDate
            : existing.poDate,
        quotationNumber:
          body.quotationNumber !== undefined
            ? String(body.quotationNumber).trim().slice(0, 80)
            : existing.quotationNumber,
        quotationDate:
          body.quotationDate !== undefined
            ? String(body.quotationDate).trim().slice(0, 20)
            : existing.quotationDate,
        linkedQuoteOrderId:
          body.linkedQuoteOrderId !== undefined
            ? String(body.linkedQuoteOrderId).trim().slice(0, 100) || undefined
            : existing.linkedQuoteOrderId,
        customerName:
          body.customerName !== undefined
            ? String(body.customerName).trim().slice(0, 160) || existing.customerName
            : existing.customerName,
        customerContact:
          body.customerContact !== undefined
            ? String(body.customerContact).trim().slice(0, 140)
            : existing.customerContact,
        customerPhone:
          body.customerPhone !== undefined
            ? String(body.customerPhone).trim().slice(0, 40)
            : existing.customerPhone,
        customerEmail:
          body.customerEmail !== undefined
            ? String(body.customerEmail).trim().slice(0, 140)
            : existing.customerEmail,
        customerGstin:
          body.customerGstin !== undefined
            ? String(body.customerGstin).trim().toUpperCase().slice(0, 20)
            : existing.customerGstin,
        deliveryAddress:
          body.deliveryAddress !== undefined
            ? String(body.deliveryAddress).trim().slice(0, 500)
            : existing.deliveryAddress,
        expectedDeliveryDate:
          body.expectedDeliveryDate !== undefined
            ? String(body.expectedDeliveryDate).trim().slice(0, 20)
            : existing.expectedDeliveryDate,
        paymentTerms:
          body.paymentTerms !== undefined
            ? String(body.paymentTerms).trim().slice(0, 240)
            : existing.paymentTerms,
        notes:
          body.notes !== undefined
            ? String(body.notes).trim().slice(0, 1000)
            : existing.notes,
        status:
          body.status && PURCHASE_ORDER_STATUSES.includes(body.status as import('./src/types/store.ts').PurchaseOrderStatus)
            ? (body.status as import('./src/types/store.ts').PurchaseOrderStatus)
            : calc.status,
        items: calc.items,
        subtotalInr: calc.subtotalInr,
        totalDiscountInr: calc.totalDiscountInr,
        totalGstInr: calc.totalGstInr,
        grandTotalInr: calc.grandTotalInr,
        amountReceivedInr: calc.amountReceivedInr,
        balanceDueInr: calc.balanceDueInr,
        updatedBy: adminActor,
        updatedAt: now,
      };

      await store.savePurchaseOrder(updated);
      await recordAuditLog(
        req,
        'PURCHASE_ORDER_UPDATED',
        'purchase_order',
        updated.id,
        `Updated PO ${updated.poNumber} (Grand Total ₹${updated.grandTotalInr}, Balance ₹${updated.balanceDueInr}, Status ${updated.status})`
      );
      res.json({ ok: true, purchaseOrder: updated });
    })
  );

  app.post(
    '/api/admin/purchase-orders/:id/payments',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }

      const body = req.body as {
        date?: string;
        amountInr?: number;
        method?: import('./src/types/store.ts').PurchaseOrderPaymentMethod;
        reference?: string;
        notes?: string;
      };
      const amountInr = roundCurrency(Number(body.amountInr) || 0);
      if (amountInr <= 0 || !Number.isFinite(amountInr)) {
        res.status(400).json({ error: 'Enter a valid positive payment amount.' });
        return;
      }

      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';
      const allowedMethods: import('./src/types/store.ts').PurchaseOrderPaymentMethod[] = [
        'Cash',
        'UPI',
        'Bank Transfer / NEFT',
        'Cheque',
        'Card',
        'Other',
      ];
      const method = allowedMethods.includes(body.method as import('./src/types/store.ts').PurchaseOrderPaymentMethod)
        ? (body.method as import('./src/types/store.ts').PurchaseOrderPaymentMethod)
        : 'Bank Transfer / NEFT';

      const payment: import('./src/types/store.ts').PurchaseOrderPayment = {
        id: `pmt-${crypto.randomUUID().slice(0, 8)}`,
        date: String(body.date || now.slice(0, 10)).slice(0, 20),
        amountInr,
        method,
        reference: body.reference ? String(body.reference).trim().slice(0, 120) : undefined,
        notes: body.notes ? String(body.notes).trim().slice(0, 300) : undefined,
        recordedBy: adminActor,
        createdAt: now,
      };

      const nextPayments = [...(existing.payments || []), payment];
      const calc = recalculatePurchaseOrderFinancials(existing.items, nextPayments, existing.status);

      const updated: import('./src/types/store.ts').PurchaseOrder = {
        ...existing,
        payments: nextPayments,
        amountReceivedInr: calc.amountReceivedInr,
        balanceDueInr: calc.balanceDueInr,
        status: calc.status,
        updatedBy: adminActor,
        updatedAt: now,
      };

      await store.savePurchaseOrder(updated);
      await recordAuditLog(
        req,
        'PURCHASE_ORDER_PAYMENT_ADDED',
        'purchase_order',
        updated.id,
        `Recorded ₹${amountInr} (${method}) payment on PO ${updated.poNumber}. Balance Due: ₹${updated.balanceDueInr}`
      );
      res.json({ ok: true, purchaseOrder: updated, payment });
    })
  );

  app.delete(
    '/api/admin/purchase-orders/:id/payments/:paymentId',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const paymentId = String(req.params.paymentId || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }

      const nextPayments = (existing.payments || []).filter((p) => p.id !== paymentId);
      if (nextPayments.length === (existing.payments || []).length) {
        res.status(404).json({ error: 'Payment entry not found.' });
        return;
      }

      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';
      const baseStatus =
        existing.status === 'Fully Paid' || existing.status === 'Partially Paid'
          ? 'Processing'
          : existing.status;
      const calc = recalculatePurchaseOrderFinancials(existing.items, nextPayments, baseStatus);

      const updated: import('./src/types/store.ts').PurchaseOrder = {
        ...existing,
        payments: nextPayments,
        amountReceivedInr: calc.amountReceivedInr,
        balanceDueInr: calc.balanceDueInr,
        status: calc.status,
        updatedBy: adminActor,
        updatedAt: now,
      };

      await store.savePurchaseOrder(updated);
      await recordAuditLog(
        req,
        'PURCHASE_ORDER_PAYMENT_DELETED',
        'purchase_order',
        updated.id,
        `Removed payment ${paymentId} from PO ${updated.poNumber}. Balance Due: ₹${updated.balanceDueInr}`
      );
      res.json({ ok: true, purchaseOrder: updated });
    })
  );

  app.post(
    '/api/admin/purchase-orders/:id/deliveries',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }

      const body = req.body as {
        deliveries?: Array<{ itemId?: string; quantityDelivered?: number }>;
        date?: string;
        challanOrRef?: string;
        note?: string;
      };
      const reqList = Array.isArray(body.deliveries) ? body.deliveries : [];
      const addMap = new Map<string, number>();
      for (const entry of reqList) {
        const itemId = String(entry.itemId || '').trim();
        const qty = Number(entry.quantityDelivered) || 0;
        if (itemId && qty > 0) {
          addMap.set(itemId, roundCurrency((addMap.get(itemId) || 0) + qty));
        }
      }
      if (addMap.size === 0) {
        res.status(400).json({ error: 'Enter a positive delivered quantity for at least one item.' });
        return;
      }

      for (const item of existing.items) {
        const addQty = addMap.get(item.id) || 0;
        if (addQty > item.remainingQuantity + 0.0001) {
          res.status(400).json({
            error: `Delivered quantity (${addQty}) exceeds remaining quantity (${item.remainingQuantity}) for "${item.productName}".`,
          });
          return;
        }
      }

      const logItems: import('./src/types/store.ts').PurchaseOrderDeliveryEntry['items'] = [];
      const nextItems = existing.items.map((item) => {
        const addQty = addMap.get(item.id) || 0;
        if (addQty <= 0) return item;
        const deliveredQuantity = roundCurrency(Math.min(item.orderedQuantity, item.deliveredQuantity + addQty));
        const remainingQuantity = roundCurrency(Math.max(0, item.orderedQuantity - deliveredQuantity));
        logItems.push({
          itemId: item.id,
          productName: item.productName,
          quantityDelivered: addQty,
        });
        return {
          ...item,
          deliveredQuantity,
          remainingQuantity,
        };
      });

      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';
      const deliveryEntry: import('./src/types/store.ts').PurchaseOrderDeliveryEntry = {
        id: `podel-${crypto.randomUUID().slice(0, 8)}`,
        date: String(body.date || now.slice(0, 10)).slice(0, 20),
        items: logItems,
        challanOrRef: body.challanOrRef ? String(body.challanOrRef).trim().slice(0, 100) : undefined,
        note: body.note ? String(body.note).trim().slice(0, 400) : undefined,
        recordedBy: adminActor,
        createdAt: now,
      };

      const totalOrdered = nextItems.reduce((s, it) => s + it.orderedQuantity, 0);
      const totalDelivered = nextItems.reduce((s, it) => s + it.deliveredQuantity, 0);
      let nextStatus = existing.status;
      if (nextStatus !== 'Cancelled' && nextStatus !== 'Fully Paid') {
        nextStatus =
          totalOrdered > 0 && totalDelivered >= totalOrdered - 0.0001
            ? 'Fully Delivered'
            : 'Partially Delivered';
      }

      const updated: import('./src/types/store.ts').PurchaseOrder = {
        ...existing,
        items: nextItems,
        deliveries: [deliveryEntry, ...(existing.deliveries || [])],
        status: nextStatus,
        updatedBy: adminActor,
        updatedAt: now,
      };

      await store.savePurchaseOrder(updated);
      await recordAuditLog(
        req,
        'PURCHASE_ORDER_DELIVERY_RECORDED',
        'purchase_order',
        updated.id,
        `Recorded partial/full delivery on PO ${updated.poNumber}: ${logItems
          .map((i) => `${i.productName} x${i.quantityDelivered}`)
          .join(', ')}`
      );
      res.json({ ok: true, purchaseOrder: updated, delivery: deliveryEntry });
    })
  );

  app.post(
    '/api/admin/purchase-orders/:id/attachments',
    (req, res, next) => {
      poAttachmentUpload.single('file')(req, res, (err) => {
        if (err) {
          res.status(400).json({
            error:
              err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
                ? 'Attachment exceeds maximum allowed size of 15 MB.'
                : err.message || 'Upload failed.',
          });
          return;
        }
        next();
      });
    },
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer?.length) {
        res.status(400).json({ error: 'Please select a PDF or image file to attach.' });
        return;
      }

      const originalName = String(file.originalname || 'po-document.pdf').slice(0, 140);
      const ext = originalName.toLowerCase().split('.').pop() || '';
      const isPdf = ext === 'pdf' || file.mimetype === 'application/pdf';
      const isImg = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);

      if (!isPdf && !isImg) {
        res.status(400).json({ error: 'Only PDF, PNG, JPEG, or WebP files can be attached to a PO.' });
        return;
      }

      if (isPdf) {
        const check = await verifyPdfBufferReadable(file.buffer);
        if (!check.readable) {
          res.status(400).json({ error: check.error || 'Uploaded PDF is not valid.' });
          return;
        }
      } else {
        const check = verifyImageBufferReadable(file.buffer, originalName);
        if (!check.readable) {
          res.status(400).json({ error: check.error || 'Uploaded image is not valid.' });
          return;
        }
      }

      const attId = `poatt-${crypto.randomUUID().slice(0, 10)}`;
      const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const contentType = isPdf
        ? 'application/pdf'
        : ext === 'png'
        ? 'image/png'
        : ext === 'webp'
        ? 'image/webp'
        : 'image/jpeg';

      let storageKey: string;
      let bucketType: 'private' | 'local';

      if (isR2Configured()) {
        const targetKey = `purchase-orders/${existing.id}/${attId}-${safeName}`;
        const uploaded = await uploadPrivateFileToR2({
          storageKey: targetKey,
          buffer: file.buffer,
          contentType,
        });
        storageKey = uploaded.storageKey || targetKey;
        bucketType = 'private';
      } else {
        if (process.env.NODE_ENV === 'production') {
          res.status(503).json({
            error:
              'Cloudflare R2 storage is required in production to persist Purchase Order documents. Please configure R2 environment variables.',
          });
          return;
        }
        const localDir = path.resolve(UPLOADS_ROOT_DIR, 'purchase_orders', existing.id);
        fs.mkdirSync(localDir, { recursive: true });
        const localFile = `${attId}-${safeName}`;
        fs.writeFileSync(path.resolve(localDir, localFile), file.buffer);
        storageKey = `purchase_orders/${existing.id}/${localFile}`;
        bucketType = 'local';
      }

      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';
      const attachment: import('./src/types/store.ts').PurchaseOrderAttachment = {
        id: attId,
        filename: originalName,
        mimeType: contentType,
        sizeBytes: file.buffer.byteLength,
        storageKey,
        bucketType,
        uploadedAt: now,
        uploadedBy: adminActor,
      };

      const updated: import('./src/types/store.ts').PurchaseOrder = {
        ...existing,
        attachments: [attachment, ...(existing.attachments || [])],
        updatedBy: adminActor,
        updatedAt: now,
      };

      await store.savePurchaseOrder(updated);
      await recordAuditLog(
        req,
        'PURCHASE_ORDER_ATTACHMENT_UPLOADED',
        'purchase_order',
        updated.id,
        `Uploaded customer PO document "${originalName}" (${bucketType}) to PO ${updated.poNumber}`
      );
      res.status(201).json({ ok: true, purchaseOrder: updated, attachment });
    })
  );

  app.get(
    '/api/admin/purchase-orders/:id/attachments/:attachmentId',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const attachmentId = String(req.params.attachmentId || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }
      const att = (existing.attachments || []).find((a) => a.id === attachmentId);
      if (!att || !att.storageKey) {
        res.status(404).json({ error: 'Attachment not found.' });
        return;
      }

      let fileBuf: Buffer;
      if (att.bucketType === 'private') {
        const fetched = await getR2ObjectBuffer('private', att.storageKey);
        if (!fetched) {
          res.status(404).json({ error: 'Attachment file is missing from R2 storage.' });
          return;
        }
        fileBuf = fetched.buffer;
      } else {
        const fullPath = resolveSafeUploadPath(att.storageKey);
        if (!fullPath || !fs.existsSync(fullPath)) {
          res.status(404).json({ error: 'Attachment file not found on local preview storage.' });
          return;
        }
        fileBuf = fs.readFileSync(fullPath);
      }

      const safeDownloadName = att.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', att.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        req.query.download === '1'
          ? `attachment; filename="${safeDownloadName}"`
          : `inline; filename="${safeDownloadName}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(fileBuf);
    })
  );

  app.delete(
    '/api/admin/purchase-orders/:id/attachments/:attachmentId',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const attachmentId = String(req.params.attachmentId || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }
      const att = (existing.attachments || []).find((a) => a.id === attachmentId);
      if (!att) {
        res.status(404).json({ error: 'Attachment not found.' });
        return;
      }

      if (att.storageKey) {
        if (att.bucketType === 'private' && isR2Configured()) {
          await deleteR2Object('private', att.storageKey);
        } else if (att.bucketType === 'local') {
          const fullPath = resolveSafeUploadPath(att.storageKey);
          if (fullPath && fs.existsSync(fullPath)) {
            fs.unlinkSync(fullPath);
          }
        }
      }

      const now = new Date().toISOString();
      const adminActor = req.adminUser?.email || 'admin';
      const updated: import('./src/types/store.ts').PurchaseOrder = {
        ...existing,
        attachments: (existing.attachments || []).filter((a) => a.id !== attachmentId),
        updatedBy: adminActor,
        updatedAt: now,
      };
      await store.savePurchaseOrder(updated);
      res.json({ ok: true, purchaseOrder: updated });
    })
  );

  app.get(
    '/api/admin/purchase-orders/:id/pdf',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const po = await store.getPurchaseOrderById(id);
      if (!po) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }
      const settings = await store.getStoreSettingsRow();
      const pdfBytes = await buildPurchaseOrderPdf(po, settings);
      const safePoNum = po.poNumber.replace(/[^a-zA-Z0-9_-]/g, '_');

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        req.query.download === '1'
          ? `attachment; filename="PO-${safePoNum}.pdf"`
          : `inline; filename="PO-${safePoNum}.pdf"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(Buffer.from(pdfBytes));
    })
  );

  app.delete(
    '/api/admin/purchase-orders/:id',
    asyncHandler(async (req: AdminRequest, res) => {
      const store = getDataStore();
      const id = String(req.params.id || '').trim();
      const existing = await store.getPurchaseOrderById(id);
      if (!existing) {
        res.status(404).json({ error: 'Purchase Order not found.' });
        return;
      }

      // Clean up any R2/local attachments belonging exclusively to this PO
      for (const att of existing.attachments || []) {
        if (!att.storageKey) continue;
        try {
          if (att.bucketType === 'private' && isR2Configured()) {
            await deleteR2Object('private', att.storageKey);
          } else if (att.bucketType === 'local') {
            const fullPath = resolveSafeUploadPath(att.storageKey);
            if (fullPath && fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
          }
        } catch {
          // Non-fatal cleanup error during PO deletion
        }
      }

      await store.deletePurchaseOrder(id);
      await recordAuditLog(
        req,
        'PURCHASE_ORDER_DELETED',
        'purchase_order',
        id,
        `Deleted PO ${existing.poNumber} (${existing.customerName})`
      );
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/admin/inventory/import/preview',
    asyncHandler(async (req: AdminRequest, res) => {
      try {
        await new Promise<void>((resolve, reject) => {
          uploadMemory.single('file')(req, res, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      } catch (uploadErr) {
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
        const preview = await previewStockImportSpreadsheet(file.buffer, origName, defaultOp);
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
    })
  );

  app.post(
    '/api/admin/inventory/import/commit',
    asyncHandler(async (req: AdminRequest, res) => {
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
        const committed = await commitStockImportRows({
          fileHash,
          filename: filename || 'stock-import.csv',
          rows,
          performedBy: req.adminUser?.email || 'admin',
        });
        await recordAuditLog(
          req,
          'INVENTORY_BATCH_IMPORTED',
          'inventory_import',
          committed.batchId,
          `Imported ${committed.updatedCount} stock movements from ${filename || 'spreadsheet'}`
        );
        res.json({
          ok: true,
          ...committed,
          summary: await getInventorySummary(),
        });
      } catch (err) {
        if (err instanceof InventoryError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to commit stock import.',
        });
      }
    })
  );

  app.get(
    '/api/admin/inventory/template',
    asyncHandler(async (_req: AdminRequest, res) => {
      const items = (await listInventoryWithProducts()).slice(0, 3);
      const headers = ['SKU', 'Operation', 'Quantity', 'MinThreshold', 'Reason'];
      const sampleRows = items.map((item) =>
        [item.sku, 'stock_in', '10', String(item.minThreshold), 'Supplier restock'].map(csvEscape).join(',')
      );
      res.setHeader('Content-Type', 'text/csv;charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="tharun-stock-import-template.csv"');
      res.send([headers.join(','), ...sampleRows].join('\n'));
    })
  );

  // ==========================================
  // ADMIN-ONLY AI STOCK MANAGER APIs (Backend-authenticated)
  // ==========================================
  app.post('/api/admin/ai-stock/chat', aiRateLimit, async (req: AdminRequest, res) => {
    if (!(process.env.GEMINI_API_KEY || '').trim()) {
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

  app.post(
    '/api/admin/ai-stock/confirm',
    asyncHandler(async (req: AdminRequest, res) => {
      const { proposalId } = req.body as { proposalId?: string };
      if (!proposalId) {
        res.status(400).json({ error: 'proposalId is required.' });
        return;
      }
      try {
        const adminEmail = req.adminUser?.email || 'admin';
        const result = await confirmAiStockProposal(proposalId, adminEmail);
        await recordAuditLog(
          req,
          'AI_STOCK_CHANGE_CONFIRMED',
          'inventory',
          result.item.sku,
          `${result.proposal.operation} qty=${result.proposal.quantity}: ${result.movement.previousAvailable} -> ${result.movement.newAvailable} avail (${result.proposal.reason})`
        );
        res.json({
          ok: true,
          ...result,
          summary: await getInventorySummary(),
        });
      } catch (err) {
        if (err instanceof InventoryError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to confirm stock change.',
        });
      }
    })
  );

  app.post(
    '/api/admin/ai-stock/cancel',
    asyncHandler(async (req: AdminRequest, res) => {
      const { proposalId } = req.body as { proposalId?: string };
      if (!proposalId) {
        res.status(400).json({ error: 'proposalId is required.' });
        return;
      }
      try {
        const proposal = await cancelAiStockProposal(proposalId);
        res.json({ ok: true, proposal });
      } catch (err) {
        if (err instanceof InventoryError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to cancel proposal.',
        });
      }
    })
  );

  // Admin AI Assistant: Confirm & cancel catalog/order mutation actions
  app.post(
    '/api/admin/ai-assistant/confirm',
    asyncHandler(async (req: AdminRequest, res) => {
      const { actionId } = req.body as { actionId?: string };
      if (!actionId) {
        res.status(400).json({ error: 'actionId is required.' });
        return;
      }
      try {
        const adminEmail = req.adminUser?.email || 'admin';
        const result = await confirmAiAdminAction(actionId, adminEmail);
        const auditActionMap = {
          add_product: 'AI_PRODUCT_CREATED',
          update_product: 'AI_PRODUCT_UPDATED',
          delete_order: 'AI_ORDER_SOFT_DELETED',
          restore_order: 'AI_ORDER_RESTORED',
          update_order_status: 'AI_ORDER_STATUS_UPDATED',
        } as const;
        const targetType =
          result.action.actionType === 'add_product' || result.action.actionType === 'update_product'
            ? 'product'
            : 'order';
        const targetId =
          result.product?.sku || result.order?.orderNumber || result.action.targetId || actionId;

        await recordAuditLog(
          req,
          auditActionMap[result.action.actionType] || 'AI_ACTION_CONFIRMED',
          targetType,
          targetId,
          result.action.summary
        );

        res.json({
          ok: true,
          ...result,
          summary: await getInventorySummary(),
        });
      } catch (err) {
        if (err instanceof DataStoreError || err instanceof InventoryError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to confirm AI action.',
        });
      }
    })
  );

  app.post(
    '/api/admin/ai-assistant/cancel',
    asyncHandler(async (req: AdminRequest, res) => {
      const { actionId } = req.body as { actionId?: string };
      if (!actionId) {
        res.status(400).json({ error: 'actionId is required.' });
        return;
      }
      try {
        const action = await cancelAiAdminAction(actionId);
        res.json({ ok: true, action });
      } catch (err) {
        if (err instanceof DataStoreError || err instanceof InventoryError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to cancel AI action.',
        });
      }
    })
  );

  // ==========================================
  // ADMIN BACKUPS, R2 STORAGE & GOOGLE DRIVE RESTORE APIs
  // ==========================================
  app.get(
    '/api/admin/backups/status',
    asyncHandler(async (_req: AdminRequest, res) => {
      const store = getDataStore();
      const [firebase, r2, googleDrive, lockStatus, backupHistory] = await Promise.all([
        checkFirebaseConnectivity(),
        checkAllR2Health(),
        getGoogleDriveConnectionSummary(),
        store.getBackupLockStatus(),
        store.listBackupLogs(30),
      ]);
      const schedInfo = getBackupSchedulerInfo();
      const lastSuccessfulBackup =
        backupHistory.find((b) => b.status === 'completed' || b.status === 'partial') || null;
      const backupRunning = Boolean(lockStatus?.locked);

      res.json({
        firebase,
        r2,
        googleDrive,
        scheduler: {
          cronSecretConfigured: schedInfo.cronSecretConfigured,
          inProcessEnabled: schedInfo.inProcessEnabled,
          cronTimeUtc: schedInfo.cronTimeUtc,
          renderFreeSleepWarning: Boolean(process.env.RENDER) && schedInfo.inProcessEnabled,
          backupRunning,
          lockHolder: backupRunning ? lockStatus?.holder : undefined,
          lockExpiresAt: backupRunning ? lockStatus?.expiresAt : undefined,
        },
        lastSuccessfulBackup,
        backupHistory,
      });
    })
  );

  app.post(
    '/api/admin/backups/google-drive/auth-url',
    asyncHandler(async (req: AdminRequest, res) => {
      try {
        const adminEmail = req.adminUser?.email || 'admin';
        const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)
          ?.split(',')[0]
          ?.trim();
        const proto = forwardedProto || req.protocol;
        const host = req.get('host');
        const reqOrigin = host ? `${proto}://${host}` : undefined;
        const { authUrl } = await createGoogleDriveAuthUrl(adminEmail, reqOrigin);
        res.json({
          ok: true,
          authUrl,
          requiredOwnerEmail: REQUIRED_OWNER_DRIVE_EMAIL,
        });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to start Google Drive OAuth flow.',
        });
      }
    })
  );

  app.post(
    '/api/admin/backups/google-drive/disconnect',
    asyncHandler(async (req: AdminRequest, res) => {
      await disconnectGoogleDrive();
      await recordAuditLog(
        req,
        'GOOGLE_DRIVE_DISCONNECTED',
        'backup_storage',
        REQUIRED_OWNER_DRIVE_EMAIL,
        'Revoked and removed encrypted Google Drive refresh token.'
      );
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/admin/backups/run',
    asyncHandler(async (req: AdminRequest, res) => {
      try {
        const backup = await runFullBackupToGoogleDrive({
          trigger: 'manual',
          triggeredBy: req.adminUser?.email || 'admin',
        });
        await recordAuditLog(
          req,
          'MANUAL_BACKUP_COMPLETED',
          'backup_storage',
          backup.id,
          `Status=${backup.status}, Invoices=${backup.invoicesArchivedCount}, R2Pub=${backup.r2PublicFilesArchivedCount}, R2Priv=${backup.r2PrivateFilesArchivedCount}`
        );
        res.json({
          ok: backup.status === 'completed' || backup.status === 'partial',
          backup,
        });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Google Drive backup failed.',
        });
      }
    })
  );

  app.get(
    '/api/admin/backups/files',
    asyncHandler(async (_req: AdminRequest, res) => {
      try {
        const files = await listDriveBackupFiles();
        res.json({ ok: true, files });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to list Google Drive backup files.',
        });
      }
    })
  );

  app.post(
    '/api/admin/backups/restore/verify',
    asyncHandler(async (req: AdminRequest, res) => {
      const fileId = String(req.body?.fileId || '').trim();
      if (!fileId) {
        res.status(400).json({ error: 'fileId is required.' });
        return;
      }
      try {
        const verified = await verifyAndPrepareDriveRestore(fileId);
        res.json({
          ok: true,
          fileId: verified.fileId,
          filename: verified.filename,
          gzipSha256: verified.gzipSha256,
          rawJsonSha256: verified.rawJsonSha256,
          expectedSha256Matched: verified.expectedSha256Matched,
          exportedAt: verified.exportedAt,
          projectId: verified.projectId,
          databaseId: verified.databaseId,
          counts: verified.counts,
        });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to verify Google Drive backup archive.',
        });
      }
    })
  );

  app.post(
    '/api/admin/backups/restore/execute',
    asyncHandler(async (req: AdminRequest, res) => {
      const fileId = String(req.body?.fileId || '').trim();
      const includeAdminAccounts = Boolean(req.body?.includeAdminAccounts);
      if (!fileId) {
        res.status(400).json({ error: 'fileId is required.' });
        return;
      }
      try {
        const result = await executeDriveRestore(fileId, { includeAdminAccounts });
        await recordAuditLog(
          req,
          'FIRESTORE_RESTORE_EXECUTED',
          'backup_storage',
          fileId,
          `Restored snapshot ${result.filename} (exported ${result.exportedAt}, sha256=${result.gzipSha256.slice(0, 12)})`
        );
        res.json({
          ok: true,
          ...result,
        });
      } catch (err) {
        if (err instanceof DataStoreError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Restore from Google Drive backup failed.',
        });
      }
    })
  );

  // ==========================================
  // THARUN AI ASSISTANT (Grounded in Live Firestore/DataStore + Admin Controls)
  // ==========================================
  app.post(
    '/api/ai/chat',
    aiRateLimit,
    asyncHandler(async (req, res) => {
      const store = getDataStore();
      const aiSettings = await store.getAiSettingsRow();
      if (!aiSettings.enabled) {
        res.status(503).json({
          error: 'Tharun AI Assistant is currently disabled by the store administrator.',
        });
        return;
      }

      if (!(process.env.GEMINI_API_KEY || '').trim()) {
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
        const [allProducts, categories, settings] = await Promise.all([
          store.listProducts(),
          store.listCategories(),
          store.getStoreSettingsRow(),
        ]);
        const eligibleProducts = aiSettings.strictVerifiedOnly
          ? allProducts.filter((p) => !p.isSampleData)
          : allProducts;
        const mentionedProducts = new Map<string, ReturnType<typeof sanitizeProductForAi>>();

        const executeTool = async (name: string, args: Record<string, unknown>) => {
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
            await store.insertUnansweredQuestion({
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

          const toolParts = await Promise.all(
            calls.map(async (call) => ({
              functionResponse: {
                id: call.id,
                name: call.name,
                response: await executeTool(call.name || '', (call.args || {}) as Record<string, unknown>),
              },
            }))
          );

          contents.push({
            role: 'user',
            parts: toolParts,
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
    })
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof DataStoreError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error.';
    console.error('Unhandled API error:', message);
    res.status(500).json({ error: message });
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

  const HOST = CLI_HOST || process.env.HOST || '0.0.0.0';
  const server = app.listen(PORT, HOST, () => {
    console.log(`Tharun Scientific server listening on http://${HOST}:${PORT}`);
  });
  server.on('error', (err) => {
    console.error(`HTTP server listen error on ${HOST}:${PORT}:`, err);
    process.exit(1);
  });

  const stopBackupScheduler = startInProcessBackupScheduler();

  const shutdown = () => {
    stopBackupScheduler();
    server.close(() => {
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
