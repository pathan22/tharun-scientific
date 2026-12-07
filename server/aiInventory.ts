import crypto from 'crypto';
import {
  type FunctionDeclaration,
  type GenerateContentResponse,
  Type,
} from '@google/genai';
import { getDataStore } from './dataStore.ts';
import {
  generateContentWithFallback,
  getServerGeminiClient,
  normalizeChatHistory,
} from './aiUtils.ts';
import {
  getInventoryByProductOrSku,
  getInventorySummary,
  listInventoryWithProducts,
  listStockMovements,
  type InventoryOperation,
} from './inventory.ts';
import { normalizeDeliveryCharge, normalizeGstRate, roundCurrency } from '../src/utils/pricing.ts';
import type {
  AiAdminAction,
  AiInvoiceReference,
  AiStockProposal,
  InventoryItem,
  OfflineSaleRecord,
  Order,
  OrderStatus,
  Product,
  StockMovement,
} from '../src/types/store.ts';

const VALID_ORDER_STATUSES: OrderStatus[] = [
  'Pending',
  'Confirmed',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
];

function toIstDateKey(input?: string | Date): string {
  const dt = input ? new Date(input) : new Date();
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

function formatOrderInvoiceRef(o: Order): AiInvoiceReference {
  return {
    kind: 'online_order',
    targetId: o.id,
    invoiceNumber: (o.invoiceNumber || o.orderNumber).trim(),
    referenceNumber: o.orderNumber,
    date: o.invoiceDate || o.createdAt,
    customerName: o.customerName,
    totalInr: o.totalInr,
    taxInr: o.gstInr,
    status: o.isDeleted ? `${o.status} (Archived)` : o.status,
    pdfUrl: `/api/admin/orders/${encodeURIComponent(o.id)}/invoice.pdf`,
  };
}

function formatOfflineInvoiceRef(s: OfflineSaleRecord): AiInvoiceReference {
  return {
    kind: 'offline_sale',
    targetId: s.id,
    invoiceNumber: (s.invoiceNumber || s.receiptNumber).trim(),
    referenceNumber: s.receiptNumber,
    date: s.invoiceDate || s.createdAt,
    customerName: (s.customerName || '').trim() || 'Counter Sale Customer',
    totalInr: s.finalTotalInr ?? s.totalAmountInr,
    taxInr: s.gstInr ?? 0,
    status: s.invoiceNumber ? 'Invoiced' : 'Receipt Only',
    pdfUrl: `/api/admin/offline-sales/${encodeURIComponent(s.id)}/invoice.pdf`,
  };
}

function matchOrderQuery(order: Order, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const normalizedNum = q.replace(/^#/, '');
  const fields = [
    order.id,
    order.orderNumber,
    order.invoiceNumber || '',
    order.customerName,
    order.customerEmail,
    order.customerPhone,
    order.billingName || '',
  ]
    .join(' ')
    .toLowerCase();
  if (fields.includes(q) || fields.includes(normalizedNum)) return true;
  const digitsOnly = normalizedNum.replace(/\D/g, '');
  if (digitsOnly) {
    const orderDigits = order.orderNumber.replace(/\D/g, '');
    const invDigits = (order.invoiceNumber || '').replace(/\D/g, '');
    if (orderDigits.endsWith(digitsOnly) || invDigits.endsWith(digitsOnly)) return true;
  }
  return false;
}

const queryInventoryTool: FunctionDeclaration = {
  name: 'query_inventory',
  description:
    'Search live Tharun Scientific product catalogue, prices, GST rates, packaging sizes, SKU, low-stock items, or reserved stock counts.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'Product name, SKU, brand, or "all" for catalogue summary.' },
      brand: { type: Type.STRING, description: 'Optional brand filter.' },
      category: { type: Type.STRING, description: 'Optional category filter.' },
      status: {
        type: Type.STRING,
        description: 'Optional stock status filter: in_stock, low_stock, out_of_stock, unconfirmed, or all.',
      },
      limit: { type: Type.NUMBER, description: 'Maximum items to return (default 20).' },
    },
  },
};

const getRecentMovementsTool: FunctionDeclaration = {
  name: 'get_recent_stock_movements',
  description:
    'Inspect recent inventory stock movements, offline sales deductions, returns, or spreadsheet import history.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      productIdOrSku: { type: Type.STRING, description: 'Optional product ID or SKU to filter movements.' },
      limit: { type: Type.NUMBER, description: 'Max number of movements to return (default 15).' },
    },
  },
};

const proposeStockChangeTool: FunctionDeclaration = {
  name: 'propose_stock_change',
  description:
    'Create a pending stock adjustment proposal for admin confirmation. NEVER directly modifies stock; the admin must click Confirm Stock Update in the UI.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      productIdOrSku: { type: Type.STRING, description: 'Exact SKU or product ID of an existing product.' },
      operation: {
        type: Type.STRING,
        description:
          'One of: stock_in (add units), stock_out (remove units), set_quantity (set exact total), set_threshold (update low-stock alert threshold).',
      },
      quantity: { type: Type.NUMBER, description: 'Whole non-negative integer quantity or threshold value.' },
      reason: {
        type: Type.STRING,
        description: 'Brief business reason (e.g., "New Borosil shipment received" or "Damaged stock write-off").',
      },
    },
    required: ['productIdOrSku', 'operation', 'quantity', 'reason'],
  },
};

const queryOrdersTool: FunctionDeclaration = {
  name: 'query_orders',
  description:
    'Search and inspect online customer orders by status, payment status, order/invoice number, customer name, or date range (today IST or all).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'Order number (e.g. "105"), invoice number, customer name, email, or phone.' },
      status: {
        type: Type.STRING,
        description:
          'Optional order status filter: Pending, Confirmed, Processing, Shipped, Delivered, Cancelled, or all.',
      },
      paymentStatus: { type: Type.STRING, description: 'Optional payment status filter or all.' },
      dateRange: { type: Type.STRING, description: 'Optional "today" (Asia/Kolkata) or "all" (default).' },
      includeDeleted: { type: Type.BOOLEAN, description: 'Set true only when looking for archived/deleted orders.' },
      limit: { type: Type.NUMBER, description: 'Maximum orders to return (default 15).' },
    },
  },
};

