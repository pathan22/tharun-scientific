import { Bot, Send, ShoppingCart, X, ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatInr } from './ProductCard';
import { useStore } from '../context/StoreContext';

interface RecommendedProduct {
  id: string;
  name: string;
  sku: string;
  priceInr: number;
  availability: string;
  safetyClass: string;
  isSampleData?: boolean;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  products?: RecommendedProduct[];
  isError?: boolean;
  retryPrompt?: string;
}

const STARTER_PROMPTS = [
  'Do you have laboratory glassware?',
  'Compare analytical balance & microscope',
  'What are your Kadapa store hours?',
  'How do restricted chemical orders work?',
];

export function TharunAiWidget() {
  const { navigate, addToCart, aiEnabled, routeState } = useStore();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyStatus, setBusyStatus] = useState<string>('Checking live Tharun Scientific catalogue...');
  const [cooldownSec, setCooldownSec] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: 'Welcome to Tharun Scientific. Ask me to search our live catalogue, compare equipment specs, check stock & INR pricing, or explain our Kadapa ordering process.',
    },
  ]);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  if (!aiEnabled || routeState.route === 'admin' || routeState.route === 'admin-login') {
    return null;
  }

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || busy || cooldownSec > 0) return;

    const priorHistory = messages
      .slice(1)
      .filter((m) => !m.isError)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setInput('');
    setBusy(true);
    setBusyStatus('Checking live Tharun Scientific catalogue...');

    const attemptChatRequest = async (): Promise<{
      res: Response;
      data: {
        reply?: string;
        recommendedProducts?: RecommendedProduct[];
        error?: string;
        retryAfterSeconds?: number;
      };
    }> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 35_000);
      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: trimmed,
            history: priorHistory,
          }),
        });
        const rawText = await res.text();
        let data: {
          reply?: string;
          recommendedProducts?: RecommendedProduct[];
          error?: string;
          retryAfterSeconds?: number;
        } = {};
        try {
          data = rawText ? (JSON.parse(rawText) as typeof data) : {};
        } catch {
          data = {
            error: res.ok
              ? 'Received malformed AI response.'
              : `Service error (HTTP ${res.status}). Please retry.`,
          };
        }
        return { res, data };
      } finally {
        clearTimeout(timeoutId);
      }
    };

    try {
      let attempt = await attemptChatRequest();
      const isTransientRetryable =
        !attempt.res.ok &&
        [502, 503, 504].includes(attempt.res.status) &&
        !(attempt.data.error || '').toLowerCase().includes('api key') &&
        !(attempt.data.error || '').toLowerCase().includes('disabled');

      if (isTransientRetryable) {
        setBusyStatus('AI high demand detected — switching to backup capacity...');
        await new Promise((resolve) => setTimeout(resolve, 900));
        attempt = await attemptChatRequest();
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
        throw new Error(data.error || `Assistant service unavailable (HTTP ${res.status}).`);
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.reply || 'No response received.',
          products: data.recommendedProducts || [],
        },
      ]);
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: isAbort
            ? 'AI request timed out while waiting for response. Please tap Retry.'
            : err instanceof Error
            ? err.message
            : 'Unable to reach Tharun AI Assistant right now.',
          isError: true,
          retryPrompt: trimmed,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-50">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Tharun AI Assistant"
          className="inline-flex items-center gap-2 px-4 py-3 bg-[#0F2547] hover:bg-[#163361] dark:bg-slate-900 dark:hover:bg-slate-800 text-white text-sm font-semibold rounded-2xl shadow-lg border border-cyan-500/30 dark:border-cyan-400/40 transition-transform hover:-translate-y-0.5 cursor-pointer"
        >
          <Bot className="w-5 h-5 text-cyan-300" />
          <span>AI</span>
        </button>
      ) : (
        <div className="w-[calc(100vw-2rem)] sm:w-[400px] h-[540px] max-h-[80vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          <div className="bg-[#0F2547] dark:bg-slate-950 border-b border-transparent dark:border-slate-800 text-white px-4 py-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Bot className="w-5 h-5 text-cyan-300 shrink-0" />
              <div>
                <div className="font-display text-sm font-bold leading-tight">
                  Tharun AI Assistant
                </div>
                <div className="text-[11px] text-cyan-200">
                  Verified Catalogue &amp; Order Guide
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Tharun AI Assistant"
              className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50 dark:bg-slate-950/70">
            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-[#0F2547] dark:bg-cyan-600 text-white'
                      : msg.isError
                      ? 'bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <div>{msg.text}</div>
                  {msg.isError && msg.retryPrompt && (
                    <button
                      type="button"
                      disabled={busy || cooldownSec > 0}
                      onClick={() => sendMessage(msg.retryPrompt!)}
                      className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/50 rounded-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {cooldownSec > 0 ? `Retry in ${cooldownSec}s` : 'Retry'}
                    </button>
                  )}
                </div>

                {msg.products && msg.products.length > 0 && (
                  <div className="mt-2 w-full space-y-1.5">
                    {msg.products.map((prod) => (
                      <div
                        key={prod.id}
                        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => navigate('product', { param: prod.id })}
                          className="text-left min-w-0 flex-1 cursor-pointer group"
                        >
                          <div className="font-semibold text-[#0F2547] dark:text-slate-100 group-hover:text-[#0891B2] dark:group-hover:text-cyan-400 truncate flex items-center gap-1">
                            <span className="truncate">{prod.name}</span>
                            <ArrowUpRight className="w-3 h-3 shrink-0" />
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {prod.sku} · {formatInr(prod.priceInr)} ·{' '}
                            {prod.availability.replace('_', ' ')}
                          </div>
                        </button>
                        {prod.safetyClass !== 'restricted' &&
                          prod.availability !== 'out_of_stock' &&
                          prod.availability !== 'unconfirmed' && (
                            <button
                              type="button"
                              onClick={() => addToCart(prod.id, 1)}
                              aria-label={`Add ${prod.name} to cart`}
                              className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-[#0F2547] dark:hover:bg-cyan-600 hover:text-white text-[#0F2547] dark:text-slate-200 rounded-lg transition-colors shrink-0 cursor-pointer"
                            >
                              <ShoppingCart className="w-3.5 h-3.5" />
                            </button>
                          )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {busy && (
              <div className="text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5 inline-block">
                {busyStatus}
              </div>
            )}
          </div>

          {messages.length <= 2 && (
            <div className="px-3 py-2 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendMessage(prompt)}
                  className="text-[11px] px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-md cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(input);
            }}
            className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about glassware, SKUs, prices..."
              className="flex-1 px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-[#0891B2] dark:focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={busy || cooldownSec > 0 || !input.trim()}
              aria-label="Send message"
              title={cooldownSec > 0 ? `Wait ${cooldownSec}s` : 'Send message'}
              className="p-2.5 bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 disabled:bg-slate-200 dark:disabled:bg-slate-800 text-white rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
