import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { GoogleGenAI, Type } from '@google/genai';
import { generateContentWithFallback } from './aiUtils.ts';
import type {
  Category,
  ImportPreviewRow,
  Product,
  SafetyClassification,
  UploadedMediaAsset,
} from '../src/types/store.ts';
import {
  normalizeDeliveryCharge,
  normalizeGstRate,
} from '../src/utils/pricing.ts';
import {
  isR2Configured,
  uploadPrivateFileToR2,
  uploadPublicAssetToR2,
} from './r2Storage.ts';

const DATA_ROOT_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
export const UPLOADS_ROOT_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.resolve(process.cwd(), 'uploads');
export const CATALOGUE_DOCS_DIR = path.resolve(UPLOADS_ROOT_DIR, 'catalogues');
export const PRODUCT_IMAGES_DIR = path.resolve(UPLOADS_ROOT_DIR, 'products');
export const BRAND_ASSETS_DIR = path.resolve(UPLOADS_ROOT_DIR, 'brand');
export const PAYMENT_PROOFS_DIR = path.resolve(DATA_ROOT_DIR, 'payment_proofs');

for (const dir of [UPLOADS_ROOT_DIR, CATALOGUE_DOCS_DIR, PRODUCT_IMAGES_DIR, BRAND_ASSETS_DIR, PAYMENT_PROOFS_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export interface RawExtractedRow {
  name?: string;
  sku?: string;
  brand?: string;
  manufacturer?: string;
  category?: string;
  priceInr?: number | null;
  gstRate?: number | null;
  deliveryChargeInr?: number | null;
  freeDelivery?: boolean;
  packagingSize?: string;
  description?: string;
  specifications?: Record<string, string>;
  stockQuantity?: number | null;
  safetyClass?: string;
  sourceFile?: string;
  sourcePage?: string;
}

export function resolveSafeUploadPath(fileUrl: string): string | null {
  if (!fileUrl.startsWith('/uploads/')) return null;
  const rel = fileUrl.slice('/uploads/'.length).replace(/^\/+/, '');
  const resolved = path.resolve(UPLOADS_ROOT_DIR, rel);
  if (!resolved.startsWith(UPLOADS_ROOT_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function resolveSafePaymentProofPath(safeFilename: string): string | null {
  if (!safeFilename || typeof safeFilename !== 'string') return null;
  const cleanName = path.basename(safeFilename.trim());
  if (!cleanName || cleanName !== safeFilename.trim()) return null;
  const resolved = path.resolve(PAYMENT_PROOFS_DIR, cleanName);
  if (!resolved.startsWith(PAYMENT_PROOFS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export type SupportedImageFormat = 'png' | 'jpg' | 'webp' | 'gif' | 'bmp' | 'ico' | 'svg';

export function detectImageMagicFormat(buffer: Buffer): Exclude<SupportedImageFormat, 'svg'> | null {
  if (buffer.byteLength < 6) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.byteLength >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  // GIF: GIF87a or GIF89a
  const head6 = buffer.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') {
    return 'gif';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  // BMP: BM
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'bmp';
  }
  // ICO: 00 00 01 00
  if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return 'ico';
  }
  return null;
}

export function validateAndSanitizeSvg(buffer: Buffer): Buffer | null {
  if (buffer.byteLength === 0 || buffer.byteLength > 2 * 1024 * 1024) return null;
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!/<svg[\s>]/i.test(text) || !/<\/svg>/i.test(text)) {
    return null;
  }
  // Reject dangerous embedded scripts or foreign HTML payloads rather than silently mangling malicious SVG files
  if (/<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b|javascript:|vbscript:|data:text\/html/i.test(text)) {
    throw new Error('SVG contains disallowed active scripts or external HTML elements.');
  }
  // Strip any inline on*= event handler attributes just in case
  const sanitized = text.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return Buffer.from(sanitized, 'utf8');
}

export function saveOriginalCatalogueDocument(
  filename: string,
  buffer: Buffer
): { id: string; safeFilename: string; fileUrl: string; diskPath: string } {
  const docId = `catdoc-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const ext = path.extname(filename).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '.bin';
  const base =
    path
      .basename(filename, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 48) || 'catalogue';
  const safeFilename = `${docId}-${base}${ext}`;
  const resolved = path.resolve(CATALOGUE_DOCS_DIR, safeFilename);
  if (!resolved.startsWith(CATALOGUE_DOCS_DIR + path.sep)) {
    throw new Error('Invalid catalogue document path.');
  }
  fs.writeFileSync(resolved, buffer);
  return {
    id: docId,
    safeFilename,
    fileUrl: `/uploads/catalogues/${safeFilename}`,
    diskPath: resolved,
  };
}

export function saveUploadedImageFile(
  filename: string,
  buffer: Buffer,
  target: 'products' | 'brand',
  options?: { allowSvg?: boolean }
): { id: string; safeFilename: string; fileUrl: string; diskPath: string; format: SupportedImageFormat } {
  let finalBuffer = buffer;
  let format: SupportedImageFormat | null = detectImageMagicFormat(buffer);

  if (!format && options?.allowSvg) {
    const cleanSvg = validateAndSanitizeSvg(buffer);
    if (cleanSvg) {
      format = 'svg';
      finalBuffer = cleanSvg;
    }
  }

  if (!format) {
    throw new Error(
      options?.allowSvg
        ? 'Invalid image file content. Upload a valid PNG, JPEG, WebP, GIF, BMP, ICO, or static SVG image.'
        : 'Invalid image file content. Upload a valid PNG, JPEG, WebP, GIF, BMP, or ICO image.'
    );
  }
  const dir = target === 'brand' ? BRAND_ASSETS_DIR : PRODUCT_IMAGES_DIR;
  const assetId = `${target === 'brand' ? 'logo' : 'img'}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const rawBase = path.basename(filename, path.extname(filename));
  const safeBase = rawBase.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 48) || target;
  const safeFilename = `${assetId}-${safeBase}.${format}`;
  const resolved = path.resolve(dir, safeFilename);
  if (!resolved.startsWith(dir + path.sep)) {
    throw new Error('Invalid image destination path.');
  }
  fs.writeFileSync(resolved, finalBuffer);
  return {
    id: assetId,
    safeFilename,
    fileUrl: `/uploads/${target}/${safeFilename}`,
    diskPath: resolved,
    format,
  };
}

export function savePaymentProofImage(
  orderId: string,
  filename: string,
  buffer: Buffer
): {
  safeFilename: string;
  diskPath: string;
  format: Exclude<SupportedImageFormat, 'svg'>;
  sizeBytes: number;
} {
  const format = detectImageMagicFormat(buffer);
  if (!format || format === 'ico') {
    throw new Error('Invalid screenshot image. Please upload a valid PNG, JPEG, WebP, GIF, or BMP payment screenshot.');
  }
  const safeOrderId = orderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'order';
  const rawBase = path.basename(filename || 'payment-proof', path.extname(filename || ''));
  const safeBase = rawBase.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 32) || 'proof';
  const safeFilename = `proof-${safeOrderId}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}-${safeBase}.${format}`;
  const resolved = path.resolve(PAYMENT_PROOFS_DIR, safeFilename);
  if (!resolved.startsWith(PAYMENT_PROOFS_DIR + path.sep)) {
    throw new Error('Invalid payment proof storage path.');
  }
  fs.writeFileSync(resolved, buffer);
  return {
    safeFilename,
    diskPath: resolved,
    format,
    sizeBytes: buffer.byteLength,
  };
}

export function imageFormatToMime(format: SupportedImageFormat): string {
  switch (format) {
    case 'png':
      return 'image/png';
    case 'jpg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'bmp':
      return 'image/bmp';
    case 'ico':
      return 'image/x-icon';
    case 'svg':
      return 'image/svg+xml';
  }
}

export async function storeCatalogueDocumentPersistent(
  filename: string,
  buffer: Buffer,
  mimeType: string
): Promise<{
  id: string;
  safeFilename: string;
  fileUrl: string;
  storageKey?: string;
  bucketType: 'private' | 'local';
  diskPath?: string;
}> {
  const docId = `catdoc-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const ext = path.extname(filename).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '.bin';
  const base =
    path
      .basename(filename, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 48) || 'catalogue';
  const safeFilename = `${docId}-${base}${ext}`;

  if (isR2Configured()) {
    const storageKey = `catalogues/${safeFilename}`;
    await uploadPrivateFileToR2({
      storageKey,
      buffer,
      contentType: mimeType || 'application/octet-stream',
    });
    return {
      id: docId,
      safeFilename,
      fileUrl: `/api/admin/catalogue-documents/${docId}/file`,
      storageKey,
      bucketType: 'private',
    };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('Cloudflare R2 private storage must be configured in production to store catalogue documents.');
  }

  const resolved = path.resolve(CATALOGUE_DOCS_DIR, safeFilename);
  if (!resolved.startsWith(CATALOGUE_DOCS_DIR + path.sep)) {
    throw new Error('Invalid catalogue document path.');
  }
  fs.writeFileSync(resolved, buffer);
  return {
    id: docId,
    safeFilename,
    fileUrl: `/uploads/catalogues/${safeFilename}`,
    bucketType: 'local',
    diskPath: resolved,
  };
}

export async function storePublicImageAssetPersistent(
  filename: string,
  buffer: Buffer,
  target: 'products' | 'brand',
  options?: { allowSvg?: boolean }
): Promise<{
  id: string;
  safeFilename: string;
  fileUrl: string;
  storageKey?: string;
  bucketType: 'public' | 'local';
  diskPath?: string;
  format: SupportedImageFormat;
  contentType: string;
  sizeBytes: number;
}> {
  let finalBuffer = buffer;
  let format: SupportedImageFormat | null = detectImageMagicFormat(buffer);

  if (!format && options?.allowSvg) {
    const cleanSvg = validateAndSanitizeSvg(buffer);
    if (cleanSvg) {
      format = 'svg';
      finalBuffer = cleanSvg;
    }
  }

  if (!format) {
    throw new Error(
      options?.allowSvg
        ? 'Invalid image file content. Upload a valid PNG, JPEG, WebP, GIF, BMP, ICO, or static SVG image.'
        : 'Invalid image file content. Upload a valid PNG, JPEG, WebP, GIF, BMP, or ICO image.'
    );
  }

  const assetId = `${target === 'brand' ? 'logo' : 'img'}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const rawBase = path.basename(filename, path.extname(filename));
  const safeBase = rawBase.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 48) || target;
  const safeFilename = `${assetId}-${safeBase}.${format}`;
  const contentType = imageFormatToMime(format);

  if (isR2Configured()) {
    const storageKey = `${target}/${safeFilename}`;
    const uploaded = await uploadPublicAssetToR2({
      storageKey,
      buffer: finalBuffer,
      contentType,
    });
    return {
      id: assetId,
      safeFilename,
      fileUrl: uploaded.fileUrl,
      storageKey: uploaded.storageKey,
      bucketType: 'public',
      format,
      contentType,
      sizeBytes: finalBuffer.byteLength,
    };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('Cloudflare R2 public storage must be configured in production to store image assets.');
  }

  const dir = target === 'brand' ? BRAND_ASSETS_DIR : PRODUCT_IMAGES_DIR;
  const resolved = path.resolve(dir, safeFilename);
  if (!resolved.startsWith(dir + path.sep)) {
    throw new Error('Invalid image destination path.');
  }
  fs.writeFileSync(resolved, finalBuffer);
  return {
    id: assetId,
    safeFilename,
    fileUrl: `/uploads/${target}/${safeFilename}`,
    bucketType: 'local',
    diskPath: resolved,
    format,
    contentType,
    sizeBytes: finalBuffer.byteLength,
  };
}

export async function storePaymentProofPersistent(
  orderId: string,
  filename: string,
  buffer: Buffer
): Promise<{
  safeFilename: string;
  storageKey?: string;
  bucketType: 'private' | 'local';
  diskPath?: string;
  format: Exclude<SupportedImageFormat, 'svg'>;
  contentType: string;
  sizeBytes: number;
}> {
  const format = detectImageMagicFormat(buffer);
  if (!format || format === 'ico') {
    throw new Error('Invalid screenshot image. Please upload a valid PNG, JPEG, WebP, GIF, or BMP payment screenshot.');
  }
  const safeOrderId = orderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'order';
  const rawBase = path.basename(filename || 'payment-proof', path.extname(filename || ''));
  const safeBase = rawBase.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 32) || 'proof';
  const safeFilename = `proof-${safeOrderId}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}-${safeBase}.${format}`;
  const contentType = imageFormatToMime(format);

  if (isR2Configured()) {
    const storageKey = `payment-proofs/${safeFilename}`;
    await uploadPrivateFileToR2({
      storageKey,
      buffer,
      contentType,
    });
    return {
      safeFilename,
      storageKey,
      bucketType: 'private',
      format,
      contentType,
      sizeBytes: buffer.byteLength,
    };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('Cloudflare R2 private storage must be configured in production to store payment proofs.');
  }

  const resolved = path.resolve(PAYMENT_PROOFS_DIR, safeFilename);
  if (!resolved.startsWith(PAYMENT_PROOFS_DIR + path.sep)) {
    throw new Error('Invalid payment proof storage path.');
  }
  fs.writeFileSync(resolved, buffer);
  return {
    safeFilename,
    bucketType: 'local',
    diskPath: resolved,
    format,
    contentType,
    sizeBytes: buffer.byteLength,
  };
}

export async function verifyPdfBufferReadable(diskBuffer: Buffer): Promise<{
  readable: boolean;
  pageCount: number;
  isEncrypted: boolean;
  summary: string;
  error?: string;
}> {
  try {
    if (diskBuffer.byteLength < 8 || !diskBuffer.subarray(0, 5).toString('ascii').startsWith('%PDF-')) {
      return {
        readable: false,
        pageCount: 0,
        isEncrypted: false,
        summary: 'Failed PDF header validation',
        error: 'File does not contain a valid %PDF header.',
      };
    }
    const pdfDoc = await PDFDocument.load(diskBuffer, { ignoreEncryption: true });
    const pageCount = pdfDoc.getPageCount();
    if (pageCount <= 0) {
      return {
        readable: false,
        pageCount: 0,
        isEncrypted: pdfDoc.isEncrypted,
        summary: 'PDF has zero readable pages',
        error: 'PDF contains 0 pages.',
      };
    }
    return {
      readable: true,
      pageCount,
      isEncrypted: pdfDoc.isEncrypted,
      summary: `Verified readable PDF · ${pageCount} page(s)${pdfDoc.isEncrypted ? ' (encrypted)' : ''}`,
    };
  } catch (err) {
    return {
      readable: false,
      pageCount: 0,
      isEncrypted: false,
      summary: 'Unreadable or corrupted PDF',
      error: err instanceof Error ? err.message : 'Unable to parse PDF structure.',
    };
  }
}

export async function verifyStoredPdfReadable(diskPath: string): Promise<{
  readable: boolean;
  pageCount: number;
  isEncrypted: boolean;
  summary: string;
  error?: string;
}> {
  try {
    return await verifyPdfBufferReadable(fs.readFileSync(diskPath));
  } catch (err) {
    return {
      readable: false,
      pageCount: 0,
      isEncrypted: false,
      summary: 'Unreadable or corrupted PDF',
      error: err instanceof Error ? err.message : 'Unable to parse PDF structure.',
    };
  }
}

export function verifySpreadsheetBufferReadable(
  diskBuffer: Buffer,
  originalFilename: string
): {
  readable: boolean;
  sheetNames: string[];
  estimatedRows: number;
  summary: string;
  error?: string;
} {
  try {
    if (diskBuffer.byteLength === 0) {
      return {
        readable: false,
        sheetNames: [],
        estimatedRows: 0,
        summary: 'Empty spreadsheet file',
        error: 'File is 0 bytes.',
      };
    }
    const ext = path.extname(originalFilename).toLowerCase();
    if (ext === '.xlsx') {
      const isZip = diskBuffer[0] === 0x50 && diskBuffer[1] === 0x4b;
      if (!isZip) {
        return {
          readable: false,
          sheetNames: [],
          estimatedRows: 0,
          summary: 'Invalid XLSX archive',
          error: 'XLSX file signature is invalid.',
        };
      }
    }
    const wb = XLSX.read(diskBuffer, { type: 'buffer' });
    const sheetNames = wb.SheetNames || [];
    if (sheetNames.length === 0) {
      return {
        readable: false,
        sheetNames: [],
        estimatedRows: 0,
        summary: 'No sheets found in workbook',
        error: 'Spreadsheet contains zero sheets.',
      };
    }
    const extracted = extractRowsFromSpreadsheet(diskBuffer, originalFilename);
    return {
      readable: true,
      sheetNames,
      estimatedRows: extracted.length,
      summary: `Verified readable ${ext.replace('.', '').toUpperCase() || 'spreadsheet'} · ${sheetNames.length} sheet(s), ${extracted.length} product row(s)`,
    };
  } catch (err) {
    return {
      readable: false,
      sheetNames: [],
      estimatedRows: 0,
      summary: 'Unreadable spreadsheet file',
      error: err instanceof Error ? err.message : 'Unable to parse workbook.',
    };
  }
}

export function verifyStoredSpreadsheetReadable(
  diskPath: string,
  originalFilename: string
): {
  readable: boolean;
  sheetNames: string[];
  estimatedRows: number;
  summary: string;
  error?: string;
} {
  try {
    return verifySpreadsheetBufferReadable(fs.readFileSync(diskPath), originalFilename);
  } catch (err) {
    return {
      readable: false,
      sheetNames: [],
      estimatedRows: 0,
      summary: 'Unreadable spreadsheet file',
      error: err instanceof Error ? err.message : 'Unable to parse workbook.',
    };
  }
}

export function verifyImageBufferReadable(
  diskBuffer: Buffer,
  filenameHint = ''
): {
  readable: boolean;
  format?: SupportedImageFormat;
  sizeBytes: number;
  summary: string;
  error?: string;
} {
  try {
    let fmt: SupportedImageFormat | null = detectImageMagicFormat(diskBuffer);
    if (!fmt && path.extname(filenameHint).toLowerCase() === '.svg') {
      const sanitized = validateAndSanitizeSvg(diskBuffer);
      if (sanitized) fmt = 'svg';
    }
    if (!fmt) {
      return {
        readable: false,
        sizeBytes: diskBuffer.byteLength,
        summary: 'Unreadable image payload',
        error: 'Stored file does not match supported image signatures.',
      };
    }
    const kb = Math.max(1, Math.round(diskBuffer.byteLength / 1024));
    return {
      readable: true,
      format: fmt,
      sizeBytes: diskBuffer.byteLength,
      summary: `Verified readable ${fmt.toUpperCase()} image (${kb} KB)`,
    };
  } catch (err) {
    return {
      readable: false,
      sizeBytes: 0,
      summary: 'Unable to read stored image',
      error: err instanceof Error ? err.message : 'Image read failed.',
    };
  }
}

export function verifyStoredImageReadable(diskPath: string): {
  readable: boolean;
  format?: SupportedImageFormat;
  sizeBytes: number;
  summary: string;
  error?: string;
} {
  try {
    return verifyImageBufferReadable(fs.readFileSync(diskPath), diskPath);
  } catch (err) {
    return {
      readable: false,
      sizeBytes: 0,
      summary: 'Unable to read stored image',
      error: err instanceof Error ? err.message : 'Image read failed.',
    };
  }
}

export function extractRowsFromSpreadsheet(
  buffer: Buffer,
  sourceFilename = ''
): RawExtractedRow[] {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const extracted: RawExtractedRow[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    jsonRows.forEach((row, rowIndex) => {
      const entries = Object.entries(row).map(([k, v]) => [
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

      const rawPrice = pick(
        ['price', 'priceinr', 'price inr', 'selling price', 'unit price', 'rate', 'mrp', 'inr', 'amount'],
        ['price', 'rate', 'mrp', 'cost']
      );
      const parsedPrice = rawPrice ? Number(rawPrice.replace(/[^0-9.]/g, '')) : NaN;
      const rawStock = pick(
        ['stock', 'stockquantity', 'stock quantity', 'qty', 'quantity', 'available'],
        ['stock', 'qty']
      );
      const parsedStock = rawStock ? parseInt(rawStock.replace(/[^0-9]/g, ''), 10) : NaN;

      const specs: Record<string, string> = {};
      const rawSpecs = pick(['specifications', 'specs', 'details', 'technical specs'], ['spec']);
      if (rawSpecs) {
        rawSpecs.split(/[;|]/).forEach((pair) => {
          const idx = pair.indexOf(':');
          if (idx > 0) {
            specs[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
          }
        });
      }
      const casVal = pick(['cas', 'cas no', 'cas number'], ['cas no', 'cas number']);
      if (casVal && !specs['CAS']) specs['CAS'] = casVal;
      const formulaVal = pick(['formula', 'chemical formula', 'molecular formula'], ['formula']);
      if (formulaVal && !specs['Formula']) specs['Formula'] = formulaVal;

      const name = pick(
        ['name', 'product', 'product name', 'item', 'item name', 'title', 'description'],
        ['product name', 'item name', 'title']
      );
      const sku = pick(
        ['sku', 'code', 'product code', 'cat no', 'catalog no', 'catalogue no', 'item code', 'part no'],
        ['sku', 'cat no', 'catalog', 'code']
      );
      const brand = pick(['brand', 'make', 'company'], ['brand', 'make']);
      const manufacturer = pick(['manufacturer', 'mfg', 'maker'], ['manufactur', 'mfg']);
      const category = pick(['category', 'categoryname', 'category name', 'group', 'division'], ['categor']);
      const packagingSize = pick(
        ['packaging', 'packagingsize', 'packaging size', 'pack size', 'pack', 'size', 'unit', 'capacity'],
        ['pack', 'size']
      );
      const description = pick(['description', 'desc', 'notes', 'remarks'], ['descript']);
      const safetyClass = pick(['safety', 'safetyclass', 'safety class', 'hazard', 'classification'], ['safety', 'hazard']);
      const rawGst = pick(['gst', 'gstrate', 'gst rate', 'gst percent', 'tax'], ['gst']);
      const parsedGst = rawGst ? Number(rawGst.replace(/[^0-9.]/g, '')) : NaN;
      const rawDelivery = pick(['delivery', 'deliverycharge', 'delivery charge', 'deliverychargeinr', 'shipping'], ['delivery', 'shipping']);
      const parsedDelivery = rawDelivery ? Number(rawDelivery.replace(/[^0-9.]/g, '')) : NaN;
      const rawFreeDelivery = pick(['freedelivery', 'free delivery', 'free shipping'], ['free delivery', 'free shipping']);
      const parsedFreeDelivery = /^(true|yes|1|y)$/i.test(rawFreeDelivery);

      if (!name && !sku && !rawPrice) return;

      extracted.push({
        name,
        sku,
        brand: brand || manufacturer,
        manufacturer: manufacturer || brand,
        category: category || (sheetName !== 'Sheet1' ? sheetName : ''),
        priceInr: Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : null,
        gstRate: Number.isFinite(parsedGst) ? normalizeGstRate(parsedGst, 18) : null,
        deliveryChargeInr: Number.isFinite(parsedDelivery) ? normalizeDeliveryCharge(parsedDelivery, 0) : null,
        freeDelivery: parsedFreeDelivery,
        packagingSize,
        description,
        specifications: specs,
        stockQuantity: Number.isFinite(parsedStock) ? parsedStock : null,
        safetyClass,
        sourceFile: sourceFilename,
        sourcePage: `${sheetName} · Row ${rowIndex + 2}`,
      });
    });
  }

  return extracted;
}

async function extractPdfChunkWithGemini(
  ai: GoogleGenAI,
  chunkBuffer: Buffer,
  sourceFilename: string,
  pageOffsetStart: number,
  pageOffsetEnd: number
): Promise<RawExtractedRow[]> {
  const response = await generateContentWithFallback(ai, (model) => ({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: 'application/pdf',
              data: chunkBuffer.toString('base64'),
            },
          },
          {
            text:
              `Extract all scientific/laboratory product entries from these PDF pages (document pages ${pageOffsetStart} to ${pageOffsetEnd}). ` +
              'ONLY extract information literally visible in the document. If a price, brand, packaging size, or SKU is missing or unclear, leave priceInr null or the string empty—NEVER invent or guess values.',
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              sku: { type: Type.STRING },
              brand: { type: Type.STRING },
              manufacturer: { type: Type.STRING },
              category: { type: Type.STRING },
              priceInr: { type: Type.NUMBER, nullable: true },
              packagingSize: { type: Type.STRING },
              description: { type: Type.STRING },
              pageNumber: { type: Type.INTEGER, nullable: true },
              specificationsText: {
                type: Type.STRING,
                description: 'Semicolon-separated Key: Value pairs if specifications are shown.',
              },
            },
          },
        },
      },
    }));

  const rawJson = (response.text || '[]')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const parsed = JSON.parse(rawJson) as Array<
    RawExtractedRow & { specificationsText?: string; pageNumber?: number | null }
  >;
  return parsed.map((item) => {
    const specs: Record<string, string> = {};
    if (item.specificationsText) {
      item.specificationsText.split(';').forEach((pair) => {
        const idx = pair.indexOf(':');
        if (idx > 0) specs[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
      });
    }
    const resolvedPage =
      typeof item.pageNumber === 'number' && item.pageNumber >= 1
        ? pageOffsetStart + item.pageNumber - 1
        : null;
    const pageLabel = resolvedPage
      ? `Page ${resolvedPage}`
      : pageOffsetStart === pageOffsetEnd
      ? `Page ${pageOffsetStart}`
      : `Pages ${pageOffsetStart}-${pageOffsetEnd}`;

    return {
      name: item.name || '',
      sku: item.sku || '',
      brand: item.brand || item.manufacturer || '',
      manufacturer: item.manufacturer || item.brand || '',
      category: item.category || '',
      priceInr: typeof item.priceInr === 'number' && item.priceInr > 0 ? item.priceInr : null,
      packagingSize: item.packagingSize || '',
      description: item.description || '',
      specifications: specs,
      stockQuantity: null,
      safetyClass: 'standard',
      sourceFile: sourceFilename,
      sourcePage: pageLabel,
    };
  });
}

