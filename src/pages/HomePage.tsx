import {
  ArrowRight,
  Award,
  CheckCircle2,
  FlaskConical,
  MapPin,
  Microscope,
  ShieldCheck,
  Star,
  Truck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { HERO_IMAGE } from '../data/storeDefaults';
import { useStore } from '../context/StoreContext';
import { LiveSearchBar } from '../components/LiveSearchBar';
import { ProductCard } from '../components/ProductCard';

type CollectionTab = 'featured' | 'bestsellers' | 'new' | 'offers';

export function HomePage() {
  const {
    products,
    categories,
    banners,
    reviews,
    settings,
    navigate,
  } = useStore();

  const [activeTab, setActiveTab] = useState<CollectionTab>('featured');

  const activeBanner = banners.find((b) => b.isActive);

  const displayedProducts = useMemo(() => {
    if (activeTab === 'featured') {
      const list = products.filter((p) => p.isFeatured);
      return (list.length ? list : products).slice(0, 6);
    }
    if (activeTab === 'bestsellers') {
      const list = products.filter((p) => p.isBestSeller);
      return (list.length ? list : products).slice(0, 6);
    }
    if (activeTab === 'new') {
      const list = products.filter((p) => p.isNewArrival);
      return (list.length ? list : products).slice(0, 6);
    }
    const list = products.filter((p) => p.isOffer);
    return (list.length ? list : products).slice(0, 6);
  }, [activeTab, products]);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.isActive).sort((a, b) => a.displayOrder - b.displayOrder),
    [categories]
  );

  return (
    <div className="space-y-16 pb-8">
      {/* Slim optional promotional banner */}
      {activeBanner && (
        <div className="bg-[#0F2547] dark:bg-slate-900 text-white border-b border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="text-center sm:text-left">
              <span className="font-semibold text-cyan-300">{activeBanner.title}: </span>
              <span className="text-slate-200">{activeBanner.subtitle}</span>
            </div>
            <button
              type="button"
              onClick={() =>
                navigate('catalog', { category: activeBanner.targetCategory || undefined })
              }
              className="text-cyan-300 hover:text-white font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeBanner.ctaLabel}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Hero Split */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <div className="text-xs font-medium tracking-wide text-[#0891B2] dark:text-cyan-400 uppercase">
              Kadapa, Andhra Pradesh · Laboratory &amp; Scientific Supply House
            </div>

            <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold text-[#0F2547] dark:text-slate-100 leading-[1.12] text-balance">
              Precision laboratory supplies for research, education, and industry.
            </h1>

            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              Tharun Scientific equips colleges, diagnostic centers, and industrial laboratories across Kadapa and Andhra Pradesh with verified glassware, analytical instruments, reagents, and safety gear.
            </p>

            <div className="max-w-2xl">
              <LiveSearchBar />
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={() => navigate('catalog')}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl transition-colors cursor-pointer"
              >
                Browse Full Catalogue
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => navigate('contact')}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F2547] dark:text-slate-100 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Request Institutional Quote
              </button>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="h-full min-h-[280px] lg:min-h-[420px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
              <img
                src={HERO_IMAGE}
                alt="Tharun Scientific laboratory bench featuring borosilicate glassware, digital analytical balance, and binocular microscope"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>

      </section>

      {/* Product Categories */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100">
              Supply Categories
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Browse across all eight laboratory supply divisions.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('catalog')}
            className="text-sm font-medium text-[#0891B2] dark:text-cyan-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            View All Categories
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {activeCategories.map((cat) => {
            const count = products.filter((p) => p.categoryId === cat.id).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => navigate('catalog', { category: cat.id })}
                className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0891B2] dark:hover:border-cyan-400 rounded-xl p-5 transition-colors flex flex-col justify-between cursor-pointer group"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <FlaskConical className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {count} items
                    </span>
                  </div>
                  <h3 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100 group-hover:text-[#0891B2] dark:group-hover:text-cyan-400 transition-colors">
                    {cat.name}
                  </h3>
                  {cat.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 line-clamp-2 leading-relaxed">
                      {cat.description}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Curated Collections: Featured, Best Sellers, New Arrivals, Offers */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100">
              Curated Equipment &amp; Reagents
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Filter by featured listings, best sellers, new arrivals, or active offers.
            </p>
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl self-start">
            {(
              [
                { id: 'featured', label: 'Featured' },
                { id: 'bestsellers', label: 'Best Sellers' },
                { id: 'new', label: 'New Arrivals' },
                { id: 'offers', label: 'Special Offers' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-[#0F2547] dark:text-cyan-300 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {displayedProducts.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Our live digital catalogue is being updated. Contact our Kadapa desk for immediate product pricing and institutional quotes.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => navigate('catalog')}
                className="px-4 py-2 text-xs font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
              >
                Browse Catalogue
              </button>
              <button
                type="button"
                onClick={() => navigate('contact')}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 text-[#0F2547] dark:text-slate-200 rounded-lg cursor-pointer"
              >
                Request Institutional Quote
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {displayedProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </section>

      {/* Why Choose Tharun Scientific */}
      <section className="bg-white dark:bg-slate-900/70 border-y border-slate-200 dark:border-slate-800 py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="max-w-2xl mb-8">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100">
              Why Choose Tharun Scientific
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 mt-2">
              Built for institutional accountability, transparent GST billing, and safe laboratory fulfillment from Kadapa.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="p-5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
              <Microscope className="w-6 h-6 text-[#0891B2] dark:text-cyan-400 mb-3" />
              <h3 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">
                Verified Technical Specs
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                Every listing clearly states SKU, packaging size, calibration grade, and safety classification.
              </p>
            </div>
            <div className="p-5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
              <ShieldCheck className="w-6 h-6 text-[#0891B2] dark:text-cyan-400 mb-3" />
              <h3 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">
                Regulatory Compliance
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                Hazardous and controlled chemicals enforce buyer declaration and institutional documentation checks.
              </p>
            </div>
            <div className="p-5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
              <Truck className="w-6 h-6 text-[#0891B2] dark:text-cyan-400 mb-3" />
              <h3 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">
                Kadapa &amp; AP Dispatch
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                Protective labware packaging with Cash on Delivery and formal institutional quotation workflows.
              </p>
            </div>
            <div className="p-5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
              <Award className="w-6 h-6 text-[#0891B2] dark:text-cyan-400 mb-3" />
              <h3 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">
                Institutional GST Billing
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                Supports school, college, and industrial procurement with itemized tax summaries and order tracking.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Customer Reviews + Kadapa Contact Strip */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100">
              Customer Feedback
            </h2>
            <button
              type="button"
              onClick={() => navigate('account')}
              className="text-xs font-medium text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
            >
              Share Review
            </button>
          </div>
          {reviews.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-sm text-slate-600 dark:text-slate-400">
              Verified institutional and laboratory customer reviews will appear here as feedback is submitted.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {reviews.slice(0, 4).map((rev) => (
                <div
                  key={rev.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center gap-1 text-amber-500 mb-2">
                      {Array.from({ length: rev.rating }).map((_, idx) => (
                        <Star key={idx} className="w-3.5 h-3.5 fill-current" />
                      ))}
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{rev.comment}</p>
                  </div>
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-semibold text-[#0F2547] dark:text-slate-100">{rev.authorName}</div>
                    {rev.organization && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{rev.organization}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-[#0F2547] dark:bg-slate-900 border border-transparent dark:border-slate-800 text-white rounded-2xl p-7 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-cyan-300 mb-3">
              <MapPin className="w-4 h-4" />
              Kadapa Storefront &amp; Support
            </div>
            <h2 className="font-display text-2xl font-bold mb-3">
              Visit or Contact {settings.businessName}
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed mb-6">
              Need bulk academic tender pricing, GST invoices, or specialized equipment sourcing in Kadapa, Andhra Pradesh? Reach our desk directly.
            </p>
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-4 border-b border-slate-800 pb-2">
                <dt className="text-slate-400">Contact Person</dt>
                <dd className="text-right text-slate-100">{settings.contactPerson || 'V. Sreenivas'}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-slate-800 pb-2">
                <dt className="text-slate-400">Address</dt>
                <dd className="text-right text-slate-100">
                  {settings.address}, {settings.city || 'Kadapa'} &ndash; {settings.pinCode || '516001'}, {settings.state || 'Andhra Pradesh'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-slate-800 pb-2">
                <dt className="text-slate-400">Mobile</dt>
                <dd className="text-right text-slate-100 font-mono">
                  {settings.phone}
                  {settings.secondaryPhone ? ` / ${settings.secondaryPhone}` : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-slate-800 pb-2">
                <dt className="text-slate-400">Email</dt>
                <dd className="text-right text-slate-100 break-all">{settings.email}</dd>
              </div>
              {(settings.gstin || '37BMNPS4557C1ZN') && (
                <div className="flex justify-between gap-4 border-b border-slate-800 pb-2">
                  <dt className="text-slate-400">GSTIN</dt>
                  <dd className="text-right text-cyan-300 font-mono">
                    {settings.gstin || '37BMNPS4557C1ZN'}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Hours</dt>
                <dd className="text-right text-slate-100">{settings.openingHours}</dd>
              </div>
            </dl>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-800 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate('contact')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-[#08152B] rounded-lg transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              Contact &amp; Quote Desk
            </button>
            <button
              type="button"
              onClick={() => navigate('about')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border border-slate-600 hover:border-slate-400 text-white rounded-lg transition-colors cursor-pointer"
            >
              About Tharun Scientific
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
