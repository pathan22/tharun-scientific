import crypto from 'crypto';
import zlib from 'zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef } from 'pdf-lib';
import * as XLSX from 'xlsx';
import type {
  BulkCatalogExtractedItem,
  BulkCatalogExtractionResponse,
  BulkCatalogImportSummary,
  Category,
  Product,
} from '../src/types/store.ts';
import { normalizeProductNameKey } from '../src/utils/purchaseOrders.ts';
import {
  generateContentWithFallback,
  getServerGeminiClient,
} from './aiUtils.ts';
import type { AppDataStore } from './dataStore.ts';

function tryGetGeminiClient() {
  try {
    return getServerGeminiClient();
  } catch {
    return null;
  }
}

function extractJsonFromText(rawText: string): unknown {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      try {
        return JSON.parse(cleaned.slice(objStart, objEnd + 1));
      } catch {
        // fall through
      }
    }
    const arrStart = cleaned.indexOf('[');
    const arrEnd = cleaned.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      try {
        return JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

const PRODUCT_NAME_HEADER_ALIASES = new Set([
  'product name',
  'productname',
  'product',
  'item name',
  'itemname',
  'item',
  'items',
  'name',
  'title',
  'particulars',
  'description',
  'item description',
  'product description',
  'material',
  'material name',
  'chemical name',
  'chemical',
  'instrument',
  'equipment',
  'catalogue item',
  'catalog item',
  'goods',
  'commodity',
  'model name',
]);

function isProductNameHeaderCell(rawCell: string): boolean {
  const fullNorm = normalizeProductNameKey(rawCell);
  if (!fullNorm) return false;
  if (PRODUCT_NAME_HEADER_ALIASES.has(fullNorm)) return true;
  // Handle compound headers like "Description / Item Name", "Product / Service", "Item Name (Grade)"
  const segments = rawCell
    .split(/[\/|,()]+/)
    .map((part) => normalizeProductNameKey(part))
    .filter(Boolean);
  if (segments.length > 1 && segments.length <= 4) {
    return segments.some((seg) => PRODUCT_NAME_HEADER_ALIASES.has(seg));
  }
  return false;
}

const NOISE_EXACT_VALUES = new Set([
  'sl no',
  'sl.no',
  's no',
  's.no',
  'sr no',
  'sr.no',
  'sno',
  'no',
  'id',
  'sku',
  'code',
  'item code',
  'cat no',
  'catalog no',
  'catalogue no',
  'hsn',
  'hsn code',
  'sac',
  'unit',
  'uom',
  'pack',
  'pack size',
  'packaging',
  'qty',
  'quantity',
  'rate',
  'price',
  'mrp',
  'amount',
  'total',
  'sub total',
  'subtotal',
  'grand total',
  'gst',
  'tax',
  'discount',
  'remarks',
  'notes',
  'brand',
  'make',
  'category',
  'product name',
  'item name',
  'particulars',
  'description',
  'price list',
  'product catalogue',
  'product catalog',
  'continued',
  'page',
]);

function cleanCandidateName(raw: string): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\d.\-)\s•*▪◦]+(?=[A-Za-z])/, '')
    .trim();
}

