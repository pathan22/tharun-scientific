import crypto from 'crypto';
import * as legacyDb from './db.ts';
import {
  getAdminFirestore,
  getConfiguredDatabaseId,
  getConfiguredProjectId,
  isFirebaseAdminConfigured,
} from './firebaseAdmin.ts';
import {
  computeInventoryStatus,
  DataStoreError,
  FirestoreDataStore,
  normalizeBarcodeString,
  type AdminAccountRecord,
  type AdminSessionRecord,
  type BackupLockRecord,
  type BackupOAuthStateRecord,
  type CatalogueDocWithStorageKey,
  type EncryptedGoogleDriveAuthRecord,
  type FirestoreLike,
  type FullBackupSnapshot,
  type OrderRecordWithProofFile,
  type StockImportBatchRecord,
  type UploadedAssetWithStorageKey,
} from './firestoreDb.ts';
import { normalizeDeliveryCharge, normalizeGstRate, roundCurrency } from '../src/utils/pricing.ts';
import type {
  AiAdminAction,
  AiSettings,
  AiStockProposal,
  AuditLogEntry,
  BackupLogEntry,
  Banner,
  CartItem,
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

export { DataStoreError, computeInventoryStatus, normalizeBarcodeString };
export type {
  AdminAccountRecord,
  AdminSessionRecord,
  BackupLockRecord,
  BackupOAuthStateRecord,
  CatalogueDocWithStorageKey,
  EncryptedGoogleDriveAuthRecord,
  FullBackupSnapshot,
  OrderRecordWithProofFile,
  StockImportBatchRecord,
  UploadedAssetWithStorageKey,
};

export type AppDataStore = Pick<
  FirestoreDataStore,
  | 'invalidateCache'
  | 'seedDatabaseIfEmpty'
  | 'getOrCreateServerConfig'
  | 'getServerConfigValue'
  | 'setServerConfigValue'
  | 'listProducts'
  | 'getProductById'
  | 'findProductByIdentifier'
  | 'isSkuTaken'
  | 'isBarcodeTaken'
  | 'generateUniqueSku'
  | 'generateUniqueCode128Barcode'
  | 'upsertProductRow'
  | 'batchUpsertProducts'
  | 'deleteProductRow'
  | 'ensureAllProductsHaveSkusAndBarcodes'
  | 'regenerateProductBarcodes'
  | 'listCategories'
  | 'upsertCategoryRow'
  | 'deleteCategoryRow'
  | 'listBanners'
  | 'upsertBannerRow'
  | 'deleteBannerRow'
  | 'listReviews'
  | 'insertReviewRow'
  | 'getStoreSettingsRow'
  | 'saveStoreSettingsRow'
  | 'getWebsiteContentRow'
  | 'saveWebsiteContentRow'
  | 'getAiSettingsRow'
  | 'saveAiSettingsRow'
  | 'insertUnansweredQuestion'
  | 'listUnansweredQuestions'
  | 'resolveUnansweredQuestion'
  | 'insertEnquiry'
  | 'listEnquiries'
  | 'updateEnquiryRow'
  | 'getCustomerByUid'
  | 'upsertCustomerRow'
  | 'listCustomers'
  | 'setCustomerDisabled'
  | 'updateCustomerProfileFields'
  | 'listUserAddresses'
  | 'saveUserAddress'
  | 'deleteUserAddress'
  | 'listUserCart'
  | 'setUserCartItem'
  | 'clearUserCart'
  | 'isInvoiceNumberTaken'
  | 'listInvoiceAuditLogs'
  | 'insertInvoiceAuditLog'
  | 'listOrders'
  | 'getOrderById'
  | 'placeOrderAtomic'
  | 'updateOrderStatusAtomic'
  | 'updateOrderInvoiceAtomic'
  | 'getOrderPaymentProofFile'
  | 'attachOrderPaymentProof'
  | 'updateOrderPaymentStatusManual'
  | 'softDeleteOrderAtomic'
  | 'restoreOrderAtomic'
  | 'syncMissingInventoryRows'
  | 'listInventoryWithProducts'
  | 'getInventoryByProductOrSku'
  | 'getInventorySummary'
  | 'listStockMovements'
  | 'applyInventoryMutation'
  | 'syncProductInventoryOnSave'
  | 'getOfflineSaleById'
  | 'listOfflineSales'
  | 'recordOfflineSaleAtomic'
  | 'ensureOfflineSaleInvoiceAtomic'
  | 'setOfflineSaleInvoicePdfKey'
  | 'getExistingImportBatchByHash'
  | 'listRecentInventoryImportBatches'
  | 'commitStockImportAtomic'
  | 'insertAiStockProposal'
  | 'confirmAiStockProposalAtomic'
  | 'cancelAiStockProposal'
  | 'insertAiAdminAction'
  | 'getAiAdminAction'
  | 'confirmAiAdminActionAtomic'
  | 'cancelAiAdminAction'
  | 'insertCatalogueDocument'
  | 'getCatalogueDocumentById'
  | 'updateCatalogueDocumentMeta'
  | 'listCatalogueDocuments'
  | 'insertUploadedAsset'
  | 'getUploadedAssetById'
  | 'listUploadedAssets'
  | 'deleteUploadedAsset'
  | 'getClaimedAdminAccount'
  | 'saveAdminAccountAtomic'
  | 'insertAdminSession'
  | 'getAdminSession'
  | 'deleteAdminSession'
  | 'clearAllAdminSessions'
  | 'insertAuditLog'
  | 'listAuditLogs'
  | 'getGoogleDriveAuthRecord'
  | 'saveGoogleDriveAuthRecord'
  | 'deleteGoogleDriveAuthRecord'
  | 'saveBackupOAuthState'
  | 'consumeBackupOAuthState'
  | 'acquireBackupLock'
  | 'releaseBackupLock'
  | 'getBackupLockStatus'
  | 'saveBackupLog'
  | 'listBackupLogs'
  | 'exportAllBusinessData'
  | 'restoreBusinessSnapshot'
  | 'saveR2CleanupTask'
  | 'getR2CleanupTaskById'
  | 'getPendingR2CleanupTaskByProductId'
  | 'listR2CleanupTasks'
  | 'listOrderTasks'
  | 'getOrderTaskById'
  | 'getOrderTaskByLinkedOrderId'
  | 'saveOrderTask'
  | 'deleteOrderTask'
  | 'listPurchaseOrders'
  | 'getPurchaseOrderById'
  | 'savePurchaseOrder'
  | 'deletePurchaseOrder'
>;

/**
 * Non-production dev preview fallback ONLY.
 * Never used when NODE_ENV === 'production' or when Firebase Admin credentials are configured.
 */
class SqlitePreviewFallbackStore implements AppDataStore {
  private extraTablesInitialized = false;

  private ensureExtraTables() {
    if (this.extraTablesInitialized) return;
    legacyDb.db.exec(`
      CREATE TABLE IF NOT EXISTS backup_logs (
        id TEXT PRIMARY KEY,
        startedAt TEXT NOT NULL,
        jsonPayload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS backup_oauth_states (
        nonce TEXT PRIMARY KEY,
        jsonPayload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS customer_addresses (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        jsonPayload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS customer_cart (
        userId TEXT NOT NULL,
        productId TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY (userId, productId)
      );
      CREATE TABLE IF NOT EXISTS order_tasks (
        id TEXT PRIMARY KEY,
        linkedOrderId TEXT DEFAULT '',
        updatedAt TEXT NOT NULL,
        jsonPayload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS purchase_orders (
        id TEXT PRIMARY KEY,
        poNumber TEXT NOT NULL,
        poDate TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        jsonPayload TEXT NOT NULL
      );
    `);
    this.extraTablesInitialized = true;
  }

  invalidateCache() {
    // SQLite reads directly
  }

  async seedDatabaseIfEmpty(): Promise<void> {
    this.ensureExtraTables();
    legacyDb.seedDatabaseIfEmpty();
  }

  async getOrCreateServerConfig(key: string, generator: () => string): Promise<string> {
    return legacyDb.getOrCreateServerConfig(key, generator);
  }

  async getServerConfigValue(key: string): Promise<string | null> {
    const row = legacyDb.db
      .prepare('SELECT value FROM server_config WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  async setServerConfigValue(key: string, value: string): Promise<void> {
    legacyDb.db
      .prepare('INSERT OR REPLACE INTO server_config (key, value) VALUES (?, ?)')
      .run(key, value);
  }

  async listProducts(): Promise<Product[]> {
    return legacyDb.listProducts();
  }

  async getProductById(id: string): Promise<Product | null> {
    return legacyDb.getProductById(id);
  }

  async findProductByIdentifier(identifier: string): Promise<Product | null> {
    return legacyDb.findProductByIdentifier(identifier);
  }

  async isSkuTaken(sku: string, excludeProductId?: string): Promise<boolean> {
    return legacyDb.isSkuTaken(sku, excludeProductId);
  }

  async isBarcodeTaken(barcode: string, excludeProductId?: string): Promise<boolean> {
    return legacyDb.isBarcodeTaken(barcode, excludeProductId);
  }

  async generateUniqueSku(categoryId?: string, usedLowerSkus?: Set<string>): Promise<string> {
    return legacyDb.generateUniqueSku(categoryId, usedLowerSkus);
  }

  async generateUniqueCode128Barcode(usedLowerBarcodes?: Set<string>): Promise<string> {
    return legacyDb.generateUniqueCode128Barcode(usedLowerBarcodes);
  }

  async upsertProductRow(p: Product): Promise<void> {
    legacyDb.upsertProductRow(p);
  }

  async batchUpsertProducts(products: Product[]): Promise<void> {
    legacyDb.batchUpsertProducts(products);
  }

  async deleteProductRow(id: string): Promise<void> {
    legacyDb.deleteProductRow(id);
    legacyDb.db.prepare('DELETE FROM inventory WHERE productId = ?').run(id);
  }

  async ensureAllProductsHaveSkusAndBarcodes() {
    return legacyDb.ensureAllProductsHaveSkusAndBarcodes();
  }

  async regenerateProductBarcodes(productIds: string[]): Promise<number> {
    let regeneratedCount = 0;
    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      const updateStmt = legacyDb.db.prepare('UPDATE products SET barcode = ? WHERE id = ?');
      for (const rawId of productIds.slice(0, 200)) {
        const existing = legacyDb.getProductById(String(rawId));
        if (!existing) continue;
        const nextBc = legacyDb.generateUniqueCode128Barcode();
        updateStmt.run(nextBc, existing.id);
        regeneratedCount += 1;
      }
      legacyDb.db.exec('COMMIT');
      return regeneratedCount;
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async listCategories(): Promise<Category[]> {
    return legacyDb.listCategories();
  }

  async upsertCategoryRow(c: Category): Promise<void> {
    legacyDb.upsertCategoryRow(c);
  }

  async deleteCategoryRow(id: string): Promise<void> {
    legacyDb.deleteCategoryRow(id);
  }

  async listBanners(): Promise<Banner[]> {
    return legacyDb.listBanners();
  }

  async upsertBannerRow(b: Banner): Promise<void> {
    legacyDb.upsertBannerRow(b);
  }

  async deleteBannerRow(id: string): Promise<void> {
    legacyDb.deleteBannerRow(id);
  }

  async listReviews(): Promise<Review[]> {
    return legacyDb.listReviews();
  }

  async insertReviewRow(r: Review): Promise<void> {
    legacyDb.insertReviewRow(r);
  }

  async getStoreSettingsRow(): Promise<StoreSettings> {
    return legacyDb.getStoreSettingsRow();
  }

  async saveStoreSettingsRow(s: StoreSettings): Promise<void> {
    legacyDb.saveStoreSettingsRow(s);
  }

  async getWebsiteContentRow(): Promise<WebsiteContent> {
    return legacyDb.getWebsiteContentRow();
  }

  async saveWebsiteContentRow(w: WebsiteContent): Promise<void> {
    legacyDb.saveWebsiteContentRow(w);
  }

  async getAiSettingsRow(): Promise<AiSettings> {
    return legacyDb.getAiSettingsRow();
  }

  async saveAiSettingsRow(a: AiSettings): Promise<void> {
    legacyDb.saveAiSettingsRow(a);
  }

  async insertUnansweredQuestion(q: UnansweredQuestion): Promise<void> {
    legacyDb.insertUnansweredQuestion(q);
  }

  async listUnansweredQuestions(): Promise<UnansweredQuestion[]> {
    return legacyDb.listUnansweredQuestions();
  }

  async resolveUnansweredQuestion(id: string, status: 'open' | 'resolved'): Promise<void> {
    legacyDb.resolveUnansweredQuestion(id, status);
  }

  async insertEnquiry(e: CustomerEnquiry): Promise<void> {
    legacyDb.insertEnquiry(e);
  }

  async listEnquiries(): Promise<CustomerEnquiry[]> {
    return legacyDb.listEnquiries();
  }

  async updateEnquiryRow(
    id: string,
    status: CustomerEnquiry['status'],
    adminNotes: string
  ): Promise<void> {
    legacyDb.updateEnquiryRow(id, status, adminNotes);
  }

  async getCustomerByUid(uid: string): Promise<UserProfile | null> {
    const r = legacyDb.db.prepare('SELECT * FROM customers WHERE uid = ?').get(uid) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      uid: String(r.uid),
      displayName: String(r.displayName),
      email: String(r.email),
      phone: r.phone ? String(r.phone) : undefined,
      institutionName: r.institutionName ? String(r.institutionName) : undefined,
      gstNumber: r.gstNumber ? String(r.gstNumber) : undefined,
      isDisabled: Boolean(r.isDisabled),
      createdAt: String(r.createdAt),
      updatedAt: String(r.updatedAt),
    };
  }

  async upsertCustomerRow(c: UserProfile): Promise<void> {
    legacyDb.upsertCustomerRow(c);
  }

  async listCustomers(): Promise<UserProfile[]> {
    return legacyDb.listCustomers();
  }

  async setCustomerDisabled(uid: string, disabled: boolean): Promise<void> {
    legacyDb.setCustomerDisabled(uid, disabled);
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
    const prev = await this.getCustomerByUid(uid);
    const now = new Date().toISOString();
    const nextProfile: UserProfile = {
      uid,
      displayName: updates.displayName.trim() || prev?.displayName || 'Customer',
      email: updates.email.trim() || prev?.email || '',
      phone: (updates.phone ?? '').trim() || undefined,
      institutionName: (updates.institutionName ?? '').trim() || undefined,
      gstNumber: (updates.gstNumber ?? '').trim() || undefined,
      isDisabled: Boolean(prev?.isDisabled),
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    };
    legacyDb.db
      .prepare(
        `INSERT INTO customers (uid, displayName, email, phone, institutionName, gstNumber, isDisabled, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           displayName = excluded.displayName,
           email = excluded.email,
           phone = excluded.phone,
           institutionName = excluded.institutionName,
           gstNumber = excluded.gstNumber,
           updatedAt = excluded.updatedAt`
      )
      .run(
        nextProfile.uid,
        nextProfile.displayName,
        nextProfile.email,
        nextProfile.phone || '',
        nextProfile.institutionName || '',
        nextProfile.gstNumber || '',
        nextProfile.isDisabled ? 1 : 0,
        nextProfile.createdAt,
        nextProfile.updatedAt
      );
    return nextProfile;
  }

  async listUserAddresses(uid: string): Promise<SavedAddress[]> {
    this.ensureExtraTables();
    const rows = legacyDb.db
      .prepare('SELECT jsonPayload FROM customer_addresses WHERE userId = ? ORDER BY createdAt DESC')
      .all(uid) as Array<{ jsonPayload: string }>;
    return rows.map((r) => JSON.parse(r.jsonPayload) as SavedAddress);
  }

  async saveUserAddress(uid: string, address: SavedAddress): Promise<SavedAddress> {
    this.ensureExtraTables();
    const cleanId = address.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || `addr-${Date.now()}`;
    const record: SavedAddress = {
      ...address,
      id: cleanId,
      userId: uid,
      createdAt: address.createdAt || new Date().toISOString(),
    };
    legacyDb.db
      .prepare(
        'INSERT OR REPLACE INTO customer_addresses (id, userId, createdAt, jsonPayload) VALUES (?, ?, ?, ?)'
      )
      .run(cleanId, uid, record.createdAt, JSON.stringify(record));
    return record;
  }

  async deleteUserAddress(uid: string, addressId: string): Promise<void> {
    this.ensureExtraTables();
    const cleanId = addressId.replace(/[^a-zA-Z0-9_-]/g, '-');
    legacyDb.db
      .prepare('DELETE FROM customer_addresses WHERE id = ? AND userId = ?')
      .run(cleanId, uid);
  }

  async listUserCart(uid: string): Promise<CartItem[]> {
    this.ensureExtraTables();
    const rows = legacyDb.db
      .prepare('SELECT productId, quantity, updatedAt FROM customer_cart WHERE userId = ?')
      .all(uid) as Array<{ productId: string; quantity: number; updatedAt: string }>;
    return rows.map((r) => ({
      productId: String(r.productId),
      quantity: Math.max(1, Number(r.quantity) || 1),
      updatedAt: String(r.updatedAt),
    }));
  }

  async setUserCartItem(uid: string, productId: string, quantity: number): Promise<void> {
    this.ensureExtraTables();
    const cleanProdId = productId.replace(/[^a-zA-Z0-9_-]/g, '-');
    if (!cleanProdId) return;
    if (quantity <= 0) {
      legacyDb.db
        .prepare('DELETE FROM customer_cart WHERE userId = ? AND productId = ?')
        .run(uid, cleanProdId);
      return;
    }
    legacyDb.db
      .prepare(
        'INSERT OR REPLACE INTO customer_cart (userId, productId, quantity, updatedAt) VALUES (?, ?, ?, ?)'
      )
      .run(uid, cleanProdId, Math.min(999, Math.max(1, Math.floor(quantity))), new Date().toISOString());
  }

  async clearUserCart(uid: string): Promise<void> {
    this.ensureExtraTables();
    legacyDb.db.prepare('DELETE FROM customer_cart WHERE userId = ?').run(uid);
  }

  async isInvoiceNumberTaken(invoiceNumber: string, excludeOrderId?: string): Promise<boolean> {
    return legacyDb.isInvoiceNumberTaken(invoiceNumber, excludeOrderId);
  }

  async listInvoiceAuditLogs(orderId: string): Promise<InvoiceAuditEntry[]> {
    return legacyDb.listInvoiceAuditLogs(orderId);
  }

  async insertInvoiceAuditLog(entry: InvoiceAuditEntry): Promise<void> {
    legacyDb.insertInvoiceAuditLog(entry);
  }

  async listOrders(userId?: string): Promise<OrderRecordWithProofFile[]> {
    return legacyDb.listOrders(userId);
  }

  async getOrderById(id: string): Promise<OrderRecordWithProofFile | null> {
    return legacyDb.getOrderById(id);
  }

  async placeOrderAtomic(
    order: Order,
    customerProfile: UserProfile
  ): Promise<OrderRecordWithProofFile> {
    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of order.items) {
        await this.applyInventoryMutationInCurrentSqliteTx({
          productIdOrSku: item.productId,
          operation: 'stock_out',
          quantity: item.quantity,
          reason: `Order ${order.orderNumber} placed`,
          referenceId: order.orderNumber,
          source: 'customer_order',
          performedBy: order.customerEmail || 'customer',
          movementTypeOverride: 'order_deduction',
        });
      }
      legacyDb.insertOrderRow(order);
      legacyDb.upsertCustomerRow(customerProfile);
      legacyDb.db.exec('COMMIT');
      return order;
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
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
    const existing = legacyDb.getOrderById(id);
    if (!existing) throw new DataStoreError('Order not found.', 404);

    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      legacyDb.updateOrderAdminRow(id, updates);
      if (existing.status !== 'Cancelled' && updates.status === 'Cancelled') {
        for (const item of existing.items) {
          const inv = await this.getInventoryByProductOrSku(item.productId);
          if (!inv) continue;
          await this.applyInventoryMutationInCurrentSqliteTx({
            productIdOrSku: item.productId,
            operation: 'stock_in',
            quantity: item.quantity,
            reason: `Order ${existing.orderNumber} cancelled`,
            referenceId: existing.orderNumber,
            source: 'customer_order',
            performedBy: actorEmail || 'system',
            movementTypeOverride: 'order_restore',
          });
        }
      } else if (existing.status === 'Cancelled' && updates.status !== 'Cancelled') {
        for (const item of existing.items) {
          await this.applyInventoryMutationInCurrentSqliteTx({
            productIdOrSku: item.productId,
            operation: 'stock_out',
            quantity: item.quantity,
            reason: `Order ${existing.orderNumber} placed`,
            referenceId: existing.orderNumber,
            source: 'customer_order',
            performedBy: actorEmail || 'admin',
            movementTypeOverride: 'order_deduction',
          });
        }
      }
      legacyDb.db.exec('COMMIT');
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
    const updated = legacyDb.getOrderById(id);
    if (!updated) throw new DataStoreError('Order not found.', 404);
    return updated;
  }

  async updateOrderInvoiceAtomic(
    id: string,
    updates: Parameters<FirestoreDataStore['updateOrderInvoiceAtomic']>[1],
    auditEntry: InvoiceAuditEntry
  ): Promise<OrderRecordWithProofFile> {
    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      legacyDb.updateOrderInvoiceRow(id, updates);
      legacyDb.insertInvoiceAuditLog(auditEntry);
      legacyDb.db.exec('COMMIT');
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : 'Failed to update invoice.';
      if (msg.toLowerCase().includes('unique')) {
        throw new DataStoreError(
          `Invoice Number "${updates.invoiceNumber}" is already assigned to another order.`,
          409
        );
      }
      throw err;
    }
    const updated = legacyDb.getOrderById(id);
    if (!updated) throw new DataStoreError('Order not found.', 404);
    return updated;
  }

  async getOrderPaymentProofFile(id: string): Promise<string | null> {
    return legacyDb.getOrderPaymentProofFile(id);
  }

  async attachOrderPaymentProof(
    id: string,
    updates: Parameters<FirestoreDataStore['attachOrderPaymentProof']>[1]
  ): Promise<void> {
    legacyDb.attachOrderPaymentProof(id, updates);
  }

  async updateOrderPaymentStatusManual(
    id: string,
    updates: Parameters<FirestoreDataStore['updateOrderPaymentStatusManual']>[1]
  ): Promise<void> {
    legacyDb.updateOrderPaymentStatusManual(id, updates);
  }

  async softDeleteOrderAtomic(
    id: string,
    adminEmail: string,
    reason = ''
  ): Promise<OrderRecordWithProofFile> {
    const existing = legacyDb.getOrderById(id);
    if (!existing) throw new DataStoreError('Order not found.', 404);
    if (existing.isDeleted) throw new DataStoreError('Order is already archived/deleted.', 400);
    legacyDb.softDeleteOrderRow(id, adminEmail, reason);
    const updated = legacyDb.getOrderById(id);
    if (!updated) throw new DataStoreError('Order not found.', 404);
    return updated;
  }

  async restoreOrderAtomic(id: string, adminEmail: string): Promise<OrderRecordWithProofFile> {
    const existing = legacyDb.getOrderById(id);
    if (!existing) throw new DataStoreError('Order not found.', 404);
    if (!existing.isDeleted) throw new DataStoreError('Order is already active.', 400);
    legacyDb.restoreOrderRow(id, adminEmail);
    const updated = legacyDb.getOrderById(id);
    if (!updated) throw new DataStoreError('Order not found.', 404);
    return updated;
  }

  async syncMissingInventoryRows(): Promise<void> {
    legacyDb.syncMissingInventoryRows();
  }

  async listInventoryWithProducts(): Promise<InventoryItem[]> {
    legacyDb.syncMissingInventoryRows();
    const rows = legacyDb.db
      .prepare(
        `SELECT p.id AS productId, p.sku, p.barcode, p.name AS productName, p.brand, p.categoryName,
                p.packagingSize, p.priceInr, p.stockQuantity, p.availability,
                i.totalQuantity, i.reservedQuantity, i.availableQuantity, i.minThreshold,
                i.status, i.lastUpdatedBy, COALESCE(i.updatedAt, p.updatedAt) AS updatedAt
         FROM products p LEFT JOIN inventory i ON i.productId = p.id
         ORDER BY COALESCE(i.updatedAt, p.updatedAt) DESC, p.name ASC`
      )
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      productId: String(r.productId),
      sku: String(r.sku),
      barcode: r.barcode ? String(r.barcode) : undefined,
      productName: String(r.productName),
      brand: String(r.brand || ''),
      categoryName: String(r.categoryName || ''),
      packagingSize: r.packagingSize ? String(r.packagingSize) : undefined,
      priceInr: Number(r.priceInr || 0),
      totalQuantity: Math.max(0, Number(r.totalQuantity ?? r.stockQuantity ?? 0)),
      reservedQuantity: Math.max(0, Number(r.reservedQuantity ?? 0)),
      availableQuantity: Math.max(0, Number(r.availableQuantity ?? r.stockQuantity ?? 0)),
      minThreshold: Math.max(0, Number(r.minThreshold ?? 5)),
      status: String(r.status || r.availability || 'out_of_stock') as Product['availability'],
      lastUpdatedBy: String(r.lastUpdatedBy || 'system'),
      updatedAt: String(r.updatedAt || ''),
    }));
  }

  async getInventoryByProductOrSku(identifier: string): Promise<InventoryItem | null> {
    const prod = legacyDb.findProductByIdentifier(identifier);
    if (!prod) return null;
    const list = await this.listInventoryWithProducts();
    return list.find((i) => i.productId === prod.id) || null;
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
    const rows = productId
      ? (legacyDb.db
          .prepare('SELECT * FROM stock_movements WHERE productId = ? ORDER BY createdAt DESC LIMIT ?')
          .all(productId, safeLimit) as Record<string, unknown>[])
      : (legacyDb.db
          .prepare('SELECT * FROM stock_movements ORDER BY createdAt DESC LIMIT ?')
          .all(safeLimit) as Record<string, unknown>[]);
    return rows.map((r) => ({
      id: String(r.id),
      productId: String(r.productId),
      sku: String(r.sku),
      productName: String(r.productName),
      movementType: String(r.movementType) as StockMovementType,
      quantityDelta: Number(r.quantityDelta),
      previousTotal: Number(r.previousTotal),
      newTotal: Number(r.newTotal),
      previousAvailable: Number(r.previousAvailable),
      newAvailable: Number(r.newAvailable),
      reason: String(r.reason || ''),
      referenceId: r.referenceId ? String(r.referenceId) : undefined,
      source: String(r.source || 'manual') as StockMovementSource,
      performedBy: String(r.performedBy || 'system'),
      createdAt: String(r.createdAt),
    }));
  }

  private async applyInventoryMutationInCurrentSqliteTx(
    params: Parameters<FirestoreDataStore['applyInventoryMutation']>[0]
  ): Promise<{ item: InventoryItem; movement: StockMovement }> {
    const existing = await this.getInventoryByProductOrSku(params.productIdOrSku);
    if (!existing) {
      throw new DataStoreError(`Product "${params.productIdOrSku}" not found in database.`, 404);
    }
    const intQty = Math.floor(params.quantity);
    if (!Number.isFinite(params.quantity) || intQty < 0) {
      throw new DataStoreError('Quantity must be a non-negative number.', 400);
    }
    if ((params.operation === 'stock_in' || params.operation === 'stock_out') && intQty <= 0) {
      throw new DataStoreError('Stock-In and Stock-Out quantities must be positive integers.', 400);
    }

    const prevTotal = existing.totalQuantity;
    const prevAvailable = existing.availableQuantity;
    const reserved = existing.reservedQuantity;
    let nextThreshold =
      params.minThreshold !== undefined ? Math.floor(params.minThreshold) : existing.minThreshold;
    let newTotal = prevTotal;
    let movementType: StockMovementType = params.movementTypeOverride || 'adjustment';

    if (params.operation === 'stock_in') {
      newTotal = prevTotal + intQty;
      movementType = params.movementTypeOverride || 'stock_in';
    } else if (params.operation === 'stock_out') {
      if (intQty > prevAvailable) {
        throw new DataStoreError(
          `Insufficient available stock for ${existing.productName} (${existing.sku}). Requested ${intQty}, available ${prevAvailable}.`,
          400
        );
      }
      newTotal = prevTotal - intQty;
      movementType = params.movementTypeOverride || 'stock_out';
    } else if (params.operation === 'set_quantity') {
      if (intQty < reserved) {
        throw new DataStoreError(
          `Total stock cannot be less than reserved quantity (${reserved}) for ${existing.sku}.`,
          400
        );
      }
      newTotal = intQty;
      movementType = params.movementTypeOverride || 'adjustment';
    } else if (params.operation === 'set_threshold') {
      nextThreshold = intQty;
      movementType = params.movementTypeOverride || 'threshold_update';
    }

    const newAvailable = Math.max(0, newTotal - reserved);
    const nextStatus = computeInventoryStatus(
      newAvailable,
      nextThreshold,
      params.operation === 'set_threshold' ? existing.status : undefined
    );
    const now = new Date().toISOString();

    legacyDb.db
      .prepare(
        `INSERT INTO inventory (productId, sku, totalQuantity, reservedQuantity, availableQuantity, minThreshold, status, lastUpdatedBy, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(productId) DO UPDATE SET
           sku=excluded.sku, totalQuantity=excluded.totalQuantity, reservedQuantity=excluded.reservedQuantity,
           availableQuantity=excluded.availableQuantity, minThreshold=excluded.minThreshold,
           status=excluded.status, lastUpdatedBy=excluded.lastUpdatedBy, updatedAt=excluded.updatedAt`
      )
      .run(
        existing.productId,
        existing.sku,
        newTotal,
        reserved,
        newAvailable,
        nextThreshold,
        nextStatus,
        params.performedBy,
        now
      );

    legacyDb.db
      .prepare('UPDATE products SET stockQuantity = ?, availability = ?, updatedAt = ? WHERE id = ?')
      .run(newAvailable, nextStatus, now, existing.productId);

    const movement: StockMovement = {
      id: `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      productId: existing.productId,
      sku: existing.sku,
      productName: existing.productName,
      movementType,
      quantityDelta: newTotal - prevTotal,
      previousTotal: prevTotal,
      newTotal,
      previousAvailable: prevAvailable,
      newAvailable,
      reason: (params.reason || '').trim().slice(0, 300),
      referenceId: (params.referenceId || '').trim().slice(0, 120) || undefined,
      source: params.source,
      performedBy: params.performedBy,
      createdAt: now,
    };

    legacyDb.db
      .prepare(
        `INSERT INTO stock_movements (id, productId, sku, productName, movementType, quantityDelta, previousTotal, newTotal, previousAvailable, newAvailable, reason, referenceId, source, performedBy, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        movement.id,
        movement.productId,
        movement.sku,
        movement.productName,
        movement.movementType,
        movement.quantityDelta,
        movement.previousTotal,
        movement.newTotal,
        movement.previousAvailable,
        movement.newAvailable,
        movement.reason,
        movement.referenceId || '',
        movement.source,
        movement.performedBy,
        movement.createdAt
      );

    return {
      item: {
        ...existing,
        totalQuantity: newTotal,
        availableQuantity: newAvailable,
        minThreshold: nextThreshold,
        status: nextStatus,
        lastUpdatedBy: params.performedBy,
        updatedAt: now,
      },
      movement,
    };
  }

  async applyInventoryMutation(
    params: Parameters<FirestoreDataStore['applyInventoryMutation']>[0]
  ): Promise<{ item: InventoryItem; movement: StockMovement }> {
    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      const out = await this.applyInventoryMutationInCurrentSqliteTx(params);
      legacyDb.db.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async syncProductInventoryOnSave(
    product: Product,
    performedBy: string,
    source: StockMovementSource = 'manual'
  ): Promise<void> {
    const existingInv = legacyDb.db
      .prepare(
        'SELECT totalQuantity, reservedQuantity, availableQuantity, minThreshold FROM inventory WHERE productId = ?'
      )
      .get(product.id) as
      | {
          totalQuantity: number;
          reservedQuantity: number;
          availableQuantity: number;
          minThreshold: number;
        }
      | undefined;

    const targetQty = Math.max(0, Math.floor(Number(product.stockQuantity) || 0));
    const now = new Date().toISOString();
    if (!existingInv) {
      const status = computeInventoryStatus(targetQty, 5, product.availability);
      legacyDb.db
        .prepare(
          `INSERT INTO inventory (productId, sku, totalQuantity, reservedQuantity, availableQuantity, minThreshold, status, lastUpdatedBy, updatedAt)
           VALUES (?, ?, ?, 0, ?, 5, ?, ?, ?)`
        )
        .run(product.id, product.sku, targetQty, targetQty, status, performedBy, now);
      return;
    }
    const reserved = Math.max(0, Number(existingInv.reservedQuantity || 0));
    const minThreshold = Math.max(0, Number(existingInv.minThreshold ?? 5));
    const newTotal = targetQty + reserved;
    const status = computeInventoryStatus(targetQty, minThreshold, product.availability);
    legacyDb.db
      .prepare(
        'UPDATE inventory SET sku = ?, totalQuantity = ?, availableQuantity = ?, status = ?, lastUpdatedBy = ?, updatedAt = ? WHERE productId = ?'
      )
      .run(product.sku, newTotal, targetQty, status, performedBy, now, product.id);
  }

  async getOfflineSaleById(id: string): Promise<OfflineSaleRecord | null> {
    return legacyDb.getOfflineSaleById(id);
  }

  async listOfflineSales(limit = 200): Promise<OfflineSaleRecord[]> {
    return legacyDb.listOfflineSales(limit);
  }

  async recordOfflineSaleAtomic(
    params: Parameters<FirestoreDataStore['recordOfflineSaleAtomic']>[0]
  ): Promise<{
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

    const cleanDiscPct =
      transactionType === 'sale'
        ? roundCurrency(Math.max(0, Math.min(100, Number(discountPercent) || 0)))
        : 0;

    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      let relatedReceipt = '';
      if (relatedSaleId.trim()) {
        const refSale = legacyDb.getOfflineSaleById(relatedSaleId.trim());
        if (!refSale) throw new DataStoreError('Referenced offline sale record not found.', 404);
        relatedReceipt = refSale.receiptNumber;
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
        const prod = legacyDb.findProductByIdentifier(ident);
        if (!prod) {
          throw new DataStoreError(`Product "${ident}" not found in database.`, 404);
        }
        const existingEntry = mergedByProductId.get(prod.id);
        if (existingEntry) {
          const nextQty = existingEntry.quantity + qty;
          if (nextQty > 100000) {
            throw new DataStoreError(
              `Combined quantity for ${prod.name} (${prod.sku}) exceeds limit.`,
              400
            );
          }
          existingEntry.quantity = nextQty;
        } else {
          mergedByProductId.set(prod.id, { prod, quantity: qty });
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

      const operation =
        transactionType === 'sale'
          ? 'stock_out'
          : transactionType === 'return'
          ? 'stock_in'
          : correctionDirection === 'deduct'
          ? 'stock_out'
          : 'stock_in';
      const movementTypeOverride: StockMovementType =
        transactionType === 'sale'
          ? 'offline_sale'
          : transactionType === 'return'
          ? 'offline_return'
          : 'offline_correction';
      const prefix =
        transactionType === 'sale' ? 'OFF' : transactionType === 'return' ? 'RET' : 'COR';
      const receiptNumber = `${prefix}-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}${Math.floor(10 + Math.random() * 89)}`;
      const totalQty = mergedLines.reduce((acc, l) => acc + l.quantity, 0);
      const isMulti = mergedLines.length > 1;
      const cleanReason =
        reason.trim() ||
        (transactionType === 'sale'
          ? isMulti
            ? `Quick Offline Sale (${paymentMode.toUpperCase()} · ${mergedLines.length} SKUs)`
            : `Quick Offline Sale (${paymentMode.toUpperCase()})`
          : transactionType === 'return'
          ? relatedReceipt
            ? `Customer return for ${relatedReceipt}`
            : 'Offline customer return'
          : `Stock mistake correction (${correctionDirection === 'deduct' ? '-' : '+'}${totalQty})`);

      const performedBy = adminUsername ? `${adminUsername} (${adminEmail})` : adminEmail;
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

      for (const line of mergedLines) {
        const mut = await this.applyInventoryMutationInCurrentSqliteTx({
          productIdOrSku: line.prod.id,
          operation,
          quantity: line.quantity,
          reason: cleanReason,
          referenceId: receiptNumber,
          source: 'offline_sale',
          performedBy,
          movementTypeOverride,
        });

        updatedItems.push(mut.item);
        createdMovements.push(mut.movement);

        const unitPriceInr = roundCurrency(Math.max(0, line.prod.priceInr));
        const grossInr = roundCurrency(unitPriceInr * line.quantity);
        const lineDiscAmt =
          cleanDiscPct > 0 ? roundCurrency((grossInr * cleanDiscPct) / 100) : 0;
        const lineTaxableInr =
          transactionType === 'correction'
            ? 0
            : roundCurrency(Math.max(0, grossInr - lineDiscAmt));
        const lineGstRate = effectiveGstApplied ? normalizeGstRate(line.prod.gstRate, 0) : 0;
        const lineGstInr =
          effectiveGstApplied && lineGstRate > 0 && transactionType === 'sale'
            ? roundCurrency((lineTaxableInr * lineGstRate) / 100)
            : 0;

        totalGrossInr = roundCurrency(totalGrossInr + grossInr);
        totalDiscountAmountInr = roundCurrency(totalDiscountAmountInr + lineDiscAmt);
        totalSubtotalInr = roundCurrency(totalSubtotalInr + lineTaxableInr);
        totalGstInr = roundCurrency(totalGstInr + lineGstInr);
        totalPrevAvailable += mut.movement.previousAvailable;
        totalNewAvailable += mut.movement.newAvailable;
        totalStockDelta += mut.movement.quantityDelta;

        if (transactionType !== 'correction') {
          lineSnapshots.push({
            productId: line.prod.id,
            sku: line.prod.sku,
            hsnCode: line.prod.hsnCode || undefined,
            name: line.prod.name,
            brand: line.prod.brand || '-',
            packagingSize: line.prod.packagingSize || '1 PK',
            quantity: line.quantity,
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

      const now = createdMovements[0].createdAt;
      let candidateInvoiceNumber = '';
      if (generateInvoice && transactionType === 'sale') {
        const istCompact = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        })
          .format(new Date(now))
          .replace(/-/g, '');
        let tries = 0;
        do {
          candidateInvoiceNumber = `OFF-INV-${istCompact}-${String(
            Math.floor(1000 + Math.random() * 9000)
          )}`;
          tries += 1;
        } while (legacyDb.isInvoiceNumberTaken(candidateInvoiceNumber) && tries < 8);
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

      const primaryProd = mergedLines[0].prod;
      const primaryItem = updatedItems[0];
      const primaryMov = createdMovements[0];

      const summaryProductName = isMulti
        ? `${primaryProd.name} + ${mergedLines.length - 1} more item${
            mergedLines.length - 1 === 1 ? '' : 's'
          }`
        : primaryItem.productName;
      const summarySku = isMulti
        ? `MULTI (${mergedLines.length} SKUs)`
        : primaryItem.sku;
      const summaryUnitPrice = isMulti
        ? totalQty > 0
          ? roundCurrency(totalGrossInr / totalQty)
          : 0
        : roundCurrency(Math.max(0, primaryProd.priceInr));

      const saleRecord: OfflineSaleRecord = {
        id: `offsale-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        receiptNumber,
        transactionType,
        productId: primaryItem.productId,
        sku: summarySku,
        barcode: isMulti ? undefined : primaryItem.barcode,
        productName: summaryProductName,
        unitPriceInr: summaryUnitPrice,
        quantity: totalQty,
        totalAmountInr: transactionType === 'correction' ? 0 : finalTotalInr,
        previousAvailable: isMulti ? totalPrevAvailable : primaryMov.previousAvailable,
        newAvailable: isMulti ? totalNewAvailable : primaryMov.newAvailable,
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
      legacyDb.insertOfflineSaleRow(saleRecord);
      legacyDb.db.exec('COMMIT');
      return {
        saleRecord,
        item: primaryItem,
        items: updatedItems,
        movement: primaryMov,
        movements: createdMovements,
      };
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async ensureOfflineSaleInvoiceAtomic(
    saleId: string,
    adminEmail: string
  ): Promise<{ sale: OfflineSaleRecord; created: boolean }> {
    const cleanId = saleId.trim();
    if (!cleanId) throw new DataStoreError('Offline sale ID is required.', 400);
    const current = legacyDb.getOfflineSaleById(cleanId);
    if (!current) throw new DataStoreError('Offline sale record not found.', 404);
    if (current.invoiceNumber?.trim()) {
      return { sale: current, created: false };
    }
    if (current.transactionType !== 'sale') {
      throw new DataStoreError(
        'Invoices can only be generated for completed offline sale transactions.',
        400
      );
    }

    const istCompact = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .format(new Date(current.createdAt || Date.now()))
      .replace(/-/g, '');

    let candidate = '';
    let tries = 0;
    do {
      candidate = `OFF-INV-${istCompact}-${String(Math.floor(1000 + Math.random() * 9000))}`;
      tries += 1;
    } while (legacyDb.isInvoiceNumberTaken(candidate) && tries < 8);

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

    legacyDb.updateOfflineSaleInvoiceRow(cleanId, {
      invoiceNumber: candidate,
      invoiceDate,
      invoiceGeneratedAt: now,
      invoiceGeneratedBy: adminEmail,
      itemsSnapshot,
    });
    const updated = legacyDb.getOfflineSaleById(cleanId);
    if (!updated) throw new DataStoreError('Offline sale not found after invoice generation.', 500);
    return { sale: updated, created: true };
  }

  async setOfflineSaleInvoicePdfKey(saleId: string, storageKey: string): Promise<void> {
    legacyDb.updateOfflineSaleInvoiceRow(saleId, { invoicePdfStorageKey: storageKey });
  }

  async getExistingImportBatchByHash(fileHash: string): Promise<StockImportBatchRecord | null> {
    const r = legacyDb.db
      .prepare('SELECT * FROM inventory_import_batches WHERE fileHash = ? LIMIT 1')
      .get(fileHash) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      fileHash: String(r.fileHash),
      filename: String(r.filename),
      rowCount: Number(r.rowCount),
      updatedCount: Number(r.updatedCount),
      importedBy: String(r.importedBy),
      createdAt: String(r.createdAt),
    };
  }

  async listRecentInventoryImportBatches(): Promise<StockImportBatchRecord[]> {
    const rows = legacyDb.db
      .prepare('SELECT * FROM inventory_import_batches ORDER BY createdAt DESC LIMIT 20')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      fileHash: String(r.fileHash),
      filename: String(r.filename),
      rowCount: Number(r.rowCount),
      updatedCount: Number(r.updatedCount),
      importedBy: String(r.importedBy),
      createdAt: String(r.createdAt),
    }));
  }

  async commitStockImportAtomic(params: {
    fileHash: string;
    filename: string;
    rows: StockImportPreviewRow[];
    performedBy: string;
  }): Promise<{ updatedCount: number; movements: StockMovement[]; batchId: string }> {
    const selectedRows = params.rows.filter((r) => r.selected && r.valid);
    if (selectedRows.length === 0) throw new DataStoreError('No valid rows selected to import.', 400);
    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      const dup = await this.getExistingImportBatchByHash(params.fileHash);
      if (dup) {
        throw new DataStoreError(
          `Duplicate stock import blocked: "${dup.filename}" was already imported.`,
          409
        );
      }
      const movements: StockMovement[] = [];
      for (const row of selectedRows) {
        const out = await this.applyInventoryMutationInCurrentSqliteTx({
          productIdOrSku: row.productId || row.sku,
          operation: row.operation,
          quantity: row.quantity,
          minThreshold: row.minThreshold ?? undefined,
          reason: row.reason || `Batch stock import (${params.filename})`,
          referenceId: params.filename,
          source: 'csv_excel_import',
          performedBy: params.performedBy,
          movementTypeOverride: 'import_batch',
        });
        movements.push(out.movement);
      }
      const batchId = `invbat-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      legacyDb.db
        .prepare(
          'INSERT INTO inventory_import_batches (id, fileHash, filename, rowCount, updatedCount, importedBy, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          batchId,
          params.fileHash,
          params.filename.slice(0, 180),
          params.rows.length,
          movements.length,
          params.performedBy,
          new Date().toISOString()
        );
      legacyDb.db.exec('COMMIT');
      return { updatedCount: movements.length, movements, batchId };
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async insertAiStockProposal(proposal: AiStockProposal): Promise<void> {
    legacyDb.db
      .prepare(
        `INSERT INTO ai_stock_proposals (
          id, productId, sku, productName, operation, quantity,
          currentTotal, currentAvailable, proposedTotal, proposedAvailable,
          currentThreshold, proposedThreshold, reason, status, proposedBy,
          createdAt, expiresAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        proposal.id,
        proposal.productId,
        proposal.sku,
        proposal.productName,
        proposal.operation,
        proposal.quantity,
        proposal.currentTotal,
        proposal.currentAvailable,
        proposal.proposedTotal,
        proposal.proposedAvailable,
        proposal.currentThreshold,
        proposal.proposedThreshold,
        proposal.reason,
        proposal.status,
        proposal.proposedBy,
        proposal.createdAt,
        proposal.expiresAt
      );
  }

  async confirmAiStockProposalAtomic(
    proposalId: string,
    adminEmail: string
  ): Promise<{ proposal: AiStockProposal; item: InventoryItem; movement: StockMovement }> {
    const cleanId = proposalId.trim();
    if (!cleanId) throw new DataStoreError('Proposal ID is required.', 400);
    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      const r = legacyDb.db
        .prepare('SELECT * FROM ai_stock_proposals WHERE id = ? LIMIT 1')
        .get(cleanId) as Record<string, unknown> | undefined;
      if (!r) throw new DataStoreError('Stock proposal not found.', 404);
      const status = String(r.status) as AiStockProposal['status'];
      if (status !== 'pending') throw new DataStoreError(`This proposal has already been ${status}.`, 400);
      if (new Date(String(r.expiresAt)).getTime() <= Date.now()) {
        legacyDb.db.prepare("UPDATE ai_stock_proposals SET status = 'expired' WHERE id = ?").run(cleanId);
        legacyDb.db.exec('COMMIT');
        throw new DataStoreError('This stock proposal expired (15-minute confirmation window).', 400);
      }
      const mut = await this.applyInventoryMutationInCurrentSqliteTx({
        productIdOrSku: String(r.productId),
        operation: String(r.operation) as AiStockProposal['operation'],
        quantity: Number(r.quantity),
        reason: String(r.reason),
        referenceId: cleanId,
        source: 'ai_stock_manager',
        performedBy: adminEmail,
        movementTypeOverride: 'ai_confirmed',
      });
      const now = new Date().toISOString();
      legacyDb.db
        .prepare("UPDATE ai_stock_proposals SET status = 'confirmed', confirmedAt = ?, confirmedBy = ? WHERE id = ?")
        .run(now, adminEmail, cleanId);
      legacyDb.db.exec('COMMIT');
      const proposal: AiStockProposal = {
        id: String(r.id),
        productId: String(r.productId),
        sku: String(r.sku),
        productName: String(r.productName),
        operation: String(r.operation) as AiStockProposal['operation'],
        quantity: Number(r.quantity),
        currentTotal: Number(r.currentTotal),
        currentAvailable: Number(r.currentAvailable),
        proposedTotal: Number(r.proposedTotal),
        proposedAvailable: Number(r.proposedAvailable),
        currentThreshold: Number(r.currentThreshold),
        proposedThreshold: Number(r.proposedThreshold),
        reason: String(r.reason),
        status: 'confirmed',
        proposedBy: String(r.proposedBy),
        createdAt: String(r.createdAt),
        expiresAt: String(r.expiresAt),
        confirmedAt: now,
        confirmedBy: adminEmail,
      };
      return { proposal, item: mut.item, movement: mut.movement };
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async cancelAiStockProposal(proposalId: string): Promise<AiStockProposal> {
    const cleanId = proposalId.trim();
    const r = legacyDb.db
      .prepare('SELECT * FROM ai_stock_proposals WHERE id = ? LIMIT 1')
      .get(cleanId) as Record<string, unknown> | undefined;
    if (!r) throw new DataStoreError('Stock proposal not found.', 404);
    const status = String(r.status) as AiStockProposal['status'];
    if (status === 'pending') {
      legacyDb.db.prepare("UPDATE ai_stock_proposals SET status = 'cancelled' WHERE id = ?").run(cleanId);
    }
    return {
      id: String(r.id),
      productId: String(r.productId),
      sku: String(r.sku),
      productName: String(r.productName),
      operation: String(r.operation) as AiStockProposal['operation'],
      quantity: Number(r.quantity),
      currentTotal: Number(r.currentTotal),
      currentAvailable: Number(r.currentAvailable),
      proposedTotal: Number(r.proposedTotal),
      proposedAvailable: Number(r.proposedAvailable),
      currentThreshold: Number(r.currentThreshold),
      proposedThreshold: Number(r.proposedThreshold),
      reason: String(r.reason),
      status: status === 'pending' ? 'cancelled' : status,
      proposedBy: String(r.proposedBy),
      createdAt: String(r.createdAt),
      expiresAt: String(r.expiresAt),
      confirmedAt: r.confirmedAt ? String(r.confirmedAt) : undefined,
      confirmedBy: r.confirmedBy ? String(r.confirmedBy) : undefined,
    };
  }

  async insertAiAdminAction(action: AiAdminAction): Promise<void> {
    legacyDb.insertAiAdminActionRow(action);
  }

  async getAiAdminAction(actionId: string): Promise<AiAdminAction | null> {
    return legacyDb.getAiAdminActionRow(actionId.trim());
  }

  async confirmAiAdminActionAtomic(
    actionId: string,
    adminEmail: string
  ): Promise<{ action: AiAdminAction; product?: Product; order?: OrderRecordWithProofFile }> {
    const cleanId = actionId.trim();
    if (!cleanId) throw new DataStoreError('Action ID is required.', 400);
    const pre = legacyDb.getAiAdminActionRow(cleanId);
    if (!pre) throw new DataStoreError('AI admin action not found.', 404);
    if (pre.status !== 'pending') {
      throw new DataStoreError(`This action has already been ${pre.status}.`, 400);
    }
    if (new Date(pre.expiresAt).getTime() <= Date.now()) {
      legacyDb.updateAiAdminActionRow({ ...pre, status: 'expired' });
      throw new DataStoreError(
        'This AI action proposal expired (15-minute confirmation window). Ask Tharun AI Assistant to prepare a fresh one.',
        400
      );
    }

    if (pre.actionType === 'update_order_status') {
      const targetOrderId = String(pre.targetId || pre.payload.orderId || '').trim();
      const nextStatus = String(pre.payload.status || '').trim() as OrderStatus;
      const updatedOrder = await this.updateOrderStatusAtomic(
        targetOrderId,
        { status: nextStatus },
        adminEmail
      );
      const confirmed: AiAdminAction = {
        ...pre,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
        confirmedBy: adminEmail,
        result: { orderId: updatedOrder.id, orderNumber: updatedOrder.orderNumber, status: updatedOrder.status },
      };
      legacyDb.updateAiAdminActionRow(confirmed);
      return { action: confirmed, order: updatedOrder };
    }

    if (pre.actionType === 'delete_order') {
      const targetOrderId = String(pre.targetId || pre.payload.orderId || '').trim();
      const deletedOrder = await this.softDeleteOrderAtomic(
        targetOrderId,
        adminEmail,
        String(pre.payload.reason || '')
      );
      const confirmed: AiAdminAction = {
        ...pre,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
        confirmedBy: adminEmail,
        result: { orderId: deletedOrder.id, orderNumber: deletedOrder.orderNumber, isDeleted: true },
      };
      legacyDb.updateAiAdminActionRow(confirmed);
      return { action: confirmed, order: deletedOrder };
    }

    if (pre.actionType === 'restore_order') {
      const targetOrderId = String(pre.targetId || pre.payload.orderId || '').trim();
      const restoredOrder = await this.restoreOrderAtomic(targetOrderId, adminEmail);
      const confirmed: AiAdminAction = {
        ...pre,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
        confirmedBy: adminEmail,
        result: { orderId: restoredOrder.id, orderNumber: restoredOrder.orderNumber, isDeleted: false },
      };
      legacyDb.updateAiAdminActionRow(confirmed);
      return { action: confirmed, order: restoredOrder };
    }

    if (pre.actionType === 'add_product') {
      const p = pre.payload;
      const sku = String(p.sku || '').trim();
      if (await this.isSkuTaken(sku)) {
        throw new DataStoreError(`SKU "${sku}" is already assigned to another product.`, 409);
      }
      const generatedBarcode =
        normalizeBarcodeString(String(p.barcode || '')) ||
        (await this.generateUniqueCode128Barcode());
      const now = new Date().toISOString();
      const productId = `prod-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`;
      const name = String(p.name || '').trim();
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
      const confirmed: AiAdminAction = {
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
      legacyDb.updateAiAdminActionRow(confirmed);
      return { action: confirmed, product: newProduct };
    }

    if (pre.actionType === 'update_product') {
      const productId = String(pre.targetId || pre.payload.productId || '').trim();
      const existing = await this.getProductById(productId);
      if (!existing) throw new DataStoreError('Target product no longer exists.', 404);
      const u = pre.payload;
      const now = new Date().toISOString();
      const updatedProduct: Product = {
        ...existing,
        name: u.name !== undefined ? String(u.name).trim() : existing.name,
        priceInr:
          u.priceInr !== undefined
            ? roundCurrency(Math.max(0, Number(u.priceInr) || 0))
            : existing.priceInr,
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
      const confirmed: AiAdminAction = {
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
      legacyDb.updateAiAdminActionRow(confirmed);
      return { action: confirmed, product: updatedProduct };
    }

    throw new DataStoreError(`Unsupported AI admin action type: ${pre.actionType}`, 400);
  }

  async cancelAiAdminAction(actionId: string): Promise<AiAdminAction> {
    const cleanId = actionId.trim();
    const action = legacyDb.getAiAdminActionRow(cleanId);
    if (!action) throw new DataStoreError('AI admin action not found.', 404);
    if (action.status === 'pending') {
      const cancelled: AiAdminAction = { ...action, status: 'cancelled' };
      legacyDb.updateAiAdminActionRow(cancelled);
      return cancelled;
    }
    return action;
  }

  async insertCatalogueDocument(doc: CatalogueDocWithStorageKey): Promise<void> {
    legacyDb.insertCatalogueDocument(doc);
    if (doc.storageKey) {
      await this.setServerConfigValue(
        `catdoc_storage_${doc.id}`,
        JSON.stringify({ storageKey: doc.storageKey, bucketType: doc.bucketType || 'local' })
      );
    }
  }

  async getCatalogueDocumentById(id: string): Promise<CatalogueDocWithStorageKey | null> {
    const doc = legacyDb.getCatalogueDocumentById(id);
    if (!doc) return null;
    const rawMeta = await this.getServerConfigValue(`catdoc_storage_${id}`);
    if (rawMeta) {
      try {
        const parsed = JSON.parse(rawMeta) as { storageKey?: string; bucketType?: 'public' | 'private' | 'local' };
        return { ...doc, storageKey: parsed.storageKey, bucketType: parsed.bucketType };
      } catch {
        // ignore
      }
    }
    return doc;
  }

  async updateCatalogueDocumentMeta(
    id: string,
    updates: Parameters<FirestoreDataStore['updateCatalogueDocumentMeta']>[1]
  ): Promise<void> {
    legacyDb.updateCatalogueDocumentMeta(id, updates);
  }

  async listCatalogueDocuments(): Promise<CatalogueDocWithStorageKey[]> {
    return legacyDb.listCatalogueDocuments();
  }

  async insertUploadedAsset(asset: UploadedAssetWithStorageKey): Promise<void> {
    legacyDb.insertUploadedAsset(asset);
    if (asset.storageKey) {
      await this.setServerConfigValue(
        `asset_storage_${asset.id}`,
        JSON.stringify({ storageKey: asset.storageKey, bucketType: asset.bucketType || 'local' })
      );
    }
  }

  async getUploadedAssetById(id: string): Promise<UploadedAssetWithStorageKey | null> {
    const list = await this.listUploadedAssets();
    const hit = list.find((a) => a.id === id);
    if (!hit) return null;
    const rawMeta = await this.getServerConfigValue(`asset_storage_${id}`);
    if (rawMeta) {
      try {
        const parsed = JSON.parse(rawMeta) as { storageKey?: string; bucketType?: 'public' | 'private' | 'local' };
        return { ...hit, storageKey: parsed.storageKey, bucketType: parsed.bucketType };
      } catch {
        // ignore
      }
    }
    return hit;
  }

  async listUploadedAssets(kind?: UploadedMediaAsset['kind']): Promise<UploadedAssetWithStorageKey[]> {
    const rows = legacyDb.listUploadedAssets(kind);
    const enriched = await Promise.all(
      rows.map(async (hit) => {
        const rawMeta = await this.getServerConfigValue(`asset_storage_${hit.id}`);
        if (!rawMeta) return hit;
        try {
          const parsed = JSON.parse(rawMeta) as {
            storageKey?: string;
            bucketType?: 'public' | 'private' | 'local';
          };
          return {
            ...hit,
            storageKey: parsed.storageKey,
            bucketType: parsed.bucketType,
          };
        } catch {
          return hit;
        }
      })
    );
    return enriched;
  }

  async deleteUploadedAsset(id: string): Promise<void> {
    legacyDb.deleteUploadedAsset(id);
  }

  async getClaimedAdminAccount(): Promise<AdminAccountRecord | undefined> {
    return legacyDb.db
      .prepare('SELECT id, username, email, passwordHash, role, createdAt, updatedAt FROM admin_accounts ORDER BY updatedAt DESC LIMIT 1')
      .get() as AdminAccountRecord | undefined;
  }

  async saveAdminAccountAtomic(
    account: AdminAccountRecord,
    rotateSessions: boolean
  ): Promise<void> {
    legacyDb.db.exec('BEGIN IMMEDIATE');
    try {
      legacyDb.db.prepare('DELETE FROM admin_accounts WHERE id != ?').run(account.id);
      legacyDb.db
        .prepare(
          `INSERT INTO admin_accounts (id, username, email, passwordHash, role, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             username=excluded.username, email=excluded.email, passwordHash=excluded.passwordHash, updatedAt=excluded.updatedAt`
        )
        .run(
          account.id,
          account.username,
          account.email,
          account.passwordHash,
          account.role,
          account.createdAt,
          account.updatedAt
        );
      if (rotateSessions) {
        legacyDb.db.prepare('DELETE FROM admin_sessions').run();
      }
      legacyDb.db.exec('COMMIT');
    } catch (err) {
      try {
        legacyDb.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async insertAdminSession(session: AdminSessionRecord): Promise<void> {
    legacyDb.db
      .prepare('INSERT INTO admin_sessions (tokenHash, email, role, expiresAt, createdAt) VALUES (?, ?, ?, ?, ?)')
      .run(session.tokenHash, session.email, session.role, session.expiresAt, session.createdAt);
  }

  async getAdminSession(tokenHash: string): Promise<AdminSessionRecord | null> {
    const row = legacyDb.db
      .prepare('SELECT tokenHash, email, role, expiresAt, createdAt FROM admin_sessions WHERE tokenHash = ?')
      .get(tokenHash) as AdminSessionRecord | undefined;
    return row || null;
  }

  async deleteAdminSession(tokenHash: string): Promise<void> {
    legacyDb.db.prepare('DELETE FROM admin_sessions WHERE tokenHash = ?').run(tokenHash);
  }

  async clearAllAdminSessions(): Promise<void> {
    legacyDb.db.prepare('DELETE FROM admin_sessions').run();
  }

  async insertAuditLog(entry: AuditLogEntry): Promise<void> {
    legacyDb.insertAuditLog(entry);
  }

  async listAuditLogs(): Promise<AuditLogEntry[]> {
    return legacyDb.listAuditLogs();
  }

  async getGoogleDriveAuthRecord(): Promise<EncryptedGoogleDriveAuthRecord | null> {
    const raw = await this.getServerConfigValue('google_drive_auth');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as EncryptedGoogleDriveAuthRecord;
    } catch {
      return null;
    }
  }

  async saveGoogleDriveAuthRecord(record: EncryptedGoogleDriveAuthRecord): Promise<void> {
    await this.setServerConfigValue('google_drive_auth', JSON.stringify(record));
  }

  async deleteGoogleDriveAuthRecord(): Promise<void> {
    legacyDb.db.prepare('DELETE FROM server_config WHERE key = ?').run('google_drive_auth');
  }

  async saveBackupOAuthState(record: BackupOAuthStateRecord): Promise<void> {
    this.ensureExtraTables();
    legacyDb.db
      .prepare('INSERT OR REPLACE INTO backup_oauth_states (nonce, jsonPayload) VALUES (?, ?)')
      .run(record.nonce, JSON.stringify(record));
  }

  async consumeBackupOAuthState(nonce: string): Promise<BackupOAuthStateRecord | null> {
    this.ensureExtraTables();
    const row = legacyDb.db
      .prepare('SELECT jsonPayload FROM backup_oauth_states WHERE nonce = ?')
      .get(nonce) as { jsonPayload: string } | undefined;
    if (!row) return null;
    legacyDb.db.prepare('DELETE FROM backup_oauth_states WHERE nonce = ?').run(nonce);
    return JSON.parse(row.jsonPayload) as BackupOAuthStateRecord;
  }

  async acquireBackupLock(holder: string, ttlMs = 15 * 60 * 1000): Promise<boolean> {
    const raw = await this.getServerConfigValue('backup_lock');
    const now = Date.now();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as BackupLockRecord;
        if (parsed.locked && new Date(parsed.expiresAt).getTime() > now) {
          return false;
        }
      } catch {
        // ignore
      }
    }
    const next: BackupLockRecord = {
      locked: true,
      holder,
      acquiredAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    };
    await this.setServerConfigValue('backup_lock', JSON.stringify(next));
    return true;
  }

  async releaseBackupLock(holder: string): Promise<void> {
    const raw = await this.getServerConfigValue('backup_lock');
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as BackupLockRecord;
      if (parsed.holder === holder) {
        await this.setServerConfigValue(
          'backup_lock',
          JSON.stringify({ locked: false, holder: '', acquiredAt: '', expiresAt: '' })
        );
      }
    } catch {
      // ignore
    }
  }

  async getBackupLockStatus(): Promise<BackupLockRecord | null> {
    const raw = await this.getServerConfigValue('backup_lock');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as BackupLockRecord;
      const active = parsed.locked && new Date(parsed.expiresAt).getTime() > Date.now();
      return { ...parsed, locked: active };
    } catch {
      return null;
    }
  }

  async saveBackupLog(entry: BackupLogEntry): Promise<void> {
    this.ensureExtraTables();
    legacyDb.db
      .prepare('INSERT OR REPLACE INTO backup_logs (id, startedAt, jsonPayload) VALUES (?, ?, ?)')
      .run(entry.id, entry.startedAt, JSON.stringify(entry));
  }

  async listBackupLogs(limit = 30): Promise<BackupLogEntry[]> {
    this.ensureExtraTables();
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = legacyDb.db
      .prepare('SELECT jsonPayload FROM backup_logs ORDER BY startedAt DESC LIMIT ?')
      .all(safeLimit) as Array<{ jsonPayload: string }>;
    return rows.map((r) => JSON.parse(r.jsonPayload) as BackupLogEntry);
  }

  async exportAllBusinessData(projectId: string, databaseId: string): Promise<FullBackupSnapshot> {
    const [
      products,
      categories,
      banners,
      reviews,
      enquiries,
      users,
      orders,
      movements,
      batches,
      offlineSales,
      unanswered,
      catalogueDocs,
      uploadedAssets,
      auditLogs,
      storeSettings,
      websiteContent,
      aiSettings,
      inventoryItems,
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
      this.listStockMovements(500),
      this.listRecentInventoryImportBatches(),
      this.listOfflineSales(500),
      this.listUnansweredQuestions(),
      this.listCatalogueDocuments(),
      this.listUploadedAssets(),
      this.listAuditLogs(),
      this.getStoreSettingsRow(),
      this.getWebsiteContentRow(),
      this.getAiSettingsRow(),
      this.listInventoryWithProducts(),
      this.listOrderTasks(),
      this.listPurchaseOrders(),
    ]);
    const claimed = await this.getClaimedAdminAccount();
    const adminAccounts = claimed ? [claimed] : [];
    const invoiceAuditLogs: InvoiceAuditEntry[] = [];
    for (const o of orders) {
      if (Array.isArray(o.invoiceAuditHistory)) invoiceAuditLogs.push(...o.invoiceAuditHistory);
    }
    const inventory = inventoryItems.map((i) => ({
      productId: i.productId,
      sku: i.sku,
      totalQuantity: i.totalQuantity,
      reservedQuantity: i.reservedQuantity,
      availableQuantity: i.availableQuantity,
      minThreshold: i.minThreshold,
      status: i.status,
      lastUpdatedBy: i.lastUpdatedBy,
      updatedAt: i.updatedAt,
    }));

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      projectId,
      databaseId,
      counts: {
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
        ai_stock_proposals: 0,
        offline_sales: offlineSales.length,
        ai_unanswered_questions: unanswered.length,
        catalogue_documents: catalogueDocs.length,
        uploaded_assets: uploadedAssets.length,
        admin_accounts: adminAccounts.length,
        audit_logs: auditLogs.length,
        order_tasks: orderTasks.length,
        purchase_orders: purchaseOrders.length,
        settings: 3,
      },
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
        ai_stock_proposals: [],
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
    const c = snapshot.collections;
    for (const cat of c.categories || []) await this.upsertCategoryRow(cat);
    for (const b of c.banners || []) await this.upsertBannerRow(b);
    for (const p of c.products || []) await this.upsertProductRow(p);
    for (const u of c.users || []) await this.upsertCustomerRow(u);
    for (const task of c.order_tasks || []) await this.saveOrderTask(task);
    for (const po of c.purchase_orders || []) await this.savePurchaseOrder(po);
    if (c.settings?.store) await this.saveStoreSettingsRow(c.settings.store);
    if (c.settings?.website) await this.saveWebsiteContentRow(c.settings.website);
    if (c.settings?.ai) await this.saveAiSettingsRow(c.settings.ai);
    if (opts?.includeAdminAccounts && c.admin_accounts?.[0]) {
      await this.saveAdminAccountAtomic(c.admin_accounts[0], false);
    }
    return {
      restoredCounts: {
        products: (c.products || []).length,
        categories: (c.categories || []).length,
        banners: (c.banners || []).length,
        users: (c.users || []).length,
        order_tasks: (c.order_tasks || []).length,
        purchase_orders: (c.purchase_orders || []).length,
      },
    };
  }

  async saveR2CleanupTask(task: R2CleanupTask): Promise<void> {
    legacyDb.saveR2CleanupTaskRow(task);
  }

  async getR2CleanupTaskById(id: string): Promise<R2CleanupTask | null> {
    return legacyDb.getR2CleanupTaskByIdRow(id);
  }

  async getPendingR2CleanupTaskByProductId(productId: string): Promise<R2CleanupTask | null> {
    return legacyDb.getPendingR2CleanupTaskByProductIdRow(productId);
  }

  async listR2CleanupTasks(status?: R2CleanupTask['status']): Promise<R2CleanupTask[]> {
    return legacyDb.listR2CleanupTaskRows(status);
  }

  async listOrderTasks(): Promise<OrderDeliveryTask[]> {
    this.ensureExtraTables();
    const rows = legacyDb.db
      .prepare('SELECT jsonPayload FROM order_tasks ORDER BY updatedAt DESC')
      .all() as Array<{ jsonPayload: string }>;
    return rows.map((r) => JSON.parse(r.jsonPayload) as OrderDeliveryTask);
  }

  async getOrderTaskById(id: string): Promise<OrderDeliveryTask | null> {
    this.ensureExtraTables();
    const row = legacyDb.db
      .prepare('SELECT jsonPayload FROM order_tasks WHERE id = ? LIMIT 1')
      .get(id) as { jsonPayload: string } | undefined;
    return row ? (JSON.parse(row.jsonPayload) as OrderDeliveryTask) : null;
  }

  async getOrderTaskByLinkedOrderId(orderId: string): Promise<OrderDeliveryTask | null> {
    this.ensureExtraTables();
    const row = legacyDb.db
      .prepare('SELECT jsonPayload FROM order_tasks WHERE linkedOrderId = ? LIMIT 1')
      .get(orderId) as { jsonPayload: string } | undefined;
    return row ? (JSON.parse(row.jsonPayload) as OrderDeliveryTask) : null;
  }

  async saveOrderTask(task: OrderDeliveryTask): Promise<void> {
    this.ensureExtraTables();
    legacyDb.db
      .prepare(
        'INSERT OR REPLACE INTO order_tasks (id, linkedOrderId, updatedAt, jsonPayload) VALUES (?, ?, ?, ?)'
      )
      .run(task.id, task.linkedOrderId || '', task.updatedAt, JSON.stringify(task));
  }

  async deleteOrderTask(id: string): Promise<void> {
    this.ensureExtraTables();
    legacyDb.db.prepare('DELETE FROM order_tasks WHERE id = ?').run(id);
  }

  async listPurchaseOrders(): Promise<PurchaseOrder[]> {
    this.ensureExtraTables();
    const rows = legacyDb.db
      .prepare('SELECT jsonPayload FROM purchase_orders ORDER BY poDate DESC, updatedAt DESC')
      .all() as Array<{ jsonPayload: string }>;
    return rows.map((r) => JSON.parse(r.jsonPayload) as PurchaseOrder);
  }

  async getPurchaseOrderById(id: string): Promise<PurchaseOrder | null> {
    this.ensureExtraTables();
    const row = legacyDb.db
      .prepare('SELECT jsonPayload FROM purchase_orders WHERE id = ? LIMIT 1')
      .get(id) as { jsonPayload: string } | undefined;
    return row ? (JSON.parse(row.jsonPayload) as PurchaseOrder) : null;
  }

  async savePurchaseOrder(po: PurchaseOrder): Promise<void> {
    this.ensureExtraTables();
    legacyDb.db
      .prepare(
        'INSERT OR REPLACE INTO purchase_orders (id, poNumber, poDate, updatedAt, jsonPayload) VALUES (?, ?, ?, ?, ?)'
      )
      .run(po.id, po.poNumber, po.poDate, po.updatedAt, JSON.stringify(po));
  }

  async deletePurchaseOrder(id: string): Promise<void> {
    this.ensureExtraTables();
    legacyDb.db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(id);
  }
}

let firestoreStoreInstance: FirestoreDataStore | null = null;
let sqliteFallbackInstance: SqlitePreviewFallbackStore | null = null;

export function getDbEngineMode(): 'firestore' | 'sqlite_preview_fallback' | 'misconfigured_production' {
  if (isFirebaseAdminConfigured()) return 'firestore';
  return process.env.NODE_ENV === 'production'
    ? 'misconfigured_production'
    : 'sqlite_preview_fallback';
}

export function getDataStore(): AppDataStore {
  if (isFirebaseAdminConfigured()) {
    if (!firestoreStoreInstance) {
      firestoreStoreInstance = new FirestoreDataStore(
        getAdminFirestore() as unknown as FirestoreLike
      );
    }
    return firestoreStoreInstance;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new DataStoreError(
      'Firebase Admin SDK credentials are missing in production (set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY or FIREBASE_SERVICE_ACCOUNT_JSON).',
      503
    );
  }

  if (!sqliteFallbackInstance) {
    sqliteFallbackInstance = new SqlitePreviewFallbackStore();
  }
  return sqliteFallbackInstance;
}

export async function exportSqliteGenuineSnapshot(includeOrdersAndCustomers = false): Promise<FullBackupSnapshot> {
  const fallback = new SqlitePreviewFallbackStore();
  const snap = await fallback.exportAllBusinessData(
    getConfiguredProjectId(),
    getConfiguredDatabaseId()
  );
  if (!includeOrdersAndCustomers) {
    snap.collections.users = [];
    snap.collections.orders = [];
    snap.collections.invoice_audit_logs = [];
    snap.counts.users = 0;
    snap.counts.orders = 0;
    snap.counts.invoice_audit_logs = 0;
  }
  return snap;
}
