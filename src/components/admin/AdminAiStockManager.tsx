import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Package,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AiStockProposal, InventoryItem } from '../../types/store';

interface StockChatTurn {
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
  retryPrompt?: string;
  proposals?: AiStockProposal[];
  referencedInventory?: InventoryItem[];
}

interface AdminAiStockManagerProps {
  adminEmail?: string;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onInventoryUpdated: () => Promise<void>;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

const STARTER_PROMPTS = [
  'Show inventory summary across all categories',
  'Show all low-stock and out-of-stock products',
  'Search laboratory glassware in our catalogue',
  'How do I confirm a stock addition?',
];

export function AdminAiStockManager({
  adminEmail,
  adminFetch,
  onInventoryUpdated,
  showToast,
}: AdminAiStockManagerProps) {
  const [messages, setMessages] = useState<StockChatTurn[]>([
    {
      role: 'assistant',
      text: 'Hello! I am Tharun AI Assistant. Ask me to search products, check actual stock quantities, identify low-stock items, or add/update stock (with confirmation before saving).',
    },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [actingProposalId, setActingProposalId] = useState<string | null>(null);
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

    try {
      const res = await adminFetch('/api/admin/ai-stock/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed, history }),
      });

      const rawText = await res.text();
      let data: {
        reply?: string;
        pendingProposals?: AiStockProposal[];
        referencedInventory?: InventoryItem[];
        error?: string;
        retryAfterSeconds?: number;
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = { error: `Unexpected server response (HTTP ${res.status}).` };
      }

      if (!res.ok) {
        if (res.status === 429) {
          const waitSec = Math.max(3, Math.min(30, Number(data.retryAfterSeconds) || 5));
          setCooldownSec(waitSec);
        }
        throw new Error(data.error || `Tharun AI Assistant request failed (HTTP ${res.status}).`);
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.reply || 'Inventory query completed.',
          proposals: data.pendingProposals || [],
          referencedInventory: data.referencedInventory || [],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to reach Tharun AI Assistant.',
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
                Tharun AI Assistant
              </h2>
              <p className="text-xs text-cyan-200 mt-0.5">
                Search products, check live stock &amp; low-stock alerts · Signed in as{' '}
                <span className="font-mono text-white">{adminEmail || 'admin'}</span>
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-[11px] font-semibold text-emerald-200">
            <ShieldCheck className="w-3.5 h-3.5" />
            Stock Updates Require Confirmation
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
          className="p-5 space-y-4 max-h-[520px] min-h-[340px] overflow-y-auto bg-slate-50/70 dark:bg-slate-950/60"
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

              {/* Pending or Resolved Confirmation Cards */}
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
                                ? 'Confirmation Required Before Database Update'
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
              Querying live SQLite inventory &amp; movement records...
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
            placeholder="Ask about stock levels, brands, low stock, or request a stock-in / stock-out..."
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
