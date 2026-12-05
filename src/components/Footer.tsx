import { Clock, FileText, Mail, MapPin, Phone, User } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppRoute } from '../types/store';

export function Footer() {
  const { navigate, settings, adminAuth, websiteContent } = useStore();

  const link = (label: string, route: AppRoute) => (
    <button
      type="button"
      onClick={() => navigate(route)}
      className="text-sm text-slate-300 hover:text-cyan-300 transition-colors text-left cursor-pointer"
    >
      {label}
    </button>
  );

  const contactPerson = settings.contactPerson || 'V. Sreenivas';
  const primaryPhone = settings.phone || '7989114508';
  const secondaryPhone = settings.secondaryPhone || '8500231163';
  const gstin = settings.gstin || '37BMNPS4557C1ZN';

  return (
    <footer className="bg-[#08152B] dark:bg-slate-950 text-slate-200 border-t border-slate-800 mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
        <div>
          <div className="flex items-center gap-3 mb-3">
            {websiteContent.logoUrl && (
              <img
                src={websiteContent.logoUrl}
                alt={settings.businessName}
                referrerPolicy="no-referrer"
                className="h-10 w-auto max-w-[140px] object-contain rounded bg-white p-1"
              />
            )}
            <h3 className="font-display text-lg font-bold text-white">
              {settings.businessName}
            </h3>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed mb-4">
            Scientific, laboratory glassware, instruments, reagents, and educational lab supplies serving institutions and laboratories across Kadapa and Andhra Pradesh.
          </p>
          {gstin && (
            <div className="inline-flex items-center gap-1.5 text-xs font-mono text-cyan-300 bg-slate-900/80 border border-slate-800 px-2.5 py-1 rounded-md">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>GSTIN: {gstin}</span>
            </div>
          )}
        </div>

        <div>
          <h4 className="font-display text-sm font-semibold text-white mb-3">
            Store &amp; Catalogue
          </h4>
          <div className="flex flex-col gap-2">
            {link('Home', 'home')}
            {link('All Products', 'catalog')}
            {link('Shopping Cart', 'cart')}
            {link('Customer Account', 'account')}
            {link(adminAuth.authenticated ? 'Admin Portal' : 'Admin Login', adminAuth.authenticated ? 'admin' : 'admin-login')}
          </div>
        </div>

        <div>
          <h4 className="font-display text-sm font-semibold text-white mb-3">
            Information &amp; Policies
          </h4>
          <div className="flex flex-col gap-2">
            {link('About Us', 'about')}
            {link('Contact Us', 'contact')}
            {link('FAQs', 'faqs')}
            {link('Shipping Policy', 'shipping')}
            {link('Return & Refund Policy', 'returns')}
            {link('Privacy Policy', 'privacy')}
            {link('Terms & Conditions', 'terms')}
          </div>
        </div>

        <div>
          <h4 className="font-display text-sm font-semibold text-white mb-3">
            Kadapa Store Contact
          </h4>
          <div className="space-y-2.5 text-sm text-slate-300">
            <div className="flex items-start gap-2.5">
              <User className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <span>Contact Person: <strong className="text-white font-medium">{contactPerson}</strong></span>
            </div>
            <div className="flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <span>
                {settings.address}, {settings.city || 'Kadapa'} &ndash; {settings.pinCode || '516001'}, {settings.state || 'Andhra Pradesh'}, India
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <Phone className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <span className="font-mono">
                <a href={`tel:${primaryPhone}`} className="hover:text-cyan-300">
                  {primaryPhone}
                </a>
                {secondaryPhone ? (
                  <>
                    {' / '}
                    <a href={`tel:${secondaryPhone}`} className="hover:text-cyan-300">
                      {secondaryPhone}
                    </a>
                  </>
                ) : null}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <Mail className="w-4 h-4 text-cyan-400 shrink-0" />
              <a href={`mailto:${settings.email}`} className="hover:text-cyan-300 break-all">
                {settings.email}
              </a>
            </div>
            <div className="flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <span>{settings.openingHours}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <span>
            &copy; {new Date().getFullYear()} {settings.businessName}, Kadapa, Andhra Pradesh
            {gstin ? ` · GSTIN: ${gstin}` : ''}.
          </span>
          <span>Regulated chemicals require institutional compliance verification.</span>
        </div>
      </div>
    </footer>
  );
}