const findInvoicesTool: FunctionDeclaration = {
  name: 'find_invoices',
  description:
    'Find online order invoices or offline counter-sale invoices by invoice number, order/receipt number, customer name, type (online/offline/all), or date range (today IST or all). Returns clickable preview/PDF links.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      type: { type: Type.STRING, description: 'online, offline, or all (default all).' },
      dateRange: { type: Type.STRING, description: '"today" (Asia/Kolkata) or "all" (default all).' },
      query: { type: Type.STRING, description: 'Optional invoice number, receipt number, order number, or customer name.' },
      includeDeleted: { type: Type.BOOLEAN, description: 'Include archived online orders (default false).' },
      limit: { type: Type.NUMBER, description: 'Max records to return (default 15).' },
    },
  },
};

const generateInvoiceTool: FunctionDeclaration = {
  name: 'generate_invoice',
  description:
    'Ensure and retrieve an invoice for an existing online order (e.g. order 105) or offline sale (including today\'s latest offline sale). Idempotent: reuses existing invoice number if already generated.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      targetType: { type: Type.STRING, description: '"online_order" or "offline_sale".' },
      identifier: {
        type: Type.STRING,
        description:
          'Order ID, order number (e.g. "105"), offline sale ID, receipt number (e.g. "OFF-2026-..."), or "latest_today_offline" / "latest_offline".',
      },
    },
    required: ['targetType', 'identifier'],
  },
};

const proposeAddProductTool: FunctionDeclaration = {
  name: 'propose_add_product',
  description:
    'Validate and propose adding a new product to the catalogue. Requires ALL mandatory fields: name, priceInr, categoryName, stockQuantity, sku, description. NEVER invent or guess missing mandatory fields — if any are missing, call this tool or ask the admin for the missing fields.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      name: { type: Type.STRING, description: 'Product name.' },
      priceInr: { type: Type.NUMBER, description: 'Selling price in INR (must be > 0).' },
      categoryName: { type: Type.STRING, description: 'Exact category name from store categories.' },
      stockQuantity: { type: Type.NUMBER, description: 'Initial available stock quantity (integer >= 0).' },
      sku: { type: Type.STRING, description: 'Unique product SKU.' },
      description: { type: Type.STRING, description: 'Product description.' },
      brand: { type: Type.STRING, description: 'Optional brand name.' },
      mrpInr: { type: Type.NUMBER, description: 'Optional MRP in INR.' },
      gstRate: { type: Type.NUMBER, description: 'Optional GST rate percentage (0, 5, 12, 18, 28).' },
      hsnCode: { type: Type.STRING, description: 'Optional HSN code.' },
      packagingSize: { type: Type.STRING, description: 'Optional pack/capacity size.' },
    },
  },
};

const proposeUpdateProductTool: FunctionDeclaration = {
  name: 'propose_update_product',
  description:
    'Create a pending proposal to update an existing product (price, MRP, GST rate, name, description, packagingSize, hsnCode, brand, categoryName). Requires admin confirmation in UI.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      productIdOrSku: { type: Type.STRING, description: 'Exact product ID, SKU, or product name.' },
      name: { type: Type.STRING, description: 'New product name (if changing).' },
      priceInr: { type: Type.NUMBER, description: 'New selling price in INR (if changing).' },
      mrpInr: { type: Type.NUMBER, description: 'New MRP in INR (if changing).' },
      gstRate: { type: Type.NUMBER, description: 'New GST rate % (if changing).' },
      description: { type: Type.STRING, description: 'New description (if changing).' },
      packagingSize: { type: Type.STRING, description: 'New packaging size (if changing).' },
      hsnCode: { type: Type.STRING, description: 'New HSN code (if changing).' },
      brand: { type: Type.STRING, description: 'New brand name (if changing).' },
      categoryName: { type: Type.STRING, description: 'New category name (if changing).' },
    },
    required: ['productIdOrSku'],
  },
};

const proposeDeleteOrderTool: FunctionDeclaration = {
  name: 'propose_delete_order',
  description:
    'Create a pending confirmation proposal to soft-delete (archive) an order. Recoverable from Archived Orders; never permanently destroys records without confirmation.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      orderIdOrNumber: { type: Type.STRING, description: 'Order ID, order number (e.g. "105"), or invoice number.' },
      reason: { type: Type.STRING, description: 'Reason for archiving/deleting the order.' },
    },
    required: ['orderIdOrNumber'],
  },
};

const proposeRestoreOrderTool: FunctionDeclaration = {
  name: 'propose_restore_order',
  description: 'Create a pending confirmation proposal to restore an archived/soft-deleted order.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      orderIdOrNumber: { type: Type.STRING, description: 'Archived order ID or order number.' },
    },
    required: ['orderIdOrNumber'],
  },
};

const proposeUpdateOrderStatusTool: FunctionDeclaration = {
  name: 'propose_update_order_status',
  description:
    'Create a pending confirmation proposal to change an order fulfillment status (Pending, Confirmed, Processing, Shipped, Delivered, Cancelled).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      orderIdOrNumber: { type: Type.STRING, description: 'Order ID or order number.' },
      status: {
        type: Type.STRING,
        description: 'New status: Pending, Confirmed, Processing, Shipped, Delivered, or Cancelled.',
      },
    },
    required: ['orderIdOrNumber', 'status'],
  },
};