function isLikelyProductName(raw: string): boolean {
  const cleaned = cleanCandidateName(raw);
  if (cleaned.length < 3 || cleaned.length > 220) return false;
  if (!/[a-zA-Z]{2,}/.test(cleaned)) return false;

  const lower = cleaned.toLowerCase();
  const normalized = normalizeProductNameKey(cleaned);
  if (!normalized || normalized.length < 3) return false;
  if (NOISE_EXACT_VALUES.has(lower) || NOISE_EXACT_VALUES.has(normalized)) return false;

  // Skip obvious page numbers, currency-only lines, URLs, emails, phone lines
  if (/^page\s+\d+(\s+of\s+\d+)?$/i.test(cleaned)) return false;
  if (/^(rs\.?|inr|₹|\$)\s*[\d,.]+$/i.test(cleaned)) return false;
  if (/^[\d.,\s/%+\-()]+$/.test(cleaned)) return false;
  if (/@.*\./.test(cleaned) || /^https?:\/\//i.test(cleaned) || /^www\./i.test(cleaned)) return false;
  if (/^(tel|phone|mob|mobile|gstin|pan|email|website|address|dated?|invoice|quotation)\s*[:\-]/i.test(cleaned)) {
    return false;
  }
  if (/^(total|grand total|sub ?total|net amount|terms & conditions|authorized signatory)/i.test(cleaned)) {
    return false;
  }
  // Skip bare unit strings like "500 ml", "100 g", "1 kg", "250 nos"
  if (/^\d+(\.\d+)?\s*(ml|l|ltr|g|gm|gms|kg|mg|nos?|pcs?|pack|box|pkt|bottle|set|pair|mtr|cm|mm|inch)$/i.test(cleaned)) {
    return false;
  }
  return true;
}

function extractNamesFromSpreadsheetBuffer(
  buffer: Buffer,
  fileType: 'xlsx' | 'xls' | 'csv'
): { candidates: Array<{ name: string; sourceLocation: string }>; warnings: string[] } {
  const warnings: string[] = [];
  const candidates: Array<{ name: string; sourceLocation: string }> = [];

  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    raw: false,
    codepage: 65001,
  });

  if (!workbook.SheetNames.length) {
    warnings.push('No readable worksheets were found in the uploaded spreadsheet.');
    return { candidates, warnings };
  }

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      blankrows: false,
      defval: '',
    });
    if (!rows.length) continue;

    // 1. Search first 15 rows for a recognized header row
    let headerRowIdx = -1;
    let nameColIdx = -1;
    const maxScan = Math.min(15, rows.length);

    for (let r = 0; r < maxScan; r++) {
      const row = Array.isArray(rows[r]) ? rows[r] : [];
      for (let c = 0; c < row.length; c++) {
        if (isProductNameHeaderCell(String(row[c] ?? ''))) {
          headerRowIdx = r;
          nameColIdx = c;
          break;
        }
      }
      if (headerRowIdx >= 0) break;
    }

    // 2. If no explicit header found, pick column with most likely product names
    if (nameColIdx < 0) {
      let maxCols = 0;
      for (const row of rows.slice(0, 60)) {
        if (Array.isArray(row) && row.length > maxCols) maxCols = row.length;
      }
      let bestCol = 0;
      let bestScore = -1;
      for (let c = 0; c < maxCols; c++) {
        let validCount = 0;
        let avgLen = 0;
        const sampleRows = rows.slice(0, 120);
        for (const row of sampleRows) {
          const val = Array.isArray(row) ? String(row[c] ?? '').trim() : '';
          if (isLikelyProductName(val)) {
            validCount += 1;
            avgLen += Math.min(val.length, 60);
          }
        }
        const score = validCount * 10 + (validCount > 0 ? avgLen / validCount : 0);
        if (score > bestScore) {
          bestScore = score;
          bestCol = c;
        }
      }
      nameColIdx = bestCol;
      headerRowIdx = -1;
    }

    const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
    for (let r = startRow; r < rows.length; r++) {
      const row = Array.isArray(rows[r]) ? rows[r] : [];
      const rawVal = String(row[nameColIdx] ?? '').trim();
      if (!rawVal) continue;
      const cleaned = cleanCandidateName(rawVal);
      if (!isLikelyProductName(cleaned)) continue;
      candidates.push({
        name: cleaned,
        sourceLocation:
          fileType === 'csv' ? `Row ${r + 1}` : `${sheetName} · Row ${r + 1}`,
      });
    }
  }

  return { candidates, warnings };
}