export async function extractRowsFromPdfWithGemini(
  buffer: Buffer,
  options?: { sourceFilename?: string; pagesPerBatch?: number; pageStart?: number; pageEnd?: number }
): Promise<{ rows: RawExtractedRow[]; totalPages: number; batchesProcessed: number }> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      'GEMINI_API_KEY is required on the server to extract PDF catalogues. Please configure it in Settings > Secrets (or upload Excel/CSV files which extract locally).'
    );
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const sourceFilename = options?.sourceFilename || 'catalogue.pdf';
  const batchSize = Math.max(1, Math.min(12, options?.pagesPerBatch ?? 8));
  const startIdx = Math.max(0, (options?.pageStart ?? 1) - 1);
  const endIdx = Math.min(totalPages - 1, (options?.pageEnd ?? totalPages) - 1);

  if (totalPages <= batchSize && startIdx === 0 && endIdx === totalPages - 1) {
    const rows = await extractPdfChunkWithGemini(ai, buffer, sourceFilename, 1, totalPages);
    return { rows, totalPages, batchesProcessed: 1 };
  }

  const allRows: RawExtractedRow[] = [];
  let batchesProcessed = 0;
  for (let i = startIdx; i <= endIdx; i += batchSize) {
    const chunkEnd = Math.min(endIdx, i + batchSize - 1);
    const chunkDoc = await PDFDocument.create();
    const indices = Array.from({ length: chunkEnd - i + 1 }, (_, k) => i + k);
    const copiedPages = await chunkDoc.copyPages(srcDoc, indices);
    copiedPages.forEach((page) => chunkDoc.addPage(page));
    const chunkBytes = await chunkDoc.save();
    const chunkRows = await extractPdfChunkWithGemini(
      ai,
      Buffer.from(chunkBytes),
      sourceFilename,
      i + 1,
      chunkEnd + 1
    );
    allRows.push(...chunkRows);
    batchesProcessed++;
  }

  return { rows: allRows, totalPages, batchesProcessed };
}

