import crypto from 'crypto';
import * as XLSX from 'xlsx';
import { DataStoreError, getDataStore } from './dataStore.ts';
import type {
  InventoryItem,
  InventorySummary,
  OfflinePaymentMode,
  OfflineSaleRecord,
  OfflineSaleTransactionType,
  Product,
  StockImportPreviewRow,
  StockMovement,
  StockMovementSource,
  StockMovementType,
} from '../src/types/store.ts';

export type InventoryOperation = 'stock_in' | 'stock_out' | 'set_quantity' | 'set_threshold';

export class InventoryError extends DataStoreError {
  constructor(message: string, status = 400) {
    super(message, status);
  }
}

export async function listInventoryWithProducts(): Promise<InventoryItem[]> {
  return getDataStore().listInventoryWithProducts();
}

export async function getInventoryByProductOrSku(identifier: string): Promise<InventoryItem | null> {
  return getDataStore().getInventoryByProductOrSku(identifier);
}

export async function getInventorySummary(): Promise<InventorySummary> {
  return getDataStore().getInventorySummary();
}

export async function listStockMovements(limit = 200, productId?: string): Promise<StockMovement[]> {
  return getDataStore().listStockMovements(limit, productId);
}

export async function applyInventoryMutation(params: {
  productIdOrSku: string;
  operation: InventoryOperation;
  quantity: number;
  minThreshold?: number;
  reason?: string;
  referenceId?: string;
  source: StockMovementSource;
  performedBy: string;
  movementTypeOverride?: StockMovementType;
}): Promise<{ item: InventoryItem; movement: StockMovement }> {
  return getDataStore().applyInventoryMutation(params);
}

export async function syncProductInventoryOnSave(
  product: Product,
  performedBy: string,
  source: StockMovementSource = 'manual'
): Promise<void> {
  await getDataStore().syncProductInventoryOnSave(product, performedBy, source);
}

export async function recordOfflineSaleOrAdjustmentTransaction(params: {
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
  return getDataStore().recordOfflineSaleAtomic(params);
}

export function computeBufferSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export async function getExistingImportBatchByHash(fileHash: string) {
  return getDataStore().getExistingImportBatchByHash(fileHash);
}

export async function listRecentInventoryImportBatches() {
  return getDataStore().listRecentInventoryImportBatches();
}

export async function previewStockImportSpreadsheet(
  buffer: Buffer,
  filename: string,
  defaultOperation: 'stock_in' | 'stock_out' | 'set_quantity' = 'stock_in'
): Promise<{
  fileHash: string;
  duplicateBatch: Awaited<ReturnType<typeof getExistingImportBatchByHash>>;
  rows: StockImportPreviewRow[];
  validCount: number;
  invalidCount: number;
}> {
  const fileHash = computeBufferSha256(buffer);
  const duplicateBatch = await getExistingImportBatchByHash(fileHash);
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const inventoryItems = await listInventoryWithProducts();

  const bySku = new Map<string, InventoryItem>();
  const byId = new Map<string, InventoryItem>();
  for (const item of inventoryItems) {
    bySku.set(item.sku.trim().toLowerCase(), item);
    byId.set(item.productId.trim().toLowerCase(), item);
  }

  const runningTotals = new Map<string, number>();
  const previewRows: StockImportPreviewRow[] = [];

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    rawRows.forEach((raw, idx) => {
      const entries = Object.entries(raw).map(
        ([k, v]) =>
          [
            k
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, ' ')
              .trim(),
            String(v ?? '').trim(),
          ] as const
      );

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
      const opRaw = pick(
        ['operation', 'type', 'action', 'movement'],
        ['operat', 'movement', 'action']
      ).toLowerCase();
      const qtyRaw = pick(
        ['quantity', 'qty', 'stock', 'delta', 'count', 'units'],
        ['qty', 'quant', 'stock']
      );
      const threshRaw = pick(
        ['minthreshold', 'min threshold', 'threshold', 'reorder level', 'min stock'],
        ['thresh', 'reorder']
      );
      const reason =
        pick(['reason', 'notes', 'remarks', 'reference'], ['reason', 'note', 'remark']) ||
        `Spreadsheet import (${filename})`;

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
          minThreshold:
            parsedThresh !== null && Number.isFinite(parsedThresh)
              ? Math.floor(parsedThresh)
              : null,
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
        minThreshold:
          parsedThresh !== null && Number.isFinite(parsedThresh) ? Math.floor(parsedThresh) : null,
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

export async function commitStockImportRows(params: {
  fileHash: string;
  filename: string;
  rows: StockImportPreviewRow[];
  performedBy: string;
}): Promise<{ updatedCount: number; movements: StockMovement[]; batchId: string }> {
  return getDataStore().commitStockImportAtomic(params);
}