function decodePdfLiteralString(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\\' && i + 1 < input.length) {
      const next = input[++i];
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === 'b') out += '\b';
      else if (next === 'f') out += '\f';
      else if (next === '(' || next === ')' || next === '\\') out += next;
      else if (/[0-7]/.test(next)) {
        let oct = next;
        if (i + 1 < input.length && /[0-7]/.test(input[i + 1])) oct += input[++i];
        if (i + 1 < input.length && /[0-7]/.test(input[i + 1])) oct += input[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else {
        out += next;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  // UTF-16BE BOM check
  if (padded.toUpperCase().startsWith('FEFF') && padded.length >= 8) {
    let out = '';
    for (let i = 4; i + 3 < padded.length; i += 4) {
      const code = parseInt(padded.slice(i, i + 4), 16);
      if (code >= 32 && code !== 127) out += String.fromCharCode(code);
    }
    return out;
  }
  let out = '';
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const code = parseInt(padded.slice(i, i + 2), 16);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
    else if (code === 10 || code === 13 || code === 9) out += ' ';
  }
  return out;
}

function extractTextLinesFromPdfContentStream(streamText: string): string[] {
  const lines: string[] = [];
  // Match BT ... ET text blocks
  const blockRegex = /BT([\s\S]*?)ET/g;
  let blockMatch: RegExpExecArray | null;

  while ((blockMatch = blockRegex.exec(streamText)) !== null) {
    const block = blockMatch[1];
    // Split on line/positioning operators to reconstruct rows
    const tokens = block.match(/\[[^\]]*\]\s*TJ|\((?:\\.|[^\\()])*\)\s*(?:Tj|'|")|<[0-9A-Fa-f\s]+>\s*(?:Tj|'|")|T\*|TD|Td|Tm/g);
    if (!tokens) continue;

    let currentLine = '';
    const flush = () => {
      const t = currentLine.replace(/\s+/g, ' ').trim();
      if (t) lines.push(t);
      currentLine = '';
    };

    for (const token of tokens) {
      if (token === 'T*' || token === 'TD' || token === 'Td' || token === 'Tm') {
        if (currentLine.trim()) flush();
        continue;
      }
      if (token.endsWith('TJ')) {
        const inner = token.slice(1, token.lastIndexOf(']'));
        const parts = inner.match(/\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>|-?\d+(?:\.\d+)?/g) || [];
        for (const p of parts) {
          if (p.startsWith('(')) {
            currentLine += decodePdfLiteralString(p.slice(1, -1));
          } else if (p.startsWith('<')) {
            currentLine += decodePdfHexString(p.slice(1, -1));
          } else {
            const num = Number(p);
            if (Number.isFinite(num) && num < -120) {
              currentLine += ' ';
            }
          }
        }
      } else if (token.startsWith('(')) {
        const lastParen = token.lastIndexOf(')');
        currentLine += decodePdfLiteralString(token.slice(1, lastParen));
      } else if (token.startsWith('<')) {
        const lastAngle = token.lastIndexOf('>');
        currentLine += decodePdfHexString(token.slice(1, lastAngle));
      }
    }
    flush();
  }

  return lines;
}

function parseProductLineFromPdfText(line: string): string {
  // Common catalog table rows: "1  Beaker Borosilicate 250ml   185.00" or "SKU-01 | Digital pH Meter | 4500"
  let candidate = line.trim();
  if (!candidate) return '';

  // Remove leading serial number or item code if followed by clear product text
  candidate = candidate.replace(/^\d{1,5}[.)]?\s+/, '');
  // Remove trailing price/currency/GST columns
  candidate = candidate.replace(/\s+(?:rs\.?|inr|₹)?\s*\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?(?:\s*%|\s*\/-)?(?:\s+(?:rs\.?|inr|₹)?\s*\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?(?:\s*%|\s*\/-)?)*\s*$/i, '');
  // If delimited by pipes or wide tabs, pick the longest text segment
  if (candidate.includes('|') || candidate.includes('\t')) {
    const segs = candidate
      .split(/[|\t]+/)
      .map((s) => cleanCandidateName(s))
      .filter((s) => isLikelyProductName(s));
    if (segs.length > 0) {
      segs.sort((a, b) => b.length - a.length);
      return segs[0];
    }
  }
  return cleanCandidateName(candidate);
}

async function extractTextLocallyFromPdf(
  pdfBuffer: Buffer
): Promise<{ candidates: Array<{ name: string; sourceLocation: string }>; pageCount: number }> {
  const pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const candidates: Array<{ name: string; sourceLocation: string }> = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    const contents = page.node.get(PDFName.of('Contents'));
    const streamRefs: PDFRef[] = [];

    if (contents instanceof PDFRef) {
      streamRefs.push(contents);
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const item = contents.get(i);
        if (item instanceof PDFRef) streamRefs.push(item);
      }
    }

    let pageStreamText = '';
    for (const ref of streamRefs) {
      const obj = pdfDoc.context.lookup(ref);
      if (obj instanceof PDFRawStream) {
        const rawBytes = obj.contents;
        const filterObj = obj.dict.get(PDFName.of('Filter'));
        const filterStr = filterObj ? String(filterObj) : '';
        try {
          const decoded = filterStr.includes('FlateDecode')
            ? zlib.inflateSync(Buffer.from(rawBytes))
            : Buffer.from(rawBytes);
          pageStreamText += '\n' + decoded.toString('latin1');
        } catch {
          // Ignore unreadable/compressed stream using exotic filter
        }
      }
    }

    if (!pageStreamText) continue;
    const rawLines = extractTextLinesFromPdfContentStream(pageStreamText);
    for (const line of rawLines) {
      const parsed = parseProductLineFromPdfText(line);
      if (isLikelyProductName(parsed)) {
        candidates.push({
          name: parsed,
          sourceLocation: `Page ${pIdx + 1}`,
        });
      }
    }
  }

  return { candidates, pageCount: pages.length };
}

