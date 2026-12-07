import { Menu, ShoppingBag, X } from 'lucide-react';
import { useState } from 'react';
import { useStore } from '../context/StoreContext';
import type { AppRoute } from '../types/store';
import { ThemeToggle } from './ThemeToggle';

export function Navbar() {
  const { routeState, navigate, cartCount, adminAuth, user, websiteContent, settings } = useStore();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: Array<{ label: string; route: AppRoute }> = [
    { label: 'Home', route: 'home' },
    { label: 'Catalogue', route: 'catalog' },
    { label: 'About', route: 'about' },
    { label: 'Contact', route: 'contact' },
    { label: user ? 'Account' : 'Sign In', route: 'account' },
    ...(adminAuth.authenticated ? [{ label: 'Admin', route: 'admin' as AppRoute }] : []),
  ];

  const handleNav = (route: AppRoute) => {
    setMobileOpen(false);
    navigate(route);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single-line Brand wordmark (optional Admin-uploaded logo) */}
        <button
          type="button"
          onClick={() => handleNav('home')}
          className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-[#0F2547] dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <img
            src={websiteContent.logoUrl || '/assets/invoice/ts-logo.png'}
            alt={settings.businessName}
            referrerPolicy="no-referrer"
            className="h-8 w-8 object-contain rounded bg-white p-0.5 border border-slate-200 dark:border-slate-700 shrink-0"
          />
          <span>{settings.businessName}</span>
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          {navItems.slice(0, 5).map((item) => {
            const active = routeState.route === item.route;
            return (
              <button
                key={item.route}
                type="button"
                onClick={() => handleNav(item.route)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#0891B2] dark:border-cyan-400 text-[#0F2547] dark:text-white font-semibold'
                    : 'border-transparent hover:text-[#0F2547] dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          {adminAuth.authenticated && (
            <button
              type="button"
              onClick={() => handleNav('admin')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                routeState.route === 'admin'
                  ? 'border-[#0891B2] dark:border-cyan-400 text-[#0F2547] dark:text-white font-semibold'
                  : 'border-transparent text-[#0891B2] dark:text-cyan-400 hover:border-[#0891B2] dark:hover:border-cyan-400'
              }`}
            >
              Admin
            </button>
          )}
        </nav>

        {/* Zone 3: Theme selector + Cart + Mobile toggle */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="hidden sm:block">
            <ThemeToggle variant="compact" />
          </div>

          <button
            type="button"
            onClick={() => handleNav('cart')}
            className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4" />
            <span className="tabular-nums">Cart ({cartCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            className="md:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-3 space-y-2">
          <div className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.route}
                type="button"
                onClick={() => handleNav(item.route)}
                className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                  routeState.route === item.route
                    ? 'bg-slate-100 dark:bg-slate-800 text-[#0F2547] dark:text-cyan-400 font-semibold'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between px-1">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Appearance</span>
            <ThemeToggle variant="full" />
          </div>
        </div>
      )}
    </header>
  );
}
