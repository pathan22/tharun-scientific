import {
  AlertTriangle,
  BarChart3,
  Barcode,
  Bot,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Globe,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Package,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShoppingBag,
  Sparkles,
  Trash2,
  Truck,
  Upload,
  Users,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AdminAiStockManager } from '../components/admin/AdminAiStockManager';
import { AdminBarcodeManager } from '../components/admin/AdminBarcodeManager';
import { AdminInventoryPanel } from '../components/admin/AdminInventoryPanel';
import { BackupsTab } from '../components/admin/BackupsTab';
import { BarcodeScanActionModal } from '../components/admin/BarcodeScanActionModal';
import { BulkProductImportPanel } from '../components/admin/BulkProductImportPanel';
import { Code128Barcode } from '../components/admin/Code128Barcode';
import { InvoiceEditorModal } from '../components/admin/InvoiceEditorModal';
import { OrdersTasksPanel } from '../components/admin/OrdersTasksPanel';
import { PurchaseOrdersPanel } from '../components/admin/PurchaseOrdersPanel';
import { QuickOfflineSaleModal } from '../components/admin/QuickOfflineSaleModal';
import { ReportsAnalyticsPanel } from '../components/admin/ReportsAnalyticsPanel';
import { formatInr } from '../components/ProductCard';
import { ProductImage } from '../components/ProductImage';
import { TaxInvoiceDocument } from '../components/TaxInvoiceDocument';
import { ThemeToggle } from '../components/ThemeToggle';
import { useStore } from '../context/StoreContext';
import { buildOfflineSaleOrderSnapshot } from '../utils/invoice';
import { formatPaymentMethodLabel, formatPaymentStatusLabel } from '../utils/payments';
import {
  isStandardGstRate,
  normalizeDeliveryCharge,
  normalizeGstRate,
  STANDARD_GST_RATES,
} from '../utils/pricing';
import type {
  AiInvoiceReference,
  AiSettings,
  AuditLogEntry,
  Banner,
  CatalogueDocumentRecord,
  Category,
  CustomerEnquiry,
  FaqItem,
  FileUploadVerification,
  ImportPreviewRow,
  InventoryItem,
  InventorySummary,
  OfflineSaleRecord,
  Order,
  OrderDeliveryTask,
  OrderStatus,
  PaymentStatus,
  Product,
  PurchaseOrder,
  R2CleanupTask,
  SafetyClassification,
  StockMovement,
  StoreSettings,
  ThemeMode,
  UnansweredQuestion,
  UploadedMediaAsset,
  UserProfile,
  WebsiteContent,
} from '../types/store';

type AdminTab =
  | 'overview'
  | 'reports'
  | 'products'
  | 'bulk-import'
  | 'inventory'
  | 'barcodes'
  | 'ai-stock'
  | 'import'
  | 'orders'
  | 'orders-tasks'
  | 'purchase-orders'
  | 'website'
  | 'customers'
  | 'ai'
  | 'backups'
  | 'security';

interface DashboardMetrics {
  totalProducts: number;
  totalCustomers: number;
  totalOrders: number;
  pendingOrders: number;
  completedOrders: number;
  totalSales: number;
  lowStockCount: number;
}

interface DashboardPayload {
  metrics: DashboardMetrics;
  lowStockProducts: Product[];
  recentOrders: Order[];
  products: Product[];
  categories: Category[];
  banners: Banner[];
  settings: StoreSettings;
  websiteContent: WebsiteContent;
  aiSettings: AiSettings;
  unansweredQuestions: UnansweredQuestion[];
  enquiries: CustomerEnquiry[];
  orders: Order[];
  customers: UserProfile[];
  catalogueDocuments: CatalogueDocumentRecord[];
  uploadedAssets: UploadedMediaAsset[];
  auditLogs: AuditLogEntry[];
  inventory: InventoryItem[];
  inventorySummary: InventorySummary;
  stockMovements: StockMovement[];
  inventoryImportBatches: Array<{
    id: string;
    fileHash: string;
    filename: string;
    rowCount: number;
    updatedCount: number;
    importedBy: string;
    createdAt: string;
  }>;
  offlineSales?: OfflineSaleRecord[];
  r2CleanupTasks?: R2CleanupTask[];
  orderTasks?: OrderDeliveryTask[];
  purchaseOrders?: PurchaseOrder[];
}