async function extractPdfNamesWithGeminiOcr(
  pdfBuffer: Buffer,
  pageCount: number
): Promise<{ candidates: Array<{ name: string; sourceLocation: string }>; warnings: string[] }> {
  const warnings: string[] = [];
  const candidates: Array<{ name: string; sourceLocation: string }> = [];
  const ai = tryGetGeminiClient();
  if (!ai) {
    warnings.push(
      'GEMINI_API_KEY is not configured, so AI OCR for scanned/image PDFs could not run.'
    );
    return { candidates, warnings };
  }

  const srcDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const maxPagesToProcess = Math.min(totalPages, 64);
  if (totalPages > maxPagesToProcess) {
    warnings.push(
      `PDF has ${totalPages} pages; AI OCR scanned the first ${maxPagesToProcess} pages. Split very large PDFs into smaller parts if needed.`
    );
  }

  const PAGES_PER_CHUNK = 8;
  for (let start = 0; start < maxPagesToProcess; start += PAGES_PER_CHUNK) {
    const end = Math.min(start + PAGES_PER_CHUNK, maxPagesToProcess);
    let chunkBytes: Uint8Array;
    if (start === 0 && end === totalPages && pdfBuffer.length <= 12 * 1024 * 1024) {
      chunkBytes = pdfBuffer;
    } else {
      const chunkDoc = await PDFDocument.create();
      const pageIndices = Array.from({ length: end - start }, (_, idx) => start + idx);
      const copied = await chunkDoc.copyPages(srcDoc, pageIndices);
      copied.forEach((p) => chunkDoc.addPage(p));
      chunkBytes = await chunkDoc.save();
    }

    const base64Pdf = Buffer.from(chunkBytes).toString('base64');
    const prompt = `Extract ONLY the product names from all tables and lists in these scientific/laboratory catalog PDF pages (pages ${start + 1} to ${end} of ${pageCount}).

STRICT RULES:
- Return ONLY a valid JSON object of the form: { "products": ["Product Name 1", "Product Name 2", ...] }
- Include the exact product name (including capacity/grade/size ONLY if it is part of the product title on that row).
- Do NOT invent prices, SKUs, GST rates, stock quantities, or descriptions.
- Do NOT include headers, footers, page numbers, table column titles (like "Sl. No", "Description", "Rate", "MRP"), company contact details, or blank entries.
- Do NOT summarize or skip items — extract every product row present on these pages.`;

    try {
      const response = await generateContentWithFallback(
        ai,
        (model) => ({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: base64Pdf,
                  },
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            temperature: 0.1,
          },
        }),
        { timeoutMs: 38_000 }
      );

      const parsed = extractJsonFromText(response.text || '') as
        | { products?: unknown[] }
        | unknown[]
        | null;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.products)
        ? parsed.products
        : [];

      for (const entry of list) {
        const rawName =
          typeof entry === 'string'
            ? entry
            : entry && typeof entry === 'object' && 'name' in entry
            ? String((entry as { name?: unknown }).name || '')
            : '';
        const cleaned = cleanCandidateName(rawName);
        if (isLikelyProductName(cleaned)) {
          candidates.push({
            name: cleaned,
            sourceLocation: start + 1 === end ? `Page ${start + 1} (OCR)` : `Pages ${start + 1}-${end} (OCR)`,
          });
        }
      }
    } catch (err) {
      warnings.push(
        `AI OCR could not process pages ${start + 1}-${end}: ${
          err instanceof Error ? err.message : 'Unknown error'
        }`
      );
    }
  }

  return { candidates, warnings };
}

