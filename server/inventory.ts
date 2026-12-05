import crypto from 'crypto';
import * as XLSX from 'xlsx';
import {
  computeInventoryStatus,
  db,
  getOfflineSaleById,
  insertOfflineSaleRow,
  syncMissingInventoryRows,
} from './db.ts';
import type {
  AvailabilityStatus,
  InventoryItem,
  InventorySummary,
  OfflinePaymentMode,
  OfflineSaleRecord,
  OfflineSaleTransactionType,
  OrderItem,
  Product,
  StockImportPreviewRow,
  StockMovement,
  StockMovementSource,
  StockMovementType,
} from '../src/types/store.ts';

export type InventoryOperation = 'stock_in' | 'stock_out' | 'set_quantity' | 'set_threshold';

export class InventoryError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function rowToInventoryItem(r: Record<string, unknown>): InventoryItem {
  const totalQty = Math.max(0, Number(r.totalQuantity ?? r.stockQuantity ?? 0));
  const reservedQty = Math.max(0, Number(r.reservedQuantity ?? 0));
  const availQty = Math.max(0, Number(r.availableQuantity ?? Math.max(0, totalQty - reservedQty)));
  const minThreshold = Math.max(0, Number(r.minThreshold ?? 5));
  const rawStatus = String(r.status || r.availability || 'out_of_stock') as AvailabilityStatus;

  return {
    productId: String(r.productId || r.id),
    sku: String(r.sku),
    barcode: r.barcode ? String(r.barcode) : undefined,
    productName: String(r.productName || r.name),
    brand: String(r.brand || ''),
    categoryName: String(r.categoryName || ''),
    packagingSize: r.packagingSize ? String(r.packagingSize) : undefined,
    priceInr: Number(r.priceInr || 0),
    totalQuantity: totalQty,
    reservedQuantity: reservedQty,
    availableQuantity: availQty,
    minThreshold,
    status: rawStatus,
    lastUpdatedBy: String(r.lastUpdatedBy || 'system'),
    updatedAt: String(r.updatedAt || ''),
  };
}

export function listInventoryWithProducts(): InventoryItem[] {
  syncMissingInventoryRows();
  const rows = db
    .prepare(
      `SELECT
         p.id AS productId,
         p.sku AS sku,
         p.barcode AS barcode,
         p.name AS productName,
         p.brand AS brand,
         p.categoryName AS categoryName,
         p.packagingSize AS packagingSize,
         p.priceInr AS priceInr,
         p.stockQuantity AS stockQuantity,
         p.availability AS availability,
         i.totalQuantity AS totalQuantity,
         i.reservedQuantity AS reservedQuantity,
         i.availableQuantity AS availableQuantity,
         i.minThreshold AS minThreshold,
         i.status AS status,
         i.lastUpdatedBy AS lastUpdatedBy,
         COALESCE(i.updatedAt, p.updatedAt) AS updatedAt
       FROM products p
       LEFT JOIN inventory i ON i.productId = p.id
       ORDER BY COALESCE(i.updatedAt, p.updatedAt) DESC, p.name ASC`
    )
    .all() as Record<string, unknown>[];
  return rows.map(rowToInventoryItem);
}

export function getInventoryByProductOrSku(identifier: string): InventoryItem | null {
  const needle = identifier.trim();
  if (!needle) return null;
  syncMissingInventoryRows();
  const row = db
    .prepare(
      `SELECT
         p.id AS productId,
         p.sku AS sku,
         p.barcode AS barcode,
         p.name AS productName,
         p.brand AS brand,
         p.categoryName AS categoryName,
         p.packagingSize AS packagingSize,
         p.priceInr AS priceInr,
         p.stockQuantity AS stockQuantity,
         p.availability AS availability,
         i.totalQuantity AS totalQuantity,
         i.reservedQuantity AS reservedQuantity,
         i.availableQuantity AS availableQuantity,
         i.minThreshold AS minThreshold,
         i.status AS status,
         i.lastUpdatedBy AS lastUpdatedBy,
         COALESCE(i.updatedAt, p.updatedAt) AS updatedAt
       FROM products p
       LEFT JOIN inventory i ON i.productId = p.id
       WHERE p.id = ? OR LOWER(p.sku) = LOWER(?) OR (p.barcode != '' AND LOWER(p.barcode) = LOWER(?))
       LIMIT 1`
    )
    .get(needle, needle, needle) as Record<string, unknown> | undefined;
  return row ? rowToInventoryItem(row) : null;
}

