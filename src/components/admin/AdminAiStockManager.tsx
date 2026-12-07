import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Download,
  FileText,
  Package,
  Printer,
  Send,
  ShieldCheck,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatInr } from '../ProductCard';
import type {
  AiAdminAction,
  AiInvoiceReference,
  AiStockProposal,
  InventoryItem,
} from '../../types/store';

interface ReferencedOrderCard {
  id: string;
  orderNumber: string;
  invoiceNumber?: string;
  customerName: string;
  totalInr: number;
  status: string;
  paymentStatus: string;
  isDeleted?: boolean;
  createdAt: string;
}

interface StockChatTurn {
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
  retryPrompt?: string;
  proposals?: AiStockProposal[];
  actions?: AiAdminAction[];
  referencedInventory?: InventoryItem[];
  referencedInvoices?: AiInvoiceReference[];
  referencedOrders?: ReferencedOrderCard[];
}

interface AdminAiStockManagerProps {
  adminEmail?: string;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onInventoryUpdated: () => Promise<void>;
  onOpenInvoiceRef?: (ref: AiInvoiceReference) => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

const STARTER_PROMPTS = [
  'Show all pending orders',
  "Show today's offline invoices",
  'Show all low-stock and out-of-stock products',
  'Show inventory summary across all categories',
];

function formatDiffEntries(
  before?: Record<string, unknown>,
  after?: Record<string, unknown>
): Array<{ key: string; beforeVal: string; afterVal: string }> {
  const keys = Array.from(
    new Set([...(before ? Object.keys(before) : []), ...(after ? Object.keys(after) : [])])
  );
  return keys.map((key) => ({
    key,
    beforeVal:
      before && before[key] !== undefined && before[key] !== null && before[key] !== ''
        ? String(before[key])
        : '—',
    afterVal:
      after && after[key] !== undefined && after[key] !== null && after[key] !== ''
        ? String(after[key])
        : '—',
  }));
}

export function AdminAiStockManager({
  adminEmail,
  adminFetch,
  onInventoryUpdated,
  onOpenInvoiceRef,
  showToast,
}: AdminAiStockManagerProps) {
  const [messages, setMessages] = useState<StockChatTurn[]>([
    {
      role: 'assistant',
      text:
        'Hello! I am Tharun AI Assistant. Ask me to:\n' +
        '• Search products, inspect live stock, or adjust stock (with confirmation)\n' +
        '• Add a new product (step-by-step with confirmation) or update product pricing/details\n' +
        '• Find orders, review pending orders, or archive/restore orders (with confirmation)\n' +
        '• Generate or retrieve online & offline invoices and download PDFs',
    },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [actingProposalId, setActingProposalId] = useState<string | null>(null);
  const [actingActionId, setActingActionId] = useState<string | null>(null);
  const [downloadingPdfTarget, setDownloadingPdfTarget] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  const [busyStatus, setBusyStatus] = useState<string>('Querying live inventory, orders & invoices...');

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || busy || cooldownSec > 0) return;

    const history = messages
      .slice(1)
      .filter((m) => !m.isError)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setInput('');
    setBusy(true);
    setBusyStatus('Querying live inventory, orders & invoices...');

    const attemptAdminChat = async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 38_000);
      try {
        const res = await adminFetch('/api/admin/ai-stock/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({ message: trimmed, history }),
        });

        const rawText = await res.text();
        let data: {
          reply?: string;
          pendingProposals?: AiStockProposal[];
          pendingActions?: AiAdminAction[];
          referencedInventory?: InventoryItem[];
          referencedInvoices?: AiInvoiceReference[];
          referencedOrders?: ReferencedOrderCard[];
          error?: string;
          retryAfterSeconds?: number;
        } = {};
        try {
          data = rawText ? (JSON.parse(rawText) as typeof data) : {};
        } catch {
          data = { error: `Unexpected server response (HTTP ${res.status}).` };
        }
        return { res, data };
      } finally {
        clearTimeout(timeoutId);
      }
    };

    try {
      let attempt = await attemptAdminChat();
      const isTransientRetryable =
        !attempt.res.ok &&
        [502, 503, 504].includes(attempt.res.status) &&
        !(attempt.data.error || '').toLowerCase().includes('api key');

      if (isTransientRetryable) {
        setBusyStatus('AI service busy — retrying automatically with backup model...');
        await new Promise((resolve) => setTimeout(resolve, 900));
        attempt = await attemptAdminChat();
      }

      const { res, data } = attempt;
      if (!res.ok) {
        if (res.status === 429 || res.status === 503 || res.status === 504) {
          const waitSec = Math.max(
            2,
            Math.min(30, Number(data.retryAfterSeconds) || (res.status === 429 ? 5 : 3))
          );
          setCooldownSec(waitSec);
        }
        throw new Error(data.error || `Tharun AI Assistant request failed (HTTP ${res.status}).`);
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.reply || 'Request completed.',
          proposals: data.pendingProposals || [],
          actions: data.pendingActions || [],
          referencedInventory: data.referencedInventory || [],
          referencedInvoices: data.referencedInvoices || [],
          referencedOrders: data.referencedOrders || [],
        },
      ]);
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: isAbort
            ? 'AI request timed out while waiting for server response. Please click Retry.'
            : err instanceof Error
            ? err.message
            : 'Unable to reach Tharun AI Assistant.',
          isError: true,
          retryPrompt: trimmed,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmProposal = async (proposalId: string) => {
    setActingProposalId(proposalId);
    try {
      const res = await adminFetch('/api/admin/ai-stock/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        proposal?: AiStockProposal;
        item?: InventoryItem;
        error?: string;
      };
      if (!res.ok || !out.proposal) {
        throw new Error(out.error || 'Could not confirm stock change.');
      }

      setMessages((prev) =>
        prev.map((turn) => ({
          ...turn,
          proposals: turn.proposals?.map((p) => (p.id === proposalId ? out.proposal! : p)),
        }))
      );
      await onInventoryUpdated();
      showToast(
        `Confirmed: ${out.proposal.sku} available stock updated to ${out.item?.availableQuantity ?? out.proposal.proposedAvailable}.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Confirmation failed.', 'error');
    } finally {
      setActingProposalId(null);
    }
  };

  const handleCancelProposal = async (proposalId: string) => {
    setActingProposalId(proposalId);
    try {
      const res = await adminFetch('/api/admin/ai-stock/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId }),
      });
      const out = (await res.json()) as { ok?: boolean; proposal?: AiStockProposal; error?: string };
      if (!res.ok || !out.proposal) throw new Error(out.error || 'Unable to cancel proposal.');
      setMessages((prev) =>
        prev.map((turn) => ({
          ...turn,
          proposals: turn.proposals?.map((p) => (p.id === proposalId ? out.proposal! : p)),
        }))
      );
      showToast('Proposed stock change cancelled.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cancel failed.', 'error');
    } finally {
      setActingProposalId(null);
    }
  };

  const handleConfirmAdminAction = async (actionId: string) => {
    setActingActionId(actionId);
    try {
      const res = await adminFetch('/api/admin/ai-assistant/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        action?: AiAdminAction;
        error?: string;
      };
      if (!res.ok || !out.action) {
        throw new Error(out.error || 'Could not execute confirmed action.');
      }

      setMessages((prev) =>
        prev.map((turn) => ({
          ...turn,
          actions: turn.actions?.map((a) => (a.id === actionId ? out.action! : a)),
        }))
      );
      await onInventoryUpdated();
      showToast(`Confirmed & saved: ${out.action.title}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action confirmation failed.', 'error');
    } finally {
      setActingActionId(null);
    }
  };

  const handleCancelAdminAction = async (actionId: string) => {
    setActingActionId(actionId);
    try {
      const res = await adminFetch('/api/admin/ai-assistant/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId }),
      });
      const out = (await res.json()) as {
        ok?: boolean;
        action?: AiAdminAction;
        error?: string;
      };
      if (!res.ok || !out.action) {
        throw new Error(out.error || 'Unable to cancel action.');
      }

      setMessages((prev) =>
        prev.map((turn) => ({
          ...turn,
          actions: turn.actions?.map((a) => (a.id === actionId ? out.action! : a)),
        }))
      );
      showToast('Pending action cancelled.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cancel failed.', 'error');
    } finally {
      setActingActionId(null);
    }
  };

  const handleDownloadInvoiceRefPdf = async (inv: AiInvoiceReference) => {
    setDownloadingPdfTarget(inv.targetId);
    try {
      const res = await adminFetch(inv.pdfUrl);
      if (!res.ok) {
        let msg = `PDF download failed (HTTP ${res.status}).`;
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
      const safeInv = (inv.invoiceNumber || inv.referenceNumber).replace(/[^a-zA-Z0-9_-]/g, '-');
      a.href = blobUrl;
      a.download = `Invoice-${safeInv}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to download PDF.', 'error');
    } finally {
      setDownloadingPdfTarget(null);
    }
  };

  return (
    <div className="no-print space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Header */}
        <div className="bg-[#0F2547] dark:bg-slate-950 border-b border-slate-200/10 dark:border-slate-800 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-400/30 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5 text-cyan-300" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold leading-tight">
                Tharun AI Operations &amp; Stock Assistant
              </h2>
              <p className="text-xs text-cyan-200 mt-0.5">
                Live products, stock, orders &amp; online/offline invoices · Signed in as{' '}
                <span className="font-mono text-white">{adminEmail || 'admin'}</span>
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-[11px] font-semibold text-emerald-200">
            <ShieldCheck className="w-3.5 h-3.5" />
            All Database Changes Require Confirmation
          </div>
        </div>

        {/* Starter prompts */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={busy}
              onClick={() => sendMessage(prompt)}
              className="text-xs px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#0891B2] text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer transition-colors"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Chat stream */}
        <div
          ref={scrollRef}
          className="p-5 space-y-4 max-h-[560px] min-h-[360px] overflow-y-auto bg-slate-50/70 dark:bg-slate-950/60"
        >
          {messages.map((turn, idx) => (
            <div
              key={idx}
              className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[90%] lg:max-w-[78%] rounded-xl px-4 py-3 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                  turn.role === 'user'
                    ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                    : turn.isError
                    ? 'bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                }`}
              >
                <div>{turn.text}</div>
                {turn.isError && turn.retryPrompt && (
                  <button
                    type="button"
                    disabled={busy || cooldownSec > 0}
                    onClick={() => sendMessage(turn.retryPrompt!)}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/50 rounded-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {cooldownSec > 0 ? `Retry in ${cooldownSec}s` : 'Retry Question'}
                  </button>
                )}
              </div>

              {/* Pending Stock Proposal Confirmation Cards */}
              {turn.proposals && turn.proposals.length > 0 && (
                <div className="mt-2.5 w-full max-w-xl space-y-2.5">
                  {turn.proposals.map((prop) => {
                    const isPending = prop.status === 'pending';
                    const isConfirmed = prop.status === 'confirmed';
                    const isActing = actingProposalId === prop.id;

                    return (
                      <div
                        key={prop.id}
                        className={`rounded-xl border p-4 text-xs space-y-3 shadow-sm ${
                          isConfirmed
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800'
                            : isPending
                            ? 'bg-amber-50/80 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700'
                            : 'bg-slate-100 dark:bg-slate-800/70 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-bold text-[#0F2547] dark:text-slate-100">
                            {isConfirmed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : isPending ? (
                              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                            ) : (
                              <XCircle className="w-4 h-4 text-slate-500" />
                            )}
                            <span>
                              {isConfirmed
                                ? 'Stock Change Committed to Database'
                                : isPending
                                ? 'Confirmation Required Before Stock Update'
                                : `Proposal ${prop.status.toUpperCase()}`}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 uppercase">
                            {prop.operation.replace('_', ' ')}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                          <div className="col-span-2 sm:col-span-2">
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              Product &amp; SKU
                            </div>
                            <div className="font-semibold text-[#0F2547] dark:text-slate-100">
                              {prop.productName}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {prop.sku}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {prop.operation === 'set_threshold'
                                ? 'Threshold Change'
                                : 'Available Stock'}
                            </div>
                            <div className="font-mono font-bold text-sm text-[#0F2547] dark:text-cyan-300 mt-0.5">
                              {prop.operation === 'set_threshold'
                                ? `${prop.currentThreshold} → ${prop.proposedThreshold}`
                                : `${prop.currentAvailable} → ${prop.proposedAvailable}`}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {prop.operation === 'set_threshold' ? 'Available Units' : 'Total Stock'}
                            </div>
                            <div className="font-mono font-semibold text-sm text-slate-700 dark:text-slate-200 mt-0.5">
                              {prop.operation === 'set_threshold'
                                ? prop.currentAvailable
                                : `${prop.currentTotal} → ${prop.proposedTotal}`}
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-700 dark:text-slate-300">
                          <span className="font-semibold">Reason:</span> {prop.reason}
                        </div>

                        {isPending && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isActing}
                              onClick={() => handleConfirmProposal(prop.id)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white rounded-lg cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {isActing ? 'Committing...' : 'Confirm & Apply'}
                            </button>
                            <button
                              type="button"
                              disabled={isActing}
                              onClick={() => handleCancelProposal(prop.id)}
                              className="px-3.5 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pending Catalog / Order Admin Action Confirmation Cards */}
              {turn.actions && turn.actions.length > 0 && (
                <div className="mt-2.5 w-full max-w-xl space-y-2.5">
                  {turn.actions.map((act) => {
                    const isPending = act.status === 'pending';
                    const isConfirmed = act.status === 'confirmed';
                    const isDestructive = act.actionType === 'delete_order';
                    const isActing = actingActionId === act.id;
                    const diffRows = formatDiffEntries(act.previewBefore, act.previewAfter);

                    return (
                      <div
                        key={act.id}
                        className={`rounded-xl border p-4 text-xs space-y-3 shadow-sm ${
                          isConfirmed
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800'
                            : isPending && isDestructive
                            ? 'bg-rose-50/85 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700'
                            : isPending
                            ? 'bg-amber-50/80 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700'
                            : 'bg-slate-100 dark:bg-slate-800/70 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-bold text-[#0F2547] dark:text-slate-100">
                            {isConfirmed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : isPending ? (
                              <AlertTriangle
                                className={`w-4 h-4 ${
                                  isDestructive
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              />
                            ) : (
                              <XCircle className="w-4 h-4 text-slate-500" />
                            )}
                            <span>
                              {isConfirmed
                                ? `Saved: ${act.title}`
                                : isPending
                                ? `Confirm ${act.title}`
                                : `${act.title} (${act.status.toUpperCase()})`}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 uppercase">
                            {act.actionType.replace(/_/g, ' ')}
                          </span>
                        </div>

                        <div className="text-slate-700 dark:text-slate-200 font-medium">
                          {act.summary}
                        </div>

                        {diffRows.length > 0 && (
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                            {diffRows.map((row) => (
                              <div
                                key={row.key}
                                className="px-3 py-1.5 grid grid-cols-3 gap-2 items-center text-[11px]"
                              >
                                <span className="font-semibold text-slate-500 dark:text-slate-400 capitalize">
                                  {row.key}
                                </span>
                                {act.previewBefore ? (
                                  <>
                                    <span className="font-mono text-slate-500 line-through truncate">
                                      {row.beforeVal}
                                    </span>
                                    <span className="font-mono font-bold text-[#0F2547] dark:text-cyan-300 truncate">
                                      &rarr; {row.afterVal}
                                    </span>
                                  </>
                                ) : (
                                  <span className="col-span-2 font-mono font-semibold text-[#0F2547] dark:text-slate-100">
                                    {row.afterVal}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {isPending && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isActing}
                              onClick={() => handleConfirmAdminAction(act.id)}
                              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:bg-slate-400 ${
                                isDestructive
                                  ? 'bg-rose-700 hover:bg-rose-800'
                                  : 'bg-emerald-700 hover:bg-emerald-800'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {isActing
                                ? 'Applying...'
                                : isDestructive
                                ? 'Confirm Archive / Delete'
                                : 'Confirm & Save'}
                            </button>
                            <button
                              type="button"
                              disabled={isActing}
                              onClick={() => handleCancelAdminAction(act.id)}
                              className="px-3.5 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Referenced Invoices with Preview & PDF Download */}
              {turn.referencedInvoices && turn.referencedInvoices.length > 0 && (
                <div className="mt-2.5 w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {turn.referencedInvoices.slice(0, 8).map((inv) => (
                    <div
                      key={`${inv.kind}-${inv.targetId}`}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2 text-xs shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-[#0F2547] dark:text-cyan-300 flex items-center gap-1.5 truncate">
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{inv.invoiceNumber}</span>
                          </div>
                          <div className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                            {inv.customerName}
                          </div>
                        </div>
                        <span className="shrink-0 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-300">
                          {inv.kind === 'offline_sale' ? 'Offline' : 'Online'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <span>{new Date(inv.date).toLocaleDateString('en-IN')}</span>
                        <span className="font-bold text-slate-900 dark:text-slate-100">
                          {formatInr(inv.totalInr)}
                          {inv.taxInr > 0 ? ` (GST ${formatInr(inv.taxInr)})` : ''}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {onOpenInvoiceRef && (
                          <button
                            type="button"
                            onClick={() => onOpenInvoiceRef(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-slate-300 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            Preview / Print
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={downloadingPdfTarget === inv.targetId}
                          onClick={() => handleDownloadInvoiceRefPdf(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0891B2] hover:bg-cyan-700 text-white rounded-md cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          {downloadingPdfTarget === inv.targetId ? 'Generating...' : 'Download PDF'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Referenced Orders */}
              {turn.referencedOrders && turn.referencedOrders.length > 0 && (
                <div className="mt-2 w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {turn.referencedOrders.slice(0, 6).map((ord) => (
                    <div
                      key={ord.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F2547] dark:text-slate-100 truncate flex items-center gap-1.5">
                          <ShoppingBag className="w-3.5 h-3.5 text-[#0891B2] shrink-0" />
                          <span className="font-mono">#{ord.orderNumber}</span>
                          {ord.isDeleted && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 text-[10px]">
                              Archived
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {ord.customerName}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono">
                        <div className="font-bold text-[#0F2547] dark:text-cyan-300">
                          {formatInr(ord.totalInr)}
                        </div>
                        <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                          {ord.status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Referenced live inventory snapshot */}
              {turn.referencedInventory && turn.referencedInventory.length > 0 && (
                <div className="mt-2 w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {turn.referencedInventory.slice(0, 4).map((item) => (
                    <div
                      key={item.productId}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F2547] dark:text-slate-100 truncate flex items-center gap-1">
                          <Package className="w-3.5 h-3.5 text-[#0891B2] shrink-0" />
                          <span className="truncate">{item.productName}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {item.sku} · {item.brand}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono">
                        <div className="font-bold text-[#0F2547] dark:text-cyan-300">
                          {item.availableQuantity} avail
                        </div>
                        <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                          {item.status.replace('_', ' ')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {busy && (
            <div className="inline-block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">
              {busyStatus}
            </div>
          )}
        </div>

        {/* Input bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about orders, online/offline invoices, adding products, or stock updates..."
            className="flex-1 px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0891B2] dark:focus:border-cyan-400"
          />
          <button
            type="submit"
            disabled={busy || cooldownSec > 0 || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white rounded-xl cursor-pointer disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" />
            {cooldownSec > 0 ? `Wait ${cooldownSec}s` : 'Send'}
          </button>
        </form>
      </div>
    </div>
  );
}
