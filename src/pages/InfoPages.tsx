import { CheckCircle2, Clock, FileText, Mail, MapPin, Phone, User } from 'lucide-react';
import { useState } from 'react';
import { useStore } from '../context/StoreContext';

export function AboutPage() {
  const { settings, websiteContent, navigate } = useStore();
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-5">
        <div className="text-xs font-semibold uppercase tracking-wide text-[#0891B2] dark:text-cyan-400">
          {settings.city || 'Kadapa'}, {settings.state || 'Andhra Pradesh'}
        </div>
        <h1 className="font-display text-3xl font-bold text-[#0F2547] dark:text-slate-100">
          {websiteContent.aboutHeading || `About ${settings.businessName}`}
        </h1>
        <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
          {websiteContent.aboutStory}
        </p>
        {websiteContent.aboutHighlights && (
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
            {websiteContent.aboutHighlights}
          </p>
        )}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => navigate('catalog')}
            className="px-5 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl cursor-pointer"
          >
            Browse Catalogue
          </button>
          <button
            type="button"
            onClick={() => navigate('contact')}
            className="px-5 py-2.5 text-sm font-semibold border border-slate-300 dark:border-slate-700 text-[#0F2547] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
          >
            Contact Store
          </button>
        </div>
      </div>
    </div>
  );
}

export function ContactPage() {
  const { settings, showToast } = useStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const res = await fetch('/api/enquiries', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ name, email, phone, subject, message }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || 'Failed to submit enquiry.');
      }
      setSent(true);
      showToast('Enquiry sent to the Tharun Scientifics team.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send enquiry.', 'error');
    } finally {
      setSending(false);
    }
  };

  const inputCls =
    'px-3.5 py-2.5 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-[#0891B2] dark:focus:border-cyan-400';

  const contactPerson = settings.contactPerson || 'V. Sreenivas';
  const primaryPhone = settings.phone || '7989114508';
  const secondaryPhone = settings.secondaryPhone || '8500231163';
  const gstin = settings.gstin || '37BMNPS4557C1ZN';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8">
      <div className="lg:col-span-5 bg-[#0F2547] dark:bg-slate-900 border border-transparent dark:border-slate-800 text-white rounded-2xl p-8 space-y-5">
        <h1 className="font-display text-2xl font-bold">Contact {settings.businessName}</h1>
        <p className="text-sm text-slate-300 leading-relaxed">
          Reach our Kadapa desk for bulk academic quotations, GST invoices, product specifications, or order support.
        </p>
        <div className="space-y-4 text-sm pt-2">
          <div className="flex items-start gap-3">
            <User className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Contact Person</div>
              <div className="font-semibold text-white">{contactPerson}</div>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <MapPin className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Address</div>
              <div>
                {settings.address},
                <br />
                {settings.city || 'Kadapa'} &ndash; {settings.pinCode || '516001'}, {settings.state || 'Andhra Pradesh'}, India.
              </div>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Phone className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Mobile Numbers</div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                <a href={`tel:${primaryPhone}`} className="hover:text-cyan-300 underline-offset-2 hover:underline">
                  {primaryPhone}
                </a>
                {secondaryPhone && (
                  <>
                    <span className="text-slate-500">/</span>
                    <a href={`tel:${secondaryPhone}`} className="hover:text-cyan-300 underline-offset-2 hover:underline">
                      {secondaryPhone}
                    </a>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Mail className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Email</div>
              <a
                href={`mailto:${settings.email}`}
                className="hover:text-cyan-300 underline-offset-2 hover:underline break-all"
              >
                {settings.email}
              </a>
            </div>
          </div>
          {gstin && (
            <div className="flex items-start gap-3">
              <FileText className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-[11px] uppercase tracking-wide text-slate-400">GSTIN</div>
                <div className="font-mono font-semibold text-cyan-200">{gstin}</div>
              </div>
            </div>
          )}
          <div className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Store Hours</div>
              <div>{settings.openingHours}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
        <h2 className="font-display text-xl font-bold text-[#0F2547] dark:text-slate-100 mb-4">
          Send an Inquiry or Quotation Request
        </h2>
        {sent ? (
          <div className="p-5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 rounded-xl text-emerald-900 dark:text-emerald-200 text-sm flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              Thank you, {name}. Your enquiry has been saved to our Admin Portal desk and our Kadapa team will respond shortly.
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <input
                required
                placeholder="Your Name / Institution"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputCls}
              />
              <input
                required
                type="email"
                placeholder="Email Address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputCls}
              />
              <input
                placeholder="Mobile Phone (Optional)"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={inputCls}
              />
            </div>
            <input
              required
              placeholder="Subject / Required SKUs"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className={`w-full ${inputCls}`}
            />
            <textarea
              required
              rows={4}
              placeholder="Describe your laboratory requirements, quantities, or institution details..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className={`w-full ${inputCls}`}
            />
            <button
              type="submit"
              disabled={sending}
              className="px-5 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl disabled:bg-slate-300 dark:disabled:bg-slate-800 cursor-pointer"
            >
              {sending ? 'Submitting...' : 'Submit Inquiry'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function FaqsPage() {
  const { websiteContent } = useStore();
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-4">
      <h1 className="font-display text-3xl font-bold text-[#0F2547] dark:text-slate-100 mb-6">
        Frequently Asked Questions
      </h1>
      {websiteContent.faqs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-sm text-slate-600 dark:text-slate-400">
          No FAQs published yet.
        </div>
      ) : (
        websiteContent.faqs.map((f) => (
          <div key={f.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h2 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">{f.question}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">{f.answer}</p>
          </div>
        ))
      )}
    </div>
  );
}

export function PolicyPage({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-4">
        <h1 className="font-display text-3xl font-bold text-[#0F2547] dark:text-slate-100">{title}</h1>
        <p className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
          {body}
        </p>
      </div>
    </div>
  );
}