const ORDER_STATUSES: OrderStatus[] = [
  'Pending',
  'Confirmed',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export function AdminDashboard() {
  const {
    adminAuth,
    refreshAdminAuth,
    setAdminSession,
    adminFetch,
    adminUploadFormData,
    adminLogout,
    refreshCatalogue,
    navigate,
    showToast,
    websiteContent,
    settings,
  } = useStore();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<DashboardPayload | null>(null);
  const dashboardReqIdRef = useRef(0);
  const hasLoadedDashboardRef = useRef(false);

  // Product management state
  const [productQuery, setProductQuery] = useState('');
  const [productCatFilter, setProductCatFilter] = useState('all');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [customGstMode, setCustomGstMode] = useState(false);
  const [specDraftKey, setSpecDraftKey] = useState('');
  const [specDraftVal, setSpecDraftVal] = useState('');
  const [imageUrlDraft, setImageUrlDraft] = useState('');
  const [uploadingImages, setUploadingImages] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [productDeleteTarget, setProductDeleteTarget] = useState<Product | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);
  const [retryingCleanupTaskId, setRetryingCleanupTaskId] = useState<string | null>(null);

  useEffect(() => {
    if (!editingProduct) {
      setCustomGstMode(false);
      return;
    }
    const rate = normalizeGstRate(editingProduct.gstRate, 18);
    setCustomGstMode(!isStandardGstRate(rate));
  }, [editingProduct?.id]);

  // Catalogue import & multi-file upload state
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [uploadVerifications, setUploadVerifications] = useState<FileUploadVerification[]>([]);
  const [parsingImport, setParsingImport] = useState(false);
  const [extractingDocId, setExtractingDocId] = useState<string | null>(null);
  const [committingImport, setCommittingImport] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [activeDocId, setActiveDocId] = useState<string | undefined>(undefined);
  const [activeDocName, setActiveDocName] = useState<string | undefined>(undefined);
  const [activeDocUrl, setActiveDocUrl] = useState<string | undefined>(undefined);
  const [importRows, setImportRows] = useState<ImportPreviewRow[]>([]);
  const [matchingImages, setMatchingImages] = useState(false);
  const [lastImportSummary, setLastImportSummary] = useState<{
    importedCount: number;
    unconfirmedStockPublished: number;
    duplicateCount: number;
    failedCount: number;
    pendingReviewCount: number;
  } | null>(null);

  // Official Logo upload state
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoProgress, setLogoProgress] = useState(0);
  const [logoVerificationNote, setLogoVerificationNote] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoDragActive, setLogoDragActive] = useState(false);

  // Official UPI QR upload state
  const [upiQrUploading, setUpiQrUploading] = useState(false);
  const [upiQrProgress, setUpiQrProgress] = useState(0);
  const [upiQrError, setUpiQrError] = useState<string | null>(null);

  // Order management state
  const [orderQuery, setOrderQuery] = useState('');
  const [orderArchiveFilter, setOrderArchiveFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [orderPaymentFilter, setOrderPaymentFilter] = useState<string>('all');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [orderStatusDraft, setOrderStatusDraft] = useState<OrderStatus>('Pending');
  const [orderPayDraft, setOrderPayDraft] = useState<PaymentStatus>('payment_verification_pending');
  const [trackingNumberDraft, setTrackingNumberDraft] = useState('');
  const [carrierDraft, setCarrierDraft] = useState('');
  const [trackingUrlDraft, setTrackingUrlDraft] = useState('');
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderDeleteTarget, setOrderDeleteTarget] = useState<Order | null>(null);
  const [orderDeleteReason, setOrderDeleteReason] = useState('');
  const [deletingOrder, setDeletingOrder] = useState(false);
  const [restoringOrderId, setRestoringOrderId] = useState<string | null>(null);
  const [printingOrder, setPrintingOrder] = useState<Order | null>(null);
  const [editingInvoiceOrder, setEditingInvoiceOrder] = useState<Order | null>(null);
  const [downloadingInvoicePdfId, setDownloadingInvoicePdfId] = useState<string | null>(null);
  const [invoiceAssetUploading, setInvoiceAssetUploading] = useState<
    'invoice-qr' | 'invoice-stamp' | 'invoice-signature' | null
  >(null);
  const [orderProofBlobUrl, setOrderProofBlobUrl] = useState<string | null>(null);
  const [orderProofLoading, setOrderProofLoading] = useState(false);
  const [orderProofError, setOrderProofError] = useState<string | null>(null);
  const [paymentVerifyNoteDraft, setPaymentVerifyNoteDraft] = useState('');
  const [verifyingOrderPayment, setVerifyingOrderPayment] = useState(false);

  // Website management state
  const [settingsForm, setSettingsForm] = useState<StoreSettings | null>(null);
  const [websiteForm, setWebsiteForm] = useState<WebsiteContent | null>(null);
  const [bannerDraft, setBannerDraft] = useState<Banner | null>(null);
  const [categoryDraft, setCategoryDraft] = useState<Category | null>(null);
  const [savingWebsite, setSavingWebsite] = useState(false);

  // Customers & Enquiries state
  const [customerQuery, setCustomerQuery] = useState('');
  const [viewingCustomer, setViewingCustomer] = useState<UserProfile | null>(null);
  const [enquiryFilter, setEnquiryFilter] = useState<'all' | 'new' | 'in_progress' | 'resolved'>('all');
  const [enquiryNotesMap, setEnquiryNotesMap] = useState<Record<string, string>>({});

  // AI settings state
  const [aiForm, setAiForm] = useState<AiSettings | null>(null);
  const [savingAi, setSavingAi] = useState(false);

  // Admin Account Settings & Audit state
  const [accountUsername, setAccountUsername] = useState(adminAuth.adminUsername || '');
  const [accountEmail, setAccountEmail] = useState(adminAuth.adminEmail || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingAccount, setSavingAccount] = useState(false);
  const [auditQuery, setAuditQuery] = useState('');

  // Quick Offline Sale modal state
  const [quickSaleOpen, setQuickSaleOpen] = useState(false);
  const [quickSaleMode, setQuickSaleMode] = useState<'sale' | 'return_fix' | 'history'>('sale');
  const [quickSaleProductId, setQuickSaleProductId] = useState<string | undefined>(undefined);

  // Barcode Scanner & Label PDF Preview state
  const [barcodeScanOpen, setBarcodeScanOpen] = useState(false);
  const [barcodeScanInitialCode, setBarcodeScanInitialCode] = useState<string | undefined>(undefined);
  const [barcodeScanAutoCamera, setBarcodeScanAutoCamera] = useState(false);
  const [barcodePdfPreview, setBarcodePdfPreview] = useState<{ url: string; title: string } | null>(null);
  const singleBarcodePdfIframeRef = useRef<HTMLIFrameElement | null>(null);

  const openQuickSale = (
    mode: 'sale' | 'return_fix' | 'history' = 'sale',
    productId?: string
  ) => {
    setQuickSaleMode(mode);
    setQuickSaleProductId(productId);
    setQuickSaleOpen(true);
  };

  const openBarcodeScanner = (initialCode?: string, autoCamera = false) => {
    setBarcodeScanInitialCode(initialCode);
    setBarcodeScanAutoCamera(autoCamera);
    setBarcodeScanOpen(true);
  };

  const handlePrintProductLabel = async (product: Product, copies = 1) => {
    try {
      const res = await adminFetch('/api/admin/barcodes/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ productId: product.id, copies }],
          layout: 'single_sticker',
        }),
      });
      if (!res.ok) {
        const errOut = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errOut.error || 'Unable to generate barcode sticker PDF.');
      }
      const blob = await res.blob();
      if (barcodePdfPreview?.url) URL.revokeObjectURL(barcodePdfPreview.url);
      const url = URL.createObjectURL(blob);
      setBarcodePdfPreview({
        url,
        title: `${product.name} (${product.sku}) — ${copies} sticker(s)`,
      });
      await Promise.all([loadDashboard(), refreshCatalogue()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF print failed.', 'error');
    }
  };

  useEffect(() => {
    setAccountUsername(adminAuth.adminUsername || '');
    setAccountEmail(adminAuth.adminEmail || '');
  }, [adminAuth.adminUsername, adminAuth.adminEmail]);

  const loadDashboard = useCallback(
    async (opts?: { forceHydrateForms?: boolean }) => {
      if (!adminAuth.authenticated) return;
      const reqId = ++dashboardReqIdRef.current;
      if (!hasLoadedDashboardRef.current) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      try {
        const res = await adminFetch('/api/admin/dashboard');
        if (reqId !== dashboardReqIdRef.current) return;
        if (res.status === 401) {
          showToast('Administrator session expired. Please sign in again.', 'error');
          navigate('admin-login');
          return;
        }
        if (!res.ok) {
          throw new Error('Failed to load Admin Portal data.');
        }
        const payload = (await res.json()) as DashboardPayload;
        if (reqId !== dashboardReqIdRef.current) return;
        hasLoadedDashboardRef.current = true;
        setData(payload);

        // Preserve unsaved form edits on background refreshes; hydrate on initial load or explicit save
        const force = Boolean(opts?.forceHydrateForms);
        setSettingsForm((prev) => (force || !prev ? payload.settings : prev));
        setWebsiteForm((prev) => (force || !prev ? payload.websiteContent : prev));
        setAiForm((prev) => (force || !prev ? payload.aiSettings : prev));
        setEnquiryNotesMap((prev) => {
          const next: Record<string, string> = {};
          payload.enquiries.forEach((e) => {
            next[e.id] = !force && Object.prototype.hasOwnProperty.call(prev, e.id) ? prev[e.id] : e.adminNotes || '';
          });
          return next;
        });

        // Keep open order / invoice modals synchronized with fresh server records
        setSelectedOrder((prev) => {
          if (!prev) return null;
          return payload.orders.find((o) => o.id === prev.id) || prev;
        });
        setPrintingOrder((prev) => {
          if (!prev || prev.isOfflineInvoice) return prev;
          return payload.orders.find((o) => o.id === prev.id) || prev;
        });
      } catch (err) {
        if (reqId === dashboardReqIdRef.current) {
          showToast(err instanceof Error ? err.message : 'Unable to load dashboard.', 'error');
        }
      } finally {
        if (reqId === dashboardReqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [adminAuth.authenticated, adminFetch, navigate, showToast],
  );

  useEffect(() => {
    if (adminAuth.authenticated) {
      loadDashboard();
    }
  }, [adminAuth.authenticated, loadDashboard]);

  useEffect(() => {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx === -1) return;
    const params = new URLSearchParams(hash.slice(qIdx + 1));
    if (params.get('tab') === 'backups') {
      setTab('backups');
      if (params.get('drive') === 'connected') {
        showToast('Google Drive backup destination verified and connected.', 'success');
      }
    }
  }, [showToast]);

  const handleOpenCatalogueDocument = async (doc: CatalogueDocumentRecord) => {
    if (!doc.fileUrl.startsWith('/api/admin/')) {
      const a = document.createElement('a');
      a.href = doc.fileUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    try {
      const res = await adminFetch(doc.fileUrl);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Unable to download catalogue document.');
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = doc.filename || 'catalogue-document';
      a.click();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to open document.', 'error');
    }
  };

  const openOrderModal = (order: Order) => {
    setSelectedOrder(order);
    setOrderStatusDraft(order.status);
    setOrderPayDraft(order.paymentStatus);
    setTrackingNumberDraft(order.trackingNumber || '');
    setCarrierDraft(order.carrierName || '');
    setTrackingUrlDraft(order.trackingUrl || '');
    setPaymentVerifyNoteDraft(order.paymentVerificationNote || '');
    setOrderProofError(null);
  };

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!selectedOrder?.id || !selectedOrder.paymentProofUrl) {
      setOrderProofBlobUrl(null);
      setOrderProofLoading(false);
      setOrderProofError(null);
      return;
    }

    setOrderProofLoading(true);
    setOrderProofError(null);

    adminFetch(`/api/admin/orders/${encodeURIComponent(selectedOrder.id)}/payment-proof`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Unable to load payment screenshot (HTTP ${res.status}).`);
        }
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setOrderProofBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (!active) return;
        setOrderProofBlobUrl(null);
        setOrderProofError(err instanceof Error ? err.message : 'Unable to load payment screenshot.');
      })
      .finally(() => {
        if (active) setOrderProofLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [adminFetch, selectedOrder?.id, selectedOrder?.paymentProofUrl]);

  const filteredProducts = useMemo(() => {
    if (!data) return [];
    const q = productQuery.trim().toLowerCase();
    return data.products.filter((p) => {
      if (productCatFilter !== 'all' && p.categoryId !== productCatFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q)
      );
    });
  }, [data, productCatFilter, productQuery]);

  const pendingPaymentVerificationCount = useMemo(() => {
    if (!data) return 0;
    return data.orders.filter(
      (o) => !o.isDeleted && o.paymentStatus === 'payment_verification_pending'
    ).length;
  }, [data]);

  const orderArchiveCounts = useMemo(() => {
    if (!data) return { active: 0, archived: 0, all: 0 };
    const archived = data.orders.filter((o) => Boolean(o.isDeleted)).length;
    return {
      active: data.orders.length - archived,
      archived,
      all: data.orders.length,
    };
  }, [data]);

  const filteredOrders = useMemo(() => {
    if (!data) return [];
    const q = orderQuery.trim().toLowerCase();
    return data.orders.filter((o) => {
      if (orderArchiveFilter === 'active' && o.isDeleted) return false;
      if (orderArchiveFilter === 'archived' && !o.isDeleted) return false;
      if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
      if (orderPaymentFilter !== 'all' && o.paymentStatus !== orderPaymentFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        (o.invoiceNumber || '').toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerEmail.toLowerCase().includes(q) ||
        o.customerPhone.toLowerCase().includes(q) ||
        (o.paymentReferenceId || '').toLowerCase().includes(q)
      );
    });
  }, [data, orderArchiveFilter, orderPaymentFilter, orderQuery, orderStatusFilter]);

  const filteredCustomers = useMemo(() => {
    if (!data) return [];
    const q = customerQuery.trim().toLowerCase();
    if (!q) return data.customers;
    return data.customers.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.institutionName || '').toLowerCase().includes(q)
    );
  }, [data, customerQuery]);

  const filteredEnquiries = useMemo(() => {
    if (!data) return [];
    if (enquiryFilter === 'all') return data.enquiries;
    return data.enquiries.filter((e) => e.status === enquiryFilter);
  }, [data, enquiryFilter]);

  const filteredAuditLogs = useMemo(() => {
    if (!data) return [];
    const q = auditQuery.trim().toLowerCase();
    if (!q) return data.auditLogs;
    return data.auditLogs.filter(
      (a) =>
        a.action.toLowerCase().includes(q) ||
        a.actorEmail.toLowerCase().includes(q) ||
        a.details.toLowerCase().includes(q) ||
        a.targetId.toLowerCase().includes(q)
    );
  }, [data, auditQuery]);

  const statusBreakdown = useMemo(() => {
    const map: Record<OrderStatus, { count: number; total: number }> = {
      Pending: { count: 0, total: 0 },
      Confirmed: { count: 0, total: 0 },
      Processing: { count: 0, total: 0 },
      Shipped: { count: 0, total: 0 },
      Delivered: { count: 0, total: 0 },
      Cancelled: { count: 0, total: 0 },
    };
    if (!data) return map;
    for (const o of data.orders) {
      if (o.isDeleted) continue;
      if (map[o.status]) {
        map[o.status].count += 1;
        map[o.status].total += o.totalInr;
      }
    }
    return map;
  }, [data]);

  const pendingR2CleanupTasks = useMemo(
    () => (data?.r2CleanupTasks || []).filter((t) => t.status === 'pending_retry'),
    [data]
  );

  const pendingCleanupByProductId = useMemo(() => {
    const map = new Map<string, R2CleanupTask>();
    for (const task of pendingR2CleanupTasks) {
      map.set(task.productId, task);
    }
    return map;
  }, [pendingR2CleanupTasks]);

  // Route Protection Guard
  if (adminAuth.loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center text-sm text-slate-500 dark:text-slate-400">
        Verifying administrator credentials...
      </div>
    );
  }

  if (!adminAuth.authenticated) {
    return (
      <div className="max-w-lg mx-auto px-4 sm:px-6 py-16">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-bold text-[#0F2547] dark:text-slate-100">
            Administrator Sign-In Required
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Access to Tharun Scientific store management routes is restricted to verified administrators.
          </p>
          <button
            type="button"
            onClick={() => navigate('admin-login')}
            className="px-5 py-2.5 text-sm font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
          >
            Go to Admin Login
          </button>
        </div>
      </div>
    );
  }

  const startNewProduct = (prefillName = '') => {
    const firstCat = data?.categories[0];
    setEditingProduct({
      id: `ts-${Date.now()}`,
      name: prefillName,
      slug: '',
      sku: `TS-${String(Date.now()).slice(-6)}`,
      hsnCode: '',
      brand: '',
      manufacturer: '',
      categoryId: firstCat?.id || 'lab-glassware',
      categoryName: firstCat?.name || 'Laboratory Glassware',
      description: '',
      priceInr: 0,
      mrpInr: 0,
      gstRate: 18,
      deliveryChargeInr: 0,
      freeDelivery: false,
      packagingSize: '1 Unit',
      specifications: {},
      stockQuantity: 10,
      availability: 'in_stock',
      safetyClass: 'standard',
      restrictionNotice: '',
      requiresDocumentation: false,
      isSampleData: false,
      isFeatured: false,
      isBestSeller: false,
      isNewArrival: true,
      isOffer: false,
      images: [],
      keywords: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    setSpecDraftKey('');
    setSpecDraftVal('');
    setImageUrlDraft('');
  };

  const handleUploadProductImages = async (files: FileList | null) => {
    if (!files || !editingProduct) return;
    setUploadingImages(true);
    try {
      const uploadedUrls: string[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        if (file.size > 5 * 1024 * 1024) {
          showToast(`${file.name} exceeds 5 MB limit.`, 'error');
          continue;
        }
        const dataUrl = await fileToDataUrl(file);
        const res = await adminFetch('/api/admin/upload-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl, filename: file.name }),
        });
        const out = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !out.url) {
          throw new Error(out.error || `Failed to upload ${file.name}`);
        }
        uploadedUrls.push(out.url);
      }
      if (uploadedUrls.length > 0) {
        setEditingProduct((prev) =>
          prev ? { ...prev, images: [...(prev.images || []), ...uploadedUrls].slice(0, 8) } : null
        );
        showToast(`Uploaded ${uploadedUrls.length} image(s).`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Image upload failed.', 'error');
    } finally {
      setUploadingImages(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    setSavingProduct(true);
    try {
      const cat = data?.categories.find((c) => c.id === editingProduct.categoryId);
      const payload: Product = {
        ...editingProduct,
        categoryName: cat?.name || editingProduct.categoryName,
        gstRate: normalizeGstRate(editingProduct.gstRate, 18),
        deliveryChargeInr: normalizeDeliveryCharge(editingProduct.deliveryChargeInr, 0),
        freeDelivery: Boolean(editingProduct.freeDelivery),
      };
      const res = await adminFetch('/api/admin/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const out = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(out.error || 'Failed to save product.');
      setEditingProduct(null);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast('Product saved to live catalogue.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save product.', 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleConfirmDeleteProduct = async (p: Product) => {
    setDeletingProductId(p.id);
    try {
      const res = await adminFetch(`/api/admin/products/${encodeURIComponent(p.id)}`, {
        method: 'DELETE',
      });
      const out = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        error?: string;
        deletedObjects?: Array<{ bucketType: string; storageKey: string }>;
        skippedSharedObjects?: Array<{ bucketType: string; storageKey: string }>;
        failedObjects?: Array<{ bucketType: string; storageKey: string }>;
      };

      await Promise.all([loadDashboard(), refreshCatalogue()]);

      if (!res.ok || out.status === 'pending_r2_cleanup') {
        setProductDeleteTarget(null);
        showToast(
          out.error ||
            `R2 cleanup failed for "${p.name}". Product was preserved and queued for retry.`,
          'error'
        );
        return;
      }

      setProductDeleteTarget(null);
      const removedCount = out.deletedObjects?.length || 0;
      const sharedCount = out.skippedSharedObjects?.length || 0;
      const details = [
        removedCount > 0 ? `removed ${removedCount} R2 file${removedCount === 1 ? '' : 's'}` : null,
        sharedCount > 0 ? `preserved ${sharedCount} shared file${sharedCount === 1 ? '' : 's'}` : null,
      ]
        .filter(Boolean)
        .join(', ');
      showToast(
        details ? `Deleted ${p.name} (${details}).` : `Deleted ${p.name}.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setDeletingProductId(null);
    }
  };

  const handleRetryR2CleanupTask = async (task: R2CleanupTask) => {
    setRetryingCleanupTaskId(task.id);
    try {
      const res = await adminFetch(
        `/api/admin/r2-cleanup-tasks/${encodeURIComponent(task.id)}/retry`,
        { method: 'POST' }
      );
      const out = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        error?: string;
        deletedObjects?: Array<{ bucketType: string; storageKey: string }>;
      };
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      if (!res.ok || out.status === 'pending_r2_cleanup') {
        showToast(
          out.error || `Retry failed for ${task.productName}. Please check R2 connectivity.`,
          'error'
        );
        return;
      }
      const removedCount = out.deletedObjects?.length || 0;
      showToast(
        `R2 cleanup succeeded for ${task.productName} (${removedCount} file${removedCount === 1 ? '' : 's'} removed) and product deleted.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'R2 cleanup retry failed.', 'error');
    } finally {
      setRetryingCleanupTaskId(null);
    }
  };

  const handleExportProductsXlsx = () => {
    if (!data) return;
    const rows = data.products.map((p) => ({
      SKU: p.sku,
      Name: p.name,
      Brand: p.brand,
      Category: p.categoryName,
      Packaging: p.packagingSize || '',
      PriceINR: p.priceInr,
      MRPINR: p.mrpInr || p.priceInr,
      GSTRate: normalizeGstRate(p.gstRate, 18),
      DeliveryChargeINR: normalizeDeliveryCharge(p.deliveryChargeInr, 0),
      FreeDelivery: p.freeDelivery ? 'Yes' : 'No',
      Stock: p.stockQuantity,
      Availability: p.availability,
      SafetyClass: p.safetyClass,
      Description: p.description,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Catalogue');
    XLSX.writeFile(wb, 'tharun-scientific-catalogue.xlsx');
    showToast('Exported Excel catalogue.', 'success');
  };

  const handleExtractStoredDocument = async (docId: string, docName?: string) => {
    setParsingImport(true);
    setExtractingDocId(docId);
    try {
      const res = await adminFetch('/api/admin/import/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: docId }),
      });
      const out = (await res.json()) as {
        documentId?: string;
        filename?: string;
        fileUrl?: string;
        batchesProcessed?: number;
        rows?: ImportPreviewRow[];
        error?: string;
      };
      if (!res.ok || !out.rows) {
        throw new Error(out.error || 'Could not extract rows from uploaded catalogue.');
      }
      setActiveDocId(out.documentId || docId);
      setActiveDocName(out.filename || docName);
      setActiveDocUrl(out.fileUrl);
      setImportRows(out.rows);
      await loadDashboard();
      showToast(
        `Extracted ${out.rows.length} product row(s)${
          out.batchesProcessed && out.batchesProcessed > 1 ? ` across ${out.batchesProcessed} PDF batches` : ''
        }. Review before importing.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to extract document.', 'error');
    } finally {
      setParsingImport(false);
      setExtractingDocId(null);
    }
  };

  const handleUploadCatalogueFiles = async (fileList: FileList | File[] | null | undefined) => {
    const selectedFiles = fileList ? Array.from(fileList) : [];
    if (selectedFiles.length === 0) return;

    const allowedExts = ['.pdf', '.xlsx', '.xls', '.csv', '.png', '.jpg', '.jpeg', '.webp'];
    const validFiles: File[] = [];
    const clientRejected: FileUploadVerification[] = [];

    for (const file of selectedFiles.slice(0, 20)) {
      const lower = file.name.toLowerCase();
      const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';
      const isImage = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext);
      if (!allowedExts.includes(ext)) {
        clientRejected.push({
          id: `rej-${Date.now()}-${file.name}`,
          originalName: file.name,
          kind: 'pdf',
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          fileUrl: '',
          readable: false,
          verificationSummary: 'Rejected before upload (unsupported file type)',
          error: 'Supported types: PDF, XLSX, XLS, CSV, PNG, JPG, JPEG, WebP.',
        });
        continue;
      }
      if (file.size === 0) {
        clientRejected.push({
          id: `rej-${Date.now()}-${file.name}`,
          originalName: file.name,
          kind: isImage ? 'image' : ext === '.pdf' ? 'pdf' : 'spreadsheet',
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: 0,
          fileUrl: '',
          readable: false,
          verificationSummary: 'Rejected (empty 0-byte file)',
          error: 'File is empty.',
        });
        continue;
      }
      const maxBytes = isImage ? 5 * 1024 * 1024 : 25 * 1024 * 1024;
      if (file.size > maxBytes) {
        clientRejected.push({
          id: `rej-${Date.now()}-${file.name}`,
          originalName: file.name,
          kind: isImage ? 'image' : ext === '.pdf' ? 'pdf' : 'spreadsheet',
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          fileUrl: '',
          readable: false,
          verificationSummary: `Rejected (exceeds ${isImage ? '5 MB' : '25 MB'} limit)`,
          error: `Maximum allowed size is ${isImage ? '5 MB' : '25 MB'}.`,
        });
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) {
      setUploadVerifications(clientRejected);
      showToast(clientRejected[0]?.error || 'No valid files selected.', 'error');
      return;
    }

    setUploadingFiles(true);
    setUploadProgress(5);
    try {
      const formData = new FormData();
      for (const file of validFiles) {
        formData.append('files', file, file.name);
      }
      const resp = await adminUploadFormData<{
        ok?: boolean;
        files?: FileUploadVerification[];
        verifiedCount?: number;
        failedCount?: number;
        error?: string;
      }>('/api/admin/uploads/files', formData, (pct) => setUploadProgress(pct));

      if (!resp.ok && !resp.data.files) {
        throw new Error(resp.data.error || `Upload failed (HTTP ${resp.status}).`);
      }

      const combined = [...(resp.data.files || []), ...clientRejected];
      setUploadVerifications(combined);
      await loadDashboard();

      const verifiedDocs = (resp.data.files || []).filter(
        (f) => f.readable && (f.kind === 'pdf' || f.kind === 'spreadsheet')
      );
      const verifiedImgs = (resp.data.files || []).filter((f) => f.readable && f.kind === 'image');

      if ((resp.data.verifiedCount || 0) > 0) {
        showToast(
          `Uploaded and verified ${resp.data.verifiedCount} file(s) on server${
            verifiedImgs.length > 0 ? ` (${verifiedImgs.length} image(s))` : ''
          }.`,
          'success'
        );
      } else {
        showToast('Uploaded files could not be verified. See report below.', 'error');
      }

      if (verifiedDocs.length === 1 && verifiedDocs[0].kind === 'spreadsheet') {
        await handleExtractStoredDocument(verifiedDocs[0].id, verifiedDocs[0].originalName);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'File upload failed.', 'error');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleAutoMatchImages = async () => {
    setMatchingImages(true);
    try {
      const res = await adminFetch('/api/admin/uploads/assets/match', { method: 'POST' });
      const out = (await res.json()) as { ok?: boolean; matchedCount?: number; error?: string };
      if (!res.ok) throw new Error(out.error || 'Auto-match failed.');
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast(`Matched uploaded images to ${out.matchedCount || 0} product(s).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Image match failed.', 'error');
    } finally {
      setMatchingImages(false);
    }
  };

  const handleCommitImport = async () => {
    const selectedValid = importRows.filter(
      (r) => r.selected && r.name.trim().length >= 3 && r.sku.trim() && r.priceInr && r.priceInr > 0
    );
    if (selectedValid.length === 0) {
      showToast('Select at least one valid row with Name, SKU, and positive INR Price.', 'error');
      return;
    }
    setCommittingImport(true);
    const BATCH_SIZE = 50;
    const totalBatches = Math.max(1, Math.ceil(importRows.length / BATCH_SIZE));
    let totalImported = 0;
    let totalUnconfirmedStock = 0;
    let totalDuplicates = 0;
    let totalFailed = 0;
    let totalPendingReview = 0;

    try {
      for (let b = 0; b < totalBatches; b++) {
        setBatchProgress({ current: b + 1, total: totalBatches });
        const chunk = importRows.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
        const isLast = b === totalBatches - 1;
        const res = await adminFetch('/api/admin/import/commit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            documentId: activeDocId,
            rows: chunk,
            batchIndex: b,
            finalize: isLast,
          }),
        });
        const out = (await res.json()) as {
          importSummary?: {
            importedCount?: number;
            publishedCount?: number;
            unconfirmedStockPublished?: number;
            duplicateCount?: number;
            duplicateSkipped?: number;
            failedCount?: number;
            errorSkipped?: number;
            pendingReviewCount?: number;
          };
          error?: string;
        };
        if (!res.ok) throw new Error(out.error || `Batch ${b + 1} import failed.`);
        const s = out.importSummary || {};
        totalImported += s.importedCount ?? s.publishedCount ?? 0;
        totalUnconfirmedStock += s.unconfirmedStockPublished ?? 0;
        totalDuplicates += s.duplicateCount ?? s.duplicateSkipped ?? 0;
        totalFailed += s.failedCount ?? s.errorSkipped ?? 0;
        totalPendingReview += s.pendingReviewCount ?? 0;
      }

      setLastImportSummary({
        importedCount: totalImported,
        unconfirmedStockPublished: totalUnconfirmedStock,
        duplicateCount: totalDuplicates,
        failedCount: totalFailed,
        pendingReviewCount: totalPendingReview,
      });
      setImportRows([]);
      setActiveDocId(undefined);
      setActiveDocName(undefined);
      setActiveDocUrl(undefined);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast(
        `Batch import complete: ${totalImported} imported, ${totalDuplicates} duplicate, ${totalFailed} failed, ${totalPendingReview} pending review.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Batch import failed.', 'error');
    } finally {
      setCommittingImport(false);
      setBatchProgress(null);
    }
  };

  const handleSaveOrderUpdate = async (
    orderId: string,
    overrideStatus?: OrderStatus
  ) => {
    setSavingOrder(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: overrideStatus || orderStatusDraft,
          paymentStatus: orderPayDraft,
          trackingNumber: trackingNumberDraft,
          carrierName: carrierDraft,
          trackingUrl: trackingUrlDraft,
        }),
      });
      const out = (await res.json()) as { order?: Order; error?: string };
      if (!res.ok) throw new Error(out.error || 'Failed to update order.');
      if (out.order) {
        setSelectedOrder(out.order);
        setOrderStatusDraft(out.order.status);
        setOrderPayDraft(out.order.paymentStatus);
      }
      await loadDashboard();
      showToast('Order updated.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Order update failed.', 'error');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleManualPaymentDecision = async (
    orderId: string,
    decision: 'paid_verified' | 'payment_rejected' | 'payment_verification_pending'
  ) => {
    setVerifyingOrderPayment(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/payment-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentStatus: decision,
          paymentVerificationNote: paymentVerifyNoteDraft.trim(),
        }),
      });
      const out = (await res.json()) as { order?: Order; error?: string };
      if (!res.ok || !out.order) {
        throw new Error(out.error || 'Failed to update payment verification status.');
      }
      setSelectedOrder(out.order);
      setOrderPayDraft(out.order.paymentStatus);
      setPaymentVerifyNoteDraft(out.order.paymentVerificationNote || '');
      await loadDashboard();
      showToast(
        decision === 'paid_verified'
          ? `Order #${out.order.orderNumber} payment marked Confirmed.`
          : decision === 'payment_rejected'
          ? `Order #${out.order.orderNumber} payment marked Rejected.`
          : `Order #${out.order.orderNumber} payment returned to Verification Pending.`,
        decision === 'paid_verified' ? 'success' : 'info'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update payment status.', 'error');
    } finally {
      setVerifyingOrderPayment(false);
    }
  };

  const handleSoftDeleteOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderDeleteTarget) return;
    setDeletingOrder(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(orderDeleteTarget.id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: orderDeleteReason.trim() }),
      });
      const out = (await res.json()) as { order?: Order; error?: string };
      if (!res.ok || !out.order) throw new Error(out.error || 'Failed to archive order.');
      if (selectedOrder?.id === out.order.id) {
        setSelectedOrder(out.order);
      }
      setOrderDeleteTarget(null);
      setOrderDeleteReason('');
      await loadDashboard();
      showToast(
        `Order #${out.order.orderNumber} archived. You can recover it anytime under Archived Orders.`,
        'info'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to archive order.', 'error');
    } finally {
      setDeletingOrder(false);
    }
  };

  const handleRestoreOrder = async (order: Order) => {
    setRestoringOrderId(order.id);
    try {
      const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(order.id)}/restore`, {
        method: 'POST',
      });
      const out = (await res.json()) as { order?: Order; error?: string };
      if (!res.ok || !out.order) throw new Error(out.error || 'Failed to restore order.');
      if (selectedOrder?.id === out.order.id) {
        setSelectedOrder(out.order);
      }
      await loadDashboard();
      showToast(`Order #${out.order.orderNumber} restored to active orders.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to restore order.', 'error');
    } finally {
      setRestoringOrderId(null);
    }
  };

  const handleExportOrdersCsv = async () => {
    try {
      const urlPath =
        orderArchiveFilter === 'archived' || orderArchiveFilter === 'all'
          ? '/api/admin/orders/export?includeArchived=true'
          : '/api/admin/orders/export';
      const res = await adminFetch(urlPath);
      if (!res.ok) throw new Error('Export failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'tharun-scientific-orders.csv';
      a.click();
      URL.revokeObjectURL(url);
      showToast('Orders exported to CSV.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not export orders.', 'error');
    }
  };

  const handleSaveStoreSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingWebsite(true);
    try {
      const res = await adminFetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settingsForm),
      });
      const out = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(out.error || 'Failed to update settings.');
      await Promise.all([loadDashboard({ forceHydrateForms: true }), refreshCatalogue()]);
      showToast('Store contact & tax settings saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingWebsite(false);
    }
  };

  const handleSaveWebsiteContent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!websiteForm) return;
    setSavingWebsite(true);
    try {
      const res = await adminFetch('/api/admin/website', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(websiteForm),
      });
      const out = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(out.error || 'Failed to save website content.');
      await Promise.all([loadDashboard({ forceHydrateForms: true }), refreshCatalogue()]);
      showToast('Website content, logo, FAQs, and policies saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingWebsite(false);
    }
  };

  const handleLogoUpload = async (file: File | undefined) => {
    if (!file) return;
    setLogoError(null);
    const lower = file.name.toLowerCase();
    const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';
    const allowedExts = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.svg', '.jfif'];
    const isAllowedExt = allowedExts.includes(ext);
    const isAllowedMime = file.type.startsWith('image/');
    if (!isAllowedExt && !isAllowedMime) {
      const msg = 'Official logo must be a PNG, JPEG, WebP, GIF, BMP, ICO, or SVG image.';
      setLogoError(msg);
      showToast(msg, 'error');
      return;
    }
    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      const msg = 'Logo image must be between 1 byte and 10 MB.';
      setLogoError(msg);
      showToast(msg, 'error');
      return;
    }
    setLogoUploading(true);
    setLogoProgress(10);
    try {
      const formData = new FormData();
      formData.append('logo', file, file.name);
      const resp = await adminUploadFormData<{
        ok?: boolean;
        logoUrl?: string;
        verificationSummary?: string;
        error?: string;
      }>('/api/admin/upload-logo', formData, (pct) => setLogoProgress(pct));

      if (resp.status === 401) {
        await refreshAdminAuth();
        throw new Error('Administrator session expired. Please sign in again and retry uploading the logo.');
      }

      if (!resp.ok || !resp.data.logoUrl) {
        throw new Error(resp.data.error || `Logo upload failed (HTTP ${resp.status}).`);
      }
      setWebsiteForm((prev) => (prev ? { ...prev, logoUrl: resp.data.logoUrl! } : prev));
      setLogoVerificationNote(resp.data.verificationSummary || 'Verified & saved to live website.');
      setLogoError(null);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast('Official logo uploaded, verified, and applied to the live website.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Logo upload failed.';
      setLogoError(msg);
      showToast(msg, 'error');
    } finally {
      setLogoUploading(false);
    }
  };

  const handleRemoveLogo = async () => {
    try {
      const res = await adminFetch('/api/admin/upload-logo', { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove logo.');
      setWebsiteForm((prev) => (prev ? { ...prev, logoUrl: '' } : prev));
      setLogoVerificationNote(null);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast('Website logo removed.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove logo.', 'error');
    }
  };

  const handleUpiQrUpload = async (file: File | undefined) => {
    if (!file) return;
    setUpiQrError(null);
    const lower = file.name.toLowerCase();
    const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';
    const allowedExts = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
    const isAllowedExt = allowedExts.includes(ext);
    const isAllowedMime = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(
      file.type.toLowerCase()
    );
    if (!isAllowedExt && !isAllowedMime) {
      const msg = 'Official UPI QR code must be a PNG, JPEG, WebP, or GIF image.';
      setUpiQrError(msg);
      showToast(msg, 'error');
      return;
    }
    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      const msg = 'UPI QR image must be between 1 byte and 10 MB.';
      setUpiQrError(msg);
      showToast(msg, 'error');
      return;
    }
    setUpiQrUploading(true);
    setUpiQrProgress(10);
    try {
      const formData = new FormData();
      formData.append('qr', file, file.name);
      const resp = await adminUploadFormData<{
        ok?: boolean;
        upiQrUrl?: string;
        error?: string;
      }>('/api/admin/settings/upi-qr', formData, (pct) => setUpiQrProgress(pct));

      if (resp.status === 401) {
        await refreshAdminAuth();
        throw new Error('Administrator session expired. Please sign in again.');
      }

      if (!resp.ok || !resp.data.upiQrUrl) {
        throw new Error(resp.data.error || `QR upload failed (HTTP ${resp.status}).`);
      }

      setSettingsForm((prev) => (prev ? { ...prev, upiQrUrl: resp.data.upiQrUrl! } : prev));
      setUpiQrError(null);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast('Official shop UPI QR code uploaded and saved.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'UPI QR upload failed.';
      setUpiQrError(msg);
      showToast(msg, 'error');
    } finally {
      setUpiQrUploading(false);
    }
  };

  const handleRemoveUpiQr = async () => {
    try {
      const res = await adminFetch('/api/admin/settings/upi-qr', { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove UPI QR code.');
      setSettingsForm((prev) => (prev ? { ...prev, upiQrUrl: '' } : prev));
      setUpiQrError(null);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast('Official UPI QR code removed.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove UPI QR code.', 'error');
    }
  };

  const handleInvoiceAssetUpload = async (
    slug: 'invoice-qr' | 'invoice-stamp' | 'invoice-signature',
    fieldKey: 'invoiceQrUrl' | 'invoiceStampUrl' | 'invoiceSignatureUrl',
    label: string,
    file: File | undefined
  ) => {
    if (!file) return;
    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      showToast(`${label} image must be under 10 MB.`, 'error');
      return;
    }
    setInvoiceAssetUploading(slug);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      const resp = await adminUploadFormData<{ ok?: boolean; fileUrl?: string; error?: string }>(
        `/api/admin/settings/${slug}`,
        formData
      );
      if (resp.status === 401) {
        await refreshAdminAuth();
        throw new Error('Administrator session expired. Please sign in again.');
      }
      if (!resp.ok || !resp.data.fileUrl) {
        throw new Error(resp.data.error || `${label} upload failed.`);
      }
      setSettingsForm((prev) => (prev ? { ...prev, [fieldKey]: resp.data.fileUrl! } : prev));
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast(`${label} uploaded and saved.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : `${label} upload failed.`, 'error');
    } finally {
      setInvoiceAssetUploading(null);
    }
  };

  const handleRemoveInvoiceAsset = async (
    slug: 'invoice-qr' | 'invoice-stamp' | 'invoice-signature',
    fieldKey: 'invoiceQrUrl' | 'invoiceStampUrl' | 'invoiceSignatureUrl',
    label: string
  ) => {
    try {
      const res = await adminFetch(`/api/admin/settings/${slug}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`Failed to clear ${label}.`);
      setSettingsForm((prev) => (prev ? { ...prev, [fieldKey]: '' } : prev));
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast(`${label} cleared from invoice template.`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Could not clear ${label}.`, 'error');
    }
  };

  const handleDownloadAdminInvoicePdf = async (order: Order) => {
    setDownloadingInvoicePdfId(order.id);
    try {
      const endpoint = order.isOfflineInvoice
        ? `/api/admin/offline-sales/${encodeURIComponent(order.id)}/invoice.pdf`
        : `/api/admin/orders/${encodeURIComponent(order.id)}/invoice.pdf`;
      const res = await adminFetch(endpoint);
      if (!res.ok) {
        let msg = `Failed to generate PDF (HTTP ${res.status}).`;
        try {
          const payload = (await res.json()) as { error?: string };
          if (payload.error) msg = payload.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeInv = (order.invoiceNumber || order.orderNumber).replace(/[^a-zA-Z0-9_-]/g, '-');
      a.href = blobUrl;
      a.download = order.isOfflineInvoice ? `Invoice-${safeInv}.pdf` : `Tax-Invoice-${safeInv}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF download failed.', 'error');
    } finally {
      setDownloadingInvoicePdfId(null);
    }
  };

  const handleOpenOfflineSaleInvoice = (sale: OfflineSaleRecord) => {
    if (!data) return;
    setPrintingOrder(buildOfflineSaleOrderSnapshot(sale, data.settings));
  };

  const handleOpenAiInvoiceRef = async (ref: AiInvoiceReference) => {
    if (!data) return;
    if (ref.kind === 'online_order') {
      const match = data.orders.find((o) => o.id === ref.targetId);
      if (match) {
        setPrintingOrder(match);
        return;
      }
    } else {
      const matchSale = (data.offlineSales || []).find((s) => s.id === ref.targetId);
      if (matchSale) {
        setPrintingOrder(buildOfflineSaleOrderSnapshot(matchSale, data.settings));
        return;
      }
    }
    await loadDashboard();
    showToast('Refreshed records; click Preview / Print again if needed.', 'info');
  };

  const handleSaveBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bannerDraft) return;
    try {
      const res = await adminFetch('/api/admin/banners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bannerDraft),
      });
      if (!res.ok) throw new Error('Failed to save banner.');
      setBannerDraft(null);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast('Homepage banner saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Banner save failed.', 'error');
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!categoryDraft) return;
    try {
      const res = await adminFetch('/api/admin/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(categoryDraft),
      });
      if (!res.ok) throw new Error('Failed to save category.');
      setCategoryDraft(null);
      await Promise.all([loadDashboard(), refreshCatalogue()]);
      showToast('Category saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Category save failed.', 'error');
    }
  };

  const handleSaveAiSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiForm) return;
    setSavingAi(true);
    try {
      const res = await adminFetch('/api/admin/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(aiForm),
      });
      if (!res.ok) throw new Error('Failed to update AI settings.');
      await Promise.all([loadDashboard({ forceHydrateForms: true }), refreshCatalogue()]);
      showToast('Tharun AI Assistant settings saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save AI settings.', 'error');
    } finally {
      setSavingAi(false);
    }
  };

  const handleUpdateAdminAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = accountEmail.trim().toLowerCase();
    const trimmedUsername = accountUsername.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      showToast('Enter a valid administrator email address.', 'error');
      return;
    }
    if (trimmedUsername && !/^[a-zA-Z0-9._-]{3,40}$/.test(trimmedUsername)) {
      showToast(
        'Username must be 3–40 characters using only letters, numbers, dots, underscores, or hyphens.',
        'error'
      );
      return;
    }
    if (!currentPassword) {
      showToast('Current password verification is required.', 'error');
      return;
    }
    if (newPassword) {
      if (newPassword.length < 8) {
        showToast('New password must be at least 8 characters.', 'error');
        return;
      }
      if (newPassword !== confirmNewPassword) {
        showToast('New passwords do not match.', 'error');
        return;
      }
    }
    setSavingAccount(true);
    try {
      const res = await adminFetch('/api/admin/auth/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newUsername: trimmedUsername,
          newEmail: trimmedEmail,
          newPassword: newPassword || undefined,
        }),
      });
      const out = (await res.json()) as {
        error?: string;
        email?: string;
        username?: string;
        sessionToken?: string;
      };
      if (!res.ok) throw new Error(out.error || 'Could not update administrator account.');
      if (out.sessionToken) {
        setAdminSession(out.sessionToken, out.email || trimmedEmail, out.username);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      await Promise.all([refreshAdminAuth(), loadDashboard()]);
      showToast('Administrator account settings updated successfully.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Account update failed.', 'error');
    } finally {
      setSavingAccount(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Admin Top Header */}
      <div className="no-print bg-[#0F2547] dark:bg-slate-900 dark:border dark:border-slate-800 text-white rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {websiteContent.logoUrl && (
            <img
              src={websiteContent.logoUrl}
              alt={settings.businessName}
              referrerPolicy="no-referrer"
              className="h-12 w-auto max-w-[160px] object-contain rounded-xl bg-white p-1.5 shrink-0"
            />
          )}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
              {settings.businessName} · Store Management Portal
            </div>
            <h1 className="font-display text-2xl font-bold mt-1">
              Administrator Control Center
            </h1>
            <p className="text-xs text-slate-300 mt-1">
              Signed in as{' '}
              <span className="font-mono text-white">
                {adminAuth.adminUsername
                  ? `${adminAuth.adminUsername} (${adminAuth.adminEmail})`
                  : adminAuth.adminEmail}
              </span>{' '}
              · Auth mode: {adminAuth.mode === 'env' ? 'Environment Defaults' : 'Custom Admin Account'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => openBarcodeScanner(undefined, true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg shadow-sm cursor-pointer"
          >
            <Barcode className="w-3.5 h-3.5" />
            Scan Barcode
          </button>
          <button
            type="button"
            onClick={() => openQuickSale('sale')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg shadow-sm cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            Quick Sale
          </button>
          <ThemeToggle variant="compact" />
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 rounded-lg cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportOrdersCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Orders CSV
          </button>
          <button
            type="button"
            onClick={adminLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-lg cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="no-print flex flex-wrap gap-1.5 p-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
        {(
          [
            { id: 'overview', label: 'Overview', icon: LayoutDashboard },
            { id: 'reports', label: 'Reports & Analytics', icon: BarChart3 },
            { id: 'products', label: 'Products', icon: Package },
            { id: 'bulk-import', label: 'Bulk Product Import', icon: Upload },
            { id: 'inventory', label: 'Inventory', icon: Layers },
            { id: 'barcodes', label: 'Barcodes', icon: Barcode },
            { id: 'ai-stock', label: 'Tharun AI Assistant', icon: Sparkles },
            { id: 'import', label: 'Catalogue Import', icon: FileSpreadsheet },
            { id: 'orders', label: 'Orders', icon: ShoppingBag },
            { id: 'orders-tasks', label: 'Orders & Tasks', icon: ClipboardList },
            { id: 'purchase-orders', label: 'Purchase Orders (PO)', icon: FileCheck2 },
            { id: 'website', label: 'Website & Settings', icon: Globe },
            { id: 'customers', label: 'Customers & Enquiries', icon: Users },
            { id: 'ai', label: 'Storefront AI Settings', icon: Bot },
            { id: 'backups', label: 'Backups & Storage', icon: HardDrive },
            { id: 'security', label: 'Account Settings', icon: Shield },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                active
                  ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-[#0F2547] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
              {item.id === 'orders' && pendingPaymentVerificationCount > 0 && (
                <span className="ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-500 text-white">
                  {pendingPaymentVerificationCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!data ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          Loading store metrics and records...
        </div>
      ) : (
        <>
          {/* ======================== OVERVIEW TAB ======================== */}
          {tab === 'overview' && (
            <div className="no-print space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
                {[
                  { label: 'Total Products', value: data.metrics.totalProducts },
                  { label: 'Total Customers', value: data.metrics.totalCustomers },
                  { label: 'Total Orders', value: data.metrics.totalOrders },
                  { label: 'Pending Orders', value: data.metrics.pendingOrders },
                  { label: 'Completed', value: data.metrics.completedOrders },
                  { label: 'Total Sales', value: formatInr(data.metrics.totalSales), mono: true },
                  { label: 'Low Stock Alerts', value: data.metrics.lowStockCount, alert: data.metrics.lowStockCount > 0 },
                ].map((m) => (
                  <div
                    key={m.label}
                    className={`bg-white dark:bg-slate-900 border rounded-xl p-4 ${
                      m.alert
                        ? 'border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{m.label}</div>
                    <div
                      className={`text-xl font-bold mt-1 text-[#0F2547] dark:text-slate-100 tabular-nums ${
                        m.mono ? 'font-mono text-lg' : 'font-display'
                      }`}
                    >
                      {m.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Sales Overview */}
                <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                      Sales Overview by Order Status
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('reports')}
                      className="text-xs font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      Reports &amp; Analytics →
                    </button>
                  </div>
                  <div className="space-y-3">
                    {ORDER_STATUSES.map((status) => {
                      const info = statusBreakdown[status];
                      const pct =
                        data.metrics.totalOrders > 0
                          ? Math.round((info.count / data.metrics.totalOrders) * 100)
                          : 0;
                      return (
                        <div key={status} className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {status} ({info.count})
                            </span>
                            <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                              {formatInr(info.total)}
                            </span>
                          </div>
                          <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                status === 'Cancelled'
                                  ? 'bg-rose-400'
                                  : status === 'Delivered'
                                  ? 'bg-emerald-500'
                                  : 'bg-[#0891B2]'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Low-stock alert products */}
                <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                      Low-Stock &amp; Out-of-Stock Products
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('inventory')}
                      className="text-xs font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      Manage Inventory
                    </button>
                  </div>
                  {data.lowStockProducts.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400">All catalogue items have healthy stock levels.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {data.lowStockProducts.map((p) => (
                        <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                          <div className="min-w-0">
                            <div className="font-medium text-[#0F2547] dark:text-slate-100 truncate">{p.name}</div>
                            <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              {p.sku} · Stock: {p.stockQuantity}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(p);
                              setTab('products');
                            }}
                            className="px-3 py-1 text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                          >
                            Restock
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Recent Orders */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">Recent Orders</h2>
                  <button
                    type="button"
                    onClick={() => setTab('orders')}
                    className="text-xs font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    View All Orders
                  </button>
                </div>
                {data.recentOrders.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">No orders placed yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-2 pr-4">Order #</th>
                          <th className="py-2 pr-4">Customer</th>
                          <th className="py-2 pr-4">Date</th>
                          <th className="py-2 pr-4">Total</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.recentOrders.map((o) => (
                          <tr key={o.id}>
                            <td className="py-2.5 pr-4 font-mono font-semibold text-[#0F2547] dark:text-slate-100">
                              {o.orderNumber}
                            </td>
                            <td className="py-2.5 pr-4 text-slate-700 dark:text-slate-200">{o.customerName}</td>
                            <td className="py-2.5 pr-4 text-slate-500 dark:text-slate-400">
                              {new Date(o.createdAt).toLocaleDateString('en-IN')}
                            </td>
                            <td className="py-2.5 pr-4 font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                              {formatInr(o.totalInr)}
                            </td>
                            <td className="py-2.5 pr-4">
                              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-medium">
                                {o.status}
                              </span>
                            </td>
                            <td className="py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  openOrderModal(o);
                                  setTab('orders');
                                }}
                                className="text-[#0891B2] dark:text-cyan-400 font-semibold hover:underline cursor-pointer"
                              >
                                Manage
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
          )}

          {/* ======================== REPORTS & ANALYTICS TAB ======================== */}
          {tab === 'reports' && (
            <ReportsAnalyticsPanel
              orders={data.orders || []}
              offlineSales={data.offlineSales || []}
              products={data.products || []}
              inventory={data.inventory || []}
              categories={data.categories || []}
              settings={data.settings}
              adminFetch={adminFetch}
              loading={loading}
              onRefresh={loadDashboard}
              onViewOrder={(order) => {
                openOrderModal(order);
                setTab('orders');
              }}
              onViewOfflineInvoice={handleOpenOfflineSaleInvoice}
              showToast={showToast}
            />
          )}

          {/* ======================== PRODUCTS TAB ======================== */}
          {tab === 'products' && (
            <div className="no-print space-y-5">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 flex-1">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      placeholder="Search product name, SKU, brand..."
                      value={productQuery}
                      onChange={(e) => setProductQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                    />
                  </div>
                  <select
                    value={productCatFilter}
                    onChange={(e) => setProductCatFilter(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All Categories</option>
                    {data.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportProductsXlsx}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('bulk-import')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-cyan-600 dark:border-cyan-500 text-[#0891B2] dark:text-cyan-400 rounded-lg hover:bg-cyan-50 dark:hover:bg-cyan-950/50 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Bulk Product Import
                  </button>
                  <button
                    type="button"
                    onClick={() => openBarcodeScanner(undefined, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
                  >
                    <Barcode className="w-3.5 h-3.5" />
                    Scan Barcode
                  </button>
                  <button
                    type="button"
                    onClick={() => startNewProduct()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Product
                  </button>
                </div>
              </div>

              {pendingR2CleanupTasks.length > 0 && (
                <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-xl p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
                      <div>
                        <div className="font-semibold text-sm">
                          Pending Cloudflare R2 File Cleanup ({pendingR2CleanupTasks.length})
                        </div>
                        <p className="text-amber-800 dark:text-amber-300 mt-0.5">
                          Product deletion was paused because one or more Cloudflare R2 files failed to delete. Retry cleanup to finish removing the R2 files and complete product deletion.
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {pendingR2CleanupTasks.map((task) => (
                      <div
                        key={task.id}
                        className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/80 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-[240px] flex-1">
                          <div className="font-semibold text-[#0F2547] dark:text-slate-100">
                            {task.productName}{' '}
                            <span className="font-mono text-slate-500 dark:text-slate-400 font-normal">
                              ({task.productSku})
                            </span>
                            <span className="ml-2 text-[11px] font-normal text-amber-700 dark:text-amber-300">
                              Attempts: {task.attemptCount}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 break-all">
                            Pending R2 objects:{' '}
                            {task.pendingObjects.map((o) => `${o.bucketType}:${o.storageKey}`).join(', ')}
                          </div>
                          {task.lastError && (
                            <div className="text-[11px] text-rose-700 dark:text-rose-400">
                              {task.lastError}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRetryR2CleanupTask(task)}
                          disabled={retryingCleanupTaskId === task.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          {retryingCleanupTaskId === task.id
                            ? 'Retrying...'
                            : 'Retry R2 Cleanup & Delete'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="py-3 px-4">Product</th>
                        <th className="py-3 px-3">SKU</th>
                        <th className="py-3 px-3">Brand</th>
                        <th className="py-3 px-3">Category</th>
                        <th className="py-3 px-3">Price</th>
                        <th className="py-3 px-3">GST &amp; Delivery</th>
                        <th className="py-3 px-3">Stock</th>
                        <th className="py-3 px-3">Safety</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredProducts.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800">
                                <ProductImage src={p.images?.[0]} alt={p.name} className="w-full h-full object-cover" />
                              </div>
                              <div>
                                <div className="font-semibold text-[#0F2547] dark:text-slate-100 flex flex-wrap items-center gap-1.5">
                                  <span>{p.name}</span>
                                  {p.needsDetailsCompletion && (
                                    <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 rounded">
                                      Details Pending
                                    </span>
                                  )}
                                  {pendingCleanupByProductId.has(p.id) && (
                                    <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 rounded">
                                      Pending R2 Cleanup
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {p.packagingSize || 'Standard'}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-700 dark:text-slate-300">
                            <div>{p.sku || <span className="text-slate-400 italic font-sans">Not set</span>}</div>
                            {p.barcode && (
                              <div className="text-[10px] text-[#0891B2] dark:text-cyan-400">
                                {p.barcode}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-700 dark:text-slate-200">
                            {p.brand || <span className="text-slate-400">—</span>}
                          </td>
                          <td className="py-3 px-3 text-slate-600 dark:text-slate-400">
                            {p.categoryName || <span className="text-slate-400">—</span>}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {p.priceInr > 0 ? (
                              formatInr(p.priceInr)
                            ) : (
                              <span className="text-[11px] font-sans font-medium text-amber-700 dark:text-amber-400">
                                Price on Request
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            <div>
                              {typeof p.gstRate === 'number'
                                ? `GST ${normalizeGstRate(p.gstRate, 18)}%`
                                : 'GST —'}
                            </div>
                            <div
                              className={
                                p.freeDelivery || normalizeDeliveryCharge(p.deliveryChargeInr, 0) === 0
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold font-sans'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {p.freeDelivery
                                ? 'Free Delivery'
                                : normalizeDeliveryCharge(p.deliveryChargeInr, 0) === 0
                                ? 'Free Delivery'
                                : `Del: ${formatInr(normalizeDeliveryCharge(p.deliveryChargeInr, 0))}`}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`px-2 py-0.5 rounded font-medium ${
                                p.stockQuantity <= 0
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                  : p.stockQuantity <= 5
                                  ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {p.stockQuantity} ({p.availability.replace('_', ' ')})
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`px-2 py-0.5 rounded font-medium uppercase text-[10px] ${
                                p.safetyClass === 'restricted'
                                  ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                                  : p.safetyClass === 'hazardous'
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {p.safetyClass}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                            {p.sku && (
                              <button
                                type="button"
                                onClick={() => handlePrintProductLabel(p, 1)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-cyan-600 dark:border-cyan-500 text-[#0891B2] dark:text-cyan-400 rounded-md hover:bg-cyan-50 dark:hover:bg-cyan-950/40 cursor-pointer"
                                title="Print Code 128 Barcode Sticker PDF"
                              >
                                <Printer className="w-3 h-3" />
                                Barcode
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingProduct(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setProductDeleteTarget(p)}
                              disabled={deletingProductId === p.id}
                              title="Delete Product & Associated R2 Files"
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 rounded-md hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ======================== INVENTORY TAB ======================== */}
          {tab === 'inventory' && (
            <AdminInventoryPanel
              inventory={data.inventory || []}
              summary={
                data.inventorySummary || {
                  totalSkus: 0,
                  totalUnits: 0,
                  totalAvailableUnits: 0,
                  totalReservedUnits: 0,
                  inStockCount: 0,
                  lowStockCount: 0,
                  outOfStockCount: 0,
                  unconfirmedCount: 0,
                }
              }
              movements={data.stockMovements || []}
              importBatches={data.inventoryImportBatches || []}
              adminFetch={adminFetch}
              adminUploadFormData={adminUploadFormData}
              onInventoryChanged={async () => {
                await Promise.all([loadDashboard(), refreshCatalogue()]);
              }}
              onOpenQuickSale={openQuickSale}
              onOpenScanner={() => openBarcodeScanner(undefined, true)}
              showToast={showToast}
            />
          )}

          {/* ======================== BARCODES TAB ======================== */}
          {tab === 'barcodes' && (
            <AdminBarcodeManager
              products={data.products || []}
              inventory={data.inventory || []}
              categories={data.categories || []}
              adminFetch={adminFetch}
              onBarcodesChanged={async () => {
                await Promise.all([loadDashboard(), refreshCatalogue()]);
              }}
              onOpenScanner={(identifier) => openBarcodeScanner(identifier, !identifier)}
              onEditProduct={(product) => setEditingProduct(product)}
              showToast={showToast}
            />
          )}

          {/* ======================== AI STOCK MANAGER TAB ======================== */}
          {tab === 'ai-stock' && (
            <AdminAiStockManager
              adminEmail={adminAuth.adminEmail}
              adminFetch={adminFetch}
              onInventoryUpdated={async () => {
                await Promise.all([loadDashboard(), refreshCatalogue()]);
              }}
              onOpenInvoiceRef={handleOpenAiInvoiceRef}
              showToast={showToast}
            />
          )}

          {/* ======================== CATALOGUE IMPORT TAB ======================== */}
          {tab === 'import' && (
            <div className="no-print space-y-6">
              {/* Dedicated Official Website Logo Upload Section */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setLogoDragActive(true);
                }}
                onDragLeave={() => setLogoDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setLogoDragActive(false);
                  handleLogoUpload(e.dataTransfer.files?.[0]);
                }}
                className={`bg-white dark:bg-slate-900 border rounded-xl p-6 space-y-4 transition-colors ${
                  logoDragActive
                    ? 'border-[#0891B2] bg-cyan-50/30 dark:bg-cyan-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    {websiteContent.logoUrl ? (
                      <img
                        src={websiteContent.logoUrl}
                        alt={settings.businessName}
                        referrerPolicy="no-referrer"
                        className="h-14 w-auto max-w-[180px] object-contain rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-1.5 shrink-0"
                      />
                    ) : (
                      <div className="h-14 w-28 rounded-xl border border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-[11px] text-slate-400 shrink-0">
                        No Logo Set
                      </div>
                    )}
                    <div>
                      <h2 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                        Official Website Logo
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Upload or drag-and-drop PNG, JPEG, WebP, GIF, BMP, ICO, or SVG (max 10 MB). Saved persistently to <span className="font-mono">uploads/brand/</span> and displayed across Navbar, Footer, Admin Login, Admin Header, and Favicon.
                      </p>
                      {logoVerificationNote && (
                        <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mt-1">
                          {logoVerificationNote}
                        </div>
                      )}
                      {logoError && (
                        <div className="text-[11px] font-medium text-rose-700 dark:text-rose-400 mt-1 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{logoError}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer">
                      <ImageIcon className="w-4 h-4" />
                      {logoUploading ? `Uploading (${logoProgress}%)` : 'Upload Website Logo'}
                      <input
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp,.gif,.bmp,.ico,.svg,image/*"
                        disabled={logoUploading}
                        onChange={(e) => {
                          handleLogoUpload(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    {websiteContent.logoUrl && (
                      <button
                        type="button"
                        onClick={handleRemoveLogo}
                        className="px-3 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                {logoUploading && (
                  <div className="space-y-1">
                    <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0891B2] transition-all duration-200"
                        style={{ width: `${logoProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Multi-File Catalogue & Product Image Uploader */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  handleUploadCatalogueFiles(e.dataTransfer.files);
                }}
                className={`bg-white dark:bg-slate-900 border-2 border-dashed rounded-xl p-6 space-y-4 transition-colors ${
                  dragActive
                    ? 'border-[#0891B2] bg-cyan-50/40 dark:bg-cyan-950/30'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                      Catalogue &amp; Product Image Upload (PDF, XLSX, XLS, CSV, PNG/JPG/WebP)
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      Select or drag-and-drop multiple files from your computer (up to 25 MB per PDF/spreadsheet, 5 MB per image). Files are persisted on the server and verified readable before extraction.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer shrink-0">
                    <Upload className="w-4 h-4" />
                    {uploadingFiles
                      ? `Uploading (${uploadProgress}%)`
                      : 'Select Files from Computer'}
                    <input
                      type="file"
                      multiple
                      accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp"
                      disabled={uploadingFiles}
                      onChange={(e) => {
                        handleUploadCatalogueFiles(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                </div>

                {uploadingFiles && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span>Sending files to backend &amp; verifying readability...</span>
                      <span className="font-mono font-semibold">{uploadProgress}%</span>
                    </div>
                    <div className="h-2.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0891B2] transition-all duration-150"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Verification &amp; Batch Policy: Every uploaded file is verified readable on disk, large PDFs are extracted in page batches, duplicate SKUs/cross-manufacturer conflicts/missing prices are flagged for review, and approved rows are imported into SQLite in batches.
                  </span>
                </div>
              </div>

              {/* Latest Upload Verification Report */}
              {uploadVerifications.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                      Backend File Verification Results ({uploadVerifications.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setUploadVerifications([])}
                      className="text-xs text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                    >
                      Clear Report
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {uploadVerifications.map((vf) => (
                      <div key={vf.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 font-semibold text-[#0F2547] dark:text-slate-100">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                vf.readable
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                              }`}
                            >
                              {vf.readable ? 'Verified Readable' : 'Failed'}
                            </span>
                            <span className="truncate">{vf.originalName}</span>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              ({Math.max(1, Math.round(vf.sizeBytes / 1024))} KB)
                            </span>
                          </div>
                          <div className="text-slate-600 dark:text-slate-400">
                            {vf.verificationSummary}
                            {vf.error ? ` — ${vf.error}` : ''}
                            {vf.autoMatchedSkus && vf.autoMatchedSkus.length > 0
                              ? ` · Auto-matched SKU(s): ${vf.autoMatchedSkus.join(', ')}`
                              : ''}
                          </div>
                        </div>
                        {vf.readable && (vf.kind === 'pdf' || vf.kind === 'spreadsheet') && (
                          <button
                            type="button"
                            disabled={parsingImport}
                            onClick={() => handleExtractStoredDocument(vf.id, vf.originalName)}
                            className="px-3.5 py-1.5 text-xs font-semibold bg-[#0891B2] hover:bg-[#0e7490] text-white rounded-lg disabled:bg-slate-400 cursor-pointer shrink-0"
                          >
                            {extractingDocId === vf.id ? 'Extracting...' : 'Extract & Preview Rows'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Last Batch SQLite Import Summary */}
              {lastImportSummary && (
                <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-5 space-y-2 text-xs text-emerald-950 dark:text-emerald-200">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-bold">
                      Last SQLite Batch Import Summary
                    </span>
                    <button
                      type="button"
                      onClick={() => setLastImportSummary(null)}
                      className="text-emerald-800 dark:text-emerald-300 hover:underline cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-3 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-slate-500 dark:text-slate-400">Imported</div>
                      <div className="text-lg font-bold font-mono text-emerald-800 dark:text-emerald-400">
                        {lastImportSummary.importedCount}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-3 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-slate-500 dark:text-slate-400">Duplicate</div>
                      <div className="text-lg font-bold font-mono text-slate-700 dark:text-slate-200">
                        {lastImportSummary.duplicateCount}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-3 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-slate-500 dark:text-slate-400">Failed</div>
                      <div className="text-lg font-bold font-mono text-rose-700 dark:text-rose-400">
                        {lastImportSummary.failedCount}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-3 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-slate-500 dark:text-slate-400">Pending Review</div>
                      <div className="text-lg font-bold font-mono text-amber-700 dark:text-amber-400">
                        {lastImportSummary.pendingReviewCount}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-3 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-slate-500 dark:text-slate-400">Unconfirmed Stock</div>
                      <div className="text-lg font-bold font-mono text-cyan-700 dark:text-cyan-400">
                        {lastImportSummary.unconfirmedStockPublished}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Import Verification Preview Table */}
              {importRows.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-emerald-900 dark:text-emerald-300">Ready to Import</div>
                      <div className="text-lg font-bold font-mono text-emerald-800 dark:text-emerald-400">
                        {importRows.filter((r) => r.status === 'verified').length}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <div className="text-slate-600 dark:text-slate-400">Duplicate Detected</div>
                      <div className="text-lg font-bold font-mono text-[#0F2547] dark:text-slate-100">
                        {importRows.filter((r) => r.flags.some((f) => f.toLowerCase().includes('duplicate'))).length}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800">
                      <div className="text-rose-800 dark:text-rose-300">Failed / Missing Fields</div>
                      <div className="text-lg font-bold font-mono text-rose-700 dark:text-rose-400">
                        {
                          importRows.filter(
                            (r) =>
                              !r.name.trim() ||
                              r.name.trim().length < 3 ||
                              !r.sku.trim() ||
                              !r.priceInr ||
                              r.priceInr <= 0
                          ).length
                        }
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                      <div className="text-amber-900 dark:text-amber-300">Pending Review</div>
                      <div className="text-lg font-bold font-mono text-amber-800 dark:text-amber-400">
                        {importRows.filter((r) => r.status === 'flagged').length}
                      </div>
                    </div>
                  </div>

                  {batchProgress && (
                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between text-slate-600 dark:text-slate-300">
                        <span>
                          Importing verified items into SQLite (Batch {batchProgress.current} of {batchProgress.total})...
                        </span>
                        <span className="font-mono font-semibold">
                          {Math.round((batchProgress.current / batchProgress.total) * 100)}%
                        </span>
                      </div>
                      <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-all duration-150"
                          style={{ width: `${Math.round((batchProgress.current / batchProgress.total) * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                        Import Verification Preview {activeDocName ? `— ${activeDocName}` : ''} ({importRows.length} rows)
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Selected for import: {importRows.filter((r) => r.selected).length}
                        {activeDocUrl && (
                          <>
                            {' · '}
                            <a
                              href={activeDocUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#0891B2] dark:text-cyan-400 font-medium hover:underline"
                            >
                              View Original Document
                            </a>
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setImportRows((prev) =>
                            prev.map((r) => ({
                              ...r,
                              selected:
                                r.name.trim().length >= 3 &&
                                r.sku.trim().length > 0 &&
                                Boolean(r.priceInr && r.priceInr > 0),
                            }))
                          )
                        }
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Select Valid Rows
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setImportRows([]);
                          setActiveDocId(undefined);
                          setActiveDocName(undefined);
                          setActiveDocUrl(undefined);
                        }}
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Discard Preview
                      </button>
                      <button
                        type="button"
                        disabled={committingImport}
                        onClick={handleCommitImport}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:bg-slate-300 dark:disabled:bg-slate-700 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {committingImport ? 'Importing Batches...' : 'Import Approved Items to SQLite'}
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="p-2.5">Import</th>
                          <th className="p-2.5">Status &amp; Warnings</th>
                          <th className="p-2.5">Product Name</th>
                          <th className="p-2.5">SKU</th>
                          <th className="p-2.5">Brand</th>
                          <th className="p-2.5">Category</th>
                          <th className="p-2.5">Pack Size</th>
                          <th className="p-2.5">Price (INR)</th>
                          <th className="p-2.5">Stock</th>
                          <th className="p-2.5">Source / Image</th>
                          <th className="p-2.5">Safety</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {importRows.map((row, idx) => {
                          const canSelect =
                            row.name.trim().length >= 3 &&
                            row.sku.trim().length > 0 &&
                            Boolean(row.priceInr && row.priceInr > 0);
                          return (
                            <tr
                              key={row.rowId}
                              className={row.status === 'flagged' ? 'bg-amber-50/40 dark:bg-amber-950/20' : ''}
                            >
                              <td className="p-2.5">
                                <input
                                  type="checkbox"
                                  checked={row.selected && canSelect}
                                  disabled={!canSelect}
                                  onChange={(e) => {
                                    const next = [...importRows];
                                    next[idx] = { ...row, selected: e.target.checked };
                                    setImportRows(next);
                                  }}
                                />
                              </td>
                              <td className="p-2.5 min-w-[180px]">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded font-semibold mb-1 ${
                                    row.status === 'verified'
                                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300'
                                  }`}
                                >
                                  {row.status === 'verified' ? 'Verified' : 'Flagged'}
                                </span>
                                {row.flags.map((f, fi) => (
                                  <div key={fi} className="text-[11px] text-rose-700 dark:text-rose-400 leading-tight">
                                    • {f}
                                  </div>
                                ))}
                              </td>
                              <td className="p-2.5 min-w-[200px]">
                                <input
                                  value={row.name}
                                  onChange={(e) => {
                                    const next = [...importRows];
                                    next[idx] = { ...row, name: e.target.value };
                                    setImportRows(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="p-2.5 min-w-[110px]">
                                <input
                                  value={row.sku}
                                  onChange={(e) => {
                                    const next = [...importRows];
                                    next[idx] = { ...row, sku: e.target.value };
                                    setImportRows(next);
                                  }}
                                  className="w-full px-2 py-1 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="p-2.5 min-w-[110px]">
                                <input
                                  value={row.brand}
                                  onChange={(e) => {
                                    const next = [...importRows];
                                    next[idx] = { ...row, brand: e.target.value };
                                    setImportRows(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="p-2.5 min-w-[150px]">
                                <select
                                  value={row.categoryId}
                                  onChange={(e) => {
                                    const cat = data.categories.find((c) => c.id === e.target.value);
                                    const next = [...importRows];
                                    next[idx] = {
                                      ...row,
                                      categoryId: e.target.value,
                                      categoryName: cat?.name || row.categoryName,
                                    };
                                    setImportRows(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                >
                                  {data.categories.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-2.5 min-w-[100px]">
                                <input
                                  value={row.packagingSize}
                                  onChange={(e) => {
                                    const next = [...importRows];
                                    next[idx] = { ...row, packagingSize: e.target.value };
                                    setImportRows(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="p-2.5 min-w-[90px]">
                                <input
                                  type="number"
                                  min={0}
                                  value={row.priceInr ?? ''}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    const next = [...importRows];
                                    next[idx] = {
                                      ...row,
                                      priceInr: Number.isFinite(v) && v > 0 ? v : null,
                                    };
                                    setImportRows(next);
                                  }}
                                  className="w-full px-2 py-1 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="p-2.5 w-24">
                                <input
                                  type="number"
                                  min={0}
                                  placeholder="Unconfirmed"
                                  value={row.stockQuantity ?? ''}
                                  onChange={(e) => {
                                    const rawVal = e.target.value.trim();
                                    const next = [...importRows];
                                    if (rawVal === '') {
                                      next[idx] = {
                                        ...row,
                                        stockQuantity: null,
                                        stockUnconfirmed: true,
                                      };
                                    } else {
                                      next[idx] = {
                                        ...row,
                                        stockQuantity: Math.max(0, Number(rawVal) || 0),
                                        stockUnconfirmed: false,
                                      };
                                    }
                                    setImportRows(next);
                                  }}
                                  className="w-full px-2 py-1 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                                />
                              </td>
                              <td className="p-2.5 min-w-[140px]">
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[140px]">
                                  {row.sourcePage || row.sourceFile || '—'}
                                </div>
                                {row.images && row.images.length > 0 && (
                                  <img
                                    src={row.images[0]}
                                    alt={row.name}
                                    className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 mt-1"
                                  />
                                )}
                              </td>
                              <td className="p-2.5">
                                <select
                                  value={row.safetyClass}
                                  onChange={(e) => {
                                    const next = [...importRows];
                                    next[idx] = {
                                      ...row,
                                      safetyClass: e.target.value as SafetyClassification,
                                    };
                                    setImportRows(next);
                                  }}
                                  className="px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                >
                                  <option value="standard">Standard</option>
                                  <option value="hazardous">Hazardous</option>
                                  <option value="restricted">Restricted</option>
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Uploaded Product Images Library */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                      Uploaded Product Images ({data.uploadedAssets.filter((a) => a.kind === 'product_image').length})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Name image files after product SKU or product name (e.g., <span className="font-mono">TS-BEAKER-250.jpg</span>) for automatic attachment.
                    </p>
                  </div>
                  {data.uploadedAssets.filter((a) => a.kind === 'product_image').length > 0 && (
                    <button
                      type="button"
                      disabled={matchingImages}
                      onClick={handleAutoMatchImages}
                      className="px-3.5 py-1.5 text-xs font-semibold border border-[#0891B2] text-[#0891B2] dark:text-cyan-400 dark:border-cyan-500 rounded-lg hover:bg-cyan-50 dark:hover:bg-cyan-950/40 cursor-pointer"
                    >
                      {matchingImages ? 'Matching...' : 'Auto-Match Images to Live Products'}
                    </button>
                  )}
                </div>
                {data.uploadedAssets.filter((a) => a.kind === 'product_image').length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No product images uploaded via Catalogue Import yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
                    {data.uploadedAssets
                      .filter((a) => a.kind === 'product_image')
                      .map((asset) => (
                        <div
                          key={asset.id}
                          className="border border-slate-200 dark:border-slate-700 rounded-lg p-2 space-y-1.5 bg-slate-50 dark:bg-slate-800/60"
                        >
                          <img
                            src={asset.fileUrl}
                            alt={asset.filename}
                            className="w-full aspect-square object-cover rounded border border-slate-200 dark:border-slate-700 bg-white"
                          />
                          <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate" title={asset.filename}>
                            {asset.filename}
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                            <span>{Math.max(1, Math.round(asset.sizeBytes / 1024))} KB</span>
                            <button
                              type="button"
                              onClick={async () => {
                                await adminFetch(`/api/admin/uploads/assets/${encodeURIComponent(asset.id)}`, {
                                  method: 'DELETE',
                                });
                                await loadDashboard();
                              }}
                              className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {/* Preserved Original Catalogue Documents */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                  Stored Catalogue Documents ({data.catalogueDocuments.length})
                </h3>
                {data.catalogueDocuments.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No catalogue documents uploaded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-2 pr-4">File Name</th>
                          <th className="py-2 pr-4">Verification</th>
                          <th className="py-2 pr-4">Counts (Ext / Imp / Dup / Fail)</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2 pr-4">Date</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.catalogueDocuments.map((d) => (
                          <tr key={d.id}>
                            <td className="py-2.5 pr-4 font-medium text-[#0F2547] dark:text-slate-100">
                              <div className="flex items-center gap-2">
                                <FileText className="w-4 h-4 text-[#0891B2] dark:text-cyan-400 shrink-0" />
                                <span>{d.filename}</span>
                              </div>
                            </td>
                            <td className="py-2.5 pr-4 text-slate-600 dark:text-slate-400">
                              {d.verificationSummary || `${Math.max(1, Math.round(d.sizeBytes / 1024))} KB`}
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-slate-700 dark:text-slate-300">
                              {d.extractedCount} / {d.importedCount || 0} / {d.duplicateCount || 0} / {d.failedCount || 0}
                            </td>
                            <td className="py-2.5 pr-4 capitalize text-slate-700 dark:text-slate-300">{d.status}</td>
                            <td className="py-2.5 pr-4 text-slate-500 dark:text-slate-400">
                              {new Date(d.createdAt).toLocaleString('en-IN')}
                            </td>
                            <td className="py-2.5 text-right space-x-3 whitespace-nowrap">
                              <button
                                type="button"
                                disabled={parsingImport}
                                onClick={() => handleExtractStoredDocument(d.id, d.filename)}
                                className="text-[#0891B2] dark:text-cyan-400 font-semibold hover:underline cursor-pointer"
                              >
                                {extractingDocId === d.id ? 'Extracting...' : 'Extract'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenCatalogueDocument(d)}
                                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium hover:underline cursor-pointer"
                              >
                                Open
                                <ExternalLink className="w-3 h-3" />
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
          )}

          {/* ======================== BULK PRODUCT IMPORT TAB ======================== */}
          {tab === 'bulk-import' && (
            <BulkProductImportPanel
              categories={data.categories}
              onImportComplete={async () => {
                await Promise.all([loadDashboard(), refreshCatalogue()]);
              }}
              onOpenProductsTab={() => setTab('products')}
            />
          )}

          {/* ======================== ORDERS & DELIVERY TASKS TAB ======================== */}
          {tab === 'orders-tasks' && (
            <OrdersTasksPanel
              orders={data.orders || []}
              orderTasks={data.orderTasks || []}
              products={data.products || []}
              onTasksChange={(nextTasks) =>
                setData((prev) => (prev ? { ...prev, orderTasks: nextTasks } : prev))
              }
              onRefreshDashboard={async () => {
                await Promise.all([loadDashboard(), refreshCatalogue()]);
              }}
              onOpenOnlineOrder={(order) => {
                openOrderModal(order);
                setTab('orders');
              }}
            />
          )}

          {/* ======================== PURCHASE ORDERS (PO) TAB ======================== */}
          {tab === 'purchase-orders' && (
            <PurchaseOrdersPanel
              purchaseOrders={data.purchaseOrders || []}
              products={data.products || []}
              orders={data.orders || []}
              onPurchaseOrdersChange={(nextPos) =>
                setData((prev) => (prev ? { ...prev, purchaseOrders: nextPos } : prev))
              }
            />
          )}

          {/* ======================== ORDERS TAB ======================== */}
          {tab === 'orders' && (
            <div className="no-print space-y-5">
              {/* Archive / Active / All Segmented Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                  {(
                    [
                      { key: 'active', label: `Active Orders (${orderArchiveCounts.active})` },
                      { key: 'archived', label: `Archived / Deleted (${orderArchiveCounts.archived})` },
                      { key: 'all', label: `All Orders (${orderArchiveCounts.all})` },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setOrderArchiveFilter(item.key)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        orderArchiveFilter === item.key
                          ? item.key === 'archived'
                            ? 'bg-rose-700 text-white'
                            : 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {orderArchiveFilter === 'archived' && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Archived orders preserve invoices &amp; history and can be restored anytime.
                  </span>
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 flex-1">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      placeholder="Search order #, invoice #, customer, phone, UTR..."
                      value={orderQuery}
                      onChange={(e) => setOrderQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                    />
                  </div>
                  <select
                    value={orderStatusFilter}
                    onChange={(e) => setOrderStatusFilter(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All Order Statuses</option>
                    {ORDER_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        Order: {s}
                      </option>
                    ))}
                  </select>
                  <select
                    value={orderPaymentFilter}
                    onChange={(e) => setOrderPaymentFilter(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All Payment Statuses</option>
                    <option value="payment_verification_pending">Payment Verification Pending</option>
                    <option value="paid_verified">Confirmed</option>
                    <option value="payment_rejected">Rejected</option>
                    <option value="pending_cod">Pending COD</option>
                    <option value="quote_requested">Quote / PO Requested</option>
                  </select>
                  {pendingPaymentVerificationCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setOrderPaymentFilter(
                          orderPaymentFilter === 'payment_verification_pending'
                            ? 'all'
                            : 'payment_verification_pending'
                        )
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                        orderPaymentFilter === 'payment_verification_pending'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                      }`}
                    >
                      Verification Pending ({pendingPaymentVerificationCount})
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleExportOrdersCsv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Orders CSV
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {filteredOrders.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    {orderArchiveFilter === 'archived'
                      ? 'No archived or deleted orders.'
                      : 'No matching orders found.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="py-3 px-4">Order #</th>
                          <th className="py-3 px-3">Customer</th>
                          <th className="py-3 px-3">Items</th>
                          <th className="py-3 px-3">Total</th>
                          <th className="py-3 px-3">Payment Status &amp; Proof</th>
                          <th className="py-3 px-3">Order Status</th>
                          <th className="py-3 px-3">Tracking</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredOrders.map((o) => (
                          <tr
                            key={o.id}
                            className={
                              o.isDeleted
                                ? 'bg-rose-50/40 dark:bg-rose-950/15 hover:bg-rose-50/70 dark:hover:bg-rose-950/25'
                                : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                            }
                          >
                            <td className="py-3 px-4 font-mono font-semibold text-[#0F2547] dark:text-slate-100">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>{o.orderNumber}</span>
                                {o.isDeleted && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 font-sans font-semibold text-[10px]">
                                    Archived
                                  </span>
                                )}
                              </div>
                              {o.invoiceNumber && o.invoiceNumber !== o.orderNumber && (
                                <div className="text-[10px] text-[#0891B2] dark:text-cyan-400">
                                  INV: {o.invoiceNumber}
                                </div>
                              )}
                              <div className="text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">
                                {new Date(o.createdAt).toLocaleDateString('en-IN')}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium text-slate-900 dark:text-slate-100">{o.customerName}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">{o.customerPhone}</div>
                            </td>
                            <td className="py-3 px-3 text-slate-700 dark:text-slate-300">{o.items.length} line(s)</td>
                            <td className="py-3 px-3 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatInr(o.totalInr)}
                            </td>
                            <td className="py-3 px-3 text-slate-700 dark:text-slate-300 space-y-1">
                              <span
                                className={`inline-block px-2 py-0.5 rounded font-semibold ${
                                  o.paymentStatus === 'paid_verified'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                    : o.paymentStatus === 'payment_rejected'
                                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    : o.paymentStatus === 'payment_verification_pending'
                                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {formatPaymentStatusLabel(o.paymentStatus)}
                              </span>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {formatPaymentMethodLabel(o.paymentMethod)}
                                {o.paymentReferenceId ? ` · UTR: ${o.paymentReferenceId}` : ''}
                              </div>
                              {o.paymentProofUrl && (
                                <div className="text-[11px] font-medium text-[#0891B2] dark:text-cyan-400">
                                  Screenshot attached
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`px-2 py-0.5 rounded font-semibold ${
                                  o.status === 'Delivered'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                    : o.status === 'Cancelled'
                                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    : 'bg-cyan-50 dark:bg-cyan-950/60 text-[#0891B2] dark:text-cyan-300'
                                }`}
                              >
                                {o.status}
                              </span>
                              {o.isDeleted && o.deletedBy && (
                                <div className="mt-1 text-[10px] text-rose-700 dark:text-rose-300">
                                  Archived by {o.deletedBy}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                              {o.trackingNumber || '—'}
                            </td>
                            <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openOrderModal(o)}
                                className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded-md font-semibold text-[#0F2547] dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {o.paymentStatus === 'payment_verification_pending' && !o.isDeleted
                                  ? 'Review Payment'
                                  : 'View'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPrintingOrder(o)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Printer className="w-3 h-3" />
                                Invoice
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadAdminInvoicePdf(o)}
                                disabled={downloadingInvoicePdfId === o.id}
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#0891B2] dark:border-cyan-500 text-[#0891B2] dark:text-cyan-300 rounded-md hover:bg-cyan-50 dark:hover:bg-cyan-950/30 cursor-pointer disabled:opacity-50"
                              >
                                <Download className="w-3 h-3" />
                                {downloadingInvoicePdfId === o.id ? '...' : 'PDF'}
                              </button>
                              {o.isDeleted ? (
                                <button
                                  type="button"
                                  disabled={restoringOrderId === o.id}
                                  onClick={() => handleRestoreOrder(o)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-emerald-600 text-emerald-700 dark:text-emerald-300 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  {restoringOrderId === o.id ? '...' : 'Restore'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOrderDeleteTarget(o);
                                    setOrderDeleteReason('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 rounded-md hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                                  title="Archive / Soft Delete Order"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Delete
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ======================== WEBSITE & SETTINGS TAB ======================== */}
          {tab === 'website' && settingsForm && websiteForm && (
            <div className="no-print space-y-6">
              {/* Store Contact, Address, Timings, GST & Delivery */}
              <form
                onSubmit={handleSaveStoreSettings}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
              >
                <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                  Shop Details, Address, Timings &amp; Tax Settings
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Business Name</label>
                    <input
                      required
                      value={settingsForm.businessName}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, businessName: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Contact Person</label>
                    <input
                      value={settingsForm.contactPerson || ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, contactPerson: e.target.value })
                      }
                      placeholder="e.g. V. Sreenivas"
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">GSTIN</label>
                    <input
                      value={settingsForm.gstin || ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, gstin: e.target.value.toUpperCase() })
                      }
                      placeholder="e.g. 37BMNPS4557C1ZN"
                      className="w-full px-3 py-2 font-mono uppercase border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Primary Mobile Number</label>
                    <input
                      required
                      value={settingsForm.phone}
                      onChange={(e) => setSettingsForm({ ...settingsForm, phone: e.target.value })}
                      className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Secondary Mobile Number</label>
                    <input
                      value={settingsForm.secondaryPhone || ''}
                      onChange={(e) => setSettingsForm({ ...settingsForm, secondaryPhone: e.target.value })}
                      placeholder="Optional second mobile"
                      className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Contact Email</label>
                    <input
                      required
                      type="email"
                      value={settingsForm.email}
                      onChange={(e) => setSettingsForm({ ...settingsForm, email: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Shop Street Address</label>
                    <input
                      required
                      value={settingsForm.address}
                      onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Business Timings</label>
                    <input
                      required
                      value={settingsForm.openingHours}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, openingHours: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">City</label>
                    <input
                      value={settingsForm.city || ''}
                      onChange={(e) => setSettingsForm({ ...settingsForm, city: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">State</label>
                    <input
                      value={settingsForm.state || ''}
                      onChange={(e) => setSettingsForm({ ...settingsForm, state: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">PIN Code</label>
                    <input
                      value={settingsForm.pinCode || ''}
                      onChange={(e) => setSettingsForm({ ...settingsForm, pinCode: e.target.value })}
                      className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">GST (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={28}
                      value={settingsForm.gstPercent}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, gstPercent: Number(e.target.value) || 0 })
                      }
                      className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Free Delivery Threshold (INR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={settingsForm.freeDeliveryThresholdInr}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          freeDeliveryThresholdInr: Number(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Standard Delivery Fee (INR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={settingsForm.standardDeliveryFeeInr}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          standardDeliveryFeeInr: Number(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Checkout calculates GST separately per product (configured in Add/Edit Product) and applies the highest non-free product delivery charge once per order.
                </p>

                <div className="flex flex-wrap gap-5 pt-2 text-xs text-slate-700 dark:text-slate-300">
                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={settingsForm.upiPaymentEnabled !== false}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          upiPaymentEnabled: e.target.checked,
                        })
                      }
                    />
                    Enable Official UPI QR Payment at Checkout
                  </label>
                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={settingsForm.codEnabled}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, codEnabled: e.target.checked })
                      }
                    />
                    Enable Cash on Delivery
                  </label>
                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={settingsForm.quoteRequestEnabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          quoteRequestEnabled: e.target.checked,
                        })
                      }
                    />
                    Enable Institutional Quote / PO Checkout
                  </label>
                </div>

                {/* Official UPI QR Code & Optional UPI ID */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-xs space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      {settingsForm.upiQrUrl ? (
                        <img
                          src={settingsForm.upiQrUrl}
                          alt="Official Shop UPI QR Code"
                          className="w-24 h-24 rounded-lg border border-slate-200 dark:border-slate-600 bg-white object-contain p-1 shrink-0"
                        />
                      ) : (
                        <div className="w-24 h-24 rounded-lg border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 flex flex-col items-center justify-center text-[11px] text-slate-400 shrink-0">
                          <QrCode className="w-6 h-6 mb-1" />
                          No QR
                        </div>
                      )}
                      <div className="space-y-1">
                        <div className="font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                          Official Shop UPI QR Code
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 max-w-md">
                          Upload your shop&apos;s official UPI QR image (PNG, JPG, WebP, or GIF). Customers scan this QR at checkout, upload their payment screenshot, and enter their UTR / reference ID. Orders stay <span className="font-mono font-semibold">Payment Verification Pending</span> until you manually confirm them.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg font-semibold cursor-pointer hover:bg-[#163361] dark:hover:bg-cyan-500">
                        <Upload className="w-3.5 h-3.5" />
                        {upiQrUploading
                          ? `Uploading (${upiQrProgress}%)...`
                          : settingsForm.upiQrUrl
                          ? 'Replace QR Code'
                          : 'Upload QR Code'}
                        <input
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif"
                          disabled={upiQrUploading}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            handleUpiQrUpload(f);
                          }}
                          className="hidden"
                        />
                      </label>
                      {settingsForm.upiQrUrl && (
                        <button
                          type="button"
                          onClick={handleRemoveUpiQr}
                          className="px-3 py-2 border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-400 rounded-lg font-semibold cursor-pointer hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        >
                          Remove QR
                        </button>
                      )}
                    </div>
                  </div>

                  {upiQrError && (
                    <div className="text-rose-700 dark:text-rose-400 font-medium">{upiQrError}</div>
                  )}

                  <div className="max-w-sm">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Official UPI ID (Optional — enables Dynamic Order-Amount QR)
                    </label>
                    <input
                      type="text"
                      value={settingsForm.upiId || ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, upiId: e.target.value })
                      }
                      placeholder="e.g. tharunscientifics@sbi (optional)"
                      className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {settingsForm.upiPaymentEnabled === false
                        ? 'Online QR Payment is currently disabled at Checkout.'
                        : settingsForm.upiId?.includes('@')
                        ? 'Dynamic exact-amount QR + Shop QR image are both active at Checkout.'
                        : settingsForm.upiQrUrl
                        ? 'Official static Shop QR image is active at Checkout.'
                        : 'Warning: No UPI QR image or UPI ID is configured — Checkout will show a QR unavailable alert.'}
                    </p>
                  </div>
                </div>

                {/* Tax Invoice Page 2: Bank Details, Payment QR, Company Stamp & Signature */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-xs space-y-4">
                  <div>
                    <div className="font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                      Tax Invoice Bank Details, Terms &amp; Page 2 Signatory Assets
                    </div>
                    <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                      Printed on every Two-Page A4 Tax Invoice PDF. Already issued order amounts stay preserved.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Bank Name &amp; Branch
                      </label>
                      <input
                        type="text"
                        value={settingsForm.bankName || ''}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, bankName: e.target.value })
                        }
                        placeholder="UNION BANK OF INDIA, VIJAYAWADA"
                        className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Bank Account Number
                      </label>
                      <input
                        type="text"
                        value={settingsForm.bankAccountNumber || ''}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, bankAccountNumber: e.target.value })
                        }
                        placeholder="407505080000106"
                        className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        IFSC Code
                      </label>
                      <input
                        type="text"
                        value={settingsForm.bankIfsc || ''}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            bankIfsc: e.target.value.toUpperCase(),
                          })
                        }
                        placeholder="UBIN0540757"
                        className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Default Invoice Terms &amp; Conditions
                    </label>
                    <textarea
                      rows={2}
                      value={settingsForm.invoiceTerms ?? ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, invoiceTerms: e.target.value })
                      }
                      placeholder="Thanks for doing business with us!"
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                    {/* Invoice Payment QR */}
                    <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Invoice Payment QR (Page 2)
                      </div>
                      {settingsForm.invoiceQrUrl ? (
                        <img
                          src={settingsForm.invoiceQrUrl}
                          alt="Invoice QR"
                          className="w-20 h-20 object-contain border border-slate-200 rounded bg-white p-1"
                        />
                      ) : (
                        <div className="w-20 h-20 border border-dashed border-slate-300 rounded flex items-center justify-center text-[11px] text-slate-400">
                          Cleared
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#0F2547] dark:bg-cyan-600 text-white rounded-md font-semibold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          {invoiceAssetUploading === 'invoice-qr' ? 'Uploading...' : 'Upload PNG/JPG'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg"
                            disabled={invoiceAssetUploading === 'invoice-qr'}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              handleInvoiceAssetUpload(
                                'invoice-qr',
                                'invoiceQrUrl',
                                'Invoice Payment QR',
                                f
                              );
                            }}
                            className="hidden"
                          />
                        </label>
                        {settingsForm.invoiceQrUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveInvoiceAsset(
                                'invoice-qr',
                                'invoiceQrUrl',
                                'Invoice Payment QR'
                              )
                            }
                            className="px-2.5 py-1.5 border border-rose-300 text-rose-700 dark:text-rose-400 rounded-md font-semibold cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Company Stamp */}
                    <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Company Stamp (Page 2)
                      </div>
                      {settingsForm.invoiceStampUrl ? (
                        <img
                          src={settingsForm.invoiceStampUrl}
                          alt="Company Stamp"
                          className="w-24 h-20 object-contain border border-slate-200 rounded bg-white p-1"
                        />
                      ) : (
                        <div className="w-24 h-20 border border-dashed border-slate-300 rounded flex items-center justify-center text-[11px] text-slate-400">
                          No Stamp
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#0F2547] dark:bg-cyan-600 text-white rounded-md font-semibold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          {invoiceAssetUploading === 'invoice-stamp'
                            ? 'Uploading...'
                            : 'Upload PNG/JPG'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg"
                            disabled={invoiceAssetUploading === 'invoice-stamp'}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              handleInvoiceAssetUpload(
                                'invoice-stamp',
                                'invoiceStampUrl',
                                'Company Stamp',
                                f
                              );
                            }}
                            className="hidden"
                          />
                        </label>
                        {settingsForm.invoiceStampUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveInvoiceAsset(
                                'invoice-stamp',
                                'invoiceStampUrl',
                                'Company Stamp'
                              )
                            }
                            className="px-2.5 py-1.5 border border-rose-300 text-rose-700 dark:text-rose-400 rounded-md font-semibold cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Authorized Signature */}
                    <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Separate Signature Image (Optional)
                      </div>
                      {settingsForm.invoiceSignatureUrl ? (
                        <img
                          src={settingsForm.invoiceSignatureUrl}
                          alt="Authorized Signature"
                          className="w-24 h-20 object-contain border border-slate-200 rounded bg-white p-1"
                        />
                      ) : (
                        <div className="w-24 h-20 border border-dashed border-slate-300 rounded flex items-center justify-center text-[11px] text-slate-400 text-center px-1">
                          Included in Stamp / None
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#0F2547] dark:bg-cyan-600 text-white rounded-md font-semibold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          {invoiceAssetUploading === 'invoice-signature'
                            ? 'Uploading...'
                            : 'Upload PNG/JPG'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg"
                            disabled={invoiceAssetUploading === 'invoice-signature'}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              handleInvoiceAssetUpload(
                                'invoice-signature',
                                'invoiceSignatureUrl',
                                'Authorized Signature',
                                f
                              );
                            }}
                            className="hidden"
                          />
                        </label>
                        {settingsForm.invoiceSignatureUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveInvoiceAsset(
                                'invoice-signature',
                                'invoiceSignatureUrl',
                                'Authorized Signature'
                              )
                            }
                            className="px-2.5 py-1.5 border border-rose-300 text-rose-700 dark:text-rose-400 rounded-md font-semibold cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingWebsite}
                  className="px-5 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
                >
                  Save Shop Settings
                </button>
              </form>

              {/* Website Logo, Theme, About Us, FAQs & Policies */}
              <form
                onSubmit={handleSaveWebsiteContent}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
              >
                <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                  Logo, Theme, About Us, FAQs &amp; Store Policies
                </h2>

                {/* Logo */}
                <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    {websiteForm.logoUrl ? (
                      <img
                        src={websiteForm.logoUrl}
                        alt="Website Logo"
                        className="h-12 w-auto rounded border border-slate-200 dark:border-slate-700 bg-white p-1"
                      />
                    ) : (
                      <div className="h-12 w-24 rounded border border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-[11px] text-slate-400">
                        Wordmark Only
                      </div>
                    )}
                    <div>
                      <div className="text-xs font-semibold text-[#0F2547] dark:text-slate-100">Website Logo</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Upload PNG, JPEG, WebP, GIF, BMP, ICO, or SVG (max 10 MB) to apply immediately beside {settingsForm.businessName}.
                      </div>
                      {logoVerificationNote && (
                        <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mt-1">
                          {logoVerificationNote}
                        </div>
                      )}
                      {logoError && (
                        <div className="text-[11px] font-medium text-rose-700 dark:text-rose-400 mt-1">
                          {logoError}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="px-3 py-1.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer">
                      {logoUploading ? `Uploading (${logoProgress}%)` : 'Upload Logo'}
                      <input
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp,.gif,.bmp,.ico,.svg,image/*"
                        disabled={logoUploading}
                        onChange={(e) => {
                          handleLogoUpload(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    {websiteForm.logoUrl && (
                      <button
                        type="button"
                        onClick={handleRemoveLogo}
                        className="px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {/* Storefront Default Theme */}
                <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-[#0F2547] dark:text-slate-100">
                      Storefront Default Theme
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Default appearance for new visitors when they have not picked Light, Dark, or System in the header.
                    </div>
                  </div>
                  <ThemeToggle
                    variant="full"
                    value={websiteForm.defaultTheme || 'system'}
                    onChange={(mode: ThemeMode) =>
                      setWebsiteForm({ ...websiteForm, defaultTheme: mode })
                    }
                  />
                </div>

                {/* About Us */}
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">About Us Heading</label>
                    <input
                      value={websiteForm.aboutHeading}
                      onChange={(e) =>
                        setWebsiteForm({ ...websiteForm, aboutHeading: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">About Us Story</label>
                    <textarea
                      rows={3}
                      value={websiteForm.aboutStory}
                      onChange={(e) =>
                        setWebsiteForm({ ...websiteForm, aboutStory: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Additional Highlights
                    </label>
                    <textarea
                      rows={2}
                      value={websiteForm.aboutHighlights}
                      onChange={(e) =>
                        setWebsiteForm({ ...websiteForm, aboutHighlights: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Policies */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Shipping Policy</label>
                    <textarea
                      rows={4}
                      value={websiteForm.shippingPolicy}
                      onChange={(e) =>
                        setWebsiteForm({ ...websiteForm, shippingPolicy: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Return &amp; Refund Policy
                    </label>
                    <textarea
                      rows={4}
                      value={websiteForm.returnsPolicy}
                      onChange={(e) =>
                        setWebsiteForm({ ...websiteForm, returnsPolicy: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Privacy Policy</label>
                    <textarea
                      rows={4}
                      value={websiteForm.privacyPolicy}
                      onChange={(e) =>
                        setWebsiteForm({ ...websiteForm, privacyPolicy: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Terms &amp; Conditions
                    </label>
                    <textarea
                      rows={4}
                      value={websiteForm.termsPolicy}
                      onChange={(e) =>
                        setWebsiteForm({ ...websiteForm, termsPolicy: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* FAQs */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0F2547] dark:text-slate-100">FAQs Manager</span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextFaq: FaqItem = {
                          id: `faq-${Date.now()}`,
                          question: 'New Question',
                          answer: 'Answer...',
                        };
                        setWebsiteForm({
                          ...websiteForm,
                          faqs: [...websiteForm.faqs, nextFaq],
                        });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add FAQ
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {websiteForm.faqs.map((faq, idx) => (
                      <div
                        key={faq.id}
                        className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            value={faq.question}
                            onChange={(e) => {
                              const next = [...websiteForm.faqs];
                              next[idx] = { ...faq, question: e.target.value };
                              setWebsiteForm({ ...websiteForm, faqs: next });
                            }}
                            placeholder="Question"
                            className="flex-1 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setWebsiteForm({
                                ...websiteForm,
                                faqs: websiteForm.faqs.filter((f) => f.id !== faq.id),
                              })
                            }
                            className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={faq.answer}
                          onChange={(e) => {
                            const next = [...websiteForm.faqs];
                            next[idx] = { ...faq, answer: e.target.value };
                            setWebsiteForm({ ...websiteForm, faqs: next });
                          }}
                          placeholder="Answer"
                          className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingWebsite}
                  className="px-5 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
                >
                  Save Website Content
                </button>
              </form>

              {/* Homepage Banners & Categories */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Banners */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                      Homepage Promotional Banners
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setBannerDraft({
                          id: `banner-${Date.now()}`,
                          title: '',
                          subtitle: '',
                          ctaLabel: 'Browse',
                          targetCategory: '',
                          isActive: true,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Banner
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {data.banners.map((b) => (
                      <div
                        key={b.id}
                        className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg flex items-start justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[#0F2547] dark:text-slate-100">
                            {b.title} {!b.isActive && <span className="text-slate-400">(Inactive)</span>}
                          </div>
                          <div className="text-slate-600 dark:text-slate-400 mt-0.5">{b.subtitle}</div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setBannerDraft(b)}
                            className="px-2 py-1 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await adminFetch(`/api/admin/banners/${encodeURIComponent(b.id)}`, {
                                method: 'DELETE',
                              });
                              await Promise.all([loadDashboard(), refreshCatalogue()]);
                            }}
                            className="px-2 py-1 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 rounded cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Categories */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                      Product Categories
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setCategoryDraft({
                          id: `cat-${Date.now()}`,
                          name: '',
                          slug: '',
                          description: '',
                          displayOrder: data.categories.length + 1,
                          isActive: true,
                        })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Category
                    </button>
                  </div>
                  <div className="space-y-2">
                    {data.categories.map((c) => (
                      <div
                        key={c.id}
                        className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[#0F2547] dark:text-slate-100">{c.name}</div>
                          <div className="text-slate-500 dark:text-slate-400 font-mono">
                            Order: {c.displayOrder} · {c.isActive ? 'Active' : 'Hidden'}
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setCategoryDraft(c)}
                            className="px-2 py-1 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await adminFetch(`/api/admin/categories/${encodeURIComponent(c.id)}`, {
                                method: 'DELETE',
                              });
                              await Promise.all([loadDashboard(), refreshCatalogue()]);
                            }}
                            className="px-2 py-1 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 rounded cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ======================== CUSTOMERS & ENQUIRIES TAB ======================== */}
          {tab === 'customers' && (
            <div className="no-print space-y-6">
              {/* Customers */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                    Registered Customers ({data.customers.length})
                  </h2>
                  <div className="relative w-full sm:w-72">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      placeholder="Search name, email, institution..."
                      value={customerQuery}
                      onChange={(e) => setCustomerQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                    />
                  </div>
                </div>

                {filteredCustomers.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">No customers synced yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-2 pr-4">Customer</th>
                          <th className="py-2 pr-4">Institution / GSTIN</th>
                          <th className="py-2 pr-4">Phone</th>
                          <th className="py-2 pr-4">Orders</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredCustomers.map((c) => {
                          const custOrderCount = data.orders.filter((o) => o.userId === c.uid).length;
                          return (
                            <tr key={c.uid}>
                              <td className="py-3 pr-4">
                                <div className="font-semibold text-[#0F2547] dark:text-slate-100">{c.displayName}</div>
                                <div className="text-slate-500 dark:text-slate-400">{c.email}</div>
                              </td>
                              <td className="py-3 pr-4 text-slate-700 dark:text-slate-200">
                                <div>{c.institutionName || '—'}</div>
                                {c.gstNumber && (
                                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                    GST: {c.gstNumber}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 pr-4 text-slate-700 dark:text-slate-300">{c.phone || '—'}</td>
                              <td className="py-3 pr-4 font-mono font-semibold text-slate-900 dark:text-slate-100">{custOrderCount}</td>
                              <td className="py-3 pr-4">
                                <span
                                  className={`px-2 py-0.5 rounded font-medium ${
                                    c.isDisabled
                                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                      : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  }`}
                                >
                                  {c.isDisabled ? 'Disabled' : 'Active'}
                                </span>
                              </td>
                              <td className="py-3 text-right space-x-2">
                                <button
                                  type="button"
                                  onClick={() => setViewingCustomer(c)}
                                  className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  Order History
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await adminFetch(
                                      `/api/admin/customers/${encodeURIComponent(c.uid)}`,
                                      {
                                        method: 'PATCH',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ isDisabled: !c.isDisabled }),
                                      }
                                    );
                                    await loadDashboard();
                                    showToast(
                                      c.isDisabled ? 'Customer enabled.' : 'Customer disabled.',
                                      'info'
                                    );
                                  }}
                                  className={`px-2.5 py-1 rounded border cursor-pointer ${
                                    c.isDisabled
                                      ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                                      : 'border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400'
                                  }`}
                                >
                                  {c.isDisabled ? 'Enable' : 'Disable'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Enquiries */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                    Customer Enquiries &amp; Quote Requests ({data.enquiries.length})
                  </h2>
                  <select
                    value={enquiryFilter}
                    onChange={(e) =>
                      setEnquiryFilter(e.target.value as 'all' | 'new' | 'in_progress' | 'resolved')
                    }
                    className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All Enquiries</option>
                    <option value="new">New</option>
                    <option value="in_progress">In Progress</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>

                {filteredEnquiries.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">No enquiries in this view.</p>
                ) : (
                  <div className="space-y-3">
                    {filteredEnquiries.map((enq) => (
                      <div
                        key={enq.id}
                        className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="font-bold text-sm text-[#0F2547] dark:text-slate-100">{enq.subject}</div>
                            <div className="text-slate-600 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                              <Mail className="w-3.5 h-3.5 text-[#0891B2] dark:text-cyan-400" />
                              <span>{enq.name}</span> ({enq.email}
                              {enq.phone ? ` · ${enq.phone}` : ''}) ·{' '}
                              {new Date(enq.createdAt).toLocaleString('en-IN')}
                            </div>
                          </div>
                          <select
                            value={enq.status}
                            onChange={async (e) => {
                              await adminFetch(`/api/admin/enquiries/${encodeURIComponent(enq.id)}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  status: e.target.value,
                                  adminNotes: enquiryNotesMap[enq.id] || '',
                                }),
                              });
                              await loadDashboard();
                              showToast('Enquiry status updated.', 'success');
                            }}
                            className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                          >
                            <option value="new">New</option>
                            <option value="in_progress">In Progress</option>
                            <option value="resolved">Resolved</option>
                          </select>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 p-3 rounded-lg">{enq.message}</p>
                        <div className="flex flex-wrap gap-2">
                          <input
                            placeholder="Internal admin notes / follow-up details..."
                            value={enquiryNotesMap[enq.id] || ''}
                            onChange={(e) =>
                              setEnquiryNotesMap({ ...enquiryNotesMap, [enq.id]: e.target.value })
                            }
                            className="flex-1 min-w-[220px] px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await adminFetch(`/api/admin/enquiries/${encodeURIComponent(enq.id)}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  status: enq.status,
                                  adminNotes: enquiryNotesMap[enq.id] || '',
                                }),
                              });
                              await loadDashboard();
                              showToast('Enquiry notes saved.', 'success');
                            }}
                            className="px-3.5 py-1.5 font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer"
                          >
                            Save Note
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ======================== AI ASSISTANT TAB ======================== */}
          {tab === 'ai' && aiForm && (
            <div className="no-print space-y-6">
              <form
                onSubmit={handleSaveAiSettings}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                      Tharun AI Assistant Configuration
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      Controls the live customer AI assistant grounded in your live product database and store information.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('website')}
                    className="text-xs font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    Update Store Contact &amp; Info
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <label className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiForm.enabled}
                      onChange={(e) => setAiForm({ ...aiForm, enabled: e.target.checked })}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold text-[#0F2547] dark:text-slate-100">Enable AI Assistant Widget</div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                        When disabled, the AI chat widget is hidden on the storefront and chat requests are rejected.
                      </div>
                    </div>
                  </label>

                  <label className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiForm.strictVerifiedOnly}
                      onChange={(e) =>
                        setAiForm({ ...aiForm, strictVerifiedOnly: e.target.checked })
                      }
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold text-[#0F2547] dark:text-slate-100">
                        Strict Verified Catalogue Mode
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                        Prevents AI from quoting sample or unverified prices/stock; requires live verified items only.
                      </div>
                    </div>
                  </label>
                </div>

                <div className="text-xs">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Custom AI Instructions &amp; Guidance
                  </label>
                  <textarea
                    rows={4}
                    value={aiForm.customInstructions}
                    onChange={(e) =>
                      setAiForm({ ...aiForm, customInstructions: e.target.value })
                    }
                    placeholder="Add store-specific guidance (e.g., institutional quotation rules, Kadapa pickup timings, bulk discount instructions)..."
                    className="w-full px-3.5 py-2.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingAi}
                  className="px-5 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
                >
                  {savingAi ? 'Saving...' : 'Save AI Settings'}
                </button>
              </form>

              {/* Unanswered Questions */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                  Unanswered Customer Questions ({data.unansweredQuestions.length})
                </h3>
                {data.unansweredQuestions.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No unanswered AI questions logged yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.unansweredQuestions.map((q) => (
                      <div
                        key={q.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[#0F2547] dark:text-slate-100">{q.question}</div>
                          <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                            Logged {new Date(q.createdAt).toLocaleString('en-IN')} · Status:{' '}
                            <span
                              className={
                                q.status === 'resolved'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : 'text-amber-700 dark:text-amber-400 font-semibold'
                              }
                            >
                              {q.status}
                            </span>
                          </div>
                        </div>
                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              startNewProduct(q.question.slice(0, 60));
                              setTab('products');
                            }}
                            className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Add Matching Product
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await adminFetch(
                                `/api/admin/ai/questions/${encodeURIComponent(q.id)}`,
                                {
                                  method: 'PATCH',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({
                                    status: q.status === 'resolved' ? 'open' : 'resolved',
                                  }),
                                }
                              );
                              await loadDashboard();
                            }}
                            className="px-2.5 py-1 bg-[#0F2547] dark:bg-cyan-600 text-white rounded cursor-pointer"
                          >
                            {q.status === 'resolved' ? 'Reopen' : 'Mark Resolved'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ======================== BACKUPS & CLOUD STORAGE TAB ======================== */}
          {tab === 'backups' && (
            <BackupsTab
              adminFetch={adminFetch}
              showToast={showToast}
              onRestored={async () => {
                await loadDashboard();
                await refreshCatalogue();
              }}
            />
          )}

          {/* ======================== SECURITY & AUDIT LOGS TAB ======================== */}
          {tab === 'security' && (
            <div className="no-print space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-center gap-2 text-[#0F2547] dark:text-slate-100">
                    <KeyRound className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
                    <h2 className="font-display text-base font-bold">
                      Admin Account Settings
                    </h2>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Update your administrator username, sign-in email, or password. Current password verification is required before any changes are applied.
                  </p>

                  {adminAuth.mode === 'env' && (
                    <div className="p-3 bg-cyan-50/70 dark:bg-cyan-950/30 border border-cyan-200 dark:border-cyan-800 rounded-xl text-[11px] text-slate-700 dark:text-slate-300">
                      Currently signed in with initial environment credentials. Saving below upgrades and persists your custom username, email, and password in the store&apos;s admin account database.
                    </div>
                  )}

                  <form onSubmit={handleUpdateAdminAccount} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Administrator Username
                      </label>
                      <input
                        type="text"
                        value={accountUsername}
                        onChange={(e) => setAccountUsername(e.target.value)}
                        placeholder="e.g. tharun_admin (3–40 chars)"
                        className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Administrator Email
                      </label>
                      <input
                        required
                        type="email"
                        value={accountEmail}
                        onChange={(e) => setAccountEmail(e.target.value)}
                        placeholder="admin@tharunscientifics.in"
                        className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Current Password <span className="text-rose-600">*</span>
                      </label>
                      <input
                        required
                        type="password"
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder="Verify your current password"
                        className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        New Password <span className="font-normal text-slate-400">(optional, min 8 chars)</span>
                      </label>
                      <input
                        minLength={newPassword ? 8 : undefined}
                        type="password"
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Leave blank to keep current password"
                        className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Confirm New Password
                      </label>
                      <input
                        minLength={newPassword ? 8 : undefined}
                        required={Boolean(newPassword)}
                        type="password"
                        autoComplete="new-password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="Re-enter new password if changing"
                        className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={savingAccount}
                      className="px-4 py-2 font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer disabled:opacity-60"
                    >
                      {savingAccount ? 'Saving Credentials...' : 'Save Account Settings'}
                    </button>
                  </form>
                </div>

                <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                      Security Audit Logs
                    </h2>
                    <input
                      placeholder="Filter logs..."
                      value={auditQuery}
                      onChange={(e) => setAuditQuery(e.target.value)}
                      className="px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                    />
                  </div>
                  <div className="overflow-x-auto max-h-96 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-2 pr-3">Time</th>
                          <th className="py-2 pr-3">Actor</th>
                          <th className="py-2 pr-3">Action</th>
                          <th className="py-2">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredAuditLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="py-2 pr-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {new Date(log.createdAt).toLocaleString('en-IN')}
                            </td>
                            <td className="py-2 pr-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">{log.actorEmail}</td>
                            <td className="py-2 pr-3">
                              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-mono text-[10px]">
                                {log.action}
                              </span>
                            </td>
                            <td className="py-2 text-slate-700 dark:text-slate-300">{log.details}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ======================== EDIT / ADD PRODUCT MODAL ======================== */}
      {editingProduct && data && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                Edit / Create Product
              </h2>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Product Name</label>
                <input
                  required
                  value={editingProduct.name}
                  onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  SKU (Auto-generated if left blank)
                </label>
                <input
                  value={editingProduct.sku}
                  onChange={(e) => setEditingProduct({ ...editingProduct, sku: e.target.value })}
                  placeholder="Leave blank to auto-generate unique SKU"
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Code 128 Barcode (Auto-generated if blank)
                </label>
                <input
                  value={editingProduct.barcode || ''}
                  onChange={(e) => setEditingProduct({ ...editingProduct, barcode: e.target.value })}
                  placeholder="Leave blank to auto-generate unique Code 128"
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
                {editingProduct.barcode && (
                  <div className="mt-2 flex items-center gap-3">
                    <Code128Barcode value={editingProduct.barcode} height={32} />
                    <button
                      type="button"
                      onClick={() => handlePrintProductLabel(editingProduct, 1)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <Printer className="w-3 h-3" />
                      Print Sticker
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Brand</label>
                <input
                  required
                  value={editingProduct.brand}
                  onChange={(e) => setEditingProduct({ ...editingProduct, brand: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  HSN / SAC Code (For GST Invoice)
                </label>
                <input
                  value={editingProduct.hsnCode || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, hsnCode: e.target.value })
                  }
                  placeholder="e.g. 90279090 or 70179090"
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Category</label>
                <select
                  value={editingProduct.categoryId}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, categoryId: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  {data.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Price (INR, Excl. GST)</label>
                <input
                  required
                  type="number"
                  min={0}
                  step="0.01"
                  value={editingProduct.priceInr}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, priceInr: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  GST Rate (%)
                </label>
                <div className="flex gap-2">
                  <select
                    value={
                      customGstMode || !isStandardGstRate(normalizeGstRate(editingProduct.gstRate, 18))
                        ? 'custom'
                        : String(normalizeGstRate(editingProduct.gstRate, 18))
                    }
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setCustomGstMode(true);
                      } else {
                        setCustomGstMode(false);
                        setEditingProduct({
                          ...editingProduct,
                          gstRate: Number(e.target.value),
                        });
                      }
                    }}
                    className="flex-1 px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    {STANDARD_GST_RATES.map((rate) => (
                      <option key={rate} value={String(rate)}>
                        {rate}% GST
                      </option>
                    ))}
                    <option value="custom">Custom (%)</option>
                  </select>
                  {(customGstMode || !isStandardGstRate(normalizeGstRate(editingProduct.gstRate, 18))) && (
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      placeholder="%"
                      value={editingProduct.gstRate ?? 18}
                      onChange={(e) =>
                        setEditingProduct({
                          ...editingProduct,
                          gstRate: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-24 px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  )}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Delivery Charge (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editingProduct.deliveryChargeInr ?? 0}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      deliveryChargeInr: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  disabled={Boolean(editingProduct.freeDelivery)}
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 disabled:opacity-50"
                />
                {editingProduct.freeDelivery && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">
                    Free Delivery enabled — contributes ₹0 to order delivery.
                  </p>
                )}
              </div>
              <div className="flex items-center sm:pt-5">
                <label className="inline-flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer w-full">
                  <input
                    type="checkbox"
                    checked={Boolean(editingProduct.freeDelivery)}
                    onChange={(e) =>
                      setEditingProduct({
                        ...editingProduct,
                        freeDelivery: e.target.checked,
                      })
                    }
                  />
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Free Delivery (₹0 charge)
                  </span>
                </label>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Stock Quantity</label>
                <input
                  required
                  type="number"
                  min={0}
                  value={editingProduct.stockQuantity}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      stockQuantity: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Availability Status</label>
                <select
                  value={editingProduct.availability}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      availability: e.target.value as Product['availability'],
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="in_stock">In Stock</option>
                  <option value="low_stock">Low Stock</option>
                  <option value="unconfirmed">Stock Unconfirmed</option>
                  <option value="out_of_stock">Out of Stock</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Packaging Size</label>
                <input
                  value={editingProduct.packagingSize || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, packagingSize: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Safety Classification
                </label>
                <select
                  value={editingProduct.safetyClass}
                  onChange={(e) => {
                    const nextClass = e.target.value as SafetyClassification;
                    setEditingProduct({
                      ...editingProduct,
                      safetyClass: nextClass,
                      requiresDocumentation:
                        nextClass === 'restricted' ? true : editingProduct.requiresDocumentation,
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="standard">Standard</option>
                  <option value="hazardous">Hazardous</option>
                  <option value="restricted">Restricted / Controlled</option>
                </select>
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Description</label>
              <textarea
                rows={3}
                value={editingProduct.description}
                onChange={(e) =>
                  setEditingProduct({ ...editingProduct, description: e.target.value })
                }
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            {/* Multiple Product Images */}
            <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0F2547] dark:text-slate-100">
                  Product Gallery Images ({editingProduct.images?.length || 0}/8)
                </span>
                <label className="px-3 py-1.5 font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer">
                  {uploadingImages ? 'Uploading...' : 'Upload Images'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    disabled={uploadingImages}
                    onChange={(e) => {
                      handleUploadProductImages(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>
              <div className="flex gap-2">
                <input
                  placeholder="Or paste image URL..."
                  value={imageUrlDraft}
                  onChange={(e) => setImageUrlDraft(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!imageUrlDraft.trim()) return;
                    setEditingProduct({
                      ...editingProduct,
                      images: [...(editingProduct.images || []), imageUrlDraft.trim()].slice(0, 8),
                    });
                    setImageUrlDraft('');
                  }}
                  className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer"
                >
                  Add URL
                </button>
              </div>
              {editingProduct.images && editingProduct.images.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {editingProduct.images.map((url, idx) => (
                    <div key={idx} className="relative w-16 h-16 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                      <img src={url} alt="" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() =>
                          setEditingProduct({
                            ...editingProduct,
                            images: editingProduct.images?.filter((_, i) => i !== idx),
                          })
                        }
                        className="absolute top-0.5 right-0.5 bg-rose-600 text-white rounded-full p-0.5 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Specifications */}
            <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-2.5 text-xs">
              <div className="font-semibold text-[#0F2547] dark:text-slate-100">Technical Specifications</div>
              <div className="flex flex-wrap gap-2">
                <input
                  placeholder="Spec Key (e.g., Capacity)"
                  value={specDraftKey}
                  onChange={(e) => setSpecDraftKey(e.target.value)}
                  className="flex-1 min-w-[140px] px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
                <input
                  placeholder="Spec Value (e.g., 250 mL)"
                  value={specDraftVal}
                  onChange={(e) => setSpecDraftVal(e.target.value)}
                  className="flex-1 min-w-[140px] px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!specDraftKey.trim() || !specDraftVal.trim()) return;
                    setEditingProduct({
                      ...editingProduct,
                      specifications: {
                        ...(editingProduct.specifications || {}),
                        [specDraftKey.trim()]: specDraftVal.trim(),
                      },
                    });
                    setSpecDraftKey('');
                    setSpecDraftVal('');
                  }}
                  className="px-3 py-1.5 bg-[#0F2547] dark:bg-cyan-600 text-white rounded font-semibold cursor-pointer"
                >
                  Add Spec
                </button>
              </div>
              {Object.entries(editingProduct.specifications || {}).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between bg-white dark:bg-slate-900 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200">
                  <span>
                    <span className="font-semibold">{k}:</span> {v}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSpecs = { ...(editingProduct.specifications || {}) };
                      delete nextSpecs[k];
                      setEditingProduct({ ...editingProduct, specifications: nextSpecs });
                    }}
                    className="text-rose-600 dark:text-rose-400 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(editingProduct.isFeatured)}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, isFeatured: e.target.checked })
                  }
                />
                Featured
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(editingProduct.isBestSeller)}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, isBestSeller: e.target.checked })
                  }
                />
                Best Seller
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(editingProduct.isNewArrival)}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, isNewArrival: e.target.checked })
                  }
                />
                New Arrival
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(editingProduct.isOffer)}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, isOffer: e.target.checked })
                  }
                />
                Special Offer
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProduct}
                className="px-5 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer"
              >
                {savingProduct ? 'Saving...' : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================== ORDER DETAIL & TRACKING MODAL ======================== */}
      {selectedOrder && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                    Order #{selectedOrder.orderNumber}
                  </h2>
                  {selectedOrder.isDeleted && (
                    <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 font-semibold text-[11px]">
                      Archived / Soft Deleted
                    </span>
                  )}
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Placed {new Date(selectedOrder.createdAt).toLocaleString('en-IN')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedOrder.isDeleted && (
              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-2 text-rose-900 dark:text-rose-200">
                <div>
                  <div className="font-semibold">
                    Archived by {selectedOrder.deletedBy || 'admin'}{' '}
                    {selectedOrder.deletedAt
                      ? `on ${new Date(selectedOrder.deletedAt).toLocaleString('en-IN')}`
                      : ''}
                  </div>
                  {selectedOrder.deleteReason && (
                    <div className="text-[11px] opacity-90">Reason: {selectedOrder.deleteReason}</div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={restoringOrderId === selectedOrder.id}
                  onClick={() => handleRestoreOrder(selectedOrder)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {restoringOrderId === selectedOrder.id ? 'Restoring...' : 'Restore Order'}
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200">
              <div>
                <div className="font-semibold text-[#0F2547] dark:text-slate-100 mb-1">Customer Details</div>
                <div>{selectedOrder.customerName}</div>
                <div className="text-slate-600 dark:text-slate-400">{selectedOrder.customerEmail}</div>
                <div className="text-slate-600 dark:text-slate-400">{selectedOrder.customerPhone}</div>
              </div>
              <div>
                <div className="font-semibold text-[#0F2547] dark:text-slate-100 mb-1">Delivery Address</div>
                <div>{selectedOrder.shippingAddress.line1}</div>
                {selectedOrder.shippingAddress.line2 && (
                  <div>{selectedOrder.shippingAddress.line2}</div>
                )}
                <div>
                  {selectedOrder.shippingAddress.city}, {selectedOrder.shippingAddress.state} -{' '}
                  {selectedOrder.shippingAddress.pinCode}
                </div>
              </div>
            </div>

            {selectedOrder.complianceDocumentRef && (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-950 dark:text-amber-200">
                <span className="font-semibold">Compliance Documentation Reference:</span>{' '}
                {selectedOrder.complianceDocumentRef}
              </div>
            )}

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                  <tr>
                    <th className="p-2.5">Item</th>
                    <th className="p-2.5">Qty</th>
                    <th className="p-2.5 text-right">GST</th>
                    <th className="p-2.5 text-right">Taxable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedOrder.items.map((item, i) => (
                    <tr key={i}>
                      <td className="p-2.5">
                        <div className="font-medium text-[#0F2547] dark:text-slate-100">{item.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{item.sku}</div>
                      </td>
                      <td className="p-2.5 font-mono text-slate-700 dark:text-slate-300">{item.quantity}</td>
                      <td className="p-2.5 text-right font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {typeof item.gstRate === 'number'
                          ? `${item.gstRate}% (${formatInr(item.gstAmountInr ?? 0)})`
                          : '—'}
                      </td>
                      <td className="p-2.5 text-right font-mono text-slate-900 dark:text-slate-100">{formatInr(item.lineTotalInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 space-y-1 text-right font-mono text-slate-700 dark:text-slate-300">
                <div>Product Subtotal: {formatInr(selectedOrder.subtotalInr)}</div>
                <div>Product-wise GST: {formatInr(selectedOrder.gstInr)}</div>
                {selectedOrder.gstBreakdown && selectedOrder.gstBreakdown.length > 0 && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {selectedOrder.gstBreakdown.map((slab) => (
                      <div key={slab.gstRate}>
                        GST @ {slab.gstRate}%: {formatInr(slab.gstAmountInr)}
                      </div>
                    ))}
                  </div>
                )}
                <div>
                  Delivery Charges:{' '}
                  {selectedOrder.deliveryChargeInr === 0 ? 'Free Delivery' : formatInr(selectedOrder.deliveryChargeInr)}
                </div>
                {typeof selectedOrder.roundOffInr === 'number' && selectedOrder.roundOffInr !== 0 && (
                  <div>
                    Round Off: {selectedOrder.roundOffInr > 0 ? '+' : '-'}
                    {formatInr(Math.abs(selectedOrder.roundOffInr))}
                  </div>
                )}
                <div className="font-bold text-sm text-[#0F2547] dark:text-slate-100">
                  Final Grand Total: {formatInr(selectedOrder.totalInr)}
                </div>
              </div>
            </div>

            {/* Payment Proof & Manual Verification Section (Separate from Order Fulfillment Status) */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                    Payment Proof &amp; Manual Verification
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Method: {formatPaymentMethodLabel(selectedOrder.paymentMethod)}
                    {selectedOrder.paymentReferenceId
                      ? ` · UTR / Ref: ${selectedOrder.paymentReferenceId}`
                      : ''}
                    {selectedOrder.paymentProofUploadedAt
                      ? ` · Proof uploaded ${new Date(selectedOrder.paymentProofUploadedAt).toLocaleString('en-IN')}`
                      : ''}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-md font-semibold text-xs ${
                    selectedOrder.paymentStatus === 'paid_verified'
                      ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                      : selectedOrder.paymentStatus === 'payment_rejected'
                      ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300'
                      : selectedOrder.paymentStatus === 'payment_verification_pending'
                      ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  Payment: {formatPaymentStatusLabel(selectedOrder.paymentStatus)}
                </span>
              </div>

              {selectedOrder.paymentProofUrl ? (
                <div className="space-y-2">
                  {orderProofLoading && (
                    <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500">
                      Loading customer payment screenshot...
                    </div>
                  )}
                  {orderProofError && (
                    <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
                      {orderProofError}
                    </div>
                  )}
                  {orderProofBlobUrl && (
                    <div className="space-y-2">
                      <img
                        src={orderProofBlobUrl}
                        alt={`Payment proof for order #${selectedOrder.orderNumber}`}
                        className="max-h-72 w-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white object-contain"
                      />
                      <a
                        href={orderProofBlobUrl}
                        download={`payment-proof-${selectedOrder.orderNumber}.png`}
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Screenshot
                      </a>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                  No payment screenshot uploaded for this order.
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Verification Note (visible to customer)
                </label>
                <input
                  value={paymentVerifyNoteDraft}
                  onChange={(e) => setPaymentVerifyNoteDraft(e.target.value)}
                  placeholder="e.g. Verified UTR on SBI statement or Screenshot amount did not match"
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={verifyingOrderPayment}
                  onClick={() => handleManualPaymentDecision(selectedOrder.id, 'paid_verified')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Mark Payment Confirmed
                </button>
                <button
                  type="button"
                  disabled={verifyingOrderPayment}
                  onClick={() => handleManualPaymentDecision(selectedOrder.id, 'payment_rejected')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-semibold cursor-pointer disabled:opacity-60"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Reject Payment
                </button>
                {selectedOrder.paymentStatus !== 'payment_verification_pending' && (
                  <button
                    type="button"
                    disabled={verifyingOrderPayment}
                    onClick={() =>
                      handleManualPaymentDecision(selectedOrder.id, 'payment_verification_pending')
                    }
                    className="px-3 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-lg font-medium cursor-pointer"
                  >
                    Set Verification Pending
                  </button>
                )}
                <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-auto">
                  Updating payment status keeps order status ({selectedOrder.status}) independent.
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Order Fulfillment Status</label>
                <select
                  value={orderStatusDraft}
                  onChange={(e) => setOrderStatusDraft(e.target.value as OrderStatus)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  {ORDER_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Payment Status</label>
                <select
                  value={orderPayDraft}
                  onChange={(e) => setOrderPayDraft(e.target.value as PaymentStatus)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="payment_verification_pending">Payment Verification Pending</option>
                  <option value="paid_verified">Confirmed</option>
                  <option value="payment_rejected">Rejected</option>
                  <option value="pending_cod">Pending COD</option>
                  <option value="quote_requested">Quote / PO Requested</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tracking Number
                </label>
                <input
                  value={trackingNumberDraft}
                  onChange={(e) => setTrackingNumberDraft(e.target.value)}
                  placeholder="e.g., DTDC-9823412"
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Carrier Name</label>
                <input
                  value={carrierDraft}
                  onChange={(e) => setCarrierDraft(e.target.value)}
                  placeholder="e.g., DTDC / Professional Courier"
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap gap-2">
                {!selectedOrder.isDeleted && selectedOrder.status === 'Pending' && (
                  <button
                    type="button"
                    disabled={savingOrder}
                    onClick={() => handleSaveOrderUpdate(selectedOrder.id, 'Confirmed')}
                    className="px-3 py-2 bg-emerald-700 text-white rounded-lg font-semibold cursor-pointer"
                  >
                    Confirm Order
                  </button>
                )}
                {!selectedOrder.isDeleted && selectedOrder.status !== 'Cancelled' && (
                  <button
                    type="button"
                    disabled={savingOrder}
                    onClick={() => handleSaveOrderUpdate(selectedOrder.id, 'Cancelled')}
                    className="px-3 py-2 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 rounded-lg font-semibold cursor-pointer"
                  >
                    Reject / Cancel
                  </button>
                )}
                {!selectedOrder.isDeleted && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingInvoiceOrder(selectedOrder);
                      setSelectedOrder(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#0891B2] dark:border-cyan-500 text-[#0891B2] dark:text-cyan-300 rounded-lg font-semibold cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Invoice Details
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPrintingOrder(selectedOrder);
                    setSelectedOrder(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  View Invoice
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadAdminInvoicePdf(selectedOrder)}
                  disabled={downloadingInvoicePdfId === selectedOrder.id}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#0891B2] hover:bg-cyan-700 text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingInvoicePdfId === selectedOrder.id ? 'Generating...' : 'Download PDF'}
                </button>
                {!selectedOrder.isDeleted && (
                  <button
                    type="button"
                    onClick={() => {
                      setOrderDeleteTarget(selectedOrder);
                      setOrderDeleteReason('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 rounded-lg font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Archive / Delete
                  </button>
                )}
              </div>

              {!selectedOrder.isDeleted && (
                <button
                  type="button"
                  disabled={savingOrder}
                  onClick={() => handleSaveOrderUpdate(selectedOrder.id)}
                  className="inline-flex items-center gap-1.5 px-5 py-2 bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg font-semibold cursor-pointer"
                >
                  <Truck className="w-3.5 h-3.5" />
                  {savingOrder ? 'Saving...' : 'Save Order Update'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================== PRODUCT DELETE CONFIRMATION MODAL ======================== */}
      {productDeleteTarget && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/80 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 text-rose-700 dark:text-rose-400">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                  Delete Product Permanently?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setProductDeleteTarget(null)}
                disabled={deletingProductId === productDeleteTarget.id}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1 text-slate-700 dark:text-slate-200">
              <div>
                <strong>Product:</strong> {productDeleteTarget.name}
              </div>
              <div>
                <strong>SKU:</strong> <span className="font-mono">{productDeleteTarget.sku}</span> ·{' '}
                <strong>Category:</strong> {productDeleteTarget.categoryName}
              </div>
              <div>
                <strong>Attached Media:</strong> {(productDeleteTarget.images || []).length} product image
                {(productDeleteTarget.images || []).length === 1 ? '' : 's'}
              </div>
            </div>

            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Deleting this product removes its record from Firestore and cleans up exclusive product images/files in Cloudflare R2. Shared images used by other products and historical orders or invoices are automatically preserved.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductDeleteTarget(null)}
                disabled={deletingProductId === productDeleteTarget.id}
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleConfirmDeleteProduct(productDeleteTarget)}
                disabled={deletingProductId === productDeleteTarget.id}
                className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-semibold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {deletingProductId === productDeleteTarget.id
                  ? 'Deleting & Cleaning R2...'
                  : 'Confirm Delete Product'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================== ORDER SOFT-DELETE CONFIRMATION MODAL ======================== */}
      {orderDeleteTarget && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSoftDeleteOrder}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 text-rose-700 dark:text-rose-400">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                  Archive Order #{orderDeleteTarget.orderNumber}?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOrderDeleteTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1 text-slate-700 dark:text-slate-200">
              <div>
                <strong>Customer:</strong> {orderDeleteTarget.customerName}
              </div>
              <div>
                <strong>Invoice:</strong>{' '}
                <span className="font-mono">
                  {orderDeleteTarget.invoiceNumber || orderDeleteTarget.orderNumber}
                </span>{' '}
                · <strong>Total:</strong> {formatInr(orderDeleteTarget.totalInr)}
              </div>
            </div>

            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              This archives the order from active customer &amp; storefront lists while keeping the order and its invoice safely recoverable under{' '}
              <strong>Archived / Deleted</strong> orders.
            </p>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Archive Reason (Optional)
              </label>
              <input
                value={orderDeleteReason}
                onChange={(e) => setOrderDeleteReason(e.target.value)}
                placeholder="e.g., Duplicate test order or cancelled by customer"
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOrderDeleteTarget(null)}
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deletingOrder}
                className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-semibold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {deletingOrder ? 'Archiving...' : 'Confirm Archive Order'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================== CUSTOMER ORDER HISTORY MODAL ======================== */}
      {viewingCustomer && data && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
                  Order History — {viewingCustomer.displayName}
                </h3>
                <div className="text-slate-500 dark:text-slate-400">{viewingCustomer.email}</div>
              </div>
              <button
                type="button"
                onClick={() => setViewingCustomer(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {data.orders.filter((o) => o.userId === viewingCustomer.uid).length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400 py-4">This customer has not placed any orders yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.orders
                  .filter((o) => o.userId === viewingCustomer.uid)
                  .map((o) => (
                    <div key={o.id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-mono font-bold text-[#0F2547] dark:text-slate-100">#{o.orderNumber}</div>
                        <div className="text-slate-500 dark:text-slate-400">
                          {new Date(o.createdAt).toLocaleString('en-IN')} · {o.status}
                        </div>
                      </div>
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{formatInr(o.totalInr)}</div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================== BANNER / CATEGORY MINI MODALS ======================== */}
      {bannerDraft && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBanner}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs"
          >
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Edit Homepage Banner
            </h3>
            <input
              required
              placeholder="Banner Title"
              value={bannerDraft.title}
              onChange={(e) => setBannerDraft({ ...bannerDraft, title: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <textarea
              required
              rows={2}
              placeholder="Subtitle"
              value={bannerDraft.subtitle}
              onChange={(e) => setBannerDraft({ ...bannerDraft, subtitle: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <input
              placeholder="CTA Button Label"
              value={bannerDraft.ctaLabel}
              onChange={(e) => setBannerDraft({ ...bannerDraft, ctaLabel: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={bannerDraft.isActive}
                onChange={(e) => setBannerDraft({ ...bannerDraft, isActive: e.target.checked })}
              />
              Active Banner
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBannerDraft(null)}
                className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-[#0F2547] dark:bg-cyan-600 text-white font-semibold rounded-lg cursor-pointer"
              >
                Save Banner
              </button>
            </div>
          </form>
        </div>
      )}

      {categoryDraft && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCategory}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs"
          >
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Edit Product Category
            </h3>
            <input
              required
              placeholder="Category Name"
              value={categoryDraft.name}
              onChange={(e) => setCategoryDraft({ ...categoryDraft, name: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <textarea
              rows={2}
              placeholder="Description"
              value={categoryDraft.description || ''}
              onChange={(e) =>
                setCategoryDraft({ ...categoryDraft, description: e.target.value })
              }
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <div className="flex items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={categoryDraft.isActive}
                  onChange={(e) =>
                    setCategoryDraft({ ...categoryDraft, isActive: e.target.checked })
                  }
                />
                Active
              </label>
              <input
                type="number"
                value={categoryDraft.displayOrder}
                onChange={(e) =>
                  setCategoryDraft({
                    ...categoryDraft,
                    displayOrder: Number(e.target.value) || 0,
                  })
                }
                className="w-24 px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                placeholder="Order"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCategoryDraft(null)}
                className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-[#0F2547] dark:bg-cyan-600 text-white font-semibold rounded-lg cursor-pointer"
              >
                Save Category
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================== PRINTABLE A4 INVOICE MODAL ======================== */}
      {printingOrder && data && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[94vh] overflow-y-auto">
            <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <span className="font-display font-bold text-[#0F2547]">
                {printingOrder.isOfflineInvoice ? 'Offline Counter Invoice Preview' : 'Invoice Preview'} — #
                {printingOrder.invoiceNumber || printingOrder.orderNumber}
              </span>
              <div className="flex flex-wrap gap-2">
                {!printingOrder.isOfflineInvoice && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingInvoiceOrder(printingOrder);
                      setPrintingOrder(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Invoice
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownloadAdminInvoicePdf(printingOrder)}
                  disabled={downloadingInvoicePdfId === printingOrder.id}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#0891B2] hover:bg-cyan-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingInvoicePdfId === printingOrder.id
                    ? 'Generating PDF...'
                    : 'Download PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#0F2547] text-white rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print A4
                </button>
                <button
                  type="button"
                  onClick={() => setPrintingOrder(null)}
                  className="px-3 py-1.5 text-xs border border-slate-300 text-slate-700 rounded-lg cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            <TaxInvoiceDocument
              order={printingOrder}
              settings={data.settings}
              websiteContent={data.websiteContent}
            />
          </div>
        </div>
      )}

      {/* ======================== EDIT INVOICE MODAL ======================== */}
      {editingInvoiceOrder && data && (
        <InvoiceEditorModal
          order={editingInvoiceOrder}
          settings={data.settings}
          adminFetch={adminFetch}
          onClose={() => setEditingInvoiceOrder(null)}
          onSaved={async (updatedOrder) => {
            await loadDashboard();
            setPrintingOrder(updatedOrder);
          }}
          showToast={showToast}
        />
      )}

      {/* ======================== QUICK OFFLINE SALE MODAL ======================== */}
      {data && (
        <QuickOfflineSaleModal
          open={quickSaleOpen}
          onClose={() => setQuickSaleOpen(false)}
          inventory={data.inventory || []}
          products={data.products || []}
          offlineSales={data.offlineSales || []}
          initialMode={quickSaleMode}
          initialProductId={quickSaleProductId}
          adminEmail={adminAuth.adminEmail || ''}
          adminUsername={adminAuth.adminUsername || ''}
          adminFetch={adminFetch}
          onSaleRecorded={async () => {
            await Promise.all([loadDashboard(), refreshCatalogue()]);
          }}
          onOpenInvoice={handleOpenOfflineSaleInvoice}
          showToast={showToast}
        />
      )}

      {/* ======================== BARCODE SCAN ACTION MODAL ======================== */}
      {data && (
        <BarcodeScanActionModal
          open={barcodeScanOpen}
          onClose={() => {
            setBarcodeScanOpen(false);
            setBarcodeScanAutoCamera(false);
          }}
          initialIdentifier={barcodeScanInitialCode}
          autoStartCamera={barcodeScanAutoCamera}
          inventory={data.inventory || []}
          products={data.products || []}
          adminFetch={adminFetch}
          onInventoryUpdated={async () => {
            await Promise.all([loadDashboard(), refreshCatalogue()]);
          }}
          onEditProduct={(product) => {
            setBarcodeScanOpen(false);
            setBarcodeScanAutoCamera(false);
            setEditingProduct(product);
          }}
          onStartQuickSale={(product) => {
            setBarcodeScanOpen(false);
            setBarcodeScanAutoCamera(false);
            openQuickSale('sale', product.id);
          }}
          onOpenInvoice={handleOpenOfflineSaleInvoice}
          onPrintSingleLabel={(product) => handlePrintProductLabel(product, 1)}
          showToast={showToast}
        />
      )}

      {/* ======================== INLINE BARCODE STICKER PDF PREVIEW ======================== */}
      {barcodePdfPreview && (
        <div className="no-print fixed inset-0 z-[60] bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#0F2547] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">Printable Barcode Sticker PDF</div>
                <div className="text-[11px] text-slate-300 truncate">{barcodePdfPreview.title}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={barcodePdfPreview.url}
                  download="tharun-barcode-sticker.pdf"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </a>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      singleBarcodePdfIframeRef.current?.contentWindow?.focus();
                      singleBarcodePdfIframeRef.current?.contentWindow?.print();
                    } catch {
                      showToast('Use Download PDF to save or print this sticker.', 'info');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(barcodePdfPreview.url);
                    setBarcodePdfPreview(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <iframe
              ref={singleBarcodePdfIframeRef}
              src={barcodePdfPreview.url}
              title="Barcode Sticker PDF"
              className="w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
