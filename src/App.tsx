import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { TharunAiWidget } from './components/TharunAiWidget';
import { StoreProvider, useStore } from './context/StoreContext';
import { ThemeProvider } from './context/ThemeContext';
import { AccountPage } from './pages/AccountPage';
import { AdminDashboard } from './pages/AdminDashboard';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { CartPage } from './pages/CartPage';
import { CatalogPage } from './pages/CatalogPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import { AboutPage, ContactPage, FaqsPage, PolicyPage } from './pages/InfoPages';
import { ProductDetailPage } from './pages/ProductDetailPage';

function AppContent() {
  const { routeState, toast, websiteContent, adminAuth } = useStore();

  const renderPage = () => {
    switch (routeState.route) {
      case 'home':
        return <HomePage />;
      case 'catalog':
        return <CatalogPage />;
      case 'product':
        return <ProductDetailPage productId={routeState.param} />;
      case 'cart':
        return <CartPage />;
      case 'checkout':
        return <CheckoutPage />;
      case 'account':
        return <AccountPage />;
      case 'admin-login':
        return <AdminLoginPage />;
      case 'admin':
        return adminAuth.authenticated ? <AdminDashboard /> : <AdminLoginPage />;
      case 'about':
        return <AboutPage />;
      case 'contact':
        return <ContactPage />;
      case 'faqs':
        return <FaqsPage />;
      case 'shipping':
        return <PolicyPage title="Shipping Policy" body={websiteContent.shippingPolicy} />;
      case 'returns':
        return <PolicyPage title="Return & Refund Policy" body={websiteContent.returnsPolicy} />;
      case 'privacy':
        return <PolicyPage title="Privacy Policy" body={websiteContent.privacyPolicy} />;
      case 'terms':
        return <PolicyPage title="Terms & Conditions" body={websiteContent.termsPolicy} />;
      default:
        return <HomePage />;
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-200">
      <div className="no-print">
        <Navbar />
      </div>
      <main className="flex-1">{renderPage()}</main>
      <div className="no-print">
        <Footer />
        <TharunAiWidget />
      </div>

      {toast && (
        <div
          role="status"
          className={`no-print fixed bottom-20 right-4 z-50 max-w-sm px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-medium border ${
            toast.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
              : toast.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-[#0F2547] dark:bg-slate-800 border-slate-700 text-white'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StoreProvider>
        <ThemeProvider>
          <AppContent />
        </ThemeProvider>
      </StoreProvider>
    </ErrorBoundary>
  );
}
