import { ArrowRight, Minus, Plus, ShieldAlert, ShoppingBag, Trash2 } from 'lucide-react';
import { formatInr } from '../components/ProductCard';
import { ProductImage } from '../components/ProductImage';
import { useStore } from '../context/StoreContext';

export function CartPage() {
  const {
    cart,
    products,
    cartSubtotalInr,
    cartGstInr,
    cartGstBreakdown,
    cartLinePricing,
    cartDeliveryInr,
    cartIsFreeDelivery,
    cartRoundOffInr,
    cartTotalInr,
    hasRestrictedInCart,
    hasHazardousInCart,
    updateCartQuantity,
    removeFromCart,
    clearCart,
    navigate,
  } = useStore();

  const resolvedItems = cart
    .map((item) => {
      const product = products.find((p) => p.id === item.productId);
      return product ? { ...item, product } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (resolvedItems.length === 0) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-16 text-center">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[#0F2547] dark:text-cyan-400 mb-4">
          <ShoppingBag className="w-6 h-6" />
        </div>
        <h1 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100">
          Your shopping cart is empty
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 max-w-md mx-auto">
          Browse laboratory glassware, instruments, reagents, and safety gear to add items to your cart.
        </p>
        <button
          type="button"
          onClick={() => navigate('catalog')}
          className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl cursor-pointer"
        >
          Explore Catalogue
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100">
            Shopping Cart
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Review quantities, applicable GST, and delivery charges before checkout.
          </p>
        </div>
        <button
          type="button"
          onClick={clearCart}
          className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
        >
          Clear Cart
        </button>
      </div>

      {(hasRestrictedInCart || hasHazardousInCart) && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-4 flex items-start gap-3 text-sm text-amber-950 dark:text-amber-200">
          <ShieldAlert className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Compliance Verification Notice</div>
            <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-200/90 mt-0.5">
              {hasRestrictedInCart
                ? 'Your cart contains restricted chemical items. Unrestricted checkout is disabled—proceed to submit an institutional Quote Request with valid laboratory documentation.'
                : 'Your cart includes hazardous laboratory reagents. Institutional buyer verification will be required at checkout.'}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {resolvedItems.map(({ product, quantity }) => {
            const line = cartLinePricing[product.id];
            const gstRate = line?.gstRate ?? product.gstRate ?? 18;
            const gstAmt = line?.gstAmountInr ?? Math.round(((product.priceInr * quantity * gstRate) / 100) * 100) / 100;
            return (
            <div key={product.id} className="p-5 flex flex-col sm:flex-row gap-4 sm:items-center">
              <button
                type="button"
                onClick={() => navigate('product', { param: product.id })}
                className="w-24 h-20 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 cursor-pointer"
              >
                <ProductImage src={product.images?.[0]} alt={product.name} />
              </button>

              <div className="flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => navigate('product', { param: product.id })}
                  className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100 hover:text-[#0891B2] dark:hover:text-cyan-400 text-left cursor-pointer"
                >
                  {product.name}
                </button>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-x-2 gap-y-1">
                  <span>{product.brand}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">SKU: {product.sku}</span>
                  {product.packagingSize && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{product.packagingSize}</span>
                    </>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono">
                  <span>GST {gstRate}%: {formatInr(gstAmt)}</span>
                  <span aria-hidden="true">·</span>
                  {product.freeDelivery || !(product.deliveryChargeInr && product.deliveryChargeInr > 0) ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold font-sans">Free Delivery</span>
                  ) : (
                    <span>Delivery: {formatInr(product.deliveryChargeInr)}</span>
                  )}
                </div>
                {product.safetyClass !== 'standard' && (
                  <div className="text-xs font-medium text-amber-700 dark:text-amber-400 mt-1">
                    {product.safetyClass === 'restricted'
                      ? 'Restricted · Institutional Quote & Docs Required'
                      : 'Hazardous · Lab Verification Required'}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-4">
                <div className="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => updateCartQuantity(product.id, quantity - 1)}
                    aria-label="Decrease quantity"
                    className="p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-9 text-center font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100">
                    {quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateCartQuantity(product.id, quantity + 1)}
                    aria-label="Increase quantity"
                    className="p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="text-right min-w-[100px]">
                  <div className="font-mono tabular-nums text-sm font-semibold text-[#0F2547] dark:text-slate-100">
                    {formatInr(product.priceInr * quantity)}
                  </div>
                  <div className="font-mono tabular-nums text-xs text-slate-400 dark:text-slate-500">
                    {formatInr(product.priceInr)} each
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => removeFromCart(product.id)}
                  aria-label="Remove item"
                  className="p-2 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
            );
          })}
        </div>

        {/* Summary Card */}
        <aside className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
            Order Summary
          </h2>

          <dl className="space-y-2.5 text-sm border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="flex justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Product Subtotal</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {formatInr(cartSubtotalInr)}
              </dd>
            </div>
            {cartGstBreakdown.length > 0 ? (
              <div className="space-y-1">
                <div className="flex justify-between">
                  <dt className="text-slate-600 dark:text-slate-400">Product-wise GST</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {formatInr(cartGstInr)}
                  </dd>
                </div>
                <div className="pl-3 space-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {cartGstBreakdown.map((slab) => (
                    <div key={slab.gstRate} className="flex justify-between font-mono">
                      <span>GST @ {slab.gstRate}% (on {formatInr(slab.taxableAmountInr)})</span>
                      <span>{formatInr(slab.gstAmountInr)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex justify-between">
                <dt className="text-slate-600 dark:text-slate-400">Product-wise GST</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {formatInr(cartGstInr)}
                </dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Delivery Charges</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {cartIsFreeDelivery ? (
                  <span className="font-sans font-semibold text-emerald-700 dark:text-emerald-400">Free Delivery</span>
                ) : (
                  formatInr(cartDeliveryInr)
                )}
              </dd>
            </div>
            {cartRoundOffInr !== 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-600 dark:text-slate-400">Round Off</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {cartRoundOffInr > 0 ? '+' : '-'}
                  {formatInr(Math.abs(cartRoundOffInr))}
                </dd>
              </div>
            )}
          </dl>

          <div className="flex justify-between items-baseline">
            <span className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Final Grand Total
            </span>
            <span className="font-mono tabular-nums text-xl font-bold text-[#0F2547] dark:text-cyan-400">
              {formatInr(cartTotalInr)}
            </span>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Delivery is charged once per order using the highest applicable non-free product delivery rate (Free Delivery if all items qualify).
          </p>

          <button
            type="button"
            onClick={() => navigate('checkout')}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl transition-colors cursor-pointer"
          >
            Proceed to Checkout
            <ArrowRight className="w-4 h-4" />
          </button>
        </aside>
      </div>
    </div>
  );
}