export async function extractBulkCatalogProducts(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  existingProducts: Product[];
}): Promise<BulkCatalogExtractionResponse> {
  const ext = params.filename.toLowerCase().split('.').pop() || '';
  const isPdf = ext === 'pdf' || params.mimeType === 'application/pdf';
  const isCsv = ext === 'csv' || params.mimeType === 'text/csv';
  const isXls = ext === 'xls';
  const fileType: BulkCatalogExtractionResponse['fileType'] = isPdf
    ? 'pdf'
    : isCsv
    ? 'csv'
    : isXls
    ? 'xls'
    : 'xlsx';

  const warnings: string[] = [];
  let rawCandidates: Array<{ name: string; sourceLocation: string }> = [];
  let extractionMethod: BulkCatalogExtractionResponse['extractionMethod'] = 'spreadsheet';

  if (fileType === 'pdf') {
    const localResult = await extractTextLocallyFromPdf(params.buffer);
    const localCount = localResult.candidates.length;
    const hasGemini = Boolean(tryGetGeminiClient());

    // Use Gemini OCR when PDF appears scanned/sparse OR to extract cleaner table rows if local text was minimal
    if (hasGemini && (localCount < Math.max(3, localResult.pageCount) || localCount === 0)) {
      const ocrResult = await extractPdfNamesWithGeminiOcr(
        params.buffer,
        Math.max(1, localResult.pageCount)
      );
      warnings.push(...ocrResult.warnings);
      if (ocrResult.candidates.length > 0) {
        rawCandidates =
          localCount > 0 ? [...ocrResult.candidates, ...localResult.candidates] : ocrResult.candidates;
        extractionMethod = localCount > 0 ? 'pdf_hybrid' : 'pdf_ocr_gemini';
      } else {
        rawCandidates = localResult.candidates;
        extractionMethod = 'pdf_text';
      }
    } else {
      rawCandidates = localResult.candidates;
      extractionMethod = 'pdf_text';
      if (localCount === 0 && !hasGemini) {
        warnings.push(
          'No embedded text was found in this PDF (it may be a scanned image PDF). Configure GEMINI_API_KEY on the server to enable automatic PDF OCR.'
        );
      }
    }
  } else {
    const sheetResult = extractNamesFromSpreadsheetBuffer(params.buffer, fileType);
    rawCandidates = sheetResult.candidates;
    warnings.push(...sheetResult.warnings);
    extractionMethod = 'spreadsheet';
  }

  // Build lookup of existing catalog products by normalized name
  const existingMap = new Map<string, Product>();
  for (const prod of params.existingProducts) {
    const key = normalizeProductNameKey(prod.name);
    if (key && !existingMap.has(key)) {
      existingMap.set(key, prod);
    }
  }

  const seenInFile = new Set<string>();
  const items: BulkCatalogExtractedItem[] = [];
  let duplicateInFileCount = 0;
  let alreadyInCatalogCount = 0;

  for (let i = 0; i < rawCandidates.length; i++) {
    const name = rawCandidates[i].name;
    const normalizedName = normalizeProductNameKey(name);
    if (!normalizedName) continue;

    const isDuplicateInFile = seenInFile.has(normalizedName);
    seenInFile.add(normalizedName);
    if (isDuplicateInFile) duplicateInFileCount += 1;

    const existing = existingMap.get(normalizedName);
    const existsInCatalog = Boolean(existing);
    if (!isDuplicateInFile && existsInCatalog) alreadyInCatalogCount += 1;

    items.push({
      rowId: `bulk-row-${i + 1}-${crypto.randomBytes(3).toString('hex')}`,
      name,
      normalizedName,
      sourceLocation: rawCandidates[i].sourceLocation,
      isDuplicateInFile,
      existsInCatalog,
      existingProductId: existing?.id,
      selected: !isDuplicateInFile && !existsInCatalog,
    });
  }

  return {
    filename: params.filename,
    fileType,
    extractionMethod,
    totalExtracted: items.length,
    uniqueInFileCount: seenInFile.size,
    duplicateInFileCount,
    alreadyInCatalogCount,
    warnings,
    items,
  };
}

