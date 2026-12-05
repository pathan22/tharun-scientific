import { Clock, Loader2, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../context/StoreContext';
import {
  addSearchHistory,
  clearSearchHistory,
  getSearchHistory,
  searchProducts,
} from '../utils/search';
import { formatInr } from './ProductCard';

interface LiveSearchBarProps {
  initialQuery?: string;
  onQueryChange?: (query: string) => void;
  onSubmitSearch?: (query: string) => void;
  isSearching?: boolean;
  placeholder?: string;
  compact?: boolean;
}

export function LiveSearchBar({
  initialQuery = '',
  onQueryChange,
  onSubmitSearch,
  isSearching = false,
  placeholder = 'Search by product, chemical name, CAS, brand, packaging, or SKU (e.g., borosilicate, 500ml, TS-GLS-001)...',
  compact = false,
}: LiveSearchBarProps) {
  const { products, loadingCatalogue, navigate } = useStore();
  const [query, setQuery] = useState(initialQuery);
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState<string[]>(() => getSearchHistory());
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const allMatches = useMemo(() => {
    if (!query.trim()) return [];
    return searchProducts(products, query);
  }, [products, query]);

  const suggestions = useMemo(() => allMatches.slice(0, 6), [allMatches]);

  const executeSearch = (text: string) => {
    const trimmed = text.trim();
    if (trimmed) {
      setHistory(addSearchHistory(trimmed));
    }
    setFocused(false);
    if (onSubmitSearch) {
      onSubmitSearch(trimmed);
    } else {
      navigate('catalog', { search: trimmed || undefined });
    }
  };

  const showDropdown =
    focused &&
    (Boolean(query.trim()) || history.length > 0);

  return (
    <div ref={containerRef} className="relative w-full">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          executeSearch(query);
        }}
        className="flex items-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus-within:border-[#0891B2] dark:focus-within:border-cyan-400 focus-within:ring-2 focus-within:ring-cyan-500/20 rounded-xl overflow-hidden transition-colors"
      >
        {isSearching || loadingCatalogue ? (
          <Loader2 className="w-4 h-4 text-[#0891B2] dark:text-cyan-400 ml-3.5 shrink-0 animate-spin" />
        ) : (
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 ml-3.5 shrink-0" />
        )}
        <input
          type="text"
          value={query}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            setFocused(true);
            onQueryChange?.(next);
          }}
          placeholder={placeholder}
          aria-label="Search scientific catalogue"
          className={`w-full bg-transparent px-3 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none ${
            compact ? 'py-2 text-sm' : 'py-3 text-sm sm:text-base'
          }`}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              onQueryChange?.('');
              onSubmitSearch?.('');
            }}
            aria-label="Clear search"
            className="p-2 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
        <button
          type="submit"
          className={`bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'px-4 py-2' : 'px-5 py-3'
          }`}
        >
          Search
        </button>
      </form>

      {showDropdown && (
        <div className="absolute left-0 right-0 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-30 overflow-hidden">
          {!query.trim() && history.length > 0 && (
            <div className="p-3">
              <div className="flex items-center justify-between px-2 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Recent Searches</span>
                <button
                  type="button"
                  onClick={() => {
                    clearSearchHistory();
                    setHistory([]);
                  }}
                  className="text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="space-y-0.5">
                {history.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      setQuery(term);
                      onQueryChange?.(term);
                      executeSearch(term);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                    <span className="truncate">{term}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {query.trim() && suggestions.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              <div className="px-4 py-1.5 bg-slate-50 dark:bg-slate-800/70 text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Instant Suggestions</span>
                <span className="font-mono tabular-nums">
                  {allMatches.length} {allMatches.length === 1 ? 'match' : 'matches'}
                </span>
              </div>
              {suggestions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setHistory(addSearchHistory(item.name));
                    setFocused(false);
                    navigate('product', { param: item.id });
                  }}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {item.brand} · {item.categoryName} ·{' '}
                      <span className="font-mono">{item.sku}</span>
                      {item.packagingSize ? ` · ${item.packagingSize}` : ''}
                    </div>
                  </div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-[#0F2547] dark:text-cyan-400 shrink-0">
                    {formatInr(item.priceInr)}
                  </div>
                </button>
              ))}
              <button
                type="button"
                onClick={() => executeSearch(query)}
                className="w-full px-4 py-2.5 text-xs font-medium text-[#0891B2] dark:text-cyan-400 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-center cursor-pointer"
              >
                View all {allMatches.length} matching results for &ldquo;{query.trim()}&rdquo;
              </button>
            </div>
          )}

          {query.trim() && suggestions.length === 0 && (
            <div className="px-4 py-5 text-center space-y-1.5">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No catalogue items match &ldquo;{query.trim()}&rdquo;
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Try a shorter product name, brand, CAS number, or SKU, or contact Tharun Scientific for special orders.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
