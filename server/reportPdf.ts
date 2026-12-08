import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { StoreSettings } from '../src/types/store.ts';
import type { BusinessAnalyticsReport } from '../src/utils/analytics.ts';

function toWinAnsiSafe(raw: string): string {
  return String(raw || '')
    .replace(/₹/g, 'Rs.')
    .replace(/μ|µ/g, 'u')
    .replace(/°/g, ' deg')
    .replace(/–|—/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/•|·/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtInrPdf(val: number): string {
  const n = Number.isFinite(val) ? val : 0;
  return `Rs. ${n.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtInt(val: number): string {
  const n = Number.isFinite(val) ? Math.round(val) : 0;
  return n.toLocaleString('en-IN');
}

function clipToWidth(text: string, font: PDFFont, fontSize: number, maxWidth: number): string {
  const clean = toWinAnsiSafe(text);
  if (!clean) return '';
  if (font.widthOfTextAtSize(clean, fontSize) <= maxWidth) return clean;
  let out = clean;
  while (out.length > 3 && font.widthOfTextAtSize(`${out}...`, fontSize) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}...`;
}

export async function buildBusinessAnalyticsReportPdf(
  report: BusinessAnalyticsReport,
  settings: StoreSettings
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const [pageW, pageH] = PageSizes.A4; // 595.28 x 841.89
  const margin = 36;
  const contentW = pageW - margin * 2;

  const NAVY = rgb(0.059, 0.145, 0.278); // #0F2547
  const CYAN = rgb(0.031, 0.569, 0.698); // #0891B2
  const SLATE_800 = rgb(0.118, 0.161, 0.231);
  const SLATE_500 = rgb(0.392, 0.455, 0.545);
  const SLATE_200 = rgb(0.886, 0.91, 0.941);
  const SLATE_50 = rgb(0.973, 0.98, 0.988);
  const AMBER_BG = rgb(0.996, 0.953, 0.878);
  const AMBER_TEXT = rgb(0.573, 0.251, 0.055);
  const WHITE = rgb(1, 1, 1);

  const pages: PDFPage[] = [];
  let page = doc.addPage(PageSizes.A4);
  pages.push(page);
  let y = pageH - margin;

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    opts?: {
      font?: PDFFont;
      size?: number;
      color?: ReturnType<typeof rgb>;
      align?: 'left' | 'right';
      maxWidth?: number;
    }
  ) => {
    const f = opts?.font ?? fontRegular;
    const size = opts?.size ?? 9;
    const color = opts?.color ?? SLATE_800;
    const safe = opts?.maxWidth ? clipToWidth(text, f, size, opts.maxWidth) : toWinAnsiSafe(text);
    const drawX =
      opts?.align === 'right' ? x - f.widthOfTextAtSize(safe, size) : x;
    page.drawText(safe, { x: drawX, y: yPos, size, font: f, color });
  };

  const addNewPage = (continuationTitle?: string) => {
    page = doc.addPage(PageSizes.A4);
    pages.push(page);
    y = pageH - margin;
    drawText(
      `${settings.businessName || 'Tharun Scientific'} - Business Analytics Report (${report.range.startDate} to ${report.range.endDate})`,
      margin,
      y,
      { font: fontBold, size: 8, color: SLATE_500 }
    );
    y -= 10;
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageW - margin, y },
      thickness: 0.75,
      color: SLATE_200,
    });
    y -= 16;
    if (continuationTitle) {
      drawText(continuationTitle, margin, y, { font: fontBold, size: 10.5, color: NAVY });
      y -= 16;
    }
  };

  const ensureSpace = (neededHeight: number, continuationTitle?: string) => {
    if (y - neededHeight < margin + 24) {
      addNewPage(continuationTitle);
    }
  };

  const drawSectionHeading = (title: string, subtitle?: string) => {
    ensureSpace(34);
    page.drawRectangle({
      x: margin,
      y: y - 16,
      width: contentW,
      height: 20,
      color: SLATE_50,
      borderColor: SLATE_200,
      borderWidth: 0.75,
    });
    drawText(title.toUpperCase(), margin + 8, y - 9.5, {
      font: fontBold,
      size: 8.5,
      color: NAVY,
    });
    if (subtitle) {
      drawText(subtitle, pageW - margin - 8, y - 9.5, {
        font: fontRegular,
        size: 7.5,
        color: SLATE_500,
        align: 'right',
      });
    }
    y -= 26;
  };

  // --- Header Banner ---
  const headerH = 68;
  page.drawRectangle({
    x: margin,
    y: y - headerH,
    width: contentW,
    height: headerH,
    color: NAVY,
  });
  drawText(settings.businessName || 'Tharun Scientific', margin + 14, y - 22, {
    font: fontBold,
    size: 15,
    color: WHITE,
  });
  drawText(
    [
      settings.gstin ? `GSTIN: ${settings.gstin}` : '',
      settings.city ? `${settings.city}, ${settings.state || ''}` : '',
      settings.phone ? `Ph: ${settings.phone}` : '',
    ]
      .filter(Boolean)
      .join('  |  '),
    margin + 14,
    y - 38,
    { font: fontRegular, size: 8, color: rgb(0.79, 0.85, 0.93), maxWidth: 320 }
  );
  drawText('SALES & BUSINESS ANALYTICS REPORT', margin + 14, y - 54, {
    font: fontBold,
    size: 9,
    color: rgb(0.4, 0.89, 0.96),
  });

  drawText(report.range.label, pageW - margin - 14, y - 24, {
    font: fontBold,
    size: 10,
    color: WHITE,
    align: 'right',
  });
  drawText(
    `Range: ${report.range.startDate} to ${report.range.endDate} (IST)`,
    pageW - margin - 14,
    y - 38,
    { font: fontRegular, size: 8, color: rgb(0.79, 0.85, 0.93), align: 'right' }
  );
  const generatedIst = new Date(report.generatedAt).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  drawText(`Generated: ${generatedIst} IST`, pageW - margin - 14, y - 52, {
    font: fontRegular,
    size: 7.5,
    color: rgb(0.79, 0.85, 0.93),
    align: 'right',
  });

  y -= headerH + 16;

  // --- Section 1: Daily / Period Sales Summary ---
  drawSectionHeading(
    '1. Sales Summary (Completed Orders & Counter Invoices)',
    `${report.range.dayCount} day(s) | ${report.range.timezone}`
  );

  const ds = report.dailySales;
  const kpiCards = [
    { label: 'Completed Sales', value: fmtInrPdf(ds.completedSalesRevenueInr), sub: `${fmtInt(ds.totalInvoices)} invoices` },
    { label: 'Net Revenue (After Returns)', value: fmtInrPdf(ds.netSalesRevenueInr), sub: `Returns: ${fmtInrPdf(ds.refundsAndReturnsInr)}` },
    { label: 'Total Units Sold', value: fmtInt(ds.totalUnitsSold), sub: `${fmtInt(ds.uniqueProductsSold)} unique SKUs` },
    { label: 'Avg Invoice Value', value: fmtInrPdf(ds.averageInvoiceValueInr), sub: `${fmtInt(ds.onlineInvoicesCount)} Online / ${fmtInt(ds.offlineInvoicesCount)} Counter` },
  ];

  const cardGap = 8;
  const cardW = (contentW - cardGap * 3) / 4;
  const cardH = 48;
  ensureSpace(cardH + 12);
  kpiCards.forEach((card, idx) => {
    const cx = margin + idx * (cardW + cardGap);
    page.drawRectangle({
      x: cx,
      y: y - cardH,
      width: cardW,
      height: cardH,
      color: WHITE,
      borderColor: SLATE_200,
      borderWidth: 0.75,
    });
    drawText(card.label, cx + 8, y - 14, { font: fontRegular, size: 7.5, color: SLATE_500, maxWidth: cardW - 16 });
    drawText(card.value, cx + 8, y - 29, { font: fontBold, size: 10.5, color: NAVY, maxWidth: cardW - 16 });
    drawText(card.sub, cx + 8, y - 41, { font: fontRegular, size: 7, color: SLATE_500, maxWidth: cardW - 16 });
  });
  y -= cardH + 12;

  // Payment Breakdown + Cancelled/Refunds two-column summary
  ensureSpace(96);
  const colW = (contentW - 10) / 2;
  const boxH = 88;
  // Left: Payment Modes
  page.drawRectangle({
    x: margin,
    y: y - boxH,
    width: colW,
    height: boxH,
    color: WHITE,
    borderColor: SLATE_200,
    borderWidth: 0.75,
  });
  drawText('Payment Method Breakdown', margin + 8, y - 14, { font: fontBold, size: 8.5, color: NAVY });
  let py = y - 28;
  for (const pb of ds.paymentBreakdown) {
    drawText(`${pb.label} (${pb.invoicesCount})`, margin + 8, py, { size: 7.8, color: SLATE_800, maxWidth: colW - 105 });
    drawText(`${fmtInrPdf(pb.amountInr)} (${pb.sharePercent.toFixed(1)}%)`, margin + colW - 8, py, {
      font: fontBold,
      size: 7.8,
      color: SLATE_800,
      align: 'right',
    });
    py -= 12;
  }

  // Right: Cancelled Invoices & Refunds (Strictly Excluded from Completed Sales)
  const rx = margin + colW + 10;
  page.drawRectangle({
    x: rx,
    y: y - boxH,
    width: colW,
    height: boxH,
    color: WHITE,
    borderColor: SLATE_200,
    borderWidth: 0.75,
  });
  drawText('Cancelled Invoices & Customer Refunds (Separate)', rx + 8, y - 14, {
    font: fontBold,
    size: 8.5,
    color: NAVY,
  });
  const cr = ds.cancelledAndRefunds;
  const crRows = [
    ['Cancelled Online Orders', `${fmtInt(cr.cancelledInvoicesCount)} | ${fmtInrPdf(cr.cancelledInvoicesAmountInr)}`],
    ['Rejected Payment Orders', `${fmtInt(cr.rejectedPaymentsCount)} | ${fmtInrPdf(cr.rejectedPaymentsAmountInr)}`],
    ['Customer Returns / Refunds', `${fmtInt(cr.returnsCount)} (${fmtInt(cr.returnedUnits)} u) | ${fmtInrPdf(cr.refundsAmountInr)}`],
    ['Excluded Status Note', 'Never counted in Completed Sales total'],
  ];
  let cy = y - 28;
  for (const [lbl, val] of crRows) {
    drawText(lbl, rx + 8, cy, { size: 7.8, color: SLATE_500, maxWidth: colW - 135 });
    drawText(val, rx + colW - 8, cy, { font: fontBold, size: 7.8, color: SLATE_800, align: 'right', maxWidth: 145 });
    cy -= 13;
  }
  y -= boxH + 14;

  // --- Section 2: Business Performance & Inventory Valuation ---
  drawSectionHeading('2. Business Performance & Inventory Valuation');
  const perf = report.performance;
  ensureSpace(74);
  page.drawRectangle({
    x: margin,
    y: y - 66,
    width: contentW,
    height: 66,
    color: WHITE,
    borderColor: SLATE_200,
    borderWidth: 0.75,
  });

  const costText =
    perf.purchaseCostAvailable && perf.totalPurchaseCostInr !== null
      ? fmtInrPdf(perf.totalPurchaseCostInr)
      : 'Not recorded in catalogue';
  const profitText =
    perf.purchaseCostAvailable && perf.estimatedGrossProfitInr !== null
      ? `${fmtInrPdf(perf.estimatedGrossProfitInr)} (${(perf.grossMarginPercent ?? 0).toFixed(1)}% margin)`
      : 'Cannot compute without purchase cost';

  const perfLeft: Array<[string, string]> = [
    ['Net Sales Revenue:', fmtInrPdf(perf.totalSalesRevenueInr)],
    ['Total Purchase Cost:', costText],
    ['Estimated Gross Profit:', profitText],
  ];
  const perfRight: Array<[string, string]> = [
    ['Inventory Retail Value:', `${fmtInrPdf(perf.inventoryValuation.totalRetailValueInr)} (${fmtInt(perf.inventoryValuation.totalPhysicalUnits)} units)`],
    ['Inventory Stock Status:', `${fmtInt(perf.inventoryValuation.lowStockCount)} Low Stock | ${fmtInt(perf.inventoryValuation.outOfStockCount)} Out of Stock`],
    [
      'Cost Coverage:',
      perf.purchaseCostCoverage === 'complete'
        ? `Complete (${fmtInt(perf.costCoveredUnits)}/${fmtInt(perf.totalSoldUnitsEvaluated)} sold units)`
        : perf.purchaseCostCoverage === 'partial'
        ? `Partial (${fmtInt(perf.costCoveredUnits)}/${fmtInt(perf.totalSoldUnitsEvaluated)} sold units)`
        : 'No purchase cost stored on products/invoices',
    ],
  ];

  let pfy = y - 16;
  for (let i = 0; i < perfLeft.length; i++) {
    drawText(perfLeft[i][0], margin + 10, pfy, { font: fontRegular, size: 8, color: SLATE_500 });
    drawText(perfLeft[i][1], margin + 125, pfy, { font: fontBold, size: 8, color: SLATE_800, maxWidth: 160 });
    drawText(perfRight[i][0], margin + 295, pfy, { font: fontRegular, size: 8, color: SLATE_500 });
    drawText(perfRight[i][1], margin + 405, pfy, { font: fontBold, size: 8, color: SLATE_800, maxWidth: contentW - 415 });
    pfy -= 17;
  }
  y -= 74;

  if (!perf.purchaseCostAvailable) {
    ensureSpace(26);
    page.drawRectangle({
      x: margin,
      y: y - 20,
      width: contentW,
      height: 20,
      color: AMBER_BG,
    });
    drawText(
      'Transparency Notice: Purchase cost prices are not stored on sold items/products. Gross profit is omitted so revenue is never misrepresented as profit.',
      margin + 8,
      y - 13,
      { font: fontBold, size: 7.4, color: AMBER_TEXT, maxWidth: contentW - 16 }
    );
    y -= 28;
  }

  // --- Section 3: Category-Wise Sales ---
  if (report.categorySales.length > 0) {
    drawSectionHeading('3. Category-Wise Sales Breakdown');
    ensureSpace(22);
    const colCat = [220, 80, 75, 95, 53];
    const catHeaders = ['Category', 'Unique SKUs', 'Units Sold', 'Revenue', 'Share %'];
    page.drawRectangle({ x: margin, y: y - 16, width: contentW, height: 16, color: NAVY });
    let xCur = margin + 6;
    catHeaders.forEach((h, i) => {
      const right = i >= 1;
      drawText(h, right ? xCur + colCat[i] - 6 : xCur, y - 11, {
        font: fontBold,
        size: 7.5,
        color: WHITE,
        align: right ? 'right' : 'left',
      });
      xCur += colCat[i];
    });
    y -= 18;

    for (const cat of report.categorySales) {
      ensureSpace(16, '3. Category-Wise Sales Breakdown (cont.)');
      page.drawLine({
        start: { x: margin, y: y - 14 },
        end: { x: pageW - margin, y: y - 14 },
        thickness: 0.4,
        color: SLATE_200,
      });
      let cx = margin + 6;
      drawText(cat.categoryName, cx, y - 10, { size: 8, maxWidth: colCat[0] - 8 });
      cx += colCat[0];
      drawText(fmtInt(cat.uniqueProducts), cx + colCat[1] - 6, y - 10, { size: 8, align: 'right' });
      cx += colCat[1];
      drawText(fmtInt(cat.unitsSold), cx + colCat[2] - 6, y - 10, { font: fontBold, size: 8, align: 'right' });
      cx += colCat[2];
      drawText(fmtInrPdf(cat.revenueInr), cx + colCat[3] - 6, y - 10, { font: fontBold, size: 8, align: 'right' });
      cx += colCat[3];
      drawText(`${cat.sharePercent.toFixed(1)}%`, cx + colCat[4] - 6, y - 10, { size: 8, align: 'right' });
      y -= 15;
    }
    y -= 10;
  }

  // --- Section 4: Sales Trend ---
  const activeTrendRows = report.range.isSingleDay
    ? report.trendSeries.filter((p) => p.invoicesCount > 0 || p.grossRevenueInr > 0 || p.refundsInr > 0)
    : report.trendSeries;

  if (activeTrendRows.length > 0) {
    drawSectionHeading(
      report.range.isSingleDay ? '4. Hourly Sales Activity (IST)' : '4. Daily Sales Trend (IST)'
    );
    const tCols = [130, 80, 80, 115, 118];
    const tHeaders = [
      report.range.isSingleDay ? 'Hour (IST)' : 'Date (IST)',
      'Invoices',
      'Units Sold',
      'Completed Sales',
      'Net Revenue',
    ];
    ensureSpace(20);
    page.drawRectangle({ x: margin, y: y - 16, width: contentW, height: 16, color: NAVY });
    let tx = margin + 6;
    tHeaders.forEach((h, i) => {
      const right = i >= 1;
      drawText(h, right ? tx + tCols[i] - 6 : tx, y - 11, {
        font: fontBold,
        size: 7.5,
        color: WHITE,
        align: right ? 'right' : 'left',
      });
      tx += tCols[i];
    });
    y -= 18;

    for (const pt of activeTrendRows) {
      ensureSpace(16, '4. Sales Trend (cont.)');
      page.drawLine({
        start: { x: margin, y: y - 14 },
        end: { x: pageW - margin, y: y - 14 },
        thickness: 0.4,
        color: SLATE_200,
      });
      let cx = margin + 6;
      drawText(pt.label, cx, y - 10, { size: 7.8, maxWidth: tCols[0] - 8 });
      cx += tCols[0];
      drawText(fmtInt(pt.invoicesCount), cx + tCols[1] - 6, y - 10, { size: 7.8, align: 'right' });
      cx += tCols[1];
      drawText(fmtInt(pt.unitsSold), cx + tCols[2] - 6, y - 10, { size: 7.8, align: 'right' });
      cx += tCols[2];
      drawText(fmtInrPdf(pt.grossRevenueInr), cx + tCols[3] - 6, y - 10, { size: 7.8, align: 'right' });
      cx += tCols[3];
      drawText(fmtInrPdf(pt.netRevenueInr), cx + tCols[4] - 6, y - 10, { font: fontBold, size: 7.8, align: 'right' });
      y -= 15;
    }
    y -= 10;
  }

  // --- Section 5: Product-Wise Sales Table ---
  drawSectionHeading(
    '5. Product-Wise Sales Report',
    `${fmtInt(report.productSales.length)} product(s) with sales activity`
  );

  if (report.productSales.length === 0) {
    ensureSpace(24);
    drawText('No product sales recorded in the selected IST date range.', margin + 6, y - 10, {
      size: 8.5,
      color: SLATE_500,
    });
    y -= 20;
  } else {
    const pCols = [195, 88, 52, 68, 72, 48];
    const pHeaders = ['Product Name', 'SKU / Barcode', 'Sold Qty', 'Unit Price', 'Revenue', 'Stock'];
    const drawProdHeader = () => {
      page.drawRectangle({ x: margin, y: y - 16, width: contentW, height: 16, color: NAVY });
      let px = margin + 5;
      pHeaders.forEach((h, i) => {
        const right = i >= 2;
        drawText(h, right ? px + pCols[i] - 5 : px, y - 11, {
          font: fontBold,
          size: 7.5,
          color: WHITE,
          align: right ? 'right' : 'left',
        });
        px += pCols[i];
      });
      y -= 18;
    };

    ensureSpace(34);
    drawProdHeader();

    for (let idx = 0; idx < report.productSales.length; idx++) {
      const row = report.productSales[idx];
      if (y - 18 < margin + 24) {
        addNewPage('5. Product-Wise Sales Report (cont.)');
        drawProdHeader();
      }
      if (idx % 2 === 1) {
        page.drawRectangle({
          x: margin,
          y: y - 15,
          width: contentW,
          height: 15,
          color: SLATE_50,
        });
      }
      page.drawLine({
        start: { x: margin, y: y - 15 },
        end: { x: pageW - margin, y: y - 15 },
        thickness: 0.4,
        color: SLATE_200,
      });

      let px = margin + 5;
      drawText(row.productName, px, y - 10.5, { font: fontBold, size: 7.6, maxWidth: pCols[0] - 8 });
      px += pCols[0];
      drawText(row.barcode ? `${row.sku} / ${row.barcode}` : row.sku, px, y - 10.5, {
        size: 7.2,
        color: SLATE_500,
        maxWidth: pCols[1] - 6,
      });
      px += pCols[1];
      drawText(fmtInt(row.netUnitsSold), px + pCols[2] - 5, y - 10.5, {
        font: fontBold,
        size: 7.8,
        color: CYAN,
        align: 'right',
      });
      px += pCols[2];
      drawText(fmtInrPdf(row.sellingPriceInr), px + pCols[3] - 5, y - 10.5, {
        size: 7.5,
        align: 'right',
      });
      px += pCols[3];
      drawText(fmtInrPdf(row.totalRevenueInr), px + pCols[4] - 5, y - 10.5, {
        font: fontBold,
        size: 7.6,
        align: 'right',
      });
      px += pCols[4];
      drawText(fmtInt(row.currentStock), px + pCols[5] - 5, y - 10.5, {
        size: 7.6,
        align: 'right',
        color: row.currentStock <= row.minThreshold ? AMBER_TEXT : SLATE_800,
      });
      y -= 15.5;
    }
  }

  // Footer on all pages
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const footerLineY = margin - 10;
    p.drawLine({
      start: { x: margin, y: footerLineY + 10 },
      end: { x: pageW - margin, y: footerLineY + 10 },
      thickness: 0.5,
      color: SLATE_200,
    });
    const leftText = toWinAnsiSafe(
      `${settings.businessName || 'Tharun Scientific'} | Confidential Admin Report | ${report.range.startDate} to ${report.range.endDate}`
    );
    p.drawText(leftText, {
      x: margin,
      y: footerLineY,
      size: 7,
      font: fontRegular,
      color: SLATE_500,
    });
    const rightText = `Page ${idx + 1} of ${totalPages}`;
    p.drawText(rightText, {
      x: pageW - margin - fontRegular.widthOfTextAtSize(rightText, 7),
      y: footerLineY,
      size: 7,
      font: fontRegular,
      color: SLATE_500,
    });
  });

  return doc.save();
}