function slugifyProductName(name: string, suffix: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${base || 'product'}-${suffix}`;
}

export async function commitBulkImportedProducts(params: {
  store: AppDataStore;
  items: Array<{ name: string; categoryId?: string }>;
  defaultCategoryId?: string;
  adminActor: string;
}): Promise<BulkCatalogImportSummary> {
  const [existingProducts, categories] = await Promise.all([
    params.store.listProducts(),
    params.store.listCategories(),
  ]);

  const categoryById = new Map<string, Category>();
  for (const cat of categories) {
    categoryById.set(cat.id, cat);
  }

  const existingNormalizedNames = new Set<string>(
    existingProducts.map((p) => normalizeProductNameKey(p.name)).filter(Boolean)
  );

  const now = new Date().toISOString();
  const toCreate: Product[] = [];
  const errors: Array<{ name: string; reason: string }> = [];
  let duplicateSkippedCount = 0;

  for (const rawItem of params.items) {
    const cleanName = cleanCandidateName(String(rawItem?.name || ''));
    if (!cleanName || cleanName.length < 2) {
      errors.push({ name: String(rawItem?.name || '(empty)'), reason: 'Product name is empty or too short.' });
      continue;
    }

    const normKey = normalizeProductNameKey(cleanName);
    if (!normKey) {
      errors.push({ name: cleanName, reason: 'Invalid product name.' });
      continue;
    }

    if (existingNormalizedNames.has(normKey)) {
      duplicateSkippedCount += 1;
      continue;
    }
    existingNormalizedNames.add(normKey);

    const chosenCatId = String(rawItem.categoryId || params.defaultCategoryId || '').trim();
    const matchedCat = chosenCatId ? categoryById.get(chosenCatId) : undefined;
    const id = `prod-bulk-${crypto.randomUUID().slice(0, 12)}`;
    const slug = slugifyProductName(cleanName, id.slice(-6));

    // STRICTLY DO NOT INVENT price, SKU, barcode, GST rate, or stock quantity.
    toCreate.push({
      id,
      slug,
      sku: '',
      barcode: undefined,
      hsnCode: undefined,
      name: cleanName,
      brand: '',
      manufacturer: undefined,
      categoryId: matchedCat?.id || '',
      categoryName: matchedCat?.name || 'Uncategorized',
      description: '',
      priceInr: 0,
      mrpInr: undefined,
      gstRate: undefined,
      deliveryChargeInr: 0,
      freeDelivery: false,
      packagingSize: undefined,
      specifications: {},
      stockQuantity: 0,
      availability: 'unconfirmed',
      safetyClass: 'standard',
      restrictionNotice: undefined,
      requiresDocumentation: false,
      isSampleData: false,
      isFeatured: false,
      isBestSeller: false,
      isNewArrival: false,
      isOffer: false,
      images: [],
      keywords: [cleanName.toLowerCase()],
      chemicalFormula: undefined,
      casNumber: undefined,
      needsDetailsCompletion: true,
      bulkImportedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (toCreate.length > 0) {
    await params.store.batchUpsertProducts(toCreate);
    await params.store.syncMissingInventoryRows();
    await params.store.insertAuditLog({
      id: `aud-${crypto.randomUUID().slice(0, 10)}`,
      actorEmail: params.adminActor,
      action: 'BULK_CATALOG_IMPORT',
      targetType: 'product',
      targetId: `batch-${toCreate.length}`,
      details: `Bulk imported ${toCreate.length} product(s) (${duplicateSkippedCount} duplicate(s) skipped, ${errors.length} error(s)).`,
      ipAddress: 'server',
      createdAt: now,
    });
  }

  return {
    importedCount: toCreate.length,
    duplicateSkippedCount,
    errorCount: errors.length,
    createdProductIds: toCreate.map((p) => p.id),
    errors,
  };
}
