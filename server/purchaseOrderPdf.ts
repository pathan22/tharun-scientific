import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PurchaseOrder, StoreSettings } from '../src/types/store.ts';

function toWinAnsi(input: string): string {
  return String(input || '')
    .replace(/₹/g, 'Rs.')
    .replace(/–|—/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/•/g, '*')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .trim();
}

function fmtMoney(n: number): string {
  const num = Number.isFinite(n) ? n : 0;
  return `Rs. ${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = toWinAnsi(text);
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export async function buildPurchaseOrderPdf(
  po: PurchaseOrder,
  settings: StoreSettings
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN = 36;
  const CONTENT_W = PAGE_W - MARGIN * 2;

  const navy = rgb(0.06, 0.145, 0.28);
  const cyan = rgb(0.03, 0.57, 0.7);
  const slateDark = rgb(0.12, 0.16, 0.22);
  const slateMuted = rgb(0.38, 0.44, 0.52);
  const borderCol = rgb(0.84, 0.87, 0.91);
  const lightBg = rgb(0.96, 0.975, 0.99);

  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN + 28) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
  };

  // Top Header Band
  page.drawRectangle({
    x: MARGIN,
    y: y - 56,
    width: CONTENT_W,
    height: 56,
    color: navy,
  });

  page.drawText(toWinAnsi(settings.businessName || 'Tharun Scientific'), {
    x: MARGIN + 14,
    y: y - 24,
    size: 16,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  const subAddress = toWinAnsi(
    [settings.address, settings.city, settings.state, settings.pinCode].filter(Boolean).join(', ')
  );
  page.drawText(subAddress.slice(0, 78), {
    x: MARGIN + 14,
    y: y - 38,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.82, 0.89, 0.96),
  });
  const contactLine = toWinAnsi(
    `Ph: ${settings.phone || ''}  |  Email: ${settings.email || ''}${
      settings.gstin ? `  |  GSTIN: ${settings.gstin}` : ''
    }`
  );
  page.drawText(contactLine.slice(0, 82), {
    x: MARGIN + 14,
    y: y - 49,
    size: 8,
    font: fontRegular,
    color: rgb(0.75, 0.85, 0.94),
  });

  const poTitle = 'PURCHASE ORDER';
  const titleW = fontBold.widthOfTextAtSize(poTitle, 14);
  page.drawText(poTitle, {
    x: MARGIN + CONTENT_W - titleW - 14,
    y: y - 25,
    size: 14,
    font: fontBold,
    color: rgb(0.55, 0.92, 1),
  });
  const statusStr = toWinAnsi(`Status: ${po.status}`);
  const statusW = fontBold.widthOfTextAtSize(statusStr, 8.5);
  page.drawText(statusStr, {
    x: MARGIN + CONTENT_W - statusW - 14,
    y: y - 41,
    size: 8.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  y -= 70;

  // PO Meta & Customer Details Box (2 columns)
  const colW = (CONTENT_W - 12) / 2;
  const metaLines: Array<[string, string]> = [
    ['PO Number:', po.poNumber || '-'],
    ['PO Date:', po.poDate || '-'],
    ['Quotation No:', po.quotationNumber || '-'],
    ['Quotation Date:', po.quotationDate || '-'],
    ['Expected Delivery:', po.expectedDeliveryDate || '-'],
    ['Payment Terms:', po.paymentTerms || '-'],
  ];

  const custLines: string[] = [
    toWinAnsi(po.customerName || 'Customer / Organization'),
    ...(po.customerContact ? [`Attn: ${toWinAnsi(po.customerContact)}`] : []),
    ...(po.customerPhone ? [`Phone: ${toWinAnsi(po.customerPhone)}`] : []),
    ...(po.customerEmail ? [`Email: ${toWinAnsi(po.customerEmail)}`] : []),
    ...(po.customerGstin ? [`GSTIN: ${toWinAnsi(po.customerGstin)}`] : []),
    ...wrapText(`Delivery: ${po.deliveryAddress || '-'}`, 44),
  ];

  const boxH = Math.max(96, Math.max(metaLines.length, custLines.length) * 13 + 24);
  page.drawRectangle({
    x: MARGIN,
    y: y - boxH,
    width: colW,
    height: boxH,
    color: lightBg,
    borderColor: borderCol,
    borderWidth: 0.75,
  });
  page.drawRectangle({
    x: MARGIN + colW + 12,
    y: y - boxH,
    width: colW,
    height: boxH,
    color: lightBg,
    borderColor: borderCol,
    borderWidth: 0.75,
  });

  // Left: Customer Details
  page.drawText('CUSTOMER / BUYER ORGANIZATION', {
    x: MARGIN + 10,
    y: y - 14,
    size: 8,
    font: fontBold,
    color: cyan,
  });
  let cy = y - 28;
  custLines.forEach((line, idx) => {
    page.drawText(line.slice(0, 48), {
      x: MARGIN + 10,
      y: cy,
      size: idx === 0 ? 10 : 8.5,
      font: idx === 0 ? fontBold : fontRegular,
      color: idx === 0 ? slateDark : slateMuted,
    });
    cy -= 12.5;
  });

  // Right: PO Reference Details
  page.drawText('PURCHASE ORDER DETAILS', {
    x: MARGIN + colW + 22,
    y: y - 14,
    size: 8,
    font: fontBold,
    color: cyan,
  });
  let my = y - 28;
  for (const [label, val] of metaLines) {
    page.drawText(label, {
      x: MARGIN + colW + 22,
      y: my,
      size: 8.5,
      font: fontBold,
      color: slateMuted,
    });
    page.drawText(toWinAnsi(val).slice(0, 30), {
      x: MARGIN + colW + 114,
      y: my,
      size: 8.5,
      font: fontRegular,
      color: slateDark,
    });
    my -= 12.5;
  }

  y -= boxH + 16;

  // Product Items Table Header
  const drawTableHeader = () => {
    ensureSpace(44);
    page.drawRectangle({
      x: MARGIN,
      y: y - 20,
      width: CONTENT_W,
      height: 20,
      color: navy,
    });
    const cols: Array<{ label: string; x: number }> = [
      { label: '#', x: MARGIN + 6 },
      { label: 'Product / SKU', x: MARGIN + 24 },
      { label: 'Ord', x: MARGIN + 215 },
      { label: 'Del', x: MARGIN + 246 },
      { label: 'Rem', x: MARGIN + 276 },
      { label: 'Rate', x: MARGIN + 308 },
      { label: 'Disc', x: MARGIN + 368 },
      { label: 'GST', x: MARGIN + 412 },
      { label: 'Total', x: MARGIN + 455 },
    ];
    for (const c of cols) {
      page.drawText(c.label, {
        x: c.x,
        y: y - 13.5,
        size: 8,
        font: fontBold,
        color: rgb(1, 1, 1),
      });
    }
    y -= 20;
  };

  drawTableHeader();

  po.items.forEach((item, idx) => {
    const titleLines = wrapText(item.productName, 34);
    const metaSub = [item.sku ? `SKU: ${item.sku}` : '', item.unit ? `Unit: ${item.unit}` : '', item.description]
      .filter(Boolean)
      .join(' | ');
    const subLines = metaSub ? wrapText(metaSub, 38).slice(0, 2) : [];
    const rowH = Math.max(22, (titleLines.length + subLines.length) * 10.5 + 8);

    if (y - rowH < MARGIN + 34) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
      drawTableHeader();
    }

    if (idx % 2 === 1) {
      page.drawRectangle({
        x: MARGIN,
        y: y - rowH,
        width: CONTENT_W,
        height: rowH,
        color: rgb(0.98, 0.985, 0.992),
      });
    }
    page.drawLine({
      start: { x: MARGIN, y: y - rowH },
      end: { x: MARGIN + CONTENT_W, y: y - rowH },
      thickness: 0.5,
      color: borderCol,
    });

    const textY = y - 12;
    page.drawText(String(idx + 1), {
      x: MARGIN + 6,
      y: textY,
      size: 8,
      font: fontRegular,
      color: slateMuted,
    });

    let lineY = textY;
    for (const tl of titleLines) {
      page.drawText(tl, {
        x: MARGIN + 24,
        y: lineY,
        size: 8.5,
        font: fontBold,
        color: slateDark,
      });
      lineY -= 10.5;
    }
    for (const sl of subLines) {
      page.drawText(sl, {
        x: MARGIN + 24,
        y: lineY,
        size: 7.5,
        font: fontRegular,
        color: slateMuted,
      });
      lineY -= 10;
    }

    page.drawText(String(item.orderedQuantity), {
      x: MARGIN + 215,
      y: textY,
      size: 8,
      font: fontBold,
      color: slateDark,
    });
    page.drawText(String(item.deliveredQuantity), {
      x: MARGIN + 246,
      y: textY,
      size: 8,
      font: fontRegular,
      color: rgb(0.06, 0.5, 0.34),
    });
    page.drawText(String(item.remainingQuantity), {
      x: MARGIN + 276,
      y: textY,
      size: 8,
      font: fontRegular,
      color: item.remainingQuantity > 0 ? rgb(0.75, 0.4, 0.05) : slateMuted,
    });
    page.drawText(fmtMoney(item.rateInr).replace('Rs. ', ''), {
      x: MARGIN + 308,
      y: textY,
      size: 8,
      font: fontRegular,
      color: slateDark,
    });
    page.drawText(
      item.discountPercent > 0
        ? `${item.discountPercent}%`
        : item.discountAmountInr > 0
        ? fmtMoney(item.discountAmountInr).replace('Rs. ', '')
        : '-',
      {
        x: MARGIN + 368,
        y: textY,
        size: 8,
        font: fontRegular,
        color: slateMuted,
      }
    );
    page.drawText(`${item.gstPercent}%`, {
      x: MARGIN + 412,
      y: textY,
      size: 8,
      font: fontRegular,
      color: slateMuted,
    });
    page.drawText(fmtMoney(item.totalAmountInr).replace('Rs. ', ''), {
      x: MARGIN + 455,
      y: textY,
      size: 8.5,
      font: fontBold,
      color: slateDark,
    });

    y -= rowH;
  });

  y -= 16;

  // Financial Summary & Notes Split
  ensureSpace(125);
  const summaryW = 225;
  const summaryX = MARGIN + CONTENT_W - summaryW;

  // Left: Notes & Payment Terms
  if (po.notes) {
    page.drawText('NOTES & REMARKS', {
      x: MARGIN,
      y: y - 10,
      size: 8,
      font: fontBold,
      color: cyan,
    });
    const noteLines = wrapText(po.notes, 48).slice(0, 7);
    let ny = y - 24;
    for (const nl of noteLines) {
      page.drawText(nl, {
        x: MARGIN,
        y: ny,
        size: 8.5,
        font: fontRegular,
        color: slateMuted,
      });
      ny -= 12;
    }
  }

  // Right: Financial Summary Box
  const finRows: Array<{ label: string; value: string; bold?: boolean; highlight?: boolean }> = [
    { label: 'Subtotal', value: fmtMoney(po.subtotalInr) },
    { label: 'Total Discount', value: `- ${fmtMoney(po.totalDiscountInr)}` },
    { label: 'Total GST', value: fmtMoney(po.totalGstInr) },
    { label: 'Grand Total', value: fmtMoney(po.grandTotalInr), bold: true },
    { label: 'Amount Received', value: fmtMoney(po.amountReceivedInr) },
    { label: 'Balance Amount Due', value: fmtMoney(po.balanceDueInr), bold: true, highlight: true },
  ];

  const finBoxH = finRows.length * 16 + 14;
  page.drawRectangle({
    x: summaryX,
    y: y - finBoxH,
    width: summaryW,
    height: finBoxH,
    color: lightBg,
    borderColor: borderCol,
    borderWidth: 0.75,
  });

  let fy = y - 16;
  for (const row of finRows) {
    const f = row.bold ? fontBold : fontRegular;
    const c = row.highlight
      ? po.balanceDueInr > 0
        ? rgb(0.75, 0.2, 0.18)
        : rgb(0.06, 0.5, 0.34)
      : slateDark;
    page.drawText(row.label, {
      x: summaryX + 10,
      y: fy,
      size: row.bold ? 9 : 8.5,
      font: f,
      color: c,
    });
    const valW = f.widthOfTextAtSize(row.value, row.bold ? 9 : 8.5);
    page.drawText(row.value, {
      x: summaryX + summaryW - valW - 10,
      y: fy,
      size: row.bold ? 9 : 8.5,
      font: f,
      color: c,
    });
    fy -= 16;
  }

  y -= finBoxH + 18;

  // Payment History Section (if payments exist)
  if (po.payments.length > 0) {
    ensureSpace(56 + po.payments.length * 15);
    page.drawText('PAYMENT RECEIPT HISTORY', {
      x: MARGIN,
      y,
      size: 9,
      font: fontBold,
      color: navy,
    });
    y -= 14;

    page.drawRectangle({
      x: MARGIN,
      y: y - 16,
      width: CONTENT_W,
      height: 16,
      color: rgb(0.92, 0.94, 0.97),
    });
    page.drawText('Date', { x: MARGIN + 8, y: y - 11, size: 8, font: fontBold, color: slateDark });
    page.drawText('Method', { x: MARGIN + 95, y: y - 11, size: 8, font: fontBold, color: slateDark });
    page.drawText('Reference / Notes', { x: MARGIN + 215, y: y - 11, size: 8, font: fontBold, color: slateDark });
    page.drawText('Amount', { x: MARGIN + 435, y: y - 11, size: 8, font: fontBold, color: slateDark });
    y -= 16;

    for (const pmt of po.payments) {
      ensureSpace(18);
      page.drawText(toWinAnsi(pmt.date || '-'), {
        x: MARGIN + 8,
        y: y - 11,
        size: 8,
        font: fontRegular,
        color: slateDark,
      });
      page.drawText(toWinAnsi(pmt.method || '-'), {
        x: MARGIN + 95,
        y: y - 11,
        size: 8,
        font: fontRegular,
        color: slateDark,
      });
      page.drawText(
        toWinAnsi([pmt.reference, pmt.notes].filter(Boolean).join(' - ') || '-').slice(0, 42),
        {
          x: MARGIN + 215,
          y: y - 11,
          size: 8,
          font: fontRegular,
          color: slateMuted,
        }
      );
      page.drawText(fmtMoney(pmt.amountInr), {
        x: MARGIN + 435,
        y: y - 11,
        size: 8,
        font: fontBold,
        color: rgb(0.06, 0.5, 0.34),
      });
      y -= 15;
    }
    y -= 12;
  }

  // Footer Signature
  ensureSpace(46);
  page.drawLine({
    start: { x: MARGIN, y: MARGIN + 28 },
    end: { x: MARGIN + CONTENT_W, y: MARGIN + 28 },
    thickness: 0.6,
    color: borderCol,
  });
  page.drawText(
    toWinAnsi(
      `Generated for ${settings.businessName || 'Tharun Scientific'} | PO #${po.poNumber}`
    ),
    {
      x: MARGIN,
      y: MARGIN + 14,
      size: 7.5,
      font: fontRegular,
      color: slateMuted,
    }
  );
  const sigText = 'Authorized Signatory';
  const sigW = fontBold.widthOfTextAtSize(sigText, 8.5);
  page.drawText(sigText, {
    x: MARGIN + CONTENT_W - sigW,
    y: MARGIN + 14,
    size: 8.5,
    font: fontBold,
    color: slateDark,
  });

  return pdfDoc.save();
}
