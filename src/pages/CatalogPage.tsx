import { AlertTriangle, Filter, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { LiveSearchBar } from '../components/LiveSearchBar';
import { ProductCard } from '../components/ProductCard';
import { useStore } from '../context/StoreContext';
import { searchProducts } from '../utils/search';
import type { AvailabilityStatus, Product, SafetyClassification } from '../types/store';

type SortOption = 'relevance' | 'price_asc' | 'price_desc' | 'popular' | 'newest';

export function CatalogPage() {
  const { products, categories, routeState, loadingCatalogue, catalogueError, refreshCatalogue } =
    useStore();

  const [query, setQuery] = useState(routeState.search || '');
  const [selectedCategory, setSelectedCategory] = useState(routeState.category || 'all');
  const [selectedBrand, setSelectedBrand] = useState('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | AvailabilityStatus>('all');
  const [safetyFilter, setSafetyFilter] = useState<'all' | SafetyClassification>('all');
  const [maxPrice, setMaxPrice] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortOption>('relevance');
  const [showFiltersMobile, setShowFiltersMobile] = useState(false);

  const [apiResults, setApiResults] = useState<Product[] | null>(null);
  const [apiTotalInCatalog, setApiTotalInCatalog] = useState<number | null>(null);
  const [apiUnfilteredMatches, setApiUnfilteredMatches] = useState<number | null>(null);
  const [isSearchingApi, setIsSearchingApi] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    setQuery(routeState.search || '');
    setSelectedCategory(routeState.category || 'all');
  }, [routeState.search, routeState.category]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsSearchingApi(true);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (selectedCategory !== 'all') params.set('category', selectedCategory);
        if (selectedBrand !== 'all') params.set('brand', selectedBrand);
        if (availabilityFilter !== 'all') params.set('availability', availabilityFilter);
        if (safetyFilter !== 'all') params.set('safety', safetyFilter);
        if (maxPrice.trim()) params.set('maxPrice', maxPrice.trim());
        params.set('sort', sortBy);

        const res = await fetch(`/api/products/search?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Search service responded with HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          products: Product[];
          totalInCatalog: number;
          unfilteredMatchCount: number;
        };
        setApiResults(Array.isArray(data.products) ? data.products : []);
        setApiTotalInCatalog(typeof data.totalInCatalog === 'number' ? data.totalInCatalog : null);
        setApiUnfilteredMatches(
          typeof data.unfilteredMatchCount === 'number' ? data.unfilteredMatchCount : null
        );
        setSearchError(null);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setSearchError(
          err instanceof Error
            ? `${err.message}. Showing local catalogue match.`
            : 'Unable to reach search API. Showing local catalogue match.'
        );
        setApiResults(null);
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchingApi(false);
        }
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    availabilityFilter,
    maxPrice,
    products,
    query,
    safetyFilter,
    selectedBrand,
    selectedCategory,
    sortBy,
  ]);

  const brands = useMemo(() => {
    return Array.from(new Set(products.map((p) => p.brand).filter(Boolean))).sort();
  }, [products]);

  const localEvaluation = useMemo(() => {
    const searched = query.trim() ? searchProducts(products, query) : [...products];
    const normalizedCategory = selectedCategory.toLowerCase();

    const filtered = searched.filter((p) => {
      if (selectedCategory !== 'all') {
        const matchesId = p.categoryId.toLowerCase() === normalizedCategory;
        const matchesName = p.categoryName.toLowerCase() === normalizedCategory;
        if (!matchesId && !matchesName) return false;
      }
      if (selectedBrand !== 'all' && p.brand !== selectedBrand) return false;
      if (availabilityFilter !== 'all' && p.availability !== availabilityFilter) return false;
      if (safetyFilter !== 'all' && p.safetyClass !== safetyFilter) return false;
      if (maxPrice && !Number.isNaN(Number(maxPrice)) && p.priceInr > Number(maxPrice)) {
        return false;
      }
      return true;
    });

    let sorted = filtered;
    if (sortBy === 'price_asc') {
      sorted = [...filtered].sort((a, b) => a.priceInr - b.priceInr);
    } else if (sortBy === 'price_desc') {
      sorted = [...filtered].sort((a, b) => b.priceInr - a.priceInr);
    } else if (sortBy === 'popular') {
      sorted = [...filtered].sort(
        (a, b) => Number(Boolean(b.isBestSeller)) - Number(Boolean(a.isBestSeller))
      );
    } else if (sortBy === 'newest') {
      sorted = [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    return {
      filtered: sorted,
      unfilteredCount: searched.length,
    };
  }, [
    availabilityFilter,
    maxPrice,
    products,
    query,
    safetyFilter,
    selectedBrand,
    selectedCategory,
    sortBy,
  ]);

  const filteredProducts = apiResults ?? localEvaluation.filtered;
  const totalInCatalog = apiTotalInCatalog ?? products.length;
  const unfilteredMatchesCount = apiUnfilteredMatches ?? localEvaluation.unfilteredCount;

  const hasActiveSidebarFilters =
    selectedCategory !== 'all' ||
    selectedBrand !== 'all' ||
    availabilityFilter !== 'all' ||
    safetyFilter !== 'all' ||
    maxPrice.trim() !== '';

  const resetSidebarFiltersOnly = () => {
    setSelectedCategory('all');
    setSelectedBrand('all');
    setAvailabilityFilter('all');
    setSafetyFilter('all');
    setMaxPrice('');
  };

  const resetFilters = () => {
    setQuery('');
    resetSidebarFiltersOnly();
    setSortBy('relevance');
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100">
              Scientific Product Catalogue
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Typo-tolerant search across product names, brands, packaging sizes, chemical names, CAS numbers, and SKUs.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {isSearchingApi && (
              <span className="inline-flex items-center gap-1.5 text-[#0891B2] dark:text-cyan-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Searching...
              </span>
            )}
            <span>
              Showing {filteredProducts.length} of {totalInCatalog} listings
              {query.trim() ? ` for "${query.trim()}"` : ''}
            </span>
          </div>
        </div>

        <LiveSearchBar
          initialQuery={query}
          isSearching={isSearchingApi}
          onQueryChange={(next) => setQuery(next)}
          onSubmitSearch={(next) => setQuery(next)}
        />

        {(catalogueError || searchError) && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              {searchError || catalogueError}
            </span>
            <button
              type="button"
              onClick={() => refreshCatalogue()}
              className="font-semibold underline hover:no-underline cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {/* Mobile filter toggle */}
      <div className="flex lg:hidden items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setShowFiltersMobile((prev) => !prev)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <SlidersHorizontal className="w-4 h-4" />
          {showFiltersMobile ? 'Hide Filters' : 'Show Filters'}
        </button>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortOption)}
          aria-label="Sort products"
          className="px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
        >
          <option value="relevance">Sort: Relevance</option>
          <option value="popular">Sort: Popularity</option>
          <option value="price_asc">Price: Low to High</option>
          <option value="price_desc">Price: High to Low</option>
          <option value="newest">Sort: Newest</option>
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Filter Sidebar */}
        <aside
          className={`lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5 ${
            showFiltersMobile ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <span className="inline-flex items-center gap-2 font-display text-sm font-semibold text-[#0F2547] dark:text-slate-100">
              <Filter className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
              Catalogue Filters
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Category
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            >
              <option value="all">All Categories</option>
              {categories
                .filter((c) => c.isActive)
                .map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Brand
            </label>
            <select
              value={selectedBrand}
              onChange={(e) => setSelectedBrand(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            >
              <option value="all">All Brands</option>
              {brands.map((brand) => (
                <option key={brand} value={brand}>
                  {brand}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Availability
            </label>
            <select
              value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value as 'all' | AvailabilityStatus)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            >
              <option value="all">Any Availability</option>
              <option value="in_stock">In Stock</option>
              <option value="low_stock">Low Stock</option>
              <option value="unconfirmed">Stock Unconfirmed</option>
              <option value="out_of_stock">Out of Stock</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Safety Classification
            </label>
            <select
              value={safetyFilter}
              onChange={(e) => setSafetyFilter(e.target.value as 'all' | SafetyClassification)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            >
              <option value="all">All Classifications</option>
              <option value="standard">Standard Supply</option>
              <option value="hazardous">Hazardous (Lab Verification)</option>
              <option value="restricted">Restricted (Compliance Docs)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Max Price (INR)
            </label>
            <input
              type="number"
              min={0}
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              placeholder="e.g. 25000"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="hidden lg:block pt-2 border-t border-slate-100 dark:border-slate-800">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Sort Results
            </label>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            >
              <option value="relevance">Relevance</option>
              <option value="popular">Popularity</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="newest">Newest Listings</option>
            </select>
          </div>
        </aside>

        {/* Product Grid */}
        <div className="lg:col-span-9">
          {loadingCatalogue ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl h-80 animate-pulse"
                />
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              {query.trim() && hasActiveSidebarFilters && unfilteredMatchesCount > 0 ? (
                <>
                  <h3 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
                    {unfilteredMatchesCount} matching product{unfilteredMatchesCount === 1 ? '' : 's'} hidden by active filters
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                    Items matching &ldquo;{query.trim()}&rdquo; exist in the Tharun Scientific catalogue, but your current category, brand, availability, or price filter excludes them.
                  </p>
                  <div className="pt-2 flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      onClick={resetSidebarFiltersOnly}
                      className="px-4 py-2 text-sm font-medium bg-[#0891B2] hover:bg-cyan-700 text-white rounded-lg cursor-pointer"
                    >
                      Clear Active Filters & Show {unfilteredMatchesCount} Match{unfilteredMatchesCount === 1 ? '' : 'es'}
                    </button>
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="px-4 py-2 text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Reset Everything
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h3 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
                    No matching scientific products found
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                    {query.trim()
                      ? `No verified products matched "${query.trim()}". Try fewer words, a brand name, CAS number, or SKU.`
                      : 'Try adjusting or resetting your category, brand, availability, or price filters.'}
                  </p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-2 px-4 py-2 text-sm font-medium bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
                  >
                    Reset All Filters
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
