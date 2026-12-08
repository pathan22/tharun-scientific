import {
  AlertTriangle,
  ArrowUpDown,
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Layers,
  Package,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import type {
  Category,
  InventoryItem,
  OfflineSaleRecord,
  Order,
  Product,
  StoreSettings,
} from '../../types/store';
import {
  computeBusinessAnalyticsReport,
  resolveReportDateRange,
  toIstDateKey,
  type ProductSalesReportRow,
  type ReportDatePreset,
  type SalesTrendPoint,
} from '../../utils/analytics';
import { formatInr } from '../ProductCard';

interface ReportsAnalyticsPanelProps {
  orders: Order[];
  offlineSales: OfflineSaleRecord[];
  products: Product[];
  inventory: InventoryItem[];
  categories: Category[];
  settings: StoreSettings;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  loading?: boolean;
  onRefresh: () => Promise<void> | void;
  onViewOrder: (order: Order) => void;
  onViewOfflineInvoice: (sale: OfflineSaleRecord) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const PRESET_OPTIONS: Array<{ id: ReportDatePreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last_7_days', label: 'Last 7 Days' },
  { id: 'last_30_days', label: 'Last 30 Days' },
  { id: 'this_month', label: 'This Month' },
  { id: 'custom', label: 'Custom Range' },
];

const DONUT_COLORS = ['#0891B2', '#10B981', '#0F2547', '#F59E0B', '#64748B'];

type SortColumn = 'units' | 'revenue' | 'stock' | 'price' | 'name';

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function ReportsAnalyticsPanel({
  orders,
  offlineSales,
  products,
  inventory,
  categories,
  settings,
  adminFetch,
  loading = false,
  onRefresh,
  onViewOrder,
  onViewOfflineInvoice,
  showToast,
}: ReportsAnalyticsPanelProps) {
  const todayIst = useMemo(() => toIstDateKey(new Date()), []);
  const [preset, setPreset] = useState<ReportDatePreset>('today');
  const [customStart, setCustomStart] = useState<string>(todayIst);
  const [customEnd, setCustomEnd] = useState<string>(todayIst);

  const [hoveredTrendIdx, setHoveredTrendIdx] = useState<number | null>(null);
  const [perfSubTab, setPerfSubTab] = useState<'best' | 'slow' | 'low_stock'>('best');
  const [bottomSection, setBottomSection] = useState<'products' | 'invoices'>('products');

  const [prodSearch, setProdSearch] = useState('');
  const [prodCatFilter, setProdCatFilter] = useState('all');
  const [includeUnsold, setIncludeUnsold] = useState(false);
  const [sortCol, setSortCol] = useState<SortColumn>('units');
  const [sortAsc, setSortAsc] = useState(false);

  const [exportingPdf, setExportingPdf] = useState(false);

  const report = useMemo(
    () =>
      computeBusinessAnalyticsReport({
        orders,
        offlineSales,
        products,
        inventory,
        categories,
        preset,
        customStart,
        customEnd,
      }),
    [orders, offlineSales, products, inventory, categories, preset, customStart, customEnd]
  );

  const handleSelectPreset = (nextPreset: ReportDatePreset) => {
    setPreset(nextPreset);
    setHoveredTrendIdx(null);
    if (nextPreset !== 'custom') {
      const resolved = resolveReportDateRange(nextPreset);
      setCustomStart(resolved.startDate);
      setCustomEnd(resolved.endDate);
    }
  };

  const toggleSort = (col: SortColumn) => {
    if (sortCol === col) {
      setSortAsc((prev) => !prev);
    } else {
      setSortCol(col);
      setSortAsc(col === 'name');
    }
  };

  const filteredProductRows = useMemo(() => {
    const base: ProductSalesReportRow[] = includeUnsold
      ? report.allCatalogueSales
      : report.productSales;
    const q = prodSearch.trim().toLowerCase();
    const list = base.filter((row) => {
      if (prodCatFilter !== 'all' && row.categoryId !== prodCatFilter) return false;
      if (!q) return true;
      return (
        row.productName.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q) ||
        (row.barcode || '').toLowerCase().includes(q) ||
        row.brand.toLowerCase().includes(q) ||
        row.categoryName.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case 'revenue':
          cmp = a.totalRevenueInr - b.totalRevenueInr;
          break;
        case 'stock':
          cmp = a.currentStock - b.currentStock;
          break;
        case 'price':
          cmp = a.sellingPriceInr - b.sellingPriceInr;
          break;
        case 'name':
          cmp = a.productName.localeCompare(b.productName);
          break;
        case 'units':
        default:
          cmp = a.netUnitsSold - b.netUnitsSold || a.totalRevenueInr - b.totalRevenueInr;
          break;
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [report.allCatalogueSales, report.productSales, includeUnsold, prodSearch, prodCatFilter, sortCol, sortAsc]);

  // --- Export Handlers ---
  const handleExportCsv = () => {
    const lines: string[] = [];
    const pushRow = (cols: unknown[]) => lines.push(cols.map(escapeCsvCell).join(','));

    pushRow([`${settings.businessName || 'Tharun Scientific'} - Business & Product Sales Report`]);
    pushRow(['Period', report.range.label, 'Range (IST)', `${report.range.startDate} to ${report.range.endDate}`]);
    pushRow(['Generated At (IST)', new Date(report.generatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })]);
    lines.push('');

    pushRow(['DAILY / PERIOD SALES SUMMARY']);
    pushRow(['Metric', 'Value']);
    pushRow(['Completed Sales Revenue (INR)', report.dailySales.completedSalesRevenueInr.toFixed(2)]);
    pushRow(['Customer Returns & Refunds (INR)', report.dailySales.refundsAndReturnsInr.toFixed(2)]);
    pushRow(['Net Sales Revenue (INR)', report.dailySales.netSalesRevenueInr.toFixed(2)]);
    pushRow(['Total Completed Invoices', report.dailySales.totalInvoices]);
    pushRow(['Online Invoices', report.dailySales.onlineInvoicesCount]);
    pushRow(['Offline Counter Invoices', report.dailySales.offlineInvoicesCount]);
    pushRow(['Total Products Sold (Net Units)', report.dailySales.totalUnitsSold]);
    pushRow(['Unique Products Sold', report.dailySales.uniqueProductsSold]);
    pushRow(['Cash Sales (INR)', report.dailySales.cashInr.toFixed(2)]);
    pushRow(['UPI Sales (INR)', report.dailySales.upiInr.toFixed(2)]);
    pushRow(['Other Payment Sales (Card / COD / Quote) (INR)', report.dailySales.otherPaymentInr.toFixed(2)]);
    pushRow(['Cancelled Orders Count', report.dailySales.cancelledAndRefunds.cancelledInvoicesCount]);
    pushRow(['Cancelled Orders Value (INR)', report.dailySales.cancelledAndRefunds.cancelledInvoicesAmountInr.toFixed(2)]);
    pushRow(['Rejected Payments Count', report.dailySales.cancelledAndRefunds.rejectedPaymentsCount]);
    pushRow(['Rejected Payments Value (INR)', report.dailySales.cancelledAndRefunds.rejectedPaymentsAmountInr.toFixed(2)]);
    pushRow([
      'Total Purchase Cost (INR)',
      report.performance.purchaseCostAvailable && report.performance.totalPurchaseCostInr !== null
        ? report.performance.totalPurchaseCostInr.toFixed(2)
        : 'Not recorded',
    ]);
    pushRow([
      'Estimated Gross Profit (INR)',
      report.performance.purchaseCostAvailable && report.performance.estimatedGrossProfitInr !== null
        ? report.performance.estimatedGrossProfitInr.toFixed(2)
        : 'Unavailable without purchase cost data',
    ]);
    lines.push('');

    pushRow(['PRODUCT-WISE SALES REPORT']);
    pushRow([
      'Product Name',
      'SKU',
      'Barcode',
      'Category',
      'Gross Qty Sold',
      'Returned Qty',
      'Net Qty Sold',
      'Selling Price (INR)',
      'Total Revenue (INR)',
      'Current Remaining Stock',
    ]);
    for (const r of filteredProductRows) {
      pushRow([
        r.productName,
        r.sku,
        r.barcode || '',
        r.categoryName,
        r.grossUnitsSold,
        r.returnedUnits,
        r.netUnitsSold,
        r.sellingPriceInr.toFixed(2),
        r.totalRevenueInr.toFixed(2),
        r.currentStock,
      ]);
    }

    const csvContent = `\uFEFF${lines.join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tharun-Sales-Report-${report.range.startDate}-to-${report.range.endDate}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('CSV report downloaded.', 'success');
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const summaryRows = [
      { Metric: 'Business Name', Value: settings.businessName || 'Tharun Scientific' },
      { Metric: 'Report Period', Value: report.range.label },
      { Metric: 'Start Date (IST)', Value: report.range.startDate },
      { Metric: 'End Date (IST)', Value: report.range.endDate },
      { Metric: 'Completed Sales Revenue (INR)', Value: report.dailySales.completedSalesRevenueInr },
      { Metric: 'Customer Returns / Refunds (INR)', Value: report.dailySales.refundsAndReturnsInr },
      { Metric: 'Net Sales Revenue (INR)', Value: report.dailySales.netSalesRevenueInr },
      { Metric: 'Total Invoices Generated', Value: report.dailySales.totalInvoices },
      { Metric: 'Online Invoices', Value: report.dailySales.onlineInvoicesCount },
      { Metric: 'Counter Invoices', Value: report.dailySales.offlineInvoicesCount },
      { Metric: 'Total Products Sold (Net Units)', Value: report.dailySales.totalUnitsSold },
      { Metric: 'Unique Products Sold', Value: report.dailySales.uniqueProductsSold },
      { Metric: 'Average Invoice Value (INR)', Value: report.dailySales.averageInvoiceValueInr },
      { Metric: 'Cash Sales (INR)', Value: report.dailySales.cashInr },
      { Metric: 'UPI / QR Sales (INR)', Value: report.dailySales.upiInr },
      { Metric: 'Other Payments (Card / COD / Quote) (INR)', Value: report.dailySales.otherPaymentInr },
      { Metric: 'Cancelled Invoices Count', Value: report.dailySales.cancelledAndRefunds.cancelledInvoicesCount },
      { Metric: 'Cancelled Invoices Amount (INR)', Value: report.dailySales.cancelledAndRefunds.cancelledInvoicesAmountInr },
      { Metric: 'Rejected Payments Count', Value: report.dailySales.cancelledAndRefunds.rejectedPaymentsCount },
      { Metric: 'Rejected Payments Amount (INR)', Value: report.dailySales.cancelledAndRefunds.rejectedPaymentsAmountInr },
      {
        Metric: 'Total Purchase Cost (INR)',
        Value:
          report.performance.purchaseCostAvailable && report.performance.totalPurchaseCostInr !== null
            ? report.performance.totalPurchaseCostInr
            : 'Not recorded',
      },
      {
        Metric: 'Estimated Gross Profit (INR)',
        Value:
          report.performance.purchaseCostAvailable && report.performance.estimatedGrossProfitInr !== null
            ? report.performance.estimatedGrossProfitInr
            : 'Unavailable (no purchase cost data)',
      },
      { Metric: 'Inventory Retail Value (INR)', Value: report.performance.inventoryValuation.totalRetailValueInr },
      { Metric: 'Total Inventory Units', Value: report.performance.inventoryValuation.totalPhysicalUnits },
      { Metric: 'Low Stock SKUs', Value: report.performance.inventoryValuation.lowStockCount },
      { Metric: 'Out of Stock SKUs', Value: report.performance.inventoryValuation.outOfStockCount },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

    const prodSheetRows = filteredProductRows.map((r) => ({
      'Product Name': r.productName,
      SKU: r.sku,
      Barcode: r.barcode || '',
      Brand: r.brand,
      Category: r.categoryName,
      'Gross Qty Sold': r.grossUnitsSold,
      'Returned Qty': r.returnedUnits,
      'Net Qty Sold': r.netUnitsSold,
      'Selling Price (INR)': r.sellingPriceInr,
      'Total Revenue (INR)': r.totalRevenueInr,
      'Current Stock': r.currentStock,
      'Stock Status': r.stockStatus.replace(/_/g, ' '),
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        prodSheetRows.length > 0 ? prodSheetRows : [{ Note: 'No matching products in selected range' }]
      ),
      'Product Sales'
    );

    const catSheetRows = report.categorySales.map((c) => ({
      Category: c.categoryName,
      'Unique Products Sold': c.uniqueProducts,
      'Units Sold': c.unitsSold,
      'Revenue (INR)': c.revenueInr,
      'Share (%)': c.sharePercent,
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(catSheetRows.length > 0 ? catSheetRows : [{ Note: 'No category sales' }]),
      'Category Sales'
    );

    const trendSheetRows = report.trendSeries.map((t) => ({
      [report.range.isSingleDay ? 'Hour (IST)' : 'Date (IST)']: t.label,
      Invoices: t.invoicesCount,
      'Units Sold': t.unitsSold,
      'Completed Sales (INR)': t.grossRevenueInr,
      'Returns (INR)': t.refundsInr,
      'Net Revenue (INR)': t.netRevenueInr,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trendSheetRows), 'Sales Trend');

    const invoiceSheetRows = report.invoiceLedger.map((inv) => ({
      Channel: inv.channel,
      'Invoice Number': inv.invoiceNumber,
      'Reference Number': inv.referenceNumber,
      'Date (IST)': inv.dateIst,
      'Time (IST)': inv.timeIst,
      Customer: inv.customerName,
      'Payment Mode': inv.paymentLabel,
      'Distinct Items': inv.distinctItems,
      'Total Units': inv.totalUnits,
      'Total (INR)': inv.totalInr,
      Status: inv.statusLabel,
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(invoiceSheetRows.length > 0 ? invoiceSheetRows : [{ Note: 'No invoices' }]),
      'Invoices'
    );

    const cancelledRows = report.dailySales.cancelledAndRefunds.items.map((item) => ({
      Type: item.kindLabel,
      Reference: item.referenceNumber,
      'Date (IST)': item.dateIst,
      Details: item.customerOrReason,
      Units: item.units,
      'Amount (INR)': item.amountInr,
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(cancelledRows.length > 0 ? cancelledRows : [{ Note: 'None in range' }]),
      'Cancelled & Refunds'
    );

    XLSX.writeFile(wb, `Tharun-Scientific-Analytics-${report.range.startDate}-to-${report.range.endDate}.xlsx`);
    showToast('Excel workbook (.xlsx) exported.', 'success');
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const params = new URLSearchParams({ preset });
      if (preset === 'custom') {
        params.set('startDate', customStart);
        params.set('endDate', customEnd);
      }
      const res = await adminFetch(`/api/admin/reports/export.pdf?${params.toString()}`);
      if (!res.ok) {
        let msg = `PDF export failed (HTTP ${res.status}).`;
        try {
          const err = (await res.json()) as { error?: string };
          if (err.error) msg = err.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Tharun-Scientific-Report-${report.range.startDate}-to-${report.range.endDate}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showToast('PDF report downloaded.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF export failed.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  // --- Chart computations ---
  const trendMaxRevenue = useMemo(() => {
    const maxVal = Math.max(0, ...report.trendSeries.map((p) => p.grossRevenueInr));
    return maxVal > 0 ? maxVal : 1;
  }, [report.trendSeries]);

  const activeHoveredPoint: SalesTrendPoint | null =
    hoveredTrendIdx !== null && report.trendSeries[hoveredTrendIdx]
      ? report.trendSeries[hoveredTrendIdx]
      : null;

  const top10MaxRevenue = useMemo(
    () => Math.max(1, ...report.top10Products.map((p) => p.totalRevenueInr)),
    [report.top10Products]
  );

  // Donut segments calculation
  const donutSegments = useMemo(() => {
    const items = report.dailySales.paymentBreakdown.filter((p) => p.amountInr > 0);
    const total = items.reduce((s, p) => s + p.amountInr, 0);
    if (total <= 0) return [];
    const r = 54;
    const circumference = 2 * Math.PI * r;
    let offset = 0;
    return items.map((item, idx) => {
      const originalIdx = report.dailySales.paymentBreakdown.findIndex((x) => x.key === item.key);
      const frac = item.amountInr / total;
      const dashLen = frac * circumference;
      const seg = {
        ...item,
        color: DONUT_COLORS[originalIdx >= 0 ? originalIdx % DONUT_COLORS.length : idx % DONUT_COLORS.length],
        dasharray: `${dashLen} ${circumference - dashLen}`,
        dashoffset: -offset,
      };
      offset += dashLen;
      return seg;
    });
  }, [report.dailySales.paymentBreakdown]);

  const ds = report.dailySales;
  const perf = report.performance;
  const cr = ds.cancelledAndRefunds;

  return (
    <div className="no-print space-y-6">
      {/* 1. Date Range Filter & Export Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0891B2] dark:text-cyan-400">
              <TrendingUp className="w-3.5 h-3.5" />
              Reports &amp; Business Analytics
            </div>
            <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100 mt-0.5">
              {report.range.label}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
              {report.range.startDate} to {report.range.endDate} · {report.range.timezone} · Live Firestore records
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync Live
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 hover:bg-[#163361] dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              {exportingPdf ? 'Generating PDF...' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Preset Switcher & Custom Date Inputs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESET_OPTIONS.map((opt) => {
              const active = preset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectPreset(opt.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <label className="text-slate-500 dark:text-slate-400">From</label>
            <input
              type="date"
              value={preset === 'custom' ? customStart : report.range.startDate}
              max={todayIst}
              onChange={(e) => {
                setPreset('custom');
                setCustomStart(e.target.value || todayIst);
              }}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <label className="text-slate-500 dark:text-slate-400">To</label>
            <input
              type="date"
              value={preset === 'custom' ? customEnd : report.range.endDate}
              max={todayIst}
              onChange={(e) => {
                setPreset('custom');
                setCustomEnd(e.target.value || todayIst);
              }}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* 2. Section 1: Daily / Period Sales Summary */}
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>{preset === 'today' ? "Today's Total Sales" : 'Completed Sales'}</span>
              <IndianRupee className="w-3.5 h-3.5 text-[#0891B2]" />
            </div>
            <div className="font-mono text-lg font-bold text-[#0F2547] dark:text-slate-100 tabular-nums mt-1.5">
              {formatInr(ds.completedSalesRevenueInr)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Net after returns: <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums">{formatInr(ds.netSalesRevenueInr)}</span>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Total Invoices</span>
              <Receipt className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="font-display text-xl font-bold text-[#0F2547] dark:text-slate-100 tabular-nums mt-1.5">
              {ds.totalInvoices.toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              {ds.onlineInvoicesCount} Online · {ds.offlineInvoicesCount} Counter
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Products Sold (Units)</span>
              <Package className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="font-display text-xl font-bold text-[#0F2547] dark:text-slate-100 tabular-nums mt-1.5">
              {ds.totalUnitsSold.toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              Gross: {ds.grossUnitsSold} · Returned: {ds.returnedUnits}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Unique Products Sold</span>
              <Layers className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="font-display text-xl font-bold text-[#0F2547] dark:text-slate-100 tabular-nums mt-1.5">
              {ds.uniqueProductsSold.toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              Avg Invoice: {formatInr(ds.averageInvoiceValueInr)}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Cash &amp; UPI Sales
            </div>
            <div className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1.5">
              Cash: {formatInr(ds.cashInr)}
            </div>
            <div className="font-mono text-sm font-bold text-[#0891B2] dark:text-cyan-400 tabular-nums mt-0.5">
              UPI: {formatInr(ds.upiInr)}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Other Payments &amp; Cancelled
            </div>
            <div className="font-mono text-sm font-bold text-[#0F2547] dark:text-slate-100 tabular-nums mt-1.5">
              Other: {formatInr(ds.otherPaymentInr)}
            </div>
            <div className="text-[11px] text-rose-700 dark:text-rose-400 mt-1 font-medium tabular-nums">
              {cr.cancelledInvoicesCount} Cancelled · {cr.returnsCount} Refunds
            </div>
          </div>
        </div>

        {/* Cancelled Invoices & Customer Refunds Dedicated Strip */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="font-display text-sm font-bold text-[#0F2547] dark:text-slate-100">
                Cancelled Invoices, Rejected Payments &amp; Customer Refunds (Tracked Separately)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Excluded from Completed Sales totals; Customer Returns deduct from Net Sales Revenue and Net Units Sold.
              </p>
            </div>
            <div className="flex flex-wrap gap-4 text-xs font-mono tabular-nums">
              <span className="text-slate-700 dark:text-slate-300">
                Cancelled: <strong>{cr.cancelledInvoicesCount}</strong> ({formatInr(cr.cancelledInvoicesAmountInr)})
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                Rejected Payment: <strong>{cr.rejectedPaymentsCount}</strong> ({formatInr(cr.rejectedPaymentsAmountInr)})
              </span>
              <span className="text-rose-700 dark:text-rose-400">
                Returns/Refunds: <strong>{cr.returnsCount}</strong> ({cr.returnedUnits} u · {formatInr(cr.refundsAmountInr)})
              </span>
            </div>
          </div>

          {cr.items.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-3">
              No cancelled orders, rejected payments, or customer refunds recorded in this IST date range.
            </p>
          ) : (
            <div className="overflow-x-auto pt-3">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-2 pr-4">Category</th>
                    <th className="py-2 pr-4">Reference #</th>
                    <th className="py-2 pr-4">Date (IST)</th>
                    <th className="py-2 pr-4">Details</th>
                    <th className="py-2 pr-4 text-right">Units</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {cr.items.slice(0, 12).map((item) => (
                    <tr key={`${item.kind}-${item.id}`}>
                      <td className="py-2 pr-4 font-semibold text-rose-700 dark:text-rose-400">
                        {item.kindLabel}
                      </td>
                      <td className="py-2 pr-4 font-mono text-[#0F2547] dark:text-slate-200">
                        {item.referenceNumber}
                      </td>
                      <td className="py-2 pr-4 font-mono text-slate-500 dark:text-slate-400">{item.dateIst}</td>
                      <td className="py-2 pr-4 text-slate-700 dark:text-slate-300 truncate max-w-[260px]">
                        {item.customerOrReason}
                      </td>
                      <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {item.units}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold text-rose-700 dark:text-rose-400">
                        {formatInr(item.amountInr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* 3. Section 2: Business Performance & Revenue vs Profit Clarity */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Business Performance &amp; Inventory Valuation
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Revenue is strictly distinguished from Profit — Gross Profit is only computed when purchase cost exists on sold records.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Cost Coverage:{' '}
            <strong className="text-[#0F2547] dark:text-slate-200">
              {perf.purchaseCostCoverage === 'complete'
                ? 'Complete (100%)'
                : perf.purchaseCostCoverage === 'partial'
                ? `Partial (${perf.costCoveredUnits}/${perf.totalSoldUnitsEvaluated} units)`
                : 'Not Recorded'}
            </strong>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Sales Revenue (Net)</div>
            <div className="font-mono text-xl font-bold text-[#0F2547] dark:text-slate-100 tabular-nums mt-1">
              {formatInr(perf.totalSalesRevenueInr)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
              Gross Completed: {formatInr(perf.grossCompletedSalesInr)}
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Purchase Cost</div>
            {perf.purchaseCostAvailable && perf.totalPurchaseCostInr !== null ? (
              <>
                <div className="font-mono text-xl font-bold text-[#0F2547] dark:text-slate-100 tabular-nums mt-1">
                  {formatInr(perf.totalPurchaseCostInr)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  Verified across {perf.costCoveredUnits} of {perf.totalSoldUnitsEvaluated} sold units
                </div>
              </>
            ) : (
              <>
                <div className="text-base font-bold text-amber-700 dark:text-amber-400 mt-1">
                  Not Recorded
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Catalogue items currently store selling price &amp; MRP only.
                </div>
              </>
            )}
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Estimated Gross Profit</div>
            {perf.purchaseCostAvailable && perf.estimatedGrossProfitInr !== null ? (
              <>
                <div className="font-mono text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
                  {formatInr(perf.estimatedGrossProfitInr)}
                </div>
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1 font-mono tabular-nums">
                  Margin: {(perf.grossMarginPercent ?? 0).toFixed(1)}% on cost-covered sales
                </div>
              </>
            ) : (
              <>
                <div className="text-base font-bold text-slate-600 dark:text-slate-300 mt-1">
                  Requires Purchase Cost
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Gross profit omitted to prevent misreporting revenue as profit.
                </div>
              </>
            )}
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Inventory Value (Retail)</div>
            <div className="font-mono text-xl font-bold text-[#0891B2] dark:text-cyan-400 tabular-nums mt-1">
              {formatInr(perf.inventoryValuation.totalRetailValueInr)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              {perf.inventoryValuation.totalPhysicalUnits.toLocaleString('en-IN')} units · {perf.inventoryValuation.lowStockCount} Low · {perf.inventoryValuation.outOfStockCount} Out
            </div>
          </div>
        </div>

        {/* Performance Watchlists: Best-Selling / Slow-Moving / Low Stock */}
        <div className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <button
              type="button"
              onClick={() => setPerfSubTab('best')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                perfSubTab === 'best'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Best-Selling ({report.top10Products.length})
            </button>
            <button
              type="button"
              onClick={() => setPerfSubTab('slow')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                perfSubTab === 'slow'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <TrendingDown className="w-3.5 h-3.5" />
              Slow-Moving In-Stock ({report.slowMovingProducts.length})
            </button>
            <button
              type="button"
              onClick={() => setPerfSubTab('low_stock')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                perfSubTab === 'low_stock'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Low &amp; Out-of-Stock ({report.lowStockProducts.length})
            </button>
          </div>

          {perfSubTab === 'best' && (
            report.top10Products.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                No product sales in this date range to rank best sellers.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-4">Product</th>
                      <th className="py-2 pr-4">SKU</th>
                      <th className="py-2 pr-4">Category</th>
                      <th className="py-2 pr-4 text-right">Units Sold</th>
                      <th className="py-2 pr-4 text-right">Revenue</th>
                      <th className="py-2 text-right">Remaining Stock</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.top10Products.map((item, idx) => (
                      <tr key={item.productId}>
                        <td className="py-2 pr-3 font-mono text-slate-500">{idx + 1}</td>
                        <td className="py-2 pr-4 font-semibold text-[#0F2547] dark:text-slate-100">
                          {item.productName}
                        </td>
                        <td className="py-2 pr-4 font-mono text-slate-600 dark:text-slate-400">
                          {item.sku}
                        </td>
                        <td className="py-2 pr-4 text-slate-600 dark:text-slate-400">
                          {item.categoryName}
                        </td>
                        <td className="py-2 pr-4 text-right font-mono tabular-nums font-bold text-[#0891B2] dark:text-cyan-400">
                          {item.netUnitsSold}
                        </td>
                        <td className="py-2 pr-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formatInr(item.totalRevenueInr)}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {item.currentStock}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {perfSubTab === 'slow' && (
            report.slowMovingProducts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                All in-stock products recorded active sales above 1 unit in this range.
              </p>
            ) : (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 pr-4">Product</th>
                      <th className="py-2 pr-4">SKU</th>
                      <th className="py-2 pr-4">Category</th>
                      <th className="py-2 pr-4 text-right">Units Sold</th>
                      <th className="py-2 pr-4 text-right">Stock On Hand</th>
                      <th className="py-2 text-right">Tied Stock Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.slowMovingProducts.map((item) => (
                      <tr key={item.productId}>
                        <td className="py-2 pr-4 font-semibold text-[#0F2547] dark:text-slate-100">
                          {item.productName}
                        </td>
                        <td className="py-2 pr-4 font-mono text-slate-600 dark:text-slate-400">
                          {item.sku}
                        </td>
                        <td className="py-2 pr-4 text-slate-600 dark:text-slate-400">
                          {item.categoryName}
                        </td>
                        <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-500">
                          {item.unitsSoldInPeriod}
                        </td>
                        <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {item.currentStock}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                          {formatInr(item.stockValueInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {perfSubTab === 'low_stock' && (
            report.lowStockProducts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                All catalogue items meet minimum stock thresholds.
              </p>
            ) : (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 pr-4">Product</th>
                      <th className="py-2 pr-4">SKU</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4 text-right">Available</th>
                      <th className="py-2 pr-4 text-right">Min Threshold</th>
                      <th className="py-2 text-right">Period Demand</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.lowStockProducts.map((item) => (
                      <tr key={item.productId}>
                        <td className="py-2 pr-4 font-semibold text-[#0F2547] dark:text-slate-100">
                          {item.productName}
                        </td>
                        <td className="py-2 pr-4 font-mono text-slate-600 dark:text-slate-400">
                          {item.sku}
                        </td>
                        <td
                          className={`py-2 pr-4 font-semibold ${
                            item.status === 'out_of_stock'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {item.status === 'out_of_stock' ? 'Out of Stock' : 'Low Stock'}
                        </td>
                        <td className="py-2 pr-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                          {item.availableQuantity}
                        </td>
                        <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-500">
                          {item.minThreshold}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-[#0891B2] dark:text-cyan-400">
                          {item.unitsSoldInPeriod} sold
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      </div>

      {/* 4. Section 3: Visual Dashboard Charts (4-panel grid) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Chart 1: Daily / Hourly Sales Trend */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                {report.range.isSingleDay ? 'Hourly Sales Trend (IST)' : 'Daily Sales Trend (IST)'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Completed invoice revenue by {report.range.isSingleDay ? 'hour of day' : 'calendar date'}
              </p>
            </div>
            {activeHoveredPoint ? (
              <div className="text-right text-xs font-mono tabular-nums">
                <div className="font-bold text-[#0F2547] dark:text-slate-100">
                  {activeHoveredPoint.label} · {formatInr(activeHoveredPoint.grossRevenueInr)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeHoveredPoint.invoicesCount} inv · {activeHoveredPoint.unitsSold} units
                  {activeHoveredPoint.refundsInr > 0
                    ? ` · Returns ${formatInr(activeHoveredPoint.refundsInr)}`
                    : ''}
                </div>
              </div>
            ) : (
              <div className="text-right text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Peak bucket: {formatInr(Math.max(0, ...report.trendSeries.map((t) => t.grossRevenueInr)))}
              </div>
            )}
          </div>

          {ds.totalInvoices === 0 && cr.returnsCount === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No sales activity recorded in {report.range.label}.
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <div className="min-w-[480px] h-56 flex items-end gap-1 pt-6 pb-2 border-b border-slate-200 dark:border-slate-800">
                {report.trendSeries.map((pt, idx) => {
                  const pct = Math.max(
                    pt.grossRevenueInr > 0 ? 4 : 0,
                    Math.round((pt.grossRevenueInr / trendMaxRevenue) * 100)
                  );
                  const showLabel =
                    report.trendSeries.length <= 12 ||
                    idx === 0 ||
                    idx === report.trendSeries.length - 1 ||
                    idx % Math.ceil(report.trendSeries.length / 8) === 0;
                  return (
                    <div
                      key={pt.key}
                      onMouseEnter={() => setHoveredTrendIdx(idx)}
                      onMouseLeave={() => setHoveredTrendIdx(null)}
                      className="flex-1 h-full flex flex-col justify-end items-center group cursor-pointer"
                    >
                      <div className="w-full flex-1 flex items-end justify-center px-[1px]">
                        <div
                          className={`w-full max-w-[26px] rounded-t transition-all ${
                            hoveredTrendIdx === idx
                              ? 'bg-[#0F2547] dark:bg-cyan-400'
                              : pt.grossRevenueInr > 0
                              ? 'bg-[#0891B2] dark:bg-cyan-600'
                              : 'bg-slate-100 dark:bg-slate-800'
                          }`}
                          style={{ height: `${Math.max(2, pct)}%` }}
                          title={`${pt.label}: ${formatInr(pt.grossRevenueInr)} (${pt.invoicesCount} invoices, ${pt.unitsSold} units)`}
                        />
                      </div>
                      <span className="mt-1.5 text-[10px] font-mono text-slate-400 h-3.5 leading-none whitespace-nowrap">
                        {showLabel ? pt.label : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Chart 2: Payment Method Breakdown Donut */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Payment Method Breakdown
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Completed invoices across Online &amp; Counter channels
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 140 140" className="w-36 h-36 -rotate-90">
                <circle
                  cx="70"
                  cy="70"
                  r="54"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="18"
                  className="text-slate-100 dark:text-slate-800"
                />
                {donutSegments.map((seg) => (
                  <circle
                    key={seg.key}
                    cx="70"
                    cy="70"
                    r="54"
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="18"
                    strokeDasharray={seg.dasharray}
                    strokeDashoffset={seg.dashoffset}
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">Completed</span>
                <span className="font-mono text-xs font-bold text-[#0F2547] dark:text-slate-100 tabular-nums">
                  {formatInr(ds.completedSalesRevenueInr)}
                </span>
              </div>
            </div>

            <div className="flex-1 w-full space-y-2.5 text-xs">
              {ds.paymentBreakdown.map((item, idx) => (
                <div key={item.key} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                    />
                    <span className="text-slate-700 dark:text-slate-200 truncate">
                      {item.label} ({item.invoicesCount})
                    </span>
                  </div>
                  <div className="font-mono tabular-nums text-right shrink-0">
                    <span className="font-semibold text-[#0F2547] dark:text-slate-100">
                      {formatInr(item.amountInr)}
                    </span>
                    <span className="text-slate-400 ml-1.5">{item.sharePercent.toFixed(0)}%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Chart 3: Top 10 Best-Selling Products */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Top 10 Best-Selling Products
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ranked by net units sold &amp; revenue generated in range
            </p>
          </div>

          {report.top10Products.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No product sales recorded in this range.
            </div>
          ) : (
            <div className="space-y-3">
              {report.top10Products.map((p, idx) => {
                const widthPct = Math.max(4, Math.round((p.totalRevenueInr / top10MaxRevenue) * 100));
                return (
                  <div key={p.productId} className="space-y-1">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="font-medium text-[#0F2547] dark:text-slate-100 truncate">
                        {idx + 1}. {p.productName}{' '}
                        <span className="font-mono text-[11px] text-slate-400">({p.sku})</span>
                      </span>
                      <span className="font-mono tabular-nums shrink-0 text-slate-700 dark:text-slate-200">
                        <strong>{p.netUnitsSold} u</strong> · {formatInr(p.totalRevenueInr)}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0891B2] dark:bg-cyan-500 rounded-full"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Chart 4: Category-Wise Sales */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Product Category-Wise Sales
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Revenue share, units sold, and active SKUs per category
            </p>
          </div>

          {report.categorySales.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No category sales recorded in this range.
            </div>
          ) : (
            <div className="space-y-3.5">
              {report.categorySales.map((cat) => (
                <div key={cat.categoryId} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#0F2547] dark:text-slate-100 truncate">
                      {cat.categoryName}{' '}
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        ({cat.uniqueProducts} SKUs · {cat.unitsSold} units)
                      </span>
                    </span>
                    <span className="font-mono tabular-nums shrink-0 font-semibold text-slate-800 dark:text-slate-100">
                      {formatInr(cat.revenueInr)}{' '}
                      <span className="text-slate-400 font-normal">({cat.sharePercent.toFixed(1)}%)</span>
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0F2547] dark:bg-emerald-500 rounded-full"
                      style={{ width: `${Math.max(3, cat.sharePercent)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 5. Section 4: Product-wise Sales Report Table & Invoice Ledger */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBottomSection('products')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                bottomSection === 'products'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Product-wise Sales ({filteredProductRows.length})
            </button>
            <button
              type="button"
              onClick={() => setBottomSection('invoices')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                bottomSection === 'invoices'
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              Completed Invoices in Range ({report.invoiceLedger.length})
            </button>
          </div>

          {bottomSection === 'products' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={prodSearch}
                  onChange={(e) => setProdSearch(e.target.value)}
                  placeholder="Search product, SKU, barcode..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <select
                value={prodCatFilter}
                onChange={(e) => setProdCatFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeUnsold}
                  onChange={(e) => setIncludeUnsold(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                Include 0-qty items
              </label>
            </div>
          )}
        </div>

        {bottomSection === 'products' ? (
          filteredProductRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No product sales matched your current filter for {report.range.label}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1 font-semibold hover:text-[#0F2547] dark:hover:text-white cursor-pointer"
                      >
                        Product Name <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-3">SKU / Barcode</th>
                    <th className="py-3 px-3">Category</th>
                    <th className="py-3 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('units')}
                        className="inline-flex items-center gap-1 font-semibold hover:text-[#0F2547] dark:hover:text-white cursor-pointer"
                      >
                        Qty Sold <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('price')}
                        className="inline-flex items-center gap-1 font-semibold hover:text-[#0F2547] dark:hover:text-white cursor-pointer"
                      >
                        Selling Price <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('revenue')}
                        className="inline-flex items-center gap-1 font-semibold hover:text-[#0F2547] dark:hover:text-white cursor-pointer"
                      >
                        Total Revenue <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('stock')}
                        className="inline-flex items-center gap-1 font-semibold hover:text-[#0F2547] dark:hover:text-white cursor-pointer"
                      >
                        Remaining Stock <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProductRows.map((row) => (
                    <tr key={row.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#0F2547] dark:text-slate-100">
                          {row.productName}
                        </div>
                        {row.brand && row.brand !== '-' && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {row.brand}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700 dark:text-slate-300">
                        <div>{row.sku}</div>
                        {row.barcode && (
                          <div className="text-[10px] text-[#0891B2] dark:text-cyan-400">
                            {row.barcode}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-400">
                        {row.categoryName}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <span className="font-bold text-[#0891B2] dark:text-cyan-400">
                          {row.netUnitsSold}
                        </span>
                        {row.returnedUnits > 0 && (
                          <div className="text-[10px] text-rose-600 dark:text-rose-400">
                            {row.grossUnitsSold} - {row.returnedUnits} ret
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {formatInr(row.sellingPriceInr)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-[#0F2547] dark:text-slate-100">
                        {formatInr(row.totalRevenueInr)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <span
                          className={
                            row.currentStock <= 0
                              ? 'font-bold text-rose-700 dark:text-rose-400'
                              : row.currentStock <= row.minThreshold
                              ? 'font-bold text-amber-700 dark:text-amber-400'
                              : 'font-semibold text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {row.currentStock}
                        </span>
                        <span className="text-[11px] text-slate-400 ml-1">
                          · {row.stockStatus === 'out_of_stock' ? 'Out' : row.stockStatus === 'low_stock' ? 'Low' : 'In Stock'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : report.invoiceLedger.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No completed invoices recorded in {report.range.label}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-3 px-4">Invoice #</th>
                  <th className="py-3 px-3">Channel</th>
                  <th className="py-3 px-3">Date &amp; Time (IST)</th>
                  <th className="py-3 px-3">Customer</th>
                  <th className="py-3 px-3">Payment</th>
                  <th className="py-3 px-3 text-right">Line Items</th>
                  <th className="py-3 px-3 text-right">Total Units</th>
                  <th className="py-3 px-3 text-right">Grand Total</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.invoiceLedger.map((inv) => (
                  <tr key={`${inv.channel}-${inv.id}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono font-bold text-[#0F2547] dark:text-slate-100">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-700 dark:text-slate-200">
                      {inv.channel}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-500 dark:text-slate-400">
                      {inv.dateIst} · {inv.timeIst}
                    </td>
                    <td className="py-3 px-3 text-slate-700 dark:text-slate-200">
                      {inv.customerName}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {inv.paymentLabel}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {inv.distinctItems}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#0891B2] dark:text-cyan-400">
                      {inv.totalUnits}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-[#0F2547] dark:text-slate-100">
                      {formatInr(inv.totalInr)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          if (inv.channel === 'Online') {
                            const order = orders.find((o) => o.id === inv.id);
                            if (order) onViewOrder(order);
                          } else {
                            const sale = offlineSales.find((s) => s.id === inv.id);
                            if (sale) onViewOfflineInvoice(sale);
                          }
                        }}
                        className="text-xs font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
                      >
                        Open Invoice
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
