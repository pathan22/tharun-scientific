import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib';
import { encodeCode128B } from '../src/utils/code128.ts';

export type BarcodeLabelLayout = 'a4_sheet' | 'single_sticker';

export interface PrintableBarcodeItem {
  productId: string;
  name: string;
  sku: string;
  barcode: string;
  packagingSize?: string;
  priceInr?: number;
  copies: number;
}

function toWinAnsiSafeText(raw: string): string {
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

function wrapTextToLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = toWinAnsiSafeText(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length === maxLines) break;
        current = word;
      } else {
        lines.push(word.slice(0, maxCharsPerLine));
        if (lines.length === maxLines) break;
        current = '';
      }
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] =
      last.length > maxCharsPerLine - 3
        ? `${last.slice(0, maxCharsPerLine - 3)}...`
        : `${last}...`;
  }
  return lines;
}

function drawSingleLabel(params: {
  page: PDFPage;
  x: number;
  y: number;
  width: number;
  height: number;
  item: PrintableBarcodeItem;
  fontBold: Awaited<ReturnType<PDFDocument['embedFont']>>;
  fontRegular: Awaited<ReturnType<PDFDocument['embedFont']>>;
  fontMono: Awaited<ReturnType<PDFDocument['embedFont']>>;
  drawBorder: boolean;
}) {
  const { page, x, y, width, height, item, fontBold, fontRegular, fontMono, drawBorder } = params;

  if (drawBorder) {
    page.drawRectangle({
      x,
      y,
      width,
      height,
      borderColor: rgb(0.82, 0.85, 0.89),
      borderWidth: 0.6,
      color: rgb(1, 1, 1),
    });
  } else {
    page.drawRectangle({
      x,
      y,
      width,
      height,
      color: rgb(1, 1, 1),
    });
  }

  const padX = 8;
  const topY = y + height;

  // Store tiny header
  page.drawText('THARUN SCIENTIFICS', {
    x: x + padX,
    y: topY - 10,
    size: 5.5,
    font: fontBold,
    color: rgb(0.06, 0.15, 0.28),
  });

  // Product Name (1-2 lines)
  const nameLines = wrapTextToLines(item.name, 30, 2);
  let cursorY = topY - 19;
  for (const line of nameLines) {
    page.drawText(line, {
      x: x + padX,
      y: cursorY,
      size: 7.5,
      font: fontBold,
      color: rgb(0.06, 0.09, 0.16),
    });
    cursorY -= 9;
  }

  // SKU line
  const skuText = toWinAnsiSafeText(`SKU: ${item.sku}`);
  page.drawText(skuText.slice(0, 34), {
    x: x + padX,
    y: topY - 38,
    size: 6.5,
    font: fontMono,
    color: rgb(0.25, 0.32, 0.42),
  });

  // Code 128 Bars (with quiet zone >= 8 modules on each side)
  const encoded = encodeCode128B(item.barcode);
  const barcodeAreaTop = topY - 43;
  const barcodeBottom = y + 14;
  const barHeight = Math.max(18, barcodeAreaTop - barcodeBottom);

  if (encoded.valid && encoded.totalModules > 0) {
    const innerWidth = width - padX * 2;
    const quietModules = 10;
    const totalSpanModules = encoded.totalModules + quietModules * 2;
    const moduleW = innerWidth / totalSpanModules;
    const barsStartX = x + padX + quietModules * moduleW;

    for (const bar of encoded.bars) {
      page.drawRectangle({
        x: barsStartX + bar.x * moduleW,
        y: barcodeBottom,
        width: bar.width * moduleW,
        height: barHeight,
        color: rgb(0, 0, 0),
      });
    }
  } else {
    page.drawText('INVALID BARCODE', {
      x: x + padX,
      y: barcodeBottom + 8,
      size: 7,
      font: fontRegular,
      color: rgb(0.75, 0.1, 0.1),
    });
  }

  // Human-readable barcode text centered at bottom
  const displayCode = toWinAnsiSafeText(item.barcode);
  const codeFontSize = 7;
  const textWidth = fontMono.widthOfTextAtSize(displayCode, codeFontSize);
  const centeredX = x + Math.max(padX, (width - textWidth) / 2);

  page.drawText(displayCode, {
    x: centeredX,
    y: y + 4.5,
    size: codeFontSize,
    font: fontMono,
    color: rgb(0.06, 0.09, 0.16),
  });
}

export async function buildBarcodeLabelsPdf(
  items: PrintableBarcodeItem[],
  layout: BarcodeLabelLayout = 'a4_sheet'
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('Tharun Scientifics - Product Barcode Labels');
  pdfDoc.setCreator('Tharun Scientifics Admin Panel');

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  // Expand copies (clamped 1..200 per product, max 600 total labels per PDF)
  const expanded: PrintableBarcodeItem[] = [];
  for (const item of items) {
    const count = Math.min(200, Math.max(1, Math.floor(Number(item.copies) || 1)));
    for (let i = 0; i < count; i++) {
      expanded.push(item);
      if (expanded.length >= 600) break;
    }
    if (expanded.length >= 600) break;
  }

  if (expanded.length === 0) {
    const page = pdfDoc.addPage([595.28, 841.89]);
    page.drawText('No barcode labels selected.', {
      x: 48,
      y: 780,
      size: 12,
      font: fontRegular,
    });
    return pdfDoc.save();
  }

  if (layout === 'single_sticker') {
    // Standard 60mm x 35mm thermal label (170.08pt x 99.21pt)
    const stickerW = 170.08;
    const stickerH = 99.21;
    for (const label of expanded) {
      const page = pdfDoc.addPage([stickerW, stickerH]);
      drawSingleLabel({
        page,
        x: 0,
        y: 0,
        width: stickerW,
        height: stickerH,
        item: label,
        fontBold,
        fontRegular,
        fontMono,
        drawBorder: false,
      });
    }
    return pdfDoc.save();
  }

  // Default: A4 3x8 grid = 24 labels per sheet (595.28 x 841.89 pt)
  const pageW = 595.28;
  const pageH = 841.89;
  const marginX = 24;
  const marginTop = 28;
  const marginBottom = 24;
  const cols = 3;
  const rows = 8;
  const gapX = 10;
  const gapY = 8;

  const labelW = (pageW - marginX * 2 - gapX * (cols - 1)) / cols;
  const labelH = (pageH - marginTop - marginBottom - gapY * (rows - 1)) / rows;
  const perPage = cols * rows;

  for (let idx = 0; idx < expanded.length; idx++) {
    const slot = idx % perPage;
    let page: PDFPage;
    if (slot === 0) {
      page = pdfDoc.addPage([pageW, pageH]);
    } else {
      const pages = pdfDoc.getPages();
      page = pages[pages.length - 1];
    }

    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const x = marginX + col * (labelW + gapX);
    const y = pageH - marginTop - (row + 1) * labelH - row * gapY;

    drawSingleLabel({
      page,
      x,
      y,
      width: labelW,
      height: labelH,
      item: expanded[idx],
      fontBold,
      fontRegular,
      fontMono,
      drawBorder: true,
    });
  }

  return pdfDoc.save();
}