async function createPendingAiProposal(params: {
  productIdOrSku: string;
  operation: InventoryOperation;
  quantity: number;
  reason: string;
  adminEmail: string;
}): Promise<{ ok: boolean; error?: string; proposal?: AiStockProposal; item?: InventoryItem }> {
  const item = await getInventoryByProductOrSku(params.productIdOrSku);
  if (!item) {
    return {
      ok: false,
      error: `Product "${params.productIdOrSku}" was not found in the catalogue. Proposals can only target existing SKUs.`,
    };
  }

  const qty = Math.floor(Number(params.quantity));
  if (!Number.isFinite(qty) || qty < 0) {
    return { ok: false, error: 'Quantity must be a non-negative whole number.' };
  }
  if ((params.operation === 'stock_in' || params.operation === 'stock_out') && qty <= 0) {
    return { ok: false, error: 'Stock-In and Stock-Out quantities must be greater than 0.' };
  }

  let proposedTotal = item.totalQuantity;
  let proposedThreshold = item.minThreshold;
  if (params.operation === 'stock_in') {
    proposedTotal = item.totalQuantity + qty;
  } else if (params.operation === 'stock_out') {
    if (qty > item.availableQuantity) {
      return {
        ok: false,
        error: `Cannot remove ${qty} units of ${item.productName} (${item.sku}): only ${item.availableQuantity} unit(s) available.`,
      };
    }
    proposedTotal = item.totalQuantity - qty;
  } else if (params.operation === 'set_quantity') {
    if (qty < item.reservedQuantity) {
      return {
        ok: false,
        error: `Cannot set total quantity to ${qty}: ${item.reservedQuantity} unit(s) are reserved.`,
      };
    }
    proposedTotal = qty;
  } else if (params.operation === 'set_threshold') {
    proposedThreshold = qty;
  } else {
    return { ok: false, error: `Unsupported operation: ${params.operation}` };
  }

  const proposedAvailable = Math.max(0, proposedTotal - item.reservedQuantity);
  const now = new Date();
  const expires = new Date(now.getTime() + 15 * 60 * 1000);
  const proposal: AiStockProposal = {
    id: `aiprop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    productId: item.productId,
    sku: item.sku,
    productName: item.productName,
    operation: params.operation,
    quantity: qty,
    currentTotal: item.totalQuantity,
    currentAvailable: item.availableQuantity,
    proposedTotal,
    proposedAvailable,
    currentThreshold: item.minThreshold,
    proposedThreshold,
    reason: (params.reason || 'Tharun AI Assistant adjustment').trim().slice(0, 280),
    status: 'pending',
    proposedBy: params.adminEmail,
    createdAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  };

  await getDataStore().insertAiStockProposal(proposal);
  return { ok: true, proposal, item };
}

export interface ReferencedOrderSummary {
  id: string;
  orderNumber: string;
  invoiceNumber?: string;
  customerName: string;
  status: string;
  paymentStatus: string;
  totalInr: number;
  isDeleted?: boolean;
  createdAt: string;
}

export async function runAdminAiStockChat(params: {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string; isError?: boolean }>;
  adminEmail: string;
}): Promise<{
  reply: string;
  pendingProposals: AiStockProposal[];
  pendingActions: AiAdminAction[];
  referencedInventory: InventoryItem[];
  referencedInvoices: AiInvoiceReference[];
  referencedOrders: ReferencedOrderSummary[];
}> {
  const ai = getServerGeminiClient();
  const store = getDataStore();
  const pendingProposals: AiStockProposal[] = [];
  const pendingActions: AiAdminAction[] = [];
  const referencedMap = new Map<string, InventoryItem>();
  const referencedInvoiceMap = new Map<string, AiInvoiceReference>();
  const referencedOrderMap = new Map<string, ReferencedOrderSummary>();

  const recordOrderRef = (o: Order) => {
    referencedOrderMap.set(o.id, {
      id: o.id,
      orderNumber: o.orderNumber,
      invoiceNumber: o.invoiceNumber,
      customerName: o.customerName,
      status: o.status,
      paymentStatus: o.paymentStatus,
      totalInr: o.totalInr,
      isDeleted: o.isDeleted,
      createdAt: o.createdAt,
    });
  };

  const resolveOrderByIdentifier = async (identifier: string): Promise<Order | null> => {
    const clean = identifier.trim();
    if (!clean) return null;
    const allOrders = await store.listOrders();
    const direct = allOrders.find(
      (o) =>
        o.id.toLowerCase() === clean.toLowerCase() ||
        o.orderNumber.toLowerCase() === clean.toLowerCase() ||
        (o.invoiceNumber || '').toLowerCase() === clean.toLowerCase()
    );
    if (direct) return direct;
    const matches = allOrders.filter((o) => matchOrderQuery(o, clean));
    return matches.length === 1 ? matches[0] : matches[0] || null;
  };

  const executeTool = async (name: string, args: Record<string, unknown>) => {
    if (name === 'query_inventory') {
      const q = String(args.query || '').trim().toLowerCase();
      const brand = String(args.brand || '').trim().toLowerCase();
      const category = String(args.category || '').trim().toLowerCase();
      const status = String(args.status || 'all').trim().toLowerCase();
      const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 20)));

      const [all, products] = await Promise.all([
        listInventoryWithProducts(),
        store.listProducts(),
      ]);
      const prodById = new Map(products.map((p) => [p.id, p]));
      const broadQuery =
        !q ||
        ['all', '*', 'products', 'inventory', 'stock', 'catalogue', 'catalog', 'items'].includes(q);

      const matches = all.filter((item) => {
        if (status !== 'all' && item.status !== status) return false;
        if (brand && !item.brand.toLowerCase().includes(brand)) return false;
        if (category && !item.categoryName.toLowerCase().includes(category)) return false;
        if (!broadQuery) {
          const hay =
            `${item.productName} ${item.sku} ${item.brand} ${item.categoryName}`.toLowerCase();
          const terms = q.split(/\s+/).filter(Boolean);
          if (!terms.every((t) => hay.includes(t))) return false;
        }
        return true;
      });

      const sliced = matches.slice(0, limit);
      sliced.forEach((m) => referencedMap.set(m.productId, m));

      return {
        totalMatching: matches.length,
        items: sliced.map((i) => {
          const prod = prodById.get(i.productId);
          return {
            productId: i.productId,
            sku: i.sku,
            productName: i.productName,
            brand: i.brand,
            categoryName: i.categoryName,
            totalQuantity: i.totalQuantity,
            reservedQuantity: i.reservedQuantity,
            availableQuantity: i.availableQuantity,
            minThreshold: i.minThreshold,
            status: i.status,
            priceInr: i.priceInr,
            mrpInr: prod?.mrpInr,
            gstRate: prod?.gstRate,
            hsnCode: prod?.hsnCode,
            packagingSize: i.packagingSize,
          };
        }),
      };
    }

    if (name === 'get_recent_stock_movements') {
      const idOrSku = String(args.productIdOrSku || '').trim();
      const limit = Math.max(1, Math.min(30, Math.floor(Number(args.limit) || 15)));
      let productId: string | undefined;
      if (idOrSku) {
        const hit = await getInventoryByProductOrSku(idOrSku);
        if (hit) {
          productId = hit.productId;
          referencedMap.set(hit.productId, hit);
        }
      }
      const moves = await listStockMovements(limit, productId);
      return {
        movements: moves.map((m) => ({
          id: m.id,
          sku: m.sku,
          productName: m.productName,
          movementType: m.movementType,
          quantityDelta: m.quantityDelta,
          previousAvailable: m.previousAvailable,
          newAvailable: m.newAvailable,
          reason: m.reason,
          source: m.source,
          performedBy: m.performedBy,
          createdAt: m.createdAt,
        })),
      };
    }

    if (name === 'propose_stock_change') {
      const productIdOrSku = String(args.productIdOrSku || '').trim();
      const opRaw = String(args.operation || '').trim() as InventoryOperation;
      const qty = Number(args.quantity);
      const reason = String(args.reason || '').trim();

      const res = await createPendingAiProposal({
        productIdOrSku,
        operation: opRaw,
        quantity: qty,
        reason,
        adminEmail: params.adminEmail,
      });

      if (res.ok && res.proposal) {
        pendingProposals.push(res.proposal);
        if (res.item) referencedMap.set(res.item.productId, res.item);
        return {
          status: 'proposal_created_pending_confirmation',
          proposal: res.proposal,
          note: 'Inform the administrator clearly about the before -> after quantities and remind them to click Confirm Stock Update in the confirmation card below.',
        };
      }
      return { status: 'error', error: res.error };
    }

    if (name === 'query_orders') {
      const q = String(args.query || '').trim();
      const statusFilter = String(args.status || 'all').trim().toLowerCase();
      const payFilter = String(args.paymentStatus || 'all').trim().toLowerCase();
      const dateRange = String(args.dateRange || 'all').trim().toLowerCase();
      const includeDeleted = Boolean(args.includeDeleted);
      const limit = Math.max(1, Math.min(40, Math.floor(Number(args.limit) || 15)));
      const todayKey = toIstDateKey();

      const all = await store.listOrders();
      const filtered = all.filter((o) => {
        if (!includeDeleted && o.isDeleted) return false;
        if (statusFilter && statusFilter !== 'all' && o.status.toLowerCase() !== statusFilter) {
          return false;
        }
        if (payFilter && payFilter !== 'all' && o.paymentStatus.toLowerCase() !== payFilter) {
          return false;
        }
        if (dateRange === 'today' && toIstDateKey(o.createdAt) !== todayKey) {
          return false;
        }
        if (q && !matchOrderQuery(o, q)) return false;
        return true;
      });

      const sliced = filtered.slice(0, limit);
      sliced.forEach((o) => {
        recordOrderRef(o);
        if (o.status !== 'Cancelled' && !o.isDeleted) {
          const ref = formatOrderInvoiceRef(o);
          referencedInvoiceMap.set(`${ref.kind}:${ref.targetId}`, ref);
        }
      });

      return {
        todayIstDate: todayKey,
        totalMatching: filtered.length,
        orders: sliced.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          invoiceNumber: o.invoiceNumber,
          customerName: o.customerName,
          customerEmail: o.customerEmail,
          customerPhone: o.customerPhone,
          status: o.status,
          paymentStatus: o.paymentStatus,
          paymentMethod: o.paymentMethod,
          subtotalInr: o.subtotalInr,
          gstInr: o.gstInr,
          deliveryChargeInr: o.deliveryChargeInr,
          totalInr: o.totalInr,
          itemCount: o.items.reduce((acc, it) => acc + it.quantity, 0),
          items: o.items.map((it) => `${it.name} (${it.sku}) x${it.quantity}`),
          isDeleted: Boolean(o.isDeleted),
          deletedAt: o.deletedAt,
          deletedBy: o.deletedBy,
          createdAt: o.createdAt,
        })),
      };
    }

    if (name === 'find_invoices') {
      const typeFilter = String(args.type || 'all').trim().toLowerCase();
      const dateRange = String(args.dateRange || 'all').trim().toLowerCase();
      const q = String(args.query || '').trim().toLowerCase();
      const includeDeleted = Boolean(args.includeDeleted);
      const limit = Math.max(1, Math.min(30, Math.floor(Number(args.limit) || 15)));
      const todayKey = toIstDateKey();

      const results: AiInvoiceReference[] = [];

      if (typeFilter === 'all' || typeFilter === 'online') {
        const orders = await store.listOrders();
        for (const o of orders) {
          if (!includeDeleted && o.isDeleted) continue;
          if (o.status === 'Cancelled' && !q) continue;
          if (dateRange === 'today' && toIstDateKey(o.invoiceDate || o.createdAt) !== todayKey) {
            continue;
          }
          if (q && !matchOrderQuery(o, q)) continue;
          const ref = formatOrderInvoiceRef(o);
          results.push(ref);
          referencedInvoiceMap.set(`${ref.kind}:${ref.targetId}`, ref);
          recordOrderRef(o);
        }
      }

      if (typeFilter === 'all' || typeFilter === 'offline') {
        const offlineSales = await store.listOfflineSales(200);
        for (const s of offlineSales) {
          if (s.transactionType !== 'sale') continue;
          if (dateRange === 'today' && toIstDateKey(s.invoiceDate || s.createdAt) !== todayKey) {
            continue;
          }
          if (q) {
            const snapshotText = (s.itemsSnapshot || [])
              .map((line) => `${line.name} ${line.sku}`)
              .join(' ');
            const hay = `${s.invoiceNumber || ''} ${s.receiptNumber} ${s.productName} ${s.sku} ${snapshotText} ${s.customerName || ''} ${s.customerPhone || ''}`.toLowerCase();
            if (!hay.includes(q)) continue;
          }
          const ref = formatOfflineInvoiceRef(s);
          results.push(ref);
          referencedInvoiceMap.set(`${ref.kind}:${ref.targetId}`, ref);
        }
      }

      const sorted = results
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, limit);

      return {
        todayIstDate: todayKey,
        totalMatching: results.length,
        invoices: sorted,
      };
    }

    if (name === 'generate_invoice') {
      const targetType = String(args.targetType || '').trim();
      const identifier = String(args.identifier || '').trim();

      if (targetType === 'online_order') {
        const order = await resolveOrderByIdentifier(identifier);
        if (!order) {
          return { status: 'error', error: `Online order "${identifier}" was not found.` };
        }
        const ref = formatOrderInvoiceRef(order);
        referencedInvoiceMap.set(`${ref.kind}:${ref.targetId}`, ref);
        recordOrderRef(order);
        await store.insertAuditLog({
          id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          actorEmail: params.adminEmail,
          action: 'AI_INVOICE_ACCESSED',
          targetType: 'order',
          targetId: order.id,
          details: `AI Assistant prepared online invoice ${ref.invoiceNumber} for order ${order.orderNumber}`,
          ipAddress: 'ai-assistant',
          createdAt: new Date().toISOString(),
        });
        return {
          status: 'invoice_ready',
          invoice: ref,
          orderDeleted: Boolean(order.isDeleted),
        };
      }

      if (targetType === 'offline_sale') {
        const offlineSales = await store.listOfflineSales(200);
        const todayKey = toIstDateKey();
        let target: OfflineSaleRecord | undefined;

        const lowerId = identifier.toLowerCase();
        if (lowerId === 'latest_today_offline' || lowerId === 'today') {
          target = offlineSales.find(
            (s) => s.transactionType === 'sale' && toIstDateKey(s.createdAt) === todayKey
          );
          if (!target) {
            return {
              status: 'error',
              error: `No offline sales were recorded today (${todayKey} IST).`,
            };
          }
        } else if (lowerId === 'latest_offline' || lowerId === 'latest') {
          target = offlineSales.find((s) => s.transactionType === 'sale');
        } else {
          target = offlineSales.find(
            (s) =>
              s.id.toLowerCase() === lowerId ||
              s.receiptNumber.toLowerCase() === lowerId ||
              (s.invoiceNumber || '').toLowerCase() === lowerId
          );
        }

        if (!target) {
          return {
            status: 'error',
            error: `Offline sale "${identifier}" was not found.`,
          };
        }

        const ensured = await store.ensureOfflineSaleInvoiceAtomic(target.id, params.adminEmail);
        const ref = formatOfflineInvoiceRef(ensured.sale);
        referencedInvoiceMap.set(`${ref.kind}:${ref.targetId}`, ref);

        if (ensured.created) {
          await store.insertAuditLog({
            id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
            actorEmail: params.adminEmail,
            action: 'AI_INVOICE_GENERATED',
            targetType: 'offline_sale',
            targetId: ensured.sale.id,
            details: `AI Assistant generated offline invoice ${ref.invoiceNumber} for receipt ${ensured.sale.receiptNumber}`,
            ipAddress: 'ai-assistant',
            createdAt: new Date().toISOString(),
          });
        }

        return {
          status: ensured.created ? 'invoice_generated' : 'invoice_already_exists',
          invoice: ref,
        };
      }

      return { status: 'error', error: 'targetType must be "online_order" or "offline_sale".' };
    }

    if (name === 'propose_add_product') {
      const categories = await store.listCategories();
      const rawName = String(args.name || '').trim();
      const rawSku = String(args.sku || '').trim();
      const rawDesc = String(args.description || '').trim();
      const rawCat = String(args.categoryName || '').trim();
      const rawPrice = args.priceInr !== undefined && args.priceInr !== null ? Number(args.priceInr) : NaN;
      const rawStock =
        args.stockQuantity !== undefined && args.stockQuantity !== null
          ? Number(args.stockQuantity)
          : NaN;

      const missingFields: string[] = [];
      if (!rawName) missingFields.push('name');
      if (!Number.isFinite(rawPrice) || rawPrice <= 0) missingFields.push('priceInr (> 0)');
      if (!rawCat) missingFields.push('categoryName');
      if (!Number.isFinite(rawStock) || rawStock < 0 || !Number.isInteger(rawStock)) {
        missingFields.push('stockQuantity (whole number >= 0)');
      }
      if (!rawSku) missingFields.push('sku');
      if (!rawDesc) missingFields.push('description');

      if (missingFields.length > 0) {
        return {
          status: 'missing_required_fields',
          missingFields,
          availableCategories: categories.map((c) => c.name),
          note: 'Do NOT guess or invent missing product fields. Ask the administrator clearly for these exact missing details.',
        };
      }

      const matchedCat =
        categories.find((c) => c.name.toLowerCase() === rawCat.toLowerCase()) ||
        categories.find((c) => c.id.toLowerCase() === rawCat.toLowerCase()) ||
        categories.find((c) => c.name.toLowerCase().includes(rawCat.toLowerCase()));
      if (!matchedCat) {
        return {
          status: 'error',
          error: `Category "${rawCat}" was not found. Valid categories: ${categories.map((c) => c.name).join(', ')}`,
        };
      }

      if (await store.isSkuTaken(rawSku)) {
        return {
          status: 'error',
          error: `SKU "${rawSku}" already exists in the catalogue. Please ask the administrator for a different unique SKU.`,
        };
      }

      const cleanPrice = roundCurrency(rawPrice);
      const cleanStock = Math.floor(rawStock);
      const gstRate = normalizeGstRate(args.gstRate, 18);
      const mrpInr =
        args.mrpInr !== undefined && Number(args.mrpInr) > 0
          ? roundCurrency(Number(args.mrpInr))
          : undefined;
      const brand = String(args.brand || 'Tharun Scientific').trim();
      const hsnCode = args.hsnCode ? String(args.hsnCode).trim() : undefined;
      const packagingSize = args.packagingSize ? String(args.packagingSize).trim() : undefined;

      const now = new Date();
      const action: AiAdminAction = {
        id: `aiact-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        actionType: 'add_product',
        title: `Create New Product: ${rawName}`,
        summary: `Add "${rawName}" (SKU: ${rawSku}) under ${matchedCat.name} at ₹${cleanPrice} with ${cleanStock} initial units.`,
        targetLabel: `${rawName} (${rawSku})`,
        payload: {
          name: rawName,
          priceInr: cleanPrice,
          mrpInr,
          categoryId: matchedCat.id,
          categoryName: matchedCat.name,
          stockQuantity: cleanStock,
          sku: rawSku,
          description: rawDesc,
          brand,
          gstRate,
          hsnCode,
          packagingSize,
          deliveryChargeInr: normalizeDeliveryCharge(0, 0),
        },
        previewAfter: {
          Name: rawName,
          SKU: rawSku,
          Category: matchedCat.name,
          'Price (INR)': `₹${cleanPrice}`,
          'Initial Stock': cleanStock,
          'GST Rate': `${gstRate}%`,
          Brand: brand,
          Description: rawDesc,
        },
        status: 'pending',
        proposedBy: params.adminEmail,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
      };

      await store.insertAiAdminAction(action);
      pendingActions.push(action);

      return {
        status: 'action_proposal_created_pending_confirmation',
        action,
        note: 'Summarize all details and ask the administrator to click Confirm Action in the confirmation card below.',
      };
    }

    if (name === 'propose_update_product') {
      const idOrSku = String(args.productIdOrSku || '').trim();
      let prod = await store.findProductByIdentifier(idOrSku);
      if (!prod && idOrSku) {
        const allProds = await store.listProducts();
        const lower = idOrSku.toLowerCase();
        const nameMatches = allProds.filter((p) => p.name.toLowerCase().includes(lower));
        if (nameMatches.length === 1) prod = nameMatches[0];
        else if (nameMatches.length > 1) {
          return {
            status: 'ambiguous_product',
            matches: nameMatches.slice(0, 8).map((p) => ({ id: p.id, sku: p.sku, name: p.name, priceInr: p.priceInr })),
            error: 'Multiple products matched that name. Ask the administrator which SKU to update.',
          };
        }
      }
      if (!prod) {
        return { status: 'error', error: `Product "${idOrSku}" was not found.` };
      }

      const updates: Record<string, unknown> = { productId: prod.id };
      const previewBefore: Record<string, unknown> = {};
      const previewAfter: Record<string, unknown> = {};

      if (args.name !== undefined && String(args.name).trim()) {
        updates.name = String(args.name).trim();
        previewBefore.Name = prod.name;
        previewAfter.Name = updates.name;
      }
      if (args.priceInr !== undefined && Number.isFinite(Number(args.priceInr)) && Number(args.priceInr) > 0) {
        updates.priceInr = roundCurrency(Number(args.priceInr));
        previewBefore['Price (INR)'] = `₹${prod.priceInr}`;
        previewAfter['Price (INR)'] = `₹${updates.priceInr}`;
      }
      if (args.mrpInr !== undefined && Number.isFinite(Number(args.mrpInr)) && Number(args.mrpInr) >= 0) {
        updates.mrpInr = roundCurrency(Number(args.mrpInr));
        previewBefore['MRP (INR)'] = prod.mrpInr ? `₹${prod.mrpInr}` : '-';
        previewAfter['MRP (INR)'] = Number(args.mrpInr) > 0 ? `₹${updates.mrpInr}` : '(cleared)';
      }
      if (args.gstRate !== undefined && Number.isFinite(Number(args.gstRate))) {
        updates.gstRate = normalizeGstRate(args.gstRate, prod.gstRate);
        previewBefore['GST %'] = `${prod.gstRate}%`;
        previewAfter['GST %'] = `${updates.gstRate}%`;
      }
      if (args.description !== undefined && String(args.description).trim()) {
        updates.description = String(args.description).trim();
        previewBefore.Description = prod.description.slice(0, 80);
        previewAfter.Description = String(updates.description).slice(0, 80);
      }
      if (args.packagingSize !== undefined) {
        updates.packagingSize = String(args.packagingSize).trim();
        previewBefore.Packaging = prod.packagingSize || '-';
        previewAfter.Packaging = updates.packagingSize || '-';
      }
      if (args.hsnCode !== undefined) {
        updates.hsnCode = String(args.hsnCode).trim();
        previewBefore.HSN = prod.hsnCode || '-';
        previewAfter.HSN = updates.hsnCode || '-';
      }
      if (args.brand !== undefined && String(args.brand).trim()) {
        updates.brand = String(args.brand).trim();
        previewBefore.Brand = prod.brand;
        previewAfter.Brand = updates.brand;
      }
      if (args.categoryName !== undefined && String(args.categoryName).trim()) {
        const categories = await store.listCategories();
        const catStr = String(args.categoryName).trim();
        const hitCat = categories.find(
          (c) => c.name.toLowerCase() === catStr.toLowerCase() || c.id.toLowerCase() === catStr.toLowerCase()
        );
        if (!hitCat) {
          return {
            status: 'error',
            error: `Category "${catStr}" not found. Valid categories: ${categories.map((c) => c.name).join(', ')}`,
          };
        }
        updates.categoryId = hitCat.id;
        updates.categoryName = hitCat.name;
        previewBefore.Category = prod.categoryName;
        previewAfter.Category = hitCat.name;
      }

      if (Object.keys(previewAfter).length === 0) {
        return {
          status: 'error',
          error: 'No valid product fields were provided to update.',
        };
      }

      const now = new Date();
      const action: AiAdminAction = {
        id: `aiact-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        actionType: 'update_product',
        title: `Update Product: ${prod.name}`,
        summary: `Modify ${Object.keys(previewAfter).join(', ')} for SKU ${prod.sku}.`,
        targetId: prod.id,
        targetLabel: `${prod.name} (${prod.sku})`,
        payload: updates,
        previewBefore,
        previewAfter,
        status: 'pending',
        proposedBy: params.adminEmail,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
      };

      await store.insertAiAdminAction(action);
      pendingActions.push(action);
      const invItem = await getInventoryByProductOrSku(prod.id);
      if (invItem) referencedMap.set(invItem.productId, invItem);

      return {
        status: 'action_proposal_created_pending_confirmation',
        action,
      };
    }

    if (name === 'propose_delete_order') {
      const identifier = String(args.orderIdOrNumber || '').trim();
      const reason = String(args.reason || '').trim() || 'Archived via Tharun AI Assistant';
      const order = await resolveOrderByIdentifier(identifier);
      if (!order) {
        return { status: 'error', error: `Order "${identifier}" was not found.` };
      }
      if (order.isDeleted) {
        return { status: 'error', error: `Order ${order.orderNumber} is already archived/deleted.` };
      }

      const now = new Date();
      const action: AiAdminAction = {
        id: `aiact-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        actionType: 'delete_order',
        title: `Archive / Soft-Delete Order ${order.orderNumber}`,
        summary: `Move order ${order.orderNumber} (${order.customerName}, ₹${order.totalInr}) to Archived Orders. Invoice & records remain recoverable.`,
        targetId: order.id,
        targetLabel: `${order.orderNumber} (${order.customerName})`,
        payload: { orderId: order.id, reason },
        previewBefore: {
          'Order #': order.orderNumber,
          Customer: order.customerName,
          Total: `₹${order.totalInr}`,
          Status: order.status,
          State: 'Active',
        },
        previewAfter: {
          State: 'Archived (Recoverable)',
          Reason: reason,
        },
        status: 'pending',
        proposedBy: params.adminEmail,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
      };

      await store.insertAiAdminAction(action);
      pendingActions.push(action);
      recordOrderRef(order);
      return {
        status: 'action_proposal_created_pending_confirmation',
        action,
      };
    }

    if (name === 'propose_restore_order') {
      const identifier = String(args.orderIdOrNumber || '').trim();
      const order = await resolveOrderByIdentifier(identifier);
      if (!order) {
        return { status: 'error', error: `Order "${identifier}" was not found.` };
      }
      if (!order.isDeleted) {
        return { status: 'error', error: `Order ${order.orderNumber} is already active.` };
      }

      const now = new Date();
      const action: AiAdminAction = {
        id: `aiact-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        actionType: 'restore_order',
        title: `Restore Order ${order.orderNumber}`,
        summary: `Restore archived order ${order.orderNumber} (${order.customerName}, ₹${order.totalInr}) back to active orders.`,
        targetId: order.id,
        targetLabel: `${order.orderNumber} (${order.customerName})`,
        payload: { orderId: order.id },
        previewBefore: { State: 'Archived', DeletedBy: order.deletedBy || '-' },
        previewAfter: { State: 'Active' },
        status: 'pending',
        proposedBy: params.adminEmail,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
      };

      await store.insertAiAdminAction(action);
      pendingActions.push(action);
      recordOrderRef(order);
      return {
        status: 'action_proposal_created_pending_confirmation',
        action,
      };
    }

    if (name === 'propose_update_order_status') {
      const identifier = String(args.orderIdOrNumber || '').trim();
      const rawStatus = String(args.status || '').trim();
      const matchedStatus = VALID_ORDER_STATUSES.find(
        (s) => s.toLowerCase() === rawStatus.toLowerCase()
      );
      if (!matchedStatus) {
        return {
          status: 'error',
          error: `Invalid order status "${rawStatus}". Allowed: ${VALID_ORDER_STATUSES.join(', ')}`,
        };
      }
      const order = await resolveOrderByIdentifier(identifier);
      if (!order) {
        return { status: 'error', error: `Order "${identifier}" was not found.` };
      }

      const now = new Date();
      const action: AiAdminAction = {
        id: `aiact-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        actionType: 'update_order_status',
        title: `Update Order ${order.orderNumber} Status → ${matchedStatus}`,
        summary: `Change status of ${order.orderNumber} (${order.customerName}) from ${order.status} to ${matchedStatus}.`,
        targetId: order.id,
        targetLabel: `${order.orderNumber} (${order.customerName})`,
        payload: { orderId: order.id, status: matchedStatus },
        previewBefore: { Status: order.status },
        previewAfter: { Status: matchedStatus },
        status: 'pending',
        proposedBy: params.adminEmail,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
      };

      await store.insertAiAdminAction(action);
      pendingActions.push(action);
      recordOrderRef(order);
      return {
        status: 'action_proposal_created_pending_confirmation',
        action,
      };
    }

    return { error: `Unknown tool: ${name}` };
  };

  const [summary, allInventory, categories, allOrders, offlineSales] = await Promise.all([
    getInventorySummary(),
    listInventoryWithProducts(),
    store.listCategories(),
    store.listOrders(),
    store.listOfflineSales(100),
  ]);

  const todayIst = toIstDateKey();
  const activeOrders = allOrders.filter((o) => !o.isDeleted);
  const pendingOrdersCount = activeOrders.filter((o) => o.status === 'Pending').length;
  const todayOrdersCount = activeOrders.filter((o) => toIstDateKey(o.createdAt) === todayIst).length;
  const todayOfflineSalesCount = offlineSales.filter(
    (s) => s.transactionType === 'sale' && toIstDateKey(s.createdAt) === todayIst
  ).length;

  const lowOrOut = allInventory
    .filter((i) => i.status === 'low_stock' || i.status === 'out_of_stock')
    .slice(0, 15)
    .map(
      (i) =>
        `${i.sku} (${i.productName}): avail=${i.availableQuantity}, total=${i.totalQuantity}, threshold=${i.minThreshold}, status=${i.status}`
    )
    .join('\n');

  const compactSnapshot = allInventory
    .slice(0, 50)
    .map(
      (i) =>
        `- SKU:${i.sku} | ${i.productName} | Price:₹${i.priceInr} | Avail:${i.availableQuantity} | Status:${i.status}`
    )
    .join('\n');

  const systemInstruction = `You are Tharun AI Assistant — Operations, Inventory, Orders, Products & Invoice Copilot for Tharun Scientific administrators.
TODAY'S DATE (IST / Asia/Kolkata): ${todayIst}

LIVE STORE METRICS:
- Inventory SKUs: ${summary.totalSkus} | Units: ${summary.totalUnits} (Available: ${summary.totalAvailableUnits}, Reserved: ${summary.totalReservedUnits})
- Stock Health: In Stock ${summary.inStockCount}, Low Stock ${summary.lowStockCount}, Out of Stock ${summary.outOfStockCount}, Unconfirmed ${summary.unconfirmedCount}
- Active Orders: ${activeOrders.length} (${pendingOrdersCount} Pending, ${todayOrdersCount} Placed Today IST)
- Today's Counter Offline Sales (IST): ${todayOfflineSalesCount}
- Categories: ${categories.map((c) => c.name).join(', ')}

LOW / OUT-OF-STOCK ITEMS:
${lowOrOut || '(None currently)'}

CATALOGUE SNAPSHOT (First 50 SKUs):
${compactSnapshot || '(No products yet)'}

CRITICAL OPERATIONAL & SAFETY RULES:
1. NEVER fabricate products, prices, SKUs, tax/GST rates, customer names, orders, or invoice numbers. Always call tools for live records.
2. NEVER expose environment variables, API keys, service account credentials, or private tokens.
3. Stock Changes: Always call \`propose_stock_change\` (creates a pending confirmation card). Never claim stock is already updated before confirmation.
4. Adding a New Product (4-Step Workflow):
   - Required fields: Product Name (\`name\`), Selling Price (\`priceInr\`), Category (\`categoryName\`), Initial Stock Quantity (\`stockQuantity\`), Unique SKU (\`sku\`), and Description (\`description\`).
   - NEVER guess missing required fields! Call \`propose_add_product\` with what the admin gave — if \`missing_required_fields\` comes back, ask clearly for the remaining fields in plain bullet points.
   - Once all required fields are supplied, \`propose_add_product\` validates SKU/category and creates an interactive confirmation card so the admin can review and click Confirm.
5. Product Updates (price, MRP, GST, description, etc.): Use \`propose_update_product\` so the admin confirms the exact before → after diff card.
6. Order Soft-Delete / Restore / Status Changes: ALWAYS require confirmation via \`propose_delete_order\`, \`propose_restore_order\`, or \`propose_update_order_status\`. Remind the admin that soft-deleted orders remain recoverable in Archived Orders.
7. Invoices: Use \`find_invoices\` for searches (e.g. "today's offline sales invoice", "customer invoices") and \`generate_invoice\` when asked to create/open an invoice for an order (e.g. "order 105") or offline sale ("latest_today_offline"). Returned invoices automatically appear as interactive Preview/Print & PDF Download cards below your message.`;

  const allTools = [
    queryInventoryTool,
    getRecentMovementsTool,
    proposeStockChangeTool,
    queryOrdersTool,
    findInvoicesTool,
    generateInvoiceTool,
    proposeAddProductTool,
    proposeUpdateProductTool,
    proposeDeleteOrderTool,
    proposeRestoreOrderTool,
    proposeUpdateOrderStatusTool,
  ];

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [
    ...normalizeChatHistory(params.history, params.message, 8),
    { role: 'user', parts: [{ text: params.message.trim() }] },
  ];

  let response: GenerateContentResponse = await generateContentWithFallback(ai, (model) => ({
    model,
    contents,
    config: {
      systemInstruction,
      tools: [{ functionDeclarations: allTools }],
    },
  }));

  for (let round = 0; round < 4; round++) {
    const calls = response.functionCalls;
    if (!calls || calls.length === 0) break;

    const modelParts = response.candidates?.[0]?.content?.parts || [
      ...calls.map((fc) => ({ functionCall: fc })),
    ];
    contents.push({
      role: 'model',
      parts: modelParts as Array<Record<string, unknown>>,
    });

    const responseParts: Array<Record<string, unknown>> = [];
    for (const fc of calls) {
      const toolOut = await executeTool(
        fc.name || '',
        (fc.args as Record<string, unknown>) || {}
      );
      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: toolOut,
        },
      });
    }
    contents.push({ role: 'user', parts: responseParts });

    response = await generateContentWithFallback(ai, (model) => ({
      model,
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: allTools }],
      },
    }));
  }

  let finalReply = (response.text || '').trim();
  if (!finalReply) {
    const summaryPass = await generateContentWithFallback(ai, (model) => ({
      model,
      contents,
      config: { systemInstruction },
    }));
    finalReply = (summaryPass.text || '').trim();
  }

  if (referencedMap.size < 8 && finalReply) {
    const lowerReply = finalReply.toLowerCase();
    for (const item of allInventory) {
      if (referencedMap.size >= 8) break;
      if (lowerReply.includes(item.sku.toLowerCase())) {
        referencedMap.set(item.productId, item);
      }
    }
  }

  return {
    reply: finalReply || 'Completed live admin lookup.',
    pendingProposals,
    pendingActions,
    referencedInventory: Array.from(referencedMap.values()).slice(0, 8),
    referencedInvoices: Array.from(referencedInvoiceMap.values()).slice(0, 10),
    referencedOrders: Array.from(referencedOrderMap.values()).slice(0, 10),
  };
}

export async function confirmAiStockProposal(
  proposalId: string,
  adminEmail: string
): Promise<{ proposal: AiStockProposal; item: InventoryItem; movement: StockMovement }> {
  return getDataStore().confirmAiStockProposalAtomic(proposalId, adminEmail);
}

export async function cancelAiStockProposal(proposalId: string): Promise<AiStockProposal> {
  return getDataStore().cancelAiStockProposal(proposalId);
}

export async function confirmAiAdminAction(
  actionId: string,
  adminEmail: string
): Promise<{ action: AiAdminAction; product?: Product; order?: Order }> {
  return getDataStore().confirmAiAdminActionAtomic(actionId, adminEmail);
}

export async function cancelAiAdminAction(actionId: string): Promise<AiAdminAction> {
  return getDataStore().cancelAiAdminAction(actionId);
}
