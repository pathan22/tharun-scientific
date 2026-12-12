import { ShieldAlert, ShoppingCart } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Product } from '../types/store';
import { ProductImage } from './ProductImage';

export function formatInr(amount: number): string {
  const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
  const hasPaise = Math.abs(rounded - Math.round(rounded)) > 0.001;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasPaise ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
}

export function ProductCard({ product }: { product: Product }) {
  const { navigate, addToCart } = useStore();
  const isUnpriced = product.priceInr <= 0 || Boolean(product.needsDetailsCompletion);
  const isUnconfirmed = product.availability === 'unconfirmed' || isUnpriced;
  const isOut = !isUnconfirmed && (product.availability === 'out_of_stock' || product.stockQuantity <= 0);

  const availabilityLabel = isUnconfirmed
    ? 'Stock Unconfirmed (Enquire)'
    : product.availability === 'out_of_stock'
    ? 'Out of Stock'
    : product.availability === 'low_stock'
    ? `Low Stock (${product.stockQuantity})`
    : 'In Stock';

  return (
    <article className="group bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 dark:hover:border-slate-700">
      <button
        type="button"
        onClick={() => navigate('product', { param: product.id })}
        className="relative aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden text-left cursor-pointer"
      >
        <ProductImage
          src={product.images?.[0]}
          alt={product.name}
          className="transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </button>

      <div className="p-5 flex-1 flex flex-col">
        <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-1.5 truncate">
          {product.brand && (
            <>
              <span className="font-medium text-slate-700 dark:text-slate-300 truncate">{product.brand}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="truncate">{product.categoryName || 'Uncategorized'}</span>
        </div>

        <button
          type="button"
          onClick={() => navigate('product', { param: product.id })}
          className="text-left font-display text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug hover:text-[#0891B2] dark:hover:text-cyan-400 transition-colors line-clamp-2 cursor-pointer"
        >
          {product.name}
        </button>

        {(product.sku || product.packagingSize) && (
          <div className="mt-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            {product.sku && <span>SKU: {product.sku}</span>}
            {product.sku && product.packagingSize && <span aria-hidden="true">·</span>}
            {product.packagingSize && <span className="truncate">{product.packagingSize}</span>}
          </div>
        )}

        {product.safetyClass !== 'standard' && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              {product.safetyClass === 'restricted'
                ? 'Restricted · Compliance Required'
                : 'Hazardous · Lab Buyer Verification'}
            </span>
          </div>
        )}

        <div className="mt-auto pt-4 border-t border-slate-100 dark:border-slate-800 flex items-end justify-between gap-3">
          <div>
            <div className="font-mono tabular-nums text-lg font-semibold text-[#0F2547] dark:text-slate-100">
              {isUnpriced ? 'Price on Request' : formatInr(product.priceInr)}
            </div>
            <div
              className={`text-xs font-medium ${
                isOut
                  ? 'text-rose-700 dark:text-rose-400'
                  : isUnconfirmed || product.availability === 'low_stock'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {availabilityLabel}
            </div>
          </div>

          {product.safetyClass === 'restricted' || isUnconfirmed ? (
            <button
              type="button"
              onClick={() => navigate('product', { param: product.id })}
              className="px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-[#0F2547] dark:text-cyan-300 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isUnconfirmed ? 'Enquire / Details' : 'Review Requirements'}
            </button>
          ) : (
            <button
              type="button"
              disabled={isOut}
              onClick={() => addToCart(product.id, 1)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              {isOut ? 'Unavailable' : 'Add to Cart'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