function normalizeMatchToken(val: string): string {
  return val.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function matchAssetUrlsForRow(
  sku: string,
  name: string,
  assets: UploadedMediaAsset[]
): string[] {
  const imageAssets = assets.filter((a) => a.kind === 'product_image' && a.verified);
  if (imageAssets.length === 0) return [];
  const normSku = normalizeMatchToken(sku);
  const normName = normalizeMatchToken(name);
  const matched: string[] = [];

  for (const asset of imageAssets) {
    const stem = path.basename(asset.filename, path.extname(asset.filename));
    const normStem = normalizeMatchToken(stem);
    if (!normStem || normStem.length < 3) continue;
    if (
      (normSku && normSku.length >= 3 && (normStem === normSku || normStem.includes(normSku) || normSku.includes(normStem))) ||
      (normName && normName.length >= 5 && (normStem === normName || normName.includes(normStem)))
    ) {
      matched.push(asset.fileUrl);
    }
  }
  return Array.from(new Set(matched)).slice(0, 6);
}

export function buildValidatedImportPreview(
  rawRows: RawExtractedRow[],
  existingProducts: Product[],
  categories: Category[],
  uploadedAssets: UploadedMediaAsset[] = []
): ImportPreviewRow[] {
  const existingSkuMap = new Map<string, Product>();
  const existingNameMap = new Map<string, Product>();
  for (const p of existingProducts) {
    if (p?.sku) existingSkuMap.set(String(p.sku).trim().toLowerCase(), p);
    if (p?.name) existingNameMap.set(String(p.name).trim().toLowerCase(), p);
  }

  const seenSkusInBatch = new Map<string, { name: string; priceInr: number | null; brand: string }>();
  const seenNamesInBatch = new Map<string, string>();

  return rawRows.map((raw, index) => {
    const name = (raw.name || '').trim();
    const sku = (raw.sku || '').trim();
    const brand = (raw.brand || raw.manufacturer || '').trim();
    const manufacturer = (raw.manufacturer || brand || '').trim();
    const priceInr = typeof raw.priceInr === 'number' && raw.priceInr > 0 ? raw.priceInr : null;
    const packagingSize = (raw.packagingSize || '').trim();
    const description = (raw.description || '').trim();
    const flags: string[] = [];

    if (!name || name.length < 3 || /^(item|product|unknown|n\/a|na|-)$/i.test(name)) {
      flags.push('Unclear or missing product name');
    }
    if (!sku) {
      flags.push('Missing SKU / product code');
    }
    if (priceInr === null) {
      flags.push('Missing or invalid INR price');
    }

    const skuLower = sku.toLowerCase();
    const nameLower = name.toLowerCase();

    if (skuLower) {
      const dbMatch = existingSkuMap.get(skuLower);
      if (dbMatch) {
        if (
          (priceInr !== null && Math.abs(dbMatch.priceInr - priceInr) > 0.01) ||
          (brand && dbMatch.brand.toLowerCase() !== brand.toLowerCase())
        ) {
          flags.push(
            `Conflicting info with existing catalogue SKU (${dbMatch.name}, ₹${dbMatch.priceInr}, ${dbMatch.brand})`
          );
        } else {
          flags.push(`Duplicate SKU already in catalogue (${dbMatch.sku})`);
        }
      }

      const batchMatch = seenSkusInBatch.get(skuLower);
      if (batchMatch) {
        if (
          batchMatch.priceInr !== priceInr ||
          batchMatch.name.toLowerCase() !== nameLower ||
          batchMatch.brand.toLowerCase() !== brand.toLowerCase()
        ) {
          flags.push('Conflicting duplicate SKU inside uploaded file');
        } else {
          flags.push('Duplicate SKU inside uploaded file');
        }
      } else {
        seenSkusInBatch.set(skuLower, { name, priceInr, brand });
      }
    }

    if (nameLower) {
      const dbByName = existingNameMap.get(nameLower);
      if (dbByName && (!skuLower || dbByName.sku.toLowerCase() !== skuLower)) {
        if (brand && dbByName.brand.toLowerCase() !== brand.toLowerCase()) {
          flags.push(
            `Duplicate product name across manufacturers (${dbByName.brand} vs ${brand}) — review before importing`
          );
        } else if (!skuLower) {
          flags.push('Duplicate product name already in catalogue');
        }
      }
      const prevBatchBrand = seenNamesInBatch.get(nameLower);
      if (prevBatchBrand !== undefined) {
        if (brand && prevBatchBrand && prevBatchBrand.toLowerCase() !== brand.toLowerCase()) {
          flags.push('Duplicate product name across manufacturers inside uploaded file');
        } else {
          flags.push('Duplicate product name inside uploaded file');
        }
      } else {
        seenNamesInBatch.set(nameLower, brand);
      }
    }

    const rawCat = (raw.category || '').trim().toLowerCase();
    const matchedCat =
      categories.find(
        (c) =>
          c.id.toLowerCase() === rawCat ||
          c.name.toLowerCase() === rawCat ||
          c.slug.toLowerCase() === rawCat
      ) ||
      categories.find(
        (c) =>
          rawCat.length >= 3 &&
          (c.name.toLowerCase().includes(rawCat) ||
            rawCat.split(/\s+/).some((w) => w.length >= 4 && c.name.toLowerCase().includes(w)))
      );
    const categoryId = matchedCat?.id || categories[0]?.id || 'lab-glassware';
    const categoryName = matchedCat?.name || raw.category || categories[0]?.name || 'Laboratory Glassware';

    const safetyLower = (raw.safetyClass || 'standard').toLowerCase();
    const regulatedHint = /(acid|peroxide|cyanide|chloroform|ether|acetone|methanol|ammonia|mercury|nitric|sulphuric|sulfuric|hydrochloric|potassium\s*permanganate)/i.test(
      `${name} ${description}`
    );
    const safetyClass: SafetyClassification =
      safetyLower === 'restricted'
        ? 'restricted'
        : safetyLower === 'hazardous' || regulatedHint
        ? 'hazardous'
        : 'standard';

    if (regulatedHint && safetyLower === 'standard') {
      flags.push('Potential regulated/hazardous chemical — review safety classification');
    }

    const stockQuantity =
      typeof raw.stockQuantity === 'number' && Number.isFinite(raw.stockQuantity) && raw.stockQuantity >= 0
        ? Math.floor(raw.stockQuantity)
        : null;
    const stockUnconfirmed = stockQuantity === null;
    const hasFlags = flags.length > 0;
    const matchedImages = matchAssetUrlsForRow(sku, name, uploadedAssets);

    const specs: Record<string, string> = { ...(raw.specifications || {}) };
    if (raw.sourceFile && !specs['Source File']) specs['Source File'] = raw.sourceFile;
    if (raw.sourcePage && !specs['Source Reference']) specs['Source Reference'] = raw.sourcePage;

    return {
      rowId: `imp-${index + 1}-${crypto.randomUUID().slice(0, 5)}`,
      name,
      sku: sku || `IMP-${String(index + 1).padStart(3, '0')}`,
      brand: brand || 'Unspecified Brand',
      manufacturer: manufacturer || brand || 'Unspecified Brand',
      categoryId,
      categoryName,
      priceInr,
      gstRate: raw.gstRate !== null && raw.gstRate !== undefined ? normalizeGstRate(raw.gstRate, 18) : undefined,
      deliveryChargeInr:
        raw.deliveryChargeInr !== null && raw.deliveryChargeInr !== undefined
          ? normalizeDeliveryCharge(raw.deliveryChargeInr, 0)
          : undefined,
      freeDelivery: typeof raw.freeDelivery === 'boolean' ? raw.freeDelivery : undefined,
      packagingSize: packagingSize || 'Standard',
      description: description || name,
      specifications: specs,
      stockQuantity,
      stockUnconfirmed,
      safetyClass,
      images: matchedImages,
      sourceFile: raw.sourceFile,
      sourcePage: raw.sourcePage,
      flags,
      status: hasFlags ? 'flagged' : 'verified',
      selected: !hasFlags,
    };
  });
}
