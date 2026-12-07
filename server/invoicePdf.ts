import fs from 'fs';
import path from 'path';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFImage, type PDFPage } from 'pdf-lib';
import type { Order, StoreSettings, WebsiteContent } from '../src/types/store.ts';
import { resolveSafeUploadPath } from './catalogueImport.ts';
import { getR2ObjectBuffer, resolvePublicR2UrlToStorageKey } from './r2Storage.ts';
import {
  buildOrderInvoiceData,
  formatInvoiceMoney,
  type ResolvedInvoiceData,
} from '../src/utils/invoice.ts';

const PUBLIC_INVOICE_ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets', 'invoice');

function toWinAnsiSafe(raw: string): string {
  return String(raw || '')
    .replace(/₹/g, 'Rs.')
    .replace(/μ|µ/g, 'u')
    .replace(/°/g, ' deg')
    .replace(/–|—/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(
  text: string,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  fontSize: number,
  maxWidth: number,
  maxLines = 4
): string[] {
  const clean = toWinAnsiSafe(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
        current = word;
      } else {
        // Long unspaced word fallback
        let slice = word;
        while (slice.length > 1 && font.widthOfTextAtSize(slice, fontSize) > maxWidth) {
          slice = slice.slice(0, -1);
        }
        lines.push(slice);
        if (lines.length >= maxLines) break;
        current = '';
      }
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const joined = lines.join(' ');
    if (joined.length < clean.length) {
      let last = lines[maxLines - 1];
      while (last.length > 3 && font.widthOfTextAtSize(`${last}...`, fontSize) > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = `${last}...`;
    }
  }
  return lines;
}

function resolveSafeInvoiceDiskAsset(assetUrl: string): string | null {
  const clean = String(assetUrl || '').trim();
  if (!clean) return null;

  if (clean.startsWith('/uploads/')) {
    return resolveSafeUploadPath(clean);
  }

  if (clean.startsWith('/assets/invoice/')) {
    const rel = clean.slice('/assets/invoice/'.length);
    if (!rel || rel.includes('/') || rel.includes('\\') || rel.includes('..')) {
      return null;
    }
    const candidate = path.resolve(PUBLIC_INVOICE_ASSETS_DIR, rel);
    const relative = path.relative(PUBLIC_INVOICE_ASSETS_DIR, candidate);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      return null;
    }
    return candidate;
  }

  return null;
}

async function tryEmbedImage(doc: PDFDocument, assetUrl: string): Promise<PDFImage | null> {
  let bytes: Buffer | null = null;
  const cleanUrl = String(assetUrl || '').trim();
  if (!cleanUrl) return null;

  try {
    const r2Key = resolvePublicR2UrlToStorageKey(cleanUrl);
    if (r2Key) {
      const obj = await getR2ObjectBuffer('public', r2Key);
      bytes = obj.buffer;
    } else {
      const diskPath = resolveSafeInvoiceDiskAsset(cleanUrl);
      if (diskPath && fs.existsSync(diskPath)) {
        bytes = fs.readFileSync(diskPath);
      }
    }

    if (!bytes || bytes.length < 12) return null;
    const isPng =
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    if (isPng) {
      return await doc.embedPng(bytes);
    }
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (isJpeg) {
      return await doc.embedJpg(bytes);
    }
    return null;
  } catch {
    return null;
  }
}

function drawFittedImage(
  page: PDFPage,
  image: PDFImage,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const dims = image.scale(1);
  if (!dims.width || !dims.height) return;
  const scale = Math.min(boxW / dims.width, boxH / dims.height);
  const drawW = dims.width * scale;
  const drawH = dims.height * scale;
  page.drawImage(image, {
    x: boxX + (boxW - drawW) / 2,
    y: boxY + (boxH - drawH) / 2,
    width: drawW,
    height: drawH,
  });
}

function drawRightAlignedText(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  size: number,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  color = rgb(0.08, 0.11, 0.17)
) {
  const safe = toWinAnsiSafe(text);
  const w = font.widthOfTextAtSize(safe, size);
  page.drawText(safe, {
    x: rightX - w,
    y,
    size,
    font,
    color,
  });
}

function drawCenteredText(
  page: PDFPage,
  text: string,
  centerX: number,
  y: number,
  size: number,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  color = rgb(0.08, 0.11, 0.17)
) {
  const safe = toWinAnsiSafe(text);
  const w = font.widthOfTextAtSize(safe, size);
  page.drawText(safe, {
    x: centerX - w / 2,
    y,
    size,
    font,
    color,
  });
}

const BORDER_COLOR = rgb(0.24, 0.29, 0.36);
const LIGHT_BG = rgb(0.95, 0.96, 0.98);
const TEXT_DARK = rgb(0.06, 0.09, 0.16);
const TEXT_MUTED = rgb(0.32, 0.37, 0.44);

function drawHeaderAndCompanyBox(params: {
  page: PDFPage;
  topY: number;
  leftX: number;
  width: number;
  data: ResolvedInvoiceData;
  logoImg: PDFImage | null;
  fontBold: Awaited<ReturnType<PDFDocument['embedFont']>>;
  fontRegular: Awaited<ReturnType<PDFDocument['embedFont']>>;
}): number {
  const { page, topY, leftX, width, data, logoImg, fontBold, fontRegular } = params;

  // Title Row
  drawCenteredText(page, data.documentTitle, leftX + width / 2, topY - 12, 13, fontBold, TEXT_DARK);
  drawRightAlignedText(
    page,
    'ORIGINAL FOR RECIPIENT',
    leftX + width,
    topY - 11,
    7.5,
    fontRegular,
    TEXT_MUTED
  );

  // Company Header Box
  const boxTop = topY - 19;
  const boxH = 74;
  const boxBottom = boxTop - boxH;

  page.drawRectangle({
    x: leftX,
    y: boxBottom,
    width,
    height: boxH,
    borderColor: BORDER_COLOR,
    borderWidth: 0.9,
    color: rgb(1, 1, 1),
  });

  if (logoImg) {
    drawFittedImage(page, logoImg, leftX + 8, boxBottom + 8, 58, 58);
  }

  const textX = leftX + (logoImg ? 74 : 12);
  page.drawText(toWinAnsiSafe(data.seller.businessName), {
    x: textX,
    y: boxTop - 17,
    size: 13,
    font: fontBold,
    color: TEXT_DARK,
  });

  const addrLines = wrapText(data.seller.addressLine, fontRegular, 8, width - (textX - leftX) - 10, 2);
  let curY = boxTop - 30;
  for (const line of addrLines) {
    page.drawText(line, {
      x: textX,
      y: curY,
      size: 8,
      font: fontRegular,
      color: TEXT_DARK,
    });
    curY -= 11;
  }

  const phoneEmailLine = [
    data.seller.phoneLine ? `Phone no.: ${data.seller.phoneLine}` : '',
    data.seller.email ? `Email: ${data.seller.email}` : '',
  ]
    .filter(Boolean)
    .join('    ');
  if (phoneEmailLine) {
    page.drawText(toWinAnsiSafe(phoneEmailLine), {
      x: textX,
      y: boxBottom + 20,
      size: 8,
      font: fontRegular,
      color: TEXT_DARK,
    });
  }

  const gstStateLine = [
    data.seller.gstin ? `GSTIN: ${data.seller.gstin}` : '',
    data.seller.stateFormatted ? `State: ${data.seller.stateFormatted}` : '',
  ]
    .filter(Boolean)
    .join('    ');
  if (gstStateLine) {
    page.drawText(toWinAnsiSafe(gstStateLine), {
      x: textX,
      y: boxBottom + 8,
      size: 8,
      font: fontBold,
      color: TEXT_DARK,
    });
  }

  return boxBottom;
}

export async function buildTaxInvoicePdf(
  order: Order,
  settings: StoreSettings,
  websiteContent?: Pick<WebsiteContent, 'logoUrl'>
): Promise<Uint8Array> {
  const data = buildOrderInvoiceData(order, settings, websiteContent);
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);

  const logoImg = await tryEmbedImage(doc, data.seller.logoUrl);
  const qrImg = data.assets.qrUrl ? await tryEmbedImage(doc, data.assets.qrUrl) : null;
  const badgeImg = data.assets.badgeUrl ? await tryEmbedImage(doc, data.assets.badgeUrl) : null;
  const stampImg = data.assets.stampUrl ? await tryEmbedImage(doc, data.assets.stampUrl) : null;
  const signatureImg = data.assets.signatureUrl
    ? await tryEmbedImage(doc, data.assets.signatureUrl)
    : null;

  const [pageW, pageH] = PageSizes.A4;
  const marginX = 24;
  const contentW = pageW - marginX * 2; // 547.28

  // ==================== PAGE 1 ====================
  let page = doc.addPage([pageW, pageH]);
  let cursorY = drawHeaderAndCompanyBox({
    page,
    topY: pageH - 22,
    leftX: marginX,
    width: contentW,
    data,
    logoImg,
    fontBold,
    fontRegular,
  });

  // Bill To & Invoice Details Box
  const splitX = marginX + Math.round(contentW * 0.54);
  const leftW = splitX - marginX;
  const rightW = marginX + contentW - splitX;

  const billBodyLines: string[] = [];
  if (data.billTo.name) billBodyLines.push(data.billTo.name);
  for (const addrLine of data.billTo.addressLines) {
    billBodyLines.push(...wrapText(addrLine, fontRegular, 7.8, leftW - 14, 2));
  }
  if (data.billTo.phone) billBodyLines.push(`Contact No.: ${data.billTo.phone}`);
  if (data.billTo.gstin) billBodyLines.push(`GSTIN: ${data.billTo.gstin}`);
  if (data.billTo.stateFormatted) billBodyLines.push(`State: ${data.billTo.stateFormatted}`);

  const invDetailRows: Array<[string, string]> = [
    ['Invoice No.:', data.invoiceNumber],
    ['Date:', data.invoiceDateFormatted],
    ['Place of Supply:', data.placeOfSupplyFormatted],
  ];
  if (data.offlinePaymentMode) invDetailRows.push(['Payment Mode:', data.offlinePaymentMode]);
  if (data.poDateFormatted) invDetailRows.push(['PO Date:', data.poDateFormatted]);
  if (data.poNumber) invDetailRows.push(['PO No.:', data.poNumber]);

  const billHeight = Math.max(
    74,
    24 + billBodyLines.length * 10.5,
    24 + invDetailRows.length * 12.5
  );
  const billTop = cursorY;
  const billBottom = billTop - billHeight;

  page.drawRectangle({
    x: marginX,
    y: billBottom,
    width: contentW,
    height: billHeight,
    borderColor: BORDER_COLOR,
    borderWidth: 0.9,
  });
  page.drawRectangle({
    x: marginX,
    y: billTop - 16,
    width: contentW,
    height: 16,
    color: LIGHT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 0.6,
  });
  page.drawLine({
    start: { x: splitX, y: billTop },
    end: { x: splitX, y: billBottom },
    thickness: 0.8,
    color: BORDER_COLOR,
  });

  page.drawText('Bill To:', { x: marginX + 6, y: billTop - 11.5, size: 8.5, font: fontBold, color: TEXT_DARK });
  page.drawText('Invoice Details:', {
    x: splitX + 6,
    y: billTop - 11.5,
    size: 8.5,
    font: fontBold,
    color: TEXT_DARK,
  });

  let by = billTop - 27;
  billBodyLines.forEach((line, idx) => {
    page.drawText(toWinAnsiSafe(line), {
      x: marginX + 6,
      y: by,
      size: 7.8,
      font: idx === 0 ? fontBold : fontRegular,
      color: TEXT_DARK,
    });
    by -= 10.5;
  });

  let iy = billTop - 28;
  for (const [label, val] of invDetailRows) {
    page.drawText(toWinAnsiSafe(label), {
      x: splitX + 6,
      y: iy,
      size: 8,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    drawRightAlignedText(page, val, marginX + contentW - 6, iy, 8, fontBold, TEXT_DARK);
    iy -= 12.5;
  }

  cursorY = billBottom;

  // Ship To Box (omit if counter sale has no shipping address/phone)
  if (!data.isOfflineInvoice || data.shipTo.addressLines.length > 0 || Boolean(data.shipTo.phone)) {
    const shipLines: string[] = [];
    if (data.shipTo.name) shipLines.push(data.shipTo.name);
    for (const l of data.shipTo.addressLines) {
      shipLines.push(...wrapText(l, fontRegular, 7.8, contentW - 16, 2));
    }
    if (data.shipTo.phone) shipLines.push(`Contact No.: ${data.shipTo.phone}`);

    const shipHeight = Math.max(38, 22 + shipLines.length * 10);
    const shipBottom = cursorY - shipHeight;
    page.drawRectangle({
      x: marginX,
      y: shipBottom,
      width: contentW,
      height: shipHeight,
      borderColor: BORDER_COLOR,
      borderWidth: 0.9,
    });
    page.drawRectangle({
      x: marginX,
      y: cursorY - 15,
      width: contentW,
      height: 15,
      color: LIGHT_BG,
      borderColor: BORDER_COLOR,
      borderWidth: 0.6,
    });
    page.drawText('Ship To:', { x: marginX + 6, y: cursorY - 10.5, size: 8.5, font: fontBold, color: TEXT_DARK });
    let sy = cursorY - 25;
    shipLines.forEach((line, idx) => {
      page.drawText(toWinAnsiSafe(line), {
        x: marginX + 6,
        y: sy,
        size: 7.8,
        font: idx === 0 ? fontBold : fontRegular,
        color: TEXT_DARK,
      });
      sy -= 10;
    });
    cursorY = shipBottom;
  }

  // Product Table
  // Columns sum to contentW (547.28)
  const cols = data.hasTaxApplicable
    ? [
        { key: 'sr', label: '#', width: 18, align: 'center' as const },
        { key: 'item', label: 'Item name', width: 134, align: 'left' as const },
        { key: 'hsn', label: 'HSN/SAC', width: 44, align: 'center' as const },
        { key: 'pak', label: 'PAK', width: 36, align: 'center' as const },
        { key: 'make', label: 'Make', width: 48, align: 'center' as const },
        { key: 'qty', label: 'Qty', width: 28, align: 'center' as const },
        { key: 'price', label: 'Price/Unit', width: 54, align: 'right' as const },
        { key: 'disc', label: 'Discount', width: 58, align: 'right' as const },
        { key: 'gst', label: 'GST', width: 62, align: 'right' as const },
        { key: 'amt', label: 'Amount (Rs.)', width: contentW - 482, align: 'right' as const },
      ]
    : [
        { key: 'sr', label: '#', width: 20, align: 'center' as const },
        { key: 'item', label: 'Item name', width: 162, align: 'left' as const },
        { key: 'hsn', label: 'HSN/SAC', width: 46, align: 'center' as const },
        { key: 'pak', label: 'PAK', width: 38, align: 'center' as const },
        { key: 'make', label: 'Make', width: 52, align: 'center' as const },
        { key: 'qty', label: 'Qty', width: 32, align: 'center' as const },
        { key: 'price', label: 'Price/Unit', width: 64, align: 'right' as const },
        { key: 'disc', label: 'Discount', width: 62, align: 'right' as const },
        { key: 'amt', label: 'Amount (Rs.)', width: contentW - 476, align: 'right' as const },
      ];

  const drawProductTableHeader = (targetPage: PDFPage, yTop: number): number => {
    const hdrH = 20;
    const yBot = yTop - hdrH;
    targetPage.drawRectangle({
      x: marginX,
      y: yBot,
      width: contentW,
      height: hdrH,
      color: LIGHT_BG,
      borderColor: BORDER_COLOR,
      borderWidth: 0.8,
    });
    let cx = marginX;
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      if (i > 0) {
        targetPage.drawLine({
          start: { x: cx, y: yTop },
          end: { x: cx, y: yBot },
          thickness: 0.6,
          color: BORDER_COLOR,
        });
      }
      if (col.align === 'right') {
        drawRightAlignedText(targetPage, col.label, cx + col.width - 3, yBot + 7, 7, fontBold, TEXT_DARK);
      } else if (col.align === 'center') {
        drawCenteredText(targetPage, col.label, cx + col.width / 2, yBot + 7, 7, fontBold, TEXT_DARK);
      } else {
        targetPage.drawText(col.label, { x: cx + 4, y: yBot + 7, size: 7, font: fontBold, color: TEXT_DARK });
      }
      cx += col.width;
    }
    return yBot;
  };

  cursorY = drawProductTableHeader(page, cursorY);

  const footerSpaceNeeded = 215; // Reserve bottom of Page 1 for Tax Summary + Totals + Terms
  let totalItemFinalAmount = 0;

  for (const line of data.lines) {
    const itemNameLines = wrapText(line.name, fontBold, 7.5, cols[1].width - 8, 3);
    const metaText = line.sku && line.sku !== '-' ? `Model/SKU: ${line.sku}` : '';
    const metaLines = metaText ? wrapText(metaText, fontRegular, 6.5, cols[1].width - 8, 1) : [];
    const rowH = Math.max(24, 10 + (itemNameLines.length + metaLines.length) * 9.2);

    if (cursorY - rowH < 36) {
      page = doc.addPage([pageW, pageH]);
      cursorY = drawHeaderAndCompanyBox({
        page,
        topY: pageH - 22,
        leftX: marginX,
        width: contentW,
        data,
        logoImg,
        fontBold,
        fontRegular,
      });
      cursorY = drawProductTableHeader(page, cursorY);
    }

    const rowBot = cursorY - rowH;
    page.drawRectangle({
      x: marginX,
      y: rowBot,
      width: contentW,
      height: rowH,
      borderColor: BORDER_COLOR,
      borderWidth: 0.6,
    });

    let cx = marginX;
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      if (i > 0) {
        page.drawLine({
          start: { x: cx, y: cursorY },
          end: { x: cx, y: rowBot },
          thickness: 0.5,
          color: BORDER_COLOR,
        });
      }

      const cellTopY = cursorY - 10;
      if (col.key === 'sr') {
        drawCenteredText(page, String(line.srNo), cx + col.width / 2, cellTopY, 7.5, fontRegular, TEXT_DARK);
      } else if (col.key === 'item') {
        let ny = cellTopY;
        for (const nl of itemNameLines) {
          page.drawText(nl, { x: cx + 4, y: ny, size: 7.5, font: fontBold, color: TEXT_DARK });
          ny -= 9;
        }
        for (const ml of metaLines) {
          page.drawText(ml, { x: cx + 4, y: ny, size: 6.5, font: fontRegular, color: TEXT_MUTED });
          ny -= 8.5;
        }
      } else if (col.key === 'hsn') {
        drawCenteredText(page, line.hsnCode, cx + col.width / 2, cellTopY, 7.2, fontRegular, TEXT_DARK);
      } else if (col.key === 'pak') {
        const pakWrapped = wrapText(line.packagingSize, fontRegular, 7, col.width - 4, 2);
        let py = cellTopY;
        for (const pl of pakWrapped) {
          drawCenteredText(page, pl, cx + col.width / 2, py, 6.8, fontRegular, TEXT_DARK);
          py -= 8.5;
        }
      } else if (col.key === 'make') {
        const makeWrapped = wrapText(line.brand, fontRegular, 7, col.width - 4, 2);
        let my = cellTopY;
        for (const ml of makeWrapped) {
          drawCenteredText(page, ml, cx + col.width / 2, my, 6.8, fontRegular, TEXT_DARK);
          my -= 8.5;
        }
      } else if (col.key === 'qty') {
        drawCenteredText(page, String(line.quantity), cx + col.width / 2, cellTopY, 7.5, fontBold, TEXT_DARK);
      } else if (col.key === 'price') {
        drawRightAlignedText(page, formatInvoiceMoney(line.unitPriceInr), cx + col.width - 3, cellTopY, 7.3, fontRegular, TEXT_DARK);
      } else if (col.key === 'disc') {
        drawRightAlignedText(page, formatInvoiceMoney(line.discountAmountInr), cx + col.width - 3, cellTopY, 7.2, fontRegular, TEXT_DARK);
        drawRightAlignedText(page, `(${line.discountPercent}%)`, cx + col.width - 3, cellTopY - 8.5, 6.4, fontRegular, TEXT_MUTED);
      } else if (col.key === 'gst') {
        drawRightAlignedText(page, formatInvoiceMoney(line.gstAmountInr), cx + col.width - 3, cellTopY, 7.2, fontRegular, TEXT_DARK);
        drawRightAlignedText(page, `(${line.gstRate}%)`, cx + col.width - 3, cellTopY - 8.5, 6.4, fontRegular, TEXT_MUTED);
      } else if (col.key === 'amt') {
        totalItemFinalAmount += line.finalAmountInr;
        drawRightAlignedText(page, formatInvoiceMoney(line.finalAmountInr), cx + col.width - 3, cellTopY, 7.5, fontBold, TEXT_DARK);
      }

      cx += col.width;
    }

    cursorY = rowBot;
  }

  // Total Row of Product Table
  const totalRowH = 18;
  const totalRowBot = cursorY - totalRowH;
  page.drawRectangle({
    x: marginX,
    y: totalRowBot,
    width: contentW,
    height: totalRowH,
    color: LIGHT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 0.8,
  });
  let cxTot = marginX;
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i];
    if (i > 0) {
      page.drawLine({
        start: { x: cxTot, y: cursorY },
        end: { x: cxTot, y: totalRowBot },
        thickness: 0.5,
        color: BORDER_COLOR,
      });
    }
    if (col.key === 'item') {
      page.drawText('Total', { x: cxTot + 4, y: totalRowBot + 6, size: 7.5, font: fontBold, color: TEXT_DARK });
    } else if (col.key === 'qty') {
      drawCenteredText(page, String(data.totalQuantity), cxTot + col.width / 2, totalRowBot + 6, 7.5, fontBold, TEXT_DARK);
    } else if (col.key === 'disc') {
      drawRightAlignedText(page, formatInvoiceMoney(data.totalDiscountInr), cxTot + col.width - 3, totalRowBot + 6, 7.2, fontBold, TEXT_DARK);
    } else if (col.key === 'gst') {
      drawRightAlignedText(page, formatInvoiceMoney(data.totalTaxInr), cxTot + col.width - 3, totalRowBot + 6, 7.2, fontBold, TEXT_DARK);
    } else if (col.key === 'amt') {
      drawRightAlignedText(page, formatInvoiceMoney(totalItemFinalAmount), cxTot + col.width - 3, totalRowBot + 6, 7.5, fontBold, TEXT_DARK);
    }
    cxTot += col.width;
  }
  cursorY = totalRowBot;

  // Ensure Tax Summary + Totals + Terms fit cleanly before Page 2
  if (cursorY - footerSpaceNeeded < 20) {
    page = doc.addPage([pageW, pageH]);
    cursorY = pageH - 26;
  }

  // Bottom Section: Left = Tax Summary (335 pt), Right = Invoice Totals + Words (212.28 pt)
  const taxColW = 335;
  const totColW = contentW - taxColW;
  const taxSplitX = marginX + taxColW;

  const wordsLines = wrapText(data.amountInWords, fontBold, 7.5, totColW - 12, 3);
  const taxRowCount = Math.max(1, data.taxSummary.length);
  const taxTableHeight = 16 + 18 + taxRowCount * 16 + 17;
  const totBlockHeight = 162 + wordsLines.length * 9.5;
  const bottomBlockH = Math.max(taxTableHeight, totBlockHeight);
  const bottomBlockTop = cursorY;
  const bottomBlockBot = bottomBlockTop - bottomBlockH;

  page.drawRectangle({
    x: marginX,
    y: bottomBlockBot,
    width: contentW,
    height: bottomBlockH,
    borderColor: BORDER_COLOR,
    borderWidth: 0.9,
  });
  page.drawLine({
    start: { x: taxSplitX, y: bottomBlockTop },
    end: { x: taxSplitX, y: bottomBlockBot },
    thickness: 0.8,
    color: BORDER_COLOR,
  });

  // Left: Tax Summary Header (or Billing Note when no tax applied)
  page.drawRectangle({
    x: marginX,
    y: bottomBlockTop - 16,
    width: taxColW,
    height: 16,
    color: LIGHT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 0.6,
  });

  if (data.hasTaxApplicable) {
    page.drawText(
      data.isInterState ? 'Tax Summary (Inter-State IGST):' : 'Tax Summary (Intra-State CGST + SGST):',
      { x: marginX + 6, y: bottomBlockTop - 11.5, size: 8, font: fontBold, color: TEXT_DARK }
    );

    const taxCols = data.isInterState
      ? [
          { key: 'hsn', label: 'HSN/SAC', width: 65, align: 'center' as const },
          { key: 'taxable', label: 'Taxable Amt', width: 85, align: 'right' as const },
          { key: 'igstRate', label: 'IGST %', width: 45, align: 'right' as const },
          { key: 'igstAmt', label: 'IGST Amt', width: 70, align: 'right' as const },
          { key: 'total', label: 'Total Tax', width: 70, align: 'right' as const },
        ]
      : [
          { key: 'hsn', label: 'HSN/SAC', width: 50, align: 'center' as const },
          { key: 'taxable', label: 'Taxable Amt', width: 63, align: 'right' as const },
          { key: 'cgstRate', label: 'CGST %', width: 34, align: 'right' as const },
          { key: 'cgstAmt', label: 'CGST Amt', width: 49, align: 'right' as const },
          { key: 'sgstRate', label: 'SGST %', width: 34, align: 'right' as const },
          { key: 'sgstAmt', label: 'SGST Amt', width: 49, align: 'right' as const },
          { key: 'total', label: 'Total Tax', width: 56, align: 'right' as const },
        ];

    let ty = bottomBlockTop - 16;
    const drawTaxRow = (
      yTopRow: number,
      rowH: number,
      cells: Record<string, string>,
      isHeaderOrTotal = false
    ) => {
      const yBotRow = yTopRow - rowH;
      page.drawRectangle({
        x: marginX,
        y: yBotRow,
        width: taxColW,
        height: rowH,
        color: isHeaderOrTotal ? LIGHT_BG : rgb(1, 1, 1),
        borderColor: BORDER_COLOR,
        borderWidth: 0.5,
      });
      let tx = marginX;
      const f = isHeaderOrTotal ? fontBold : fontRegular;
      for (let i = 0; i < taxCols.length; i++) {
        const tc = taxCols[i];
        if (i > 0) {
          page.drawLine({
            start: { x: tx, y: yTopRow },
            end: { x: tx, y: yBotRow },
            thickness: 0.5,
            color: BORDER_COLOR,
          });
        }
        const txt = cells[tc.key] ?? '';
        if (tc.align === 'right') {
          drawRightAlignedText(page, txt, tx + tc.width - 3, yBotRow + 5.5, 6.7, f, TEXT_DARK);
        } else {
          drawCenteredText(page, txt, tx + tc.width / 2, yBotRow + 5.5, 6.7, f, TEXT_DARK);
        }
        tx += tc.width;
      }
      return yBotRow;
    };

    ty = drawTaxRow(
      ty,
      18,
      Object.fromEntries(taxCols.map((c) => [c.key, c.label])),
      true
    );

    for (const row of data.taxSummary) {
      ty = drawTaxRow(ty, 16, {
        hsn: row.hsnCode,
        taxable: formatInvoiceMoney(row.taxableAmountInr),
        cgstRate: `${row.cgstRate}%`,
        cgstAmt: formatInvoiceMoney(row.cgstAmountInr),
        sgstRate: `${row.sgstRate}%`,
        sgstAmt: formatInvoiceMoney(row.sgstAmountInr),
        igstRate: `${row.igstRate}%`,
        igstAmt: formatInvoiceMoney(row.igstAmountInr),
        total: formatInvoiceMoney(row.totalTaxInr),
      });
    }

    drawTaxRow(
      ty,
      17,
      {
        hsn: 'TOTAL',
        taxable: formatInvoiceMoney(data.taxSummaryTotals.taxableAmountInr),
        cgstRate: '',
        cgstAmt: formatInvoiceMoney(data.taxSummaryTotals.cgstAmountInr),
        sgstRate: '',
        sgstAmt: formatInvoiceMoney(data.taxSummaryTotals.sgstAmountInr),
        igstRate: '',
        igstAmt: formatInvoiceMoney(data.taxSummaryTotals.igstAmountInr),
        total: formatInvoiceMoney(data.taxSummaryTotals.totalTaxInr),
      },
      true
    );
  } else {
    page.drawText('Billing & Tax Note:', {
      x: marginX + 6,
      y: bottomBlockTop - 11.5,
      size: 8,
      font: fontBold,
      color: TEXT_DARK,
    });
    page.drawText('No GST / Tax Applied on This Invoice', {
      x: marginX + 8,
      y: bottomBlockTop - 32,
      size: 8.5,
      font: fontBold,
      color: TEXT_DARK,
    });
    page.drawText('All line items are billed without additional GST charges.', {
      x: marginX + 8,
      y: bottomBlockTop - 45,
      size: 7.5,
      font: fontRegular,
      color: TEXT_MUTED,
    });
  }

  // Right: Totals & Amount in Words
  let ry = bottomBlockTop - 13;
  const drawSummaryKV = (label: string, val: string, bold = false, shaded = false) => {
    if (shaded) {
      page.drawRectangle({
        x: taxSplitX + 0.5,
        y: ry - 4,
        width: totColW - 1,
        height: 15,
        color: LIGHT_BG,
        borderColor: BORDER_COLOR,
        borderWidth: 0.4,
      });
    }
    page.drawText(toWinAnsiSafe(label), {
      x: taxSplitX + 6,
      y: ry,
      size: bold ? 8.2 : 7.6,
      font: bold ? fontBold : fontRegular,
      color: TEXT_DARK,
    });
    drawRightAlignedText(
      page,
      val,
      marginX + contentW - 6,
      ry,
      bold ? 8.2 : 7.6,
      bold ? fontBold : fontRegular,
      TEXT_DARK
    );
    ry -= 14.5;
  };

  drawSummaryKV(
    data.hasTaxApplicable ? 'Sub Total (Taxable)' : 'Sub Total',
    `Rs. ${formatInvoiceMoney(data.subtotalInr)}`
  );
  if (data.totalDiscountInr > 0) {
    drawSummaryKV('Discount Applied', `-Rs. ${formatInvoiceMoney(data.totalDiscountInr)}`);
  }
  if (!data.isOfflineInvoice || data.deliveryChargeInr > 0) {
    drawSummaryKV(
      'Delivery Charges',
      data.isFreeDelivery ? 'Free Delivery' : `Rs. ${formatInvoiceMoney(data.deliveryChargeInr)}`
    );
  }
  if (data.hasTaxApplicable) {
    drawSummaryKV('GST Total', `Rs. ${formatInvoiceMoney(data.totalTaxInr)}`);
  }
  drawSummaryKV(
    'Round Off',
    `${data.roundOffInr >= 0 ? '+' : '-'}Rs. ${formatInvoiceMoney(Math.abs(data.roundOffInr))}`
  );
  drawSummaryKV('Grand Total', `Rs. ${formatInvoiceMoney(data.grandTotalInr)}`, true, true);

  ry -= 2;
  page.drawText('Invoice Amount in Words:', {
    x: taxSplitX + 6,
    y: ry,
    size: 7.4,
    font: fontRegular,
    color: TEXT_MUTED,
  });
  ry -= 10;
  for (const wl of wordsLines) {
    page.drawText(wl, {
      x: taxSplitX + 6,
      y: ry,
      size: 7.5,
      font: fontBold,
      color: TEXT_DARK,
    });
    ry -= 9.5;
  }

  ry -= 3;
  drawSummaryKV('Received', `Rs. ${formatInvoiceMoney(data.receivedAmountInr)}`);
  drawSummaryKV('Balance', `Rs. ${formatInvoiceMoney(data.balanceAmountInr)}`, true);
  if (data.youSavedInr > 0) {
    drawSummaryKV('You Saved', `Rs. ${formatInvoiceMoney(data.youSavedInr)}`);
  }

  // Terms & Conditions Box at Bottom of Page 1
  const termsLines = wrapText(data.termsAndConditions, fontRegular, 8, contentW - 14, 3);
  const termsH = Math.max(38, 22 + termsLines.length * 10.5);
  const termsTop = bottomBlockBot;
  const termsBot = termsTop - termsH;

  if (termsBot >= 20) {
    page.drawRectangle({
      x: marginX,
      y: termsBot,
      width: contentW,
      height: termsH,
      borderColor: BORDER_COLOR,
      borderWidth: 0.9,
    });
    page.drawRectangle({
      x: marginX,
      y: termsTop - 15,
      width: contentW,
      height: 15,
      color: LIGHT_BG,
      borderColor: BORDER_COLOR,
      borderWidth: 0.6,
    });
    page.drawText('Terms & Conditions:', {
      x: marginX + 6,
      y: termsTop - 10.5,
      size: 8.2,
      font: fontBold,
      color: TEXT_DARK,
    });
    let tmy = termsTop - 25.5;
    for (const tl of termsLines) {
      page.drawText(tl, { x: marginX + 6, y: tmy, size: 8, font: fontRegular, color: TEXT_DARK });
      tmy -= 10.5;
    }
  }

  // ==================== PAGE 2: BANK DETAILS, QR & AUTHORIZED SIGNATORY ====================
  const page2 = doc.addPage([pageW, pageH]);
  const p2TopAfterCompany = drawHeaderAndCompanyBox({
    page: page2,
    topY: pageH - 22,
    leftX: marginX,
    width: contentW,
    data,
    logoImg,
    fontBold,
    fontRegular,
  });

  const panelTop = p2TopAfterCompany;
  const panelH = 265;
  const panelBot = panelTop - panelH;
  const p2SplitX = marginX + Math.round(contentW * 0.52);
  const p2LeftW = p2SplitX - marginX;
  const p2RightW = marginX + contentW - p2SplitX;

  page2.drawRectangle({
    x: marginX,
    y: panelBot,
    width: contentW,
    height: panelH,
    borderColor: BORDER_COLOR,
    borderWidth: 0.9,
    color: rgb(1, 1, 1),
  });
  page2.drawRectangle({
    x: marginX,
    y: panelTop - 18,
    width: contentW,
    height: 18,
    color: LIGHT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 0.6,
  });
  page2.drawLine({
    start: { x: p2SplitX, y: panelTop },
    end: { x: p2SplitX, y: panelBot },
    thickness: 0.8,
    color: BORDER_COLOR,
  });

  page2.drawText('Bank Details:', {
    x: marginX + 8,
    y: panelTop - 12.5,
    size: 9,
    font: fontBold,
    color: TEXT_DARK,
  });
  page2.drawText(toWinAnsiSafe(`For ${data.seller.businessName}:`), {
    x: p2SplitX + 8,
    y: panelTop - 12.5,
    size: 9,
    font: fontBold,
    color: TEXT_DARK,
  });

  // Left: QR + UPI Badge + Bank Details
  if (qrImg) {
    drawFittedImage(page2, qrImg, marginX + (p2LeftW - 126) / 2, panelTop - 152, 126, 126);
  }
  if (badgeImg && qrImg) {
    drawFittedImage(page2, badgeImg, marginX + (p2LeftW - 122) / 2, panelTop - 182, 122, 26);
  }

  let bankY = panelBot + 54;
  const drawBankRow = (label: string, value: string) => {
    page2.drawText(toWinAnsiSafe(label), {
      x: marginX + 10,
      y: bankY,
      size: 8.5,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    page2.drawText(toWinAnsiSafe(value || '-'), {
      x: marginX + 82,
      y: bankY,
      size: 8.5,
      font: fontBold,
      color: TEXT_DARK,
    });
    bankY -= 16;
  };
  drawBankRow('Name:', data.bankDetails.bankName);
  drawBankRow('Account No.:', data.bankDetails.accountNumber);
  drawBankRow('IFSC Code:', data.bankDetails.ifscCode);

  // Right: Stamp + Authorized Signature + Label
  if (stampImg && signatureImg) {
    drawFittedImage(page2, stampImg, p2SplitX + 16, panelBot + 42, 110, 110);
    drawFittedImage(page2, signatureImg, p2SplitX + 126, panelBot + 46, p2RightW - 138, 72);
  } else if (stampImg) {
    drawFittedImage(page2, stampImg, p2SplitX + (p2RightW - 155) / 2, panelBot + 42, 155, 115);
  } else if (signatureImg) {
    drawFittedImage(page2, signatureImg, p2SplitX + (p2RightW - 150) / 2, panelBot + 46, 150, 75);
  }

  drawCenteredText(
    page2,
    'Authorized Signatory',
    p2SplitX + p2RightW / 2,
    panelBot + 16,
    9,
    fontBold,
    TEXT_DARK
  );

  return await doc.save();
}