export function getInventorySummary(): InventorySummary {
  const items = listInventoryWithProducts();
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

export function listStockMovements(limit = 200, productId?: string): StockMovement[] {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  const rows = productId
    ? (db
        .prepare('SELECT * FROM stock_movements WHERE productId = ? ORDER BY createdAt DESC LIMIT ?')
        .all(productId, safeLimit) as Record<string, unknown>[])
    : (db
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

export function applyInventoryMutation(params: {
  productIdOrSku: string;
  operation: InventoryOperation;
  quantity: number;
  minThreshold?: number;
  reason?: string;
  referenceId?: string;
  source: StockMovementSource;
  performedBy: string;
  movementTypeOverride?: StockMovementType;
  useTransaction?: boolean;
}): { item: InventoryItem; movement: StockMovement } {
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
    useTransaction = true,
  } = params;

  if (!Number.isFinite(quantity)) {
    throw new InventoryError('Quantity must be a valid finite number.', 400);
  }
  const intQty = Math.floor(quantity);
  if (intQty < 0) {
    throw new InventoryError('Quantity cannot be negative.', 400);
  }
  if ((operation === 'stock_in' || operation === 'stock_out') && intQty <= 0) {
    throw new InventoryError('Stock-In and Stock-Out quantities must be positive integers.', 400);
  }
  if (minThreshold !== undefined && (!Number.isFinite(minThreshold) || minThreshold < 0)) {
    throw new InventoryError('Minimum threshold must be a non-negative integer.', 400);
  }

  const runMutation = () => {
    const existing = getInventoryByProductOrSku(productIdOrSku);
    if (!existing) {
      throw new InventoryError(`Product "${productIdOrSku}" not found in database.`, 404);
    }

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
        throw new InventoryError(
          `Insufficient available stock for ${existing.productName} (${existing.sku}). Requested ${intQty}, available ${prevAvailable}.`,
          400
        );
      }
      newTotal = prevTotal - intQty;
      movementType = movementTypeOverride || 'stock_out';
    } else if (operation === 'set_quantity') {
      if (intQty < reserved) {
        throw new InventoryError(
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
      throw new InventoryError(`Unsupported inventory operation: ${operation}`, 400);
    }

    const newAvailable = Math.max(0, newTotal - reserved);
    const nextStatus = computeInventoryStatus(
      newAvailable,
      nextThreshold,
      operation === 'set_threshold' ? existing.status : undefined
    );
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO inventory (
        productId, sku, totalQuantity, reservedQuantity, availableQuantity,
        minThreshold, status, lastUpdatedBy, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(productId) DO UPDATE SET
        sku=excluded.sku,
        totalQuantity=excluded.totalQuantity,
        reservedQuantity=excluded.reservedQuantity,
        availableQuantity=excluded.availableQuantity,
        minThreshold=excluded.minThreshold,
        status=excluded.status,
        lastUpdatedBy=excluded.lastUpdatedBy,
        updatedAt=excluded.updatedAt
    `).run(
      existing.productId,
      existing.sku,
      newTotal,
      reserved,
      newAvailable,
      nextThreshold,
      nextStatus,
      performedBy,
      now
    );

    db.prepare(`
      UPDATE products SET stockQuantity = ?, availability = ?, updatedAt = ? WHERE id = ?
    `).run(newAvailable, nextStatus, now, existing.productId);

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
      reason: reason.trim().slice(0, 300),
      referenceId: referenceId.trim().slice(0, 120) || undefined,
      source,
      performedBy,
      createdAt: now,
    };

    db.prepare(`
      INSERT INTO stock_movements (
        id, productId, sku, productName, movementType, quantityDelta,
        previousTotal, newTotal, previousAvailable, newAvailable,
        reason, referenceId, source, performedBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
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

    const updated = getInventoryByProductOrSku(existing.productId);
    if (!updated) {
      throw new InventoryError('Failed to reload inventory record after update.', 500);
    }
    return { item: updated, movement };
  };

  if (!useTransaction) {
    return runMutation();
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const out = runMutation();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function syncProductInventoryOnSave(
  product: Product,
  performedBy: string,
  source: StockMovementSource = 'manual'
): void {
  const existingInv = db
    .prepare('SELECT totalQuantity, reservedQuantity, availableQuantity, minThreshold, status FROM inventory WHERE productId = ?')
    .get(product.id) as
    | {
        totalQuantity: number;
        reservedQuantity: number;
        availableQuantity: number;
        minThreshold: number;
        status: string;
      }
    | undefined;

  const targetQty = Math.max(0, Math.floor(Number(product.stockQuantity) || 0));
  const now = new Date().toISOString();

  if (!existingInv) {
    const status = computeInventoryStatus(targetQty, 5, product.availability);
    db.prepare(`
      INSERT INTO inventory (
        productId, sku, totalQuantity, reservedQuantity, availableQuantity,
        minThreshold, status, lastUpdatedBy, updatedAt
      ) VALUES (?, ?, ?, 0, ?, 5, ?, ?, ?)
    `).run(product.id, product.sku, targetQty, targetQty, status, performedBy, now);

    db.prepare(`
      INSERT INTO stock_movements (
        id, productId, sku, productName, movementType, quantityDelta,
        previousTotal, newTotal, previousAvailable, newAvailable,
        reason, referenceId, source, performedBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      product.id,
      product.sku,
      product.name,
      source === 'catalogue_import' ? 'import_initial' : 'stock_in',
      targetQty,
      0,
      targetQty,
      0,
      targetQty,
      source === 'catalogue_import' ? 'Initial stock from catalogue import' : 'Initial stock on product creation',
      '',
      source,
      performedBy,
      now
    );
    return;
  }

  const reserved = Math.max(0, Number(existingInv.reservedQuantity || 0));
  const minThreshold = Math.max(0, Number(existingInv.minThreshold ?? 5));
  const newTotal = targetQty + reserved;
  const newAvailable = targetQty;
  const status = computeInventoryStatus(newAvailable, minThreshold, product.availability);

  db.prepare(`
    UPDATE inventory SET
      sku = ?, totalQuantity = ?, availableQuantity = ?, status = ?, lastUpdatedBy = ?, updatedAt = ?
    WHERE productId = ?
  `).run(product.sku, newTotal, newAvailable, status, performedBy, now, product.id);

  if (existingInv.availableQuantity !== newAvailable) {
    db.prepare(`
      INSERT INTO stock_movements (
        id, productId, sku, productName, movementType, quantityDelta,
        previousTotal, newTotal, previousAvailable, newAvailable,
        reason, referenceId, source, performedBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `mov-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      product.id,
      product.sku,
      product.name,
      'adjustment',
      newTotal - existingInv.totalQuantity,
      existingInv.totalQuantity,
      newTotal,
      existingInv.availableQuantity,
      newAvailable,
      'Product catalogue record stock updated',
      '',
      source,
      performedBy,
      now
    );
  }
}

export function deductInventoryForOrderInTx(
  items: OrderItem[],
  orderNumber: string,
  customerEmail: string
): void {
  for (const item of items) {
    applyInventoryMutation({
      productIdOrSku: item.productId,
      operation: 'stock_out',
      quantity: item.quantity,
      reason: `Order ${orderNumber} placed`,
      referenceId: orderNumber,
      source: 'customer_order',
      performedBy: customerEmail || 'customer',
      movementTypeOverride: 'order_deduction',
      useTransaction: false,
    });
  }
}

export function restoreInventoryForOrderInTx(
  items: OrderItem[],
  orderNumber: string,
  actorEmail: string
): void {
  for (const item of items) {
    const existing = getInventoryByProductOrSku(item.productId);
    if (!existing) continue;
    applyInventoryMutation({
      productIdOrSku: item.productId,
      operation: 'stock_in',
      quantity: item.quantity,
      reason: `Order ${orderNumber} cancelled`,
      referenceId: orderNumber,
      source: 'customer_order',
      performedBy: actorEmail || 'system',
      movementTypeOverride: 'order_restore',
      useTransaction: false,
    });
  }
}

export function recordOfflineSaleOrAdjustmentTransaction(params: {
  productIdOrSkuOrBarcode: string;
  transactionType: OfflineSaleTransactionType;
  quantity: number;
  correctionDirection?: 'add' | 'deduct';
  paymentMode?: OfflinePaymentMode;
  reason?: string;
  customerNote?: string;
  relatedSaleId?: string;
  adminEmail: string;
  adminUsername?: string;
}): { saleRecord: OfflineSaleRecord; item: InventoryItem; movement: StockMovement } {
  const {
    productIdOrSkuOrBarcode,
    transactionType,
    quantity,
    correctionDirection = 'add',
    paymentMode = 'cash',
    reason = '',
    customerNote = '',
    relatedSaleId = '',
    adminEmail,
    adminUsername = '',
  } = params;

  if (!['sale', 'return', 'correction'].includes(transactionType)) {
    throw new InventoryError('Invalid offline transaction type.', 400);
  }
  if (!Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity <= 0) {
    throw new InventoryError('Quantity must be a positive whole number.', 400);
  }
  if (quantity > 100000) {
    throw new InventoryError('Quantity exceeds maximum single transaction limit.', 400);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    let relatedReceipt = '';
    if (relatedSaleId.trim()) {
      const refSale = getOfflineSaleById(relatedSaleId.trim());
      if (!refSale) {
        throw new InventoryError('Referenced offline sale record not found.', 404);
      }
      relatedReceipt = refSale.receiptNumber;
    }

    const operation: InventoryOperation =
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

    const cleanReason =
      reason.trim() ||
      (transactionType === 'sale'
        ? `Quick Offline Sale (${paymentMode.toUpperCase()})`
        : transactionType === 'return'
        ? relatedReceipt
          ? `Customer return for ${relatedReceipt}`
          : 'Offline customer return'
        : `Stock mistake correction (${correctionDirection === 'deduct' ? '-' : '+'}${quantity})`);

    const mut = applyInventoryMutation({
      productIdOrSku: productIdOrSkuOrBarcode,
      operation,
      quantity,
      reason: cleanReason,
      referenceId: receiptNumber,
      source: 'offline_sale',
      performedBy: adminUsername ? `${adminUsername} (${adminEmail})` : adminEmail,
      movementTypeOverride,
      useTransaction: false,
    });

    const totalAmountInr =
      transactionType === 'sale' || transactionType === 'return'
        ? Math.round(mut.item.priceInr * quantity * 100) / 100
        : 0;

    const saleRecord: OfflineSaleRecord = {
      id: `offsale-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      receiptNumber,
      transactionType,
      productId: mut.item.productId,
      sku: mut.item.sku,
      barcode: mut.item.barcode,
      productName: mut.item.productName,
      unitPriceInr: mut.item.priceInr,
      quantity,
      totalAmountInr,
      previousAvailable: mut.movement.previousAvailable,
      newAvailable: mut.movement.newAvailable,
      stockDelta: mut.movement.quantityDelta,
      reason: cleanReason.slice(0, 300),
      customerNote: customerNote.trim().slice(0, 160) || undefined,
      paymentMode: transactionType === 'correction' ? 'adjustment' : paymentMode,
      relatedSaleId: relatedSaleId.trim() || undefined,
      adminEmail,
      adminUsername: adminUsername || undefined,
      createdAt: mut.movement.createdAt,
    };

    insertOfflineSaleRow(saleRecord);
    db.exec('COMMIT');

    return { saleRecord, item: mut.item, movement: mut.movement };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function computeBufferSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function getExistingImportBatchByHash(fileHash: string): {
  id: string;
  filename: string;
  rowCount: number;
  updatedCount: number;
  importedBy: string;
  createdAt: string;
} | null {
  const row = db
    .prepare('SELECT * FROM inventory_import_batches WHERE fileHash = ? LIMIT 1')
    .get(fileHash) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    filename: String(row.filename),
    rowCount: Number(row.rowCount),
    updatedCount: Number(row.updatedCount),
    importedBy: String(row.importedBy),
    createdAt: String(row.createdAt),
  };
}

export function listRecentInventoryImportBatches() {
  const rows = db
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

export function previewStockImportSpreadsheet(
  buffer: Buffer,
  filename: string,
  defaultOperation: 'stock_in' | 'stock_out' | 'set_quantity' = 'stock_in'
): {
  fileHash: string;
  duplicateBatch: ReturnType<typeof getExistingImportBatchByHash>;
  rows: StockImportPreviewRow[];
  validCount: number;
  invalidCount: number;
} {
  const fileHash = computeBufferSha256(buffer);
  const duplicateBatch = getExistingImportBatchByHash(fileHash);
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const inventoryItems = listInventoryWithProducts();

  const bySku = new Map<string, InventoryItem>();
  const byId = new Map<string, InventoryItem>();
  for (const item of inventoryItems) {
    bySku.set(item.sku.trim().toLowerCase(), item);
    byId.set(item.productId.trim().toLowerCase(), item);
  }

  // Track cumulative projected quantities per product across multiple rows in the same spreadsheet
  const runningTotals = new Map<string, number>();
  const previewRows: StockImportPreviewRow[] = [];

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    rawRows.forEach((raw, idx) => {
      const entries = Object.entries(raw).map(([k, v]) => [
        k.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
        String(v ?? '').trim(),
      ] as const);

      const pick = (exactKeys: string[], fuzzyTerms: string[] = []) => {
        for (const k of exactKeys) {
          const hit = entries.find(([ek, val]) => ek === k && val !== '');
          if (hit) return hit[1];
        }
        for (const ft of fuzzyTerms) {
          const hit = entries.find(([ek, val]) => ek.includes(ft) && val !== '');
          if (hit) return hit[1];
        }
        return '';
      };

      const sku = pick(['sku', 'product code', 'item code', 'cat no', 'code'], ['sku', 'code']);
      const productIdRaw = pick(['productid', 'product id', 'id'], ['product id']);
      const opRaw = pick(['operation', 'type', 'action', 'movement'], ['operat', 'movement', 'action']).toLowerCase();
      const qtyRaw = pick(['quantity', 'qty', 'stock', 'delta', 'count', 'units'], ['qty', 'quant', 'stock']);
      const threshRaw = pick(['minthreshold', 'min threshold', 'threshold', 'reorder level', 'min stock'], ['thresh', 'reorder']);
      const reason = pick(['reason', 'notes', 'remarks', 'reference'], ['reason', 'note', 'remark']) || `Spreadsheet import (${filename})`;

      if (!sku && !productIdRaw && !qtyRaw) return;

      let operation: 'stock_in' | 'stock_out' | 'set_quantity' = defaultOperation;
      if (['stock_out', 'stock out', 'out', 'remove', 'deduct', 'subtract', 'issue'].includes(opRaw)) {
        operation = 'stock_out';
      } else if (['set', 'set_quantity', 'set quantity', 'exact', 'adjust', 'adjustment'].includes(opRaw)) {
        operation = 'set_quantity';
      } else if (['stock_in', 'stock in', 'in', 'add', 'receive', 'restock'].includes(opRaw)) {
        operation = 'stock_in';
      }

      const parsedQty = Number(qtyRaw.replace(/,/g, ''));
      const parsedThresh = threshRaw !== '' ? Number(threshRaw.replace(/,/g, '')) : null;
      const matched =
        (sku ? bySku.get(sku.toLowerCase()) : undefined) ||
        (productIdRaw ? byId.get(productIdRaw.toLowerCase()) : undefined);

      if (!matched) {
        previewRows.push({
          rowId: `stkimp-${previewRows.length + 1}-${crypto.randomUUID().slice(0, 5)}`,
          rowNumber: idx + 2,
          sku: sku || productIdRaw || '(missing)',
          productId: productIdRaw || '',
          productName: 'Unmatched SKU',
          operation,
          quantity: Number.isFinite(parsedQty) ? Math.floor(parsedQty) : 0,
          minThreshold: parsedThresh !== null && Number.isFinite(parsedThresh) ? Math.floor(parsedThresh) : null,
          reason,
          currentTotal: 0,
          currentAvailable: 0,
          proposedTotal: 0,
          proposedAvailable: 0,
          valid: false,
          error: `SKU "${sku || productIdRaw}" does not match any existing product (duplicate products are never auto-created).`,
          selected: false,
        });
        return;
      }

      const currentTotal = runningTotals.has(matched.productId)
        ? runningTotals.get(matched.productId)!
        : matched.totalQuantity;
      const currentAvailable = Math.max(0, currentTotal - matched.reservedQuantity);

      let errMsg: string | undefined;
      if (qtyRaw === '' || !Number.isFinite(parsedQty) || !Number.isInteger(parsedQty)) {
        errMsg = 'Quantity must be a valid whole number.';
      } else if (parsedQty < 0) {
        errMsg = 'Negative quantities are not permitted.';
      } else if ((operation === 'stock_in' || operation === 'stock_out') && parsedQty <= 0) {
        errMsg = 'Stock-In / Stock-Out quantity must be greater than 0.';
      } else if (operation === 'stock_out' && parsedQty > currentAvailable) {
        errMsg = `Insufficient available stock (${currentAvailable} available, requested -${parsedQty}).`;
      } else if (operation === 'set_quantity' && parsedQty < matched.reservedQuantity) {
        errMsg = `Quantity cannot be below reserved units (${matched.reservedQuantity}).`;
      } else if (parsedThresh !== null && (!Number.isFinite(parsedThresh) || parsedThresh < 0)) {
        errMsg = 'Minimum threshold must be 0 or greater.';
      }

      const intQty = Number.isFinite(parsedQty) ? Math.floor(parsedQty) : 0;
      const proposedTotal = errMsg
        ? currentTotal
        : operation === 'stock_in'
        ? currentTotal + intQty
        : operation === 'stock_out'
        ? currentTotal - intQty
        : intQty;
      const proposedAvailable = Math.max(0, proposedTotal - matched.reservedQuantity);

      if (!errMsg) {
        runningTotals.set(matched.productId, proposedTotal);
      }

      previewRows.push({
        rowId: `stkimp-${previewRows.length + 1}-${crypto.randomUUID().slice(0, 5)}`,
        rowNumber: idx + 2,
        sku: matched.sku,
        productId: matched.productId,
        productName: matched.productName,
        operation,
        quantity: intQty,
        minThreshold: parsedThresh !== null && Number.isFinite(parsedThresh) ? Math.floor(parsedThresh) : null,
        reason,
        currentTotal,
        currentAvailable,
        proposedTotal,
        proposedAvailable,
        valid: !errMsg,
        error: errMsg,
        selected: !errMsg && !duplicateBatch,
      });
    });
  }

  return {
    fileHash,
    duplicateBatch,
    rows: previewRows,
    validCount: previewRows.filter((r) => r.valid).length,
    invalidCount: previewRows.filter((r) => !r.valid).length,
  };
}

export function commitStockImportRows(params: {
  fileHash: string;
  filename: string;
  rows: StockImportPreviewRow[];
  performedBy: string;
}): { updatedCount: number; movements: StockMovement[]; batchId: string } {
  const { fileHash, filename, rows, performedBy } = params;
  if (!fileHash) {
    throw new InventoryError('Missing import file verification hash.', 400);
  }

  const selectedRows = rows.filter((r) => r.selected && r.valid);
  if (selectedRows.length === 0) {
    throw new InventoryError('No valid rows selected to import.', 400);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const dup = getExistingImportBatchByHash(fileHash);
    if (dup) {
      throw new InventoryError(
        `Duplicate stock import blocked: "${dup.filename}" was already imported on ${new Date(dup.createdAt).toLocaleString('en-IN')} by ${dup.importedBy}.`,
        409
      );
    }

    const movements: StockMovement[] = [];
    for (const row of selectedRows) {
      const out = applyInventoryMutation({
        productIdOrSku: row.productId || row.sku,
        operation: row.operation,
        quantity: row.quantity,
        minThreshold: row.minThreshold !== null && row.minThreshold !== undefined ? row.minThreshold : undefined,
        reason: row.reason || `Batch stock import (${filename})`,
        referenceId: filename,
        source: 'csv_excel_import',
        performedBy,
        movementTypeOverride: 'import_batch',
        useTransaction: false,
      });
      movements.push(out.movement);
    }

    const batchId = `invbat-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    db.prepare(`
      INSERT INTO inventory_import_batches (id, fileHash, filename, rowCount, updatedCount, importedBy, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(batchId, fileHash, filename.slice(0, 180), rows.length, movements.length, performedBy, new Date().toISOString());

    db.exec('COMMIT');
    return { updatedCount: movements.length, movements, batchId };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}
