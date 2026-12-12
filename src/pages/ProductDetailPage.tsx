import {
  ArrowLeft,
  CheckCircle2,
  FileWarning,
  Minus,
  Plus,
  ShieldAlert,
  ShoppingCart,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatInr, ProductCard } from '../components/ProductCard';
import { ProductImage } from '../components/ProductImage';
import { useStore } from '../context/StoreContext';
import { normalizeDeliveryCharge, normalizeGstRate } from '../utils/pricing';

export function ProductDetailPage({ productId }: { productId?: string }) {
  const { products, navigate, addToCart, showToast } = useStore();
  const [qty, setQty] = useState(1);
  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [acknowledgedRestriction, setAcknowledgedRestriction] = useState(false);

  const product = useMemo(
    () => products.find((p) => p.id === productId || p.sku === productId),
    [productId, products]
  );

  useEffect(() => {
    setQty(1);
    setSelectedImageIdx(0);
    setAcknowledgedRestriction(false);
  }, [productId]);

  const relatedProducts = useMemo(() => {
    if (!product) return [];
    return products
      .filter((p) => p.id !== product.id && p.categoryId === product.categoryId)
      .slice(0, 3);
  }, [product, products]);

  if (!product) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100">
          Product not found
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
          The requested item could not be located in the current Tharun Scientific catalogue.
        </p>
        <button
          type="button"
          onClick={() => navigate('catalog')}
          className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Catalogue
        </button>
      </div>
    );
  }

  const images = product.images && product.images.length > 0 ? product.images : [''];
  const isUnpriced = product.priceInr <= 0 || Boolean(product.needsDetailsCompletion);
  const isUnconfirmed = product.availability === 'unconfirmed' || isUnpriced;
  const isOut = !isUnconfirmed && (product.availability === 'out_of_stock' || product.stockQuantity <= 0);
  const needsCompliance = product.safetyClass === 'restricted' || product.requiresDocumentation;

  const handleAdd = async () => {
    if (needsCompliance && !acknowledgedRestriction) {
      showToast(
        'Please acknowledge the regulatory documentation requirement before adding this item.',
        'error'
      );
      return;
    }
    await addToCart(product.id, qty);
  };

  const handleBuyNow = async () => {
    if (needsCompliance && !acknowledgedRestriction) {
      showToast(
        'Please acknowledge the regulatory documentation requirement before proceeding.',
        'error'
      );
      return;
    }
    await addToCart(product.id, qty);
    navigate('checkout');
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-12">
      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <button
          type="button"
          onClick={() => navigate('catalog')}
          className="inline-flex items-center gap-1 hover:text-[#0F2547] dark:hover:text-cyan-400 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Catalogue
        </button>
        <span aria-hidden="true">/</span>
        <button
          type="button"
          onClick={() => navigate('catalog', { category: product.categoryId })}
          className="hover:text-[#0F2547] dark:hover:text-cyan-400 cursor-pointer"
        >
          {product.categoryName}
        </button>
        <span aria-hidden="true">/</span>
        <span className="text-slate-800 dark:text-slate-200 font-medium truncate">{product.name}</span>
      </div>

      {/* Main Split: Gallery Left, Contiguous Purchase Module Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-6 lg:sticky lg:top-24 space-y-3">
          <div className="aspect-[4/3] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <ProductImage src={images[selectedImageIdx]} alt={product.name} />
          </div>
          {images.length > 1 && (
            <div className="flex gap-3">
              {images.map((img, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelectedImageIdx(i)}
                  className={`w-20 h-16 rounded-lg overflow-hidden border cursor-pointer ${
                    i === selectedImageIdx
                      ? 'border-[#0891B2] dark:border-cyan-400 ring-2 ring-cyan-500/20'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <ProductImage src={img} alt={`${product.name} view ${i + 1}`} />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 mb-2">
              {product.brand && (
                <>
                  <span className="font-semibold text-[#0891B2] dark:text-cyan-400 uppercase tracking-wide">
                    {product.brand}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{product.categoryName || 'Uncategorized'}</span>
              {product.sku && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">SKU: {product.sku}</span>
                </>
              )}
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100 leading-tight">
              {product.name}
            </h1>
          </div>

          <div className="flex flex-wrap items-baseline gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="font-mono tabular-nums text-3xl font-bold text-[#0F2547] dark:text-slate-100">
                {isUnpriced ? 'Price on Request' : formatInr(product.priceInr)}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {product.gstRate !== undefined ? (
                  <>Excl. {normalizeGstRate(product.gstRate, 18)}% GST · </>
                ) : (
                  <>GST as applicable · </>
                )}
                {product.freeDelivery || normalizeDeliveryCharge(product.deliveryChargeInr, 0) === 0 ? (
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">Free Delivery</span>
                ) : (
                  <span>Delivery: {formatInr(normalizeDeliveryCharge(product.deliveryChargeInr, 0))} (max once per order)</span>
                )}
              </div>
            </div>
            {product.mrpInr && product.mrpInr > product.priceInr && (
              <div className="font-mono tabular-nums text-sm text-slate-400 dark:text-slate-500 line-through">
                {formatInr(product.mrpInr)}
              </div>
            )}
            <div
              className={`ml-auto text-xs font-semibold ${
                isOut
                  ? 'text-rose-700 dark:text-rose-400'
                  : isUnconfirmed || product.availability === 'low_stock'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {isUnconfirmed
                ? 'Stock Unconfirmed (Enquire / Request Quote)'
                : isOut
                ? 'Out of Stock'
                : `${
                    product.availability === 'low_stock' ? 'Low Stock' : 'In Stock'
                  } (${product.stockQuantity} available)`}
            </div>
          </div>

          <p className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed">
            {product.description}
          </p>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Manufacturer</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {product.manufacturer || product.brand}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Packaging Size</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {product.packagingSize || 'Standard Unit'}
              </dd>
            </div>
            {product.chemicalFormula && (
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Chemical Formula</dt>
                <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {product.chemicalFormula}
                </dd>
              </div>
            )}
            {product.casNumber && (
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">CAS Number</dt>
                <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {product.casNumber}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Safety Classification</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 capitalize">
                {product.safetyClass}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Applicable GST</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {product.gstRate !== undefined ? `${normalizeGstRate(product.gstRate, 18)}%` : 'As applicable'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Order Delivery Charge</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {product.freeDelivery || normalizeDeliveryCharge(product.deliveryChargeInr, 0) === 0 ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Free Delivery</span>
                ) : (
                  <span className="font-mono">{formatInr(normalizeDeliveryCharge(product.deliveryChargeInr, 0))}</span>
                )}
              </dd>
            </div>
          </dl>

          {/* Regulatory & Safety Compliance Gate */}
          {product.safetyClass !== 'standard' && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                {product.safetyClass === 'restricted' ? (
                  <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
                ) : (
                  <FileWarning className="w-5 h-5 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
                )}
                <div className="text-xs sm:text-sm leading-relaxed">
                  <div className="font-semibold mb-1">
                    {product.safetyClass === 'restricted'
                      ? 'Restricted / Controlled Laboratory Item'
                      : 'Hazardous Material Notice'}
                  </div>
                  <p>
                    {product.restrictionNotice ||
                      'Institutional registration and authorized laboratory buyer details are required before order confirmation.'}
                  </p>
                </div>
              </div>

              {needsCompliance && (
                <label className="flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-100 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={acknowledgedRestriction}
                    onChange={(e) => setAcknowledgedRestriction(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400 text-[#0F2547]"
                  />
                  <span>
                    I confirm this purchase is for an authorized laboratory or academic institution and I will provide valid compliance documentation during checkout / quote review.
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Quantity & Actions */}
          <div className="space-y-3 pt-2">
            {isUnconfirmed ? (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 space-y-3">
                <p className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                  Stock quantity for this catalogue item is awaiting confirmation from our Kadapa store desk. Contact us to confirm live stock and institutional delivery timelines.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('contact')}
                  className="w-full py-2.5 px-5 text-sm font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl hover:bg-[#163361] dark:hover:bg-cyan-500 transition-colors cursor-pointer"
                >
                  Enquire / Request Stock &amp; Quote
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-4">
                <div className="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                    className="p-3 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-12 text-center font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {qty}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setQty((q) => Math.min(Math.max(1, product.stockQuantity), q + 1))
                    }
                    aria-label="Increase quantity"
                    className="p-3 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isOut}
                  onClick={handleAdd}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 transition-colors cursor-pointer disabled:cursor-not-allowed rounded-xl"
                >
                  <ShoppingCart className="w-4 h-4" />
                  {isOut ? 'Out of Stock' : 'Add to Cart'}
                </button>

                {product.safetyClass !== 'restricted' && !isOut && (
                  <button
                    type="button"
                    onClick={handleBuyNow}
                    className="px-5 py-3 text-sm font-semibold border border-[#0891B2] dark:border-cyan-400 text-[#0891B2] dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/60 rounded-xl transition-colors cursor-pointer"
                  >
                    Buy Now
                  </button>
                )}
              </div>
            )}

            {product.safetyClass === 'restricted' && !isOut && (
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0891B2] dark:text-cyan-400 shrink-0" />
                Restricted items proceed via Institutional Quote &amp; Compliance Review at Checkout.
              </p>
            )}
          </div>

          {/* Specifications Table */}
          {product.specifications && Object.keys(product.specifications).length > 0 && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100 mb-3">
                Technical Specifications
              </h2>
              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-700 text-sm">
                {Object.entries(product.specifications).map(([key, value]) => (
                  <div key={key} className="grid grid-cols-1 sm:grid-cols-12 bg-white dark:bg-slate-900">
                    <div className="sm:col-span-5 px-4 py-2.5 bg-slate-50 dark:bg-slate-800/80 font-medium text-slate-600 dark:text-slate-300">
                      {key}
                    </div>
                    <div className="sm:col-span-7 px-4 py-2.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {value}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Related Products */}
      {relatedProducts.length > 0 && (
        <section className="pt-6 border-t border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0F2547] dark:text-slate-100 mb-5">
            Related Laboratory Supplies
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {relatedProducts.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
