import {
  AlertCircle,
  Calendar,
  CheckSquare,
  ClipboardList,
  ExternalLink,
  Loader2,
  PackageCheck,
  Plus,
  Search,
  Square,
  Trash2,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import type {
  Order,
  OrderDeliveryTask,
  OrderTaskChecklistItem,
  OrderTaskStatus,
  Product,
} from '../../types/store';
import {
  createDefaultOrderTaskChecklist,
  ORDER_TASK_STATUSES,
} from '../../utils/purchaseOrders';
import { formatInr } from '../ProductCard';

interface OrdersTasksPanelProps {
  orders: Order[];
  orderTasks: OrderDeliveryTask[];
  products: Product[];
  onTasksChange: (nextTasks: OrderDeliveryTask[]) => void;
  onRefreshDashboard: () => Promise<void>;
  onOpenOnlineOrder?: (order: Order) => void;
}

interface UnifiedRow {
  key: string;
  source: 'online' | 'offline';
  linkedOrder?: Order;
  task?: OrderDeliveryTask;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  orderDate: string;
  deliveryDate?: string;
  assignedStaff: string;
  status: OrderTaskStatus;
  totalAmountInr: number;
  advancePaidInr: number;
  balanceDueInr: number;
  totalQty: number;
  deliveredQty: number;
  checklistDone: number;
  checklistTotal: number;
  isOverdue: boolean;
  isPendingDelivery: boolean;
}

interface DraftLine {
  id: string;
  productId?: string;
  sku?: string;
  productName: string;
  quantity: number;
  unitPriceInr: number;
}

const STATUS_STYLE: Record<OrderTaskStatus, string> = {
  New: 'text-sky-700 dark:text-sky-400',
  Processing: 'text-indigo-700 dark:text-indigo-400',
  'Ready for Dispatch': 'text-amber-700 dark:text-amber-400',
  Dispatched: 'text-cyan-700 dark:text-cyan-400',
  'Partially Delivered': 'text-orange-700 dark:text-orange-400',
  Delivered: 'text-emerald-700 dark:text-emerald-400',
  Cancelled: 'text-rose-700 dark:text-rose-400',
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function OrdersTasksPanel({
  orders,
  orderTasks,
  products,
  onTasksChange,
  onRefreshDashboard,
  onOpenOnlineOrder,
}: OrdersTasksPanelProps) {
  const { adminFetch, showToast } = useStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderTaskStatus>('all');
  const [quickFilter, setQuickFilter] = useState<'all' | 'pending_delivery' | 'overdue'>('all');
  const [dateFilter, setDateFilter] = useState('');

  // Active detail drawer row key
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [savingTask, setSavingTask] = useState(false);
  const [customChecklistText, setCustomChecklistText] = useState('');

  // Inline edits inside detail panel
  const [editStaff, setEditStaff] = useState('');
  const [editDeliveryDate, setEditDeliveryDate] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [editAdvancePaid, setEditAdvancePaid] = useState('');
  const [editStatus, setEditStatus] = useState<OrderTaskStatus>('New');

  // Partial delivery sub-form
  const [deliveryInputs, setDeliveryInputs] = useState<Record<string, string>>({});
  const [deliveryNote, setDeliveryNote] = useState('');
  const [deductStockOnDelivery, setDeductStockOnDelivery] = useState(true);
  const [recordingDelivery, setRecordingDelivery] = useState(false);

  // Create Offline Order Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingOffline, setCreatingOffline] = useState(false);
  const [offlineCustomerName, setOfflineCustomerName] = useState('');
  const [offlineCustomerPhone, setOfflineCustomerPhone] = useState('');
  const [offlineCustomerAddress, setOfflineCustomerAddress] = useState('');
  const [offlineOrderDate, setOfflineOrderDate] = useState(todayIso);
  const [offlineDeliveryDate, setOfflineDeliveryDate] = useState('');
  const [offlineInstructions, setOfflineInstructions] = useState('');
  const [offlineStaff, setOfflineStaff] = useState('');
  const [offlineAdvancePaid, setOfflineAdvancePaid] = useState('0');
  const [offlineProductSearch, setOfflineProductSearch] = useState('');
  const [offlineLines, setOfflineLines] = useState<DraftLine[]>([]);

  const today = todayIso();

  const unifiedRows = useMemo<UnifiedRow[]>(() => {
    const taskByLinkedOrder = new Map<string, OrderDeliveryTask>();
    for (const t of orderTasks) {
      if (t.linkedOrderId) taskByLinkedOrder.set(t.linkedOrderId, t);
    }

    const rows: UnifiedRow[] = [];

    // 1. Offline tasks
    for (const t of orderTasks) {
      if (t.source !== 'offline') continue;
      const totalQty = t.items.reduce((s, it) => s + it.quantity, 0);
      const deliveredQty = t.items.reduce((s, it) => s + it.deliveredQuantity, 0);
      const checklistDone = t.checklist.filter((c) => c.completed).length;
      const isClosed = t.status === 'Delivered' || t.status === 'Cancelled';
      const isOverdue = Boolean(!isClosed && t.deliveryDate && t.deliveryDate < today);
      const isPendingDelivery = !isClosed && deliveredQty < totalQty;

      rows.push({
        key: `task:${t.id}`,
        source: 'offline',
        task: t,
        orderNumber: t.orderNumber,
        customerName: t.customerName,
        customerPhone: t.customerPhone,
        customerAddress: t.customerAddress,
        orderDate: t.orderDate,
        deliveryDate: t.deliveryDate,
        assignedStaff: t.assignedStaff || '',
        status: t.status,
        totalAmountInr: t.totalAmountInr,
        advancePaidInr: t.advancePaidInr,
        balanceDueInr: t.balanceDueInr,
        totalQty,
        deliveredQty,
        checklistDone,
        checklistTotal: t.checklist.length,
        isOverdue,
        isPendingDelivery,
      });
    }

    // 2. Online orders (merged with linked task if exists)
    for (const ord of orders) {
      if (ord.isDeleted) continue;
      const linkedTask = taskByLinkedOrder.get(ord.id);
      const addr = ord.shippingAddress;
      const addrStr = [addr?.line1, addr?.line2, addr?.city, addr?.state, addr?.pinCode]
        .filter(Boolean)
        .join(', ');

      const mappedStatus: OrderTaskStatus = linkedTask
        ? linkedTask.status
        : ord.status === 'Delivered'
        ? 'Delivered'
        : ord.status === 'Shipped'
        ? 'Dispatched'
        : ord.status === 'Processing' || ord.status === 'Confirmed'
        ? 'Processing'
        : ord.status === 'Cancelled'
        ? 'Cancelled'
        : 'New';

      const totalQty = linkedTask
        ? linkedTask.items.reduce((s, it) => s + it.quantity, 0)
        : ord.items.reduce((s, it) => s + it.quantity, 0);
      const deliveredQty = linkedTask
        ? linkedTask.items.reduce((s, it) => s + it.deliveredQuantity, 0)
        : ord.status === 'Delivered'
        ? totalQty
        : 0;
      const advancePaid = linkedTask
        ? linkedTask.advancePaidInr
        : ord.paymentStatus === 'paid_verified'
        ? ord.totalInr
        : Number(ord.receivedAmountInr || 0);
      const balanceDue = linkedTask
        ? linkedTask.balanceDueInr
        : Math.max(0, ord.totalInr - advancePaid);
      const checklistDone = linkedTask ? linkedTask.checklist.filter((c) => c.completed).length : 0;
      const checklistTotal = linkedTask ? linkedTask.checklist.length : 8;
      const isClosed = mappedStatus === 'Delivered' || mappedStatus === 'Cancelled';
      const isOverdue = Boolean(!isClosed && linkedTask?.deliveryDate && linkedTask.deliveryDate < today);
      const isPendingDelivery = !isClosed && deliveredQty < totalQty;

      rows.push({
        key: `online:${ord.id}`,
        source: 'online',
        linkedOrder: ord,
        task: linkedTask,
        orderNumber: ord.orderNumber,
        customerName: ord.customerName,
        customerPhone: ord.customerPhone,
        customerAddress: linkedTask?.customerAddress || addrStr,
        orderDate: ord.createdAt.slice(0, 10),
        deliveryDate: linkedTask?.deliveryDate,
        assignedStaff: linkedTask?.assignedStaff || '',
        status: mappedStatus,
        totalAmountInr: ord.totalInr,
        advancePaidInr: advancePaid,
        balanceDueInr: balanceDue,
        totalQty,
        deliveredQty,
        checklistDone,
        checklistTotal,
        isOverdue,
        isPendingDelivery,
      });
    }

    return rows.sort((a, b) => b.orderDate.localeCompare(a.orderDate));
  }, [orders, orderTasks, today]);

  const kpis = useMemo(() => {
    let active = 0;
    let pendingDeliveries = 0;
    let overdue = 0;
    let partial = 0;
    let balanceReceivable = 0;
    for (const r of unifiedRows) {
      if (r.status !== 'Delivered' && r.status !== 'Cancelled') active += 1;
      if (r.isPendingDelivery) pendingDeliveries += 1;
      if (r.isOverdue) overdue += 1;
      if (r.status === 'Partially Delivered') partial += 1;
      if (r.status !== 'Cancelled') balanceReceivable += r.balanceDueInr;
    }
    return { active, pendingDeliveries, overdue, partial, balanceReceivable };
  }, [unifiedRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedRows.filter((r) => {
      if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (quickFilter === 'pending_delivery' && !r.isPendingDelivery) return false;
      if (quickFilter === 'overdue' && !r.isOverdue) return false;
      if (dateFilter && r.orderDate !== dateFilter && r.deliveryDate !== dateFilter) return false;
      if (
        q &&
        !r.customerName.toLowerCase().includes(q) &&
        !r.customerPhone.toLowerCase().includes(q) &&
        !r.orderNumber.toLowerCase().includes(q) &&
        !r.assignedStaff.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [unifiedRows, searchQuery, sourceFilter, statusFilter, quickFilter, dateFilter]);

  const selectedRow = useMemo(
    () => unifiedRows.find((r) => r.key === selectedKey) || null,
    [unifiedRows, selectedKey]
  );

  const openDetail = (row: UnifiedRow) => {
    setSelectedKey(row.key);
    setEditStaff(row.assignedStaff);
    setEditDeliveryDate(row.deliveryDate || '');
    setEditInstructions(row.task?.deliveryInstructions || row.linkedOrder?.notes || '');
    setEditAdvancePaid(String(row.advancePaidInr || 0));
    setEditStatus(row.status);
    setDeliveryInputs({});
    setDeliveryNote('');
    setDeductStockOnDelivery(row.source === 'offline');
    setCustomChecklistText('');
  };

  const upsertLocalTask = (saved: OrderDeliveryTask) => {
    const exists = orderTasks.some((t) => t.id === saved.id);
    const next = exists
      ? orderTasks.map((t) => (t.id === saved.id ? saved : t))
      : [saved, ...orderTasks];
    onTasksChange(next);
  };

  const ensurePersistedTask = async (row: UnifiedRow): Promise<OrderDeliveryTask | null> => {
    if (row.task) return row.task;
    if (!row.linkedOrder) return null;
    const res = await adminFetch('/api/admin/order-tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'online',
        linkedOrderId: row.linkedOrder.id,
        assignedStaff: editStaff,
        deliveryDate: editDeliveryDate || undefined,
        deliveryInstructions: editInstructions,
      }),
    });
    const data = (await res.json()) as { task?: OrderDeliveryTask; error?: string };
    if (!res.ok || !data.task) {
      showToast(data.error || 'Could not initialize task workflow.', 'error');
      return null;
    }
    upsertLocalTask(data.task);
    return data.task;
  };

  const handleSaveTaskMeta = async () => {
    if (!selectedRow) return;
    setSavingTask(true);
    try {
      const targetTask = await ensurePersistedTask(selectedRow);
      if (!targetTask) return;
      const res = await adminFetch(`/api/admin/order-tasks/${targetTask.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignedStaff: editStaff,
          deliveryDate: editDeliveryDate,
          deliveryInstructions: editInstructions,
          advancePaidInr: Number(editAdvancePaid) || 0,
          status: editStatus,
        }),
      });
      const data = (await res.json()) as { task?: OrderDeliveryTask; error?: string };
      if (!res.ok || !data.task) {
        showToast(data.error || 'Failed to save order task.', 'error');
        return;
      }
      upsertLocalTask(data.task);
      showToast('Order task updated and saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingTask(false);
    }
  };

  const handleToggleChecklistItem = async (itemId: string) => {
    if (!selectedRow) return;
    setSavingTask(true);
    try {
      const targetTask = await ensurePersistedTask(selectedRow);
      if (!targetTask) return;
      const nextChecklist: OrderTaskChecklistItem[] = targetTask.checklist.map((c) =>
        c.id === itemId ? { ...c, completed: !c.completed } : c
      );
      const res = await adminFetch(`/api/admin/order-tasks/${targetTask.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checklist: nextChecklist }),
      });
      const data = (await res.json()) as { task?: OrderDeliveryTask; error?: string };
      if (!res.ok || !data.task) {
        showToast(data.error || 'Could not update checklist.', 'error');
        return;
      }
      upsertLocalTask(data.task);
    } finally {
      setSavingTask(false);
    }
  };

  const handleAddChecklistItem = async () => {
    const label = customChecklistText.trim();
    if (!selectedRow || !label) return;
    setSavingTask(true);
    try {
      const targetTask = await ensurePersistedTask(selectedRow);
      if (!targetTask) return;
      const nextChecklist: OrderTaskChecklistItem[] = [
        ...targetTask.checklist,
        { id: `chk-${Date.now()}`, label, completed: false },
      ];
      const res = await adminFetch(`/api/admin/order-tasks/${targetTask.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checklist: nextChecklist }),
      });
      const data = (await res.json()) as { task?: OrderDeliveryTask; error?: string };
      if (!res.ok || !data.task) {
        showToast(data.error || 'Could not add checklist item.', 'error');
        return;
      }
      upsertLocalTask(data.task);
      setCustomChecklistText('');
    } finally {
      setSavingTask(false);
    }
  };

  const handleRecordDelivery = async () => {
    if (!selectedRow) return;
    setRecordingDelivery(true);
    try {
      const targetTask = await ensurePersistedTask(selectedRow);
      if (!targetTask) return;
      const deliveries = Object.entries(deliveryInputs)
        .map(([lineId, val]) => ({ lineId, quantityDelivered: Math.floor(Number(val) || 0) }))
        .filter((d) => d.quantityDelivered > 0);
      if (deliveries.length === 0) {
        showToast('Enter at least one delivered quantity.', 'error');
        return;
      }

      const res = await adminFetch(`/api/admin/order-tasks/${targetTask.id}/deliver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveries,
          deductStock: selectedRow.source === 'offline' ? deductStockOnDelivery : false,
          note: deliveryNote,
        }),
      });
      const data = (await res.json()) as { task?: OrderDeliveryTask; error?: string };
      if (!res.ok || !data.task) {
        showToast(data.error || 'Failed to record delivery.', 'error');
        return;
      }
      upsertLocalTask(data.task);
      setEditStatus(data.task.status);
      setDeliveryInputs({});
      setDeliveryNote('');
      if (selectedRow.source === 'offline' && deductStockOnDelivery) {
        await onRefreshDashboard();
      }
      showToast('Delivery recorded successfully.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delivery update failed.', 'error');
    } finally {
      setRecordingDelivery(false);
    }
  };

  const handleDeleteOfflineTask = async (taskId: string) => {
    if (!window.confirm('Delete this manual offline order task?')) return;
    const res = await adminFetch(`/api/admin/order-tasks/${taskId}`, { method: 'DELETE' });
    if (!res.ok) {
      showToast('Failed to delete order task.', 'error');
      return;
    }
    onTasksChange(orderTasks.filter((t) => t.id !== taskId));
    if (selectedKey === `task:${taskId}`) setSelectedKey(null);
    showToast('Offline order deleted.', 'info');
  };

  // Offline order modal helpers
  const matchingCatalogProducts = useMemo(() => {
    const q = offlineProductSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 8);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [products, offlineProductSearch]);

  const addCatalogProductToOffline = (p: Product) => {
    setOfflineLines((prev) => {
      const existing = prev.find((l) => l.productId === p.id);
      if (existing) {
        return prev.map((l) => (l.productId === p.id ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...prev,
        {
          id: `oline-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: p.id,
          sku: p.sku || undefined,
          productName: p.name,
          quantity: 1,
          unitPriceInr: p.priceInr || 0,
        },
      ];
    });
    setOfflineProductSearch('');
  };

  const addCustomLineToOffline = () => {
    setOfflineLines((prev) => [
      ...prev,
      {
        id: `oline-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productName: '',
        quantity: 1,
        unitPriceInr: 0,
      },
    ]);
  };

  const offlineDraftTotal = useMemo(
    () => offlineLines.reduce((sum, l) => sum + Math.max(0, l.quantity) * Math.max(0, l.unitPriceInr), 0),
    [offlineLines]
  );
  const offlineDraftBalance = Math.max(0, offlineDraftTotal - (Number(offlineAdvancePaid) || 0));

  const handleCreateOfflineOrder = async () => {
    if (!offlineCustomerName.trim()) {
      showToast('Enter customer name.', 'error');
      return;
    }
    const validLines = offlineLines.filter((l) => l.productName.trim().length > 0 && l.quantity > 0);
    if (validLines.length === 0) {
      showToast('Add at least one product to the offline order.', 'error');
      return;
    }

    setCreatingOffline(true);
    try {
      const res = await adminFetch('/api/admin/order-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'offline',
          customerName: offlineCustomerName.trim(),
          customerPhone: offlineCustomerPhone.trim(),
          customerAddress: offlineCustomerAddress.trim(),
          orderDate: offlineOrderDate || today,
          deliveryDate: offlineDeliveryDate || undefined,
          deliveryInstructions: offlineInstructions.trim(),
          assignedStaff: offlineStaff.trim(),
          advancePaidInr: Number(offlineAdvancePaid) || 0,
          items: validLines,
        }),
      });
      const data = (await res.json()) as { task?: OrderDeliveryTask; error?: string };
      if (!res.ok || !data.task) {
        showToast(data.error || 'Could not create offline order.', 'error');
        return;
      }

      upsertLocalTask(data.task);
      setShowCreateModal(false);
      setOfflineCustomerName('');
      setOfflineCustomerPhone('');
      setOfflineCustomerAddress('');
      setOfflineDeliveryDate('');
      setOfflineInstructions('');
      setOfflineStaff('');
      setOfflineAdvancePaid('0');
      setOfflineLines([]);
      showToast(
        `Offline order ${data.task.orderNumber} saved (stock was NOT deducted).`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Creation failed.', 'error');
    } finally {
      setCreatingOffline(false);
    }
  };

  const detailChecklist: OrderTaskChecklistItem[] = selectedRow?.task?.checklist || createDefaultOrderTaskChecklist();
  const detailItems = selectedRow?.task
    ? selectedRow.task.items
    : selectedRow?.linkedOrder
    ? selectedRow.linkedOrder.items.map((it, idx) => ({
        id: `oline-${idx + 1}`,
        productId: it.productId,
        sku: it.sku,
        productName: it.name,
        quantity: it.quantity,
        unitPriceInr: it.unitPriceInr,
        deliveredQuantity: selectedRow.linkedOrder?.status === 'Delivered' ? it.quantity : 0,
        remainingQuantity: selectedRow.linkedOrder?.status === 'Delivered' ? 0 : it.quantity,
        lineTotalInr: it.lineTotalInr,
      }))
    : [];

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Order Tasks</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {kpis.active}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pending Deliveries</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#0891B2] dark:text-cyan-400 mt-1">
            {kpis.pendingDeliveries}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Overdue Tasks</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-rose-700 dark:text-rose-400 mt-1">
            {kpis.overdue}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Partially Delivered</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1">
            {kpis.partial}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Remaining Balance</div>
          <div className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {formatInr(kpis.balanceReceivable)}
          </div>
        </div>
      </div>

      {/* Main Toolbar + Unified List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer, order #, staff..."
                className="pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 w-60"
              />
            </div>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
              className="px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Sources</option>
              <option value="online">Online Orders</option>
              <option value="offline">Manual Offline Orders</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Statuses</option>
              {ORDER_TASK_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              title="Filter by order or delivery date"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Clear date
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setQuickFilter((f) => (f === 'pending_delivery' ? 'all' : 'pending_delivery'))
              }
              className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                quickFilter === 'pending_delivery'
                  ? 'bg-cyan-50 dark:bg-cyan-950/50 border-[#0891B2] text-[#0891B2] dark:text-cyan-300'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              Pending Deliveries ({kpis.pendingDeliveries})
            </button>
            <button
              type="button"
              onClick={() => setQuickFilter((f) => (f === 'overdue' ? 'all' : 'overdue'))}
              className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                quickFilter === 'overdue'
                  ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-500 text-rose-700 dark:text-rose-300'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              Overdue ({kpis.overdue})
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New Offline Order
            </button>
          </div>
        </div>

        {/* Unified Order & Task Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Order / Source</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Delivery / Staff</th>
                <th className="py-3 px-4">Progress</th>
                <th className="py-3 px-4 text-right">Amount / Balance</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    No orders or delivery tasks match your current filters.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr
                    key={row.key}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                      selectedKey === row.key ? 'bg-cyan-50/40 dark:bg-cyan-950/20' : ''
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {row.orderNumber}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                        <span className="font-medium uppercase">
                          {row.source === 'online' ? 'Online' : 'Offline'}
                        </span>
                        <span>·</span>
                        <span className="font-mono">{row.orderDate}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {row.customerName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        {row.customerPhone || 'No phone'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="flex items-center gap-1 text-slate-700 dark:text-slate-300">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono">
                          {row.deliveryDate || 'Date not set'}
                        </span>
                        {row.isOverdue && (
                          <span className="text-rose-600 dark:text-rose-400 font-semibold ml-1">
                            Overdue
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400 mt-1">
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>{row.assignedStaff || 'Unassigned'}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums">
                      <div className="text-slate-700 dark:text-slate-300">
                        Checklist: {row.checklistDone}/{row.checklistTotal}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                        Delivered: {row.deliveredQty}/{row.totalQty} units
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatInr(row.totalAmountInr)}
                      </div>
                      <div
                        className={`text-xs ${
                          row.balanceDueInr > 0
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        Bal: {formatInr(row.balanceDueInr)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span className={`text-xs font-semibold ${STATUS_STYLE[row.status]}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDetail(row)}
                          className="px-3 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 rounded-lg cursor-pointer"
                        >
                          Manage Tasks
                        </button>
                        {row.source === 'offline' && row.task && (
                          <button
                            type="button"
                            onClick={() => handleDeleteOfflineTask(row.task!.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg cursor-pointer"
                            title="Delete offline order"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Order & Delivery Task Workspace */}
      {selectedRow && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
                <h3 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                  {selectedRow.orderNumber} — {selectedRow.customerName}
                </h3>
                <span className="text-xs font-mono uppercase text-slate-500 dark:text-slate-400">
                  ({selectedRow.source})
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {selectedRow.customerPhone} · {selectedRow.customerAddress || 'No delivery address'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {selectedRow.linkedOrder && onOpenOnlineOrder && (
                <button
                  type="button"
                  onClick={() => onOpenOnlineOrder(selectedRow.linkedOrder!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Online Order & Invoice
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedKey(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Workflow Controls Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Workflow Status
              </label>
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as OrderTaskStatus)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                {ORDER_TASK_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Assigned Staff Member
              </label>
              <input
                type="text"
                value={editStaff}
                onChange={(e) => setEditStaff(e.target.value)}
                placeholder="e.g. Ramesh / Dispatch Team"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Target Delivery Date
              </label>
              <input
                type="date"
                value={editDeliveryDate}
                onChange={(e) => setEditDeliveryDate(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Advance Paid (₹)
              </label>
              <input
                type="number"
                min={0}
                value={editAdvancePaid}
                onChange={(e) => setEditAdvancePaid(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-end">
            <div className="flex-1 w-full">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Delivery Instructions / Notes
              </label>
              <input
                type="text"
                value={editInstructions}
                onChange={(e) => setEditInstructions(e.target.value)}
                placeholder="Fragile glassware packaging, call before delivery, etc."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              disabled={savingTask}
              onClick={handleSaveTaskMeta}
              className="px-4 py-2 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {savingTask ? 'Saving...' : 'Save Task Details'}
            </button>
          </div>

          {/* Two-Column Split: Checklist Left, Partial Deliveries Right */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Task Checklist */}
            <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 flex items-center justify-between">
                <span>Fulfillment Checklist</span>
                <span className="font-mono text-xs text-slate-500">
                  {detailChecklist.filter((c) => c.completed).length}/{detailChecklist.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {detailChecklist.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={savingTask}
                    onClick={() => handleToggleChecklistItem(item.id)}
                    className="w-full flex items-start gap-2.5 text-left p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                  >
                    {item.completed ? (
                      <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div
                        className={`text-sm ${
                          item.completed
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {item.label}
                      </div>
                      {item.completed && item.completedBy && (
                        <div className="text-[11px] text-slate-400 font-mono">
                          {item.completedBy} · {(item.completedAt || '').slice(0, 10)}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
              <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <input
                  type="text"
                  value={customChecklistText}
                  onChange={(e) => setCustomChecklistText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddChecklistItem();
                  }}
                  placeholder="Add custom task step..."
                  className="flex-1 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={savingTask || !customChecklistText.trim()}
                  onClick={handleAddChecklistItem}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer disabled:opacity-40"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Line Items & Partial Delivery Recorder */}
            <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Truck className="w-4 h-4 text-[#0891B2]" />
                  Products & Partial Delivery Tracking
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  Total: {formatInr(selectedRow.totalAmountInr)} · Bal:{' '}
                  {formatInr(selectedRow.balanceDueInr)}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3">Product</th>
                      <th className="py-2 px-2 text-right">Ord</th>
                      <th className="py-2 px-2 text-right">Del</th>
                      <th className="py-2 px-2 text-right">Rem</th>
                      <th className="py-2 pl-2 text-right w-28">Deliver Now</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {detailItems.map((line) => (
                      <tr key={line.id}>
                        <td className="py-2 pr-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {line.productName}
                          </div>
                          {line.sku && (
                            <div className="text-[11px] font-mono text-slate-500">SKU: {line.sku}</div>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">{line.quantity}</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {line.deliveredQuantity}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {line.remainingQuantity}
                        </td>
                        <td className="py-2 pl-2 text-right">
                          {line.remainingQuantity > 0 ? (
                            <input
                              type="number"
                              min={0}
                              max={line.remainingQuantity}
                              value={deliveryInputs[line.id] || ''}
                              onChange={(e) =>
                                setDeliveryInputs((prev) => ({ ...prev, [line.id]: e.target.value }))
                              }
                              placeholder="0"
                              className="w-20 px-2 py-1 text-right font-mono text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                            />
                          ) : (
                            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                              Done
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {detailItems.some((l) => l.remainingQuantity > 0) && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={deliveryNote}
                      onChange={(e) => setDeliveryNote(e.target.value)}
                      placeholder="Delivery note / challan / courier ref (optional)"
                      className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={recordingDelivery}
                      onClick={handleRecordDelivery}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {recordingDelivery ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <PackageCheck className="w-3.5 h-3.5" />
                      )}
                      Record Delivery
                    </button>
                  </div>

                  {selectedRow.source === 'offline' && (
                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={deductStockOnDelivery}
                        onChange={(e) => setDeductStockOnDelivery(e.target.checked)}
                        className="rounded border-slate-300 text-[#0891B2]"
                      />
                      Deduct delivered catalog product quantities from live inventory stock now
                    </label>
                  )}
                </div>
              )}

              {/* Delivery History */}
              {selectedRow.task && selectedRow.task.deliveryHistory.length > 0 && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Delivery History
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {selectedRow.task.deliveryHistory.map((h) => (
                      <div
                        key={h.id}
                        className="text-xs bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2.5 flex flex-col gap-0.5"
                      >
                        <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
                          <span>{h.date}</span>
                          <span>By {h.recordedBy}</span>
                        </div>
                        <div className="text-slate-800 dark:text-slate-200">
                          {h.items
                            .map(
                              (it) =>
                                `${it.productName} × ${it.quantityDelivered}${
                                  it.stockDeducted ? ' (stock deducted)' : ''
                                }`
                            )
                            .join(', ')}
                        </div>
                        {h.note && <div className="text-slate-500">{h.note}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Manual Offline Order Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
                  Create Manual Offline Order
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Track walk-in, phone, WhatsApp, or institutional orders before dispatch.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="bg-cyan-50 dark:bg-cyan-950/30 border border-cyan-200 dark:border-cyan-800 rounded-xl p-3 text-xs text-cyan-900 dark:text-cyan-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Creating an offline order does <strong>not</strong> record a completed sale and does{' '}
                  <strong>not</strong> deduct inventory stock. Stock is only deducted when you explicitly record dispatch/delivery.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    value={offlineCustomerName}
                    onChange={(e) => setOfflineCustomerName(e.target.value)}
                    placeholder="Customer or Institution Name"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={offlineCustomerPhone}
                    onChange={(e) => setOfflineCustomerPhone(e.target.value)}
                    placeholder="10-digit mobile or landline"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Delivery Address
                  </label>
                  <input
                    type="text"
                    value={offlineCustomerAddress}
                    onChange={(e) => setOfflineCustomerAddress(e.target.value)}
                    placeholder="Full delivery address"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Order Date
                  </label>
                  <input
                    type="date"
                    value={offlineOrderDate}
                    onChange={(e) => setOfflineOrderDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Expected Delivery Date
                  </label>
                  <input
                    type="date"
                    value={offlineDeliveryDate}
                    onChange={(e) => setOfflineDeliveryDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Assigned Staff Member
                  </label>
                  <input
                    type="text"
                    value={offlineStaff}
                    onChange={(e) => setOfflineStaff(e.target.value)}
                    placeholder="Staff name"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Advance Paid (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={offlineAdvancePaid}
                    onChange={(e) => setOfflineAdvancePaid(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Delivery Instructions
                  </label>
                  <input
                    type="text"
                    value={offlineInstructions}
                    onChange={(e) => setOfflineInstructions(e.target.value)}
                    placeholder="Optional packing / timing instructions"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Product Picker */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Order Products ({offlineLines.length})
                  </div>
                  <button
                    type="button"
                    onClick={addCustomLineToOffline}
                    className="text-xs font-medium text-[#0891B2] hover:underline cursor-pointer"
                  >
                    + Add Custom / Unlisted Item
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={offlineProductSearch}
                    onChange={(e) => setOfflineProductSearch(e.target.value)}
                    placeholder="Search catalog product by name, SKU, or barcode to add..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                  {offlineProductSearch.trim().length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {matchingCatalogProducts.length === 0 ? (
                        <div className="p-3 text-xs text-slate-500">No matching products found.</div>
                      ) : (
                        matchingCatalogProducts.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => addCatalogProductToOffline(p)}
                            className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs cursor-pointer"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {p.name}
                            </span>
                            <span className="font-mono text-slate-500 shrink-0">
                              {p.priceInr > 0 ? formatInr(p.priceInr) : '₹0'} · Stock: {p.stockQuantity}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {offlineLines.length > 0 && (
                  <div className="space-y-2">
                    {offlineLines.map((line) => (
                      <div
                        key={line.id}
                        className="grid grid-cols-12 gap-2 items-center bg-slate-50 dark:bg-slate-800/60 p-2 rounded-lg"
                      >
                        <input
                          type="text"
                          value={line.productName}
                          onChange={(e) =>
                            setOfflineLines((prev) =>
                              prev.map((l) =>
                                l.id === line.id ? { ...l, productName: e.target.value } : l
                              )
                            )
                          }
                          placeholder="Product name"
                          className="col-span-6 px-2 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="number"
                          min={1}
                          value={line.quantity}
                          onChange={(e) =>
                            setOfflineLines((prev) =>
                              prev.map((l) =>
                                l.id === line.id
                                  ? { ...l, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) }
                                  : l
                              )
                            )
                          }
                          className="col-span-2 px-2 py-1.5 text-xs font-mono text-right bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                          title="Quantity"
                        />
                        <input
                          type="number"
                          min={0}
                          value={line.unitPriceInr}
                          onChange={(e) =>
                            setOfflineLines((prev) =>
                              prev.map((l) =>
                                l.id === line.id
                                  ? { ...l, unitPriceInr: Math.max(0, Number(e.target.value) || 0) }
                                  : l
                              )
                            )
                          }
                          className="col-span-3 px-2 py-1.5 text-xs font-mono text-right bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                          title="Unit Rate (₹)"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setOfflineLines((prev) => prev.filter((l) => l.id !== line.id))
                          }
                          className="col-span-1 flex justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-between gap-2 text-xs font-mono tabular-nums">
                  <span className="text-slate-600 dark:text-slate-400">
                    Total Amount: <strong className="text-slate-900 dark:text-slate-100">{formatInr(offlineDraftTotal)}</strong>
                  </span>
                  <span className="text-amber-700 dark:text-amber-400">
                    Remaining Balance: <strong>{formatInr(offlineDraftBalance)}</strong>
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={creatingOffline}
                  onClick={handleCreateOfflineOrder}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {creatingOffline && <Loader2 className="w-4 h-4 animate-spin" />}
                  Save Offline Order
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
