import {
  CheckCircle2,
  Copy,
  FileText,
  Image as ImageIcon,
  Lock,
  MessageCircle,
  Phone,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatInr } from '../components/ProductCard';
import { useStore } from '../context/StoreContext';
import { auth } from '../lib/firebase';
import type { Order, PaymentMethod } from '../types/store';
import { formatPaymentMethodLabel, formatPaymentStatusLabel } from '../utils/payments';

function normalizeIndianWhatsAppNumber(rawPhone?: string): string {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return '917989114508';
}

function buildWhatsAppSupportUrl(params: {
  phoneDigits: string;
  businessName: string;
  orderNumber: string;
  totalInr: number;
  paymentStatusLabel: string;
  paymentReferenceId?: string;
}): string {
  const lines = [
    `Hello ${params.businessName}, I need assistance regarding my order.`,
    `Order ID: ${params.orderNumber}`,
    `Order Total: ₹${params.totalInr.toLocaleString('en-IN')}`,
    `Payment Status: ${params.paymentStatusLabel}`,
  ];
  if (params.paymentReferenceId?.trim()) {
    lines.push(`UPI Reference ID: ${params.paymentReferenceId.trim()}`);
  }
  return `https://wa.me/${params.phoneDigits}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function CheckoutPage() {
  const {
    user,
    profile,
    addresses,
    cart,
    products,
    settings,
    cartSubtotalInr,
    cartGstInr,
    cartDeliveryInr,
    cartTotalInr,
    hasRestrictedInCart,
    hasHazardousInCart,
    clearCart,
    refreshAccountData,
    loginWithGoogle,
    navigate,
    showToast,
  } = useStore();

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [line1, setLine1] = useState('');
  const [line2, setLine2] = useState('');
  const [city, setCity] = useState('Kadapa');
  const [stateName, setStateName] = useState('Andhra Pradesh');
  const [pinCode, setPinCode] = useState('516001');

  const upiConfigured =
    settings.upiPaymentEnabled !== false && Boolean(settings.upiQrUrl || settings.upiId);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(() =>
    upiConfigured ? 'upi_qr' : settings.codEnabled ? 'cod' : 'quote_request'
  );
  const [paymentReferenceId, setPaymentReferenceId] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreviewUrl, setScreenshotPreviewUrl] = useState<string | null>(null);
  const [complianceRef, setComplianceRef] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryingProofUpload, setRetryingProofUpload] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  useEffect(() => {
    if (!screenshotFile) {
      setScreenshotPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(screenshotFile);
    setScreenshotPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [screenshotFile]);

  useEffect(() => {
    if (profile) {
      setCustomerName((prev) => prev || profile.displayName || '');
      setCustomerEmail((prev) => prev || profile.email || '');
      setCustomerPhone((prev) => prev || profile.phone || '');
    } else if (user) {
      setCustomerName((prev) => prev || user.displayName || '');
      setCustomerEmail((prev) => prev || user.email || '');
    }
  }, [profile, user]);

  useEffect(() => {
    const def = addresses.find((a) => a.isDefault) || addresses[0];
    if (def && !line1) {
      setCustomerName(def.recipientName);
      setCustomerPhone(def.phone);
      setLine1(def.line1);
      setLine2(def.line2 || '');
      setCity(def.city);
      setStateName(def.state);
      setPinCode(def.pinCode);
    }
  }, [addresses, line1]);

  useEffect(() => {
    if (hasRestrictedInCart) {
      setPaymentMethod('quote_request');
    } else if (paymentMethod === 'upi_qr' && !upiConfigured) {
      setPaymentMethod(settings.codEnabled ? 'cod' : 'quote_request');
    } else if (!settings.codEnabled && !upiConfigured) {
      setPaymentMethod('quote_request');
    }
  }, [hasRestrictedInCart, paymentMethod, settings.codEnabled, upiConfigured]);

  const resolvedItems = cart
    .map((item) => {
      const product = products.find((p) => p.id === item.productId);
      return product ? { ...item, product } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const supportWhatsAppDigits = normalizeIndianWhatsAppNumber(settings.phone || '7989114508');
  const supportCallHref = `tel:+${supportWhatsAppDigits}`;

  const draftPaymentStatusLabel = useMemo(() => {
    if (paymentMethod === 'upi_qr') return 'Payment Verification Pending';
    if (paymentMethod === 'cod') return 'Pending COD';
    return 'Quote / PO Requested';
  }, [paymentMethod]);

  const checkoutWhatsAppHref = buildWhatsAppSupportUrl({
    phoneDigits: supportWhatsAppDigits,
    businessName: settings.businessName,
    orderNumber: 'Pending Submission (Checkout)',
    totalInr: cartTotalInr,
    paymentStatusLabel: draftPaymentStatusLabel,
    paymentReferenceId,
  });

  const handleSelectScreenshot = (file: File | undefined) => {
    if (!file) return;
    const allowedMime = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
    const lower = file.name.toLowerCase();
    const hasAllowedExt = /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower);
    if (!allowedMime.includes(file.type) && !hasAllowedExt) {
      showToast('Please upload a PNG, JPEG, WebP, GIF, or BMP payment screenshot.', 'error');
      return;
    }
    if (file.size === 0 || file.size > 8 * 1024 * 1024) {
      showToast('Payment screenshot must be between 1 byte and 8 MB.', 'error');
      return;
    }
    setScreenshotFile(file);
  };

  const uploadPaymentProofForOrder = async (
    orderId: string,
    idToken: string,
    file: File,
    refId: string
  ): Promise<Order> => {
    const formData = new FormData();
    formData.append('screenshot', file, file.name);
    formData.append('paymentReferenceId', refId.trim());

    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/payment-proof`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: formData,
    });
    const out = (await res.json()) as { ok?: boolean; order?: Order; error?: string };
    if (!res.ok || !out.order) {
      throw new Error(out.error || 'Unable to upload payment screenshot.');
    }
    return out.order;
  };

  const handleRetryProofUpload = async (file: File | undefined) => {
    if (!confirmedOrder || !auth.currentUser || !file) return;
    handleSelectScreenshot(file);
    const refId = paymentReferenceId.trim() || confirmedOrder.paymentReferenceId || '';
    if (refId.length < 4) {
      showToast('Enter your UPI Transaction / Reference ID before uploading the screenshot.', 'error');
      return;
    }
    setRetryingProofUpload(true);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const updated = await uploadPaymentProofForOrder(confirmedOrder.id, idToken, file, refId);
      setConfirmedOrder(updated);
      await refreshAccountData();
      showToast('Payment proof uploaded and linked to your order. Verification pending.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Screenshot upload failed.', 'error');
    } finally {
      setRetryingProofUpload(false);
    }
  };

  if (confirmedOrder) {
    const confirmedWhatsAppHref = buildWhatsAppSupportUrl({
      phoneDigits: supportWhatsAppDigits,
      businessName: settings.businessName,
      orderNumber: `#${confirmedOrder.orderNumber}`,
      totalInr: confirmedOrder.totalInr,
      paymentStatusLabel: formatPaymentStatusLabel(confirmedOrder.paymentStatus),
      paymentReferenceId: confirmedOrder.paymentReferenceId,
    });

    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-6">
          <div className="flex items-start gap-3 text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-7 h-7 shrink-0" />
            <div>
              <h1 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100">
                {confirmedOrder.paymentMethod === 'quote_request'
                  ? `Quote & Compliance Request #${confirmedOrder.orderNumber} Submitted`
                  : `Order #${confirmedOrder.orderNumber} Received`}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Order Status:{' '}
                <strong className="text-[#0F2547] dark:text-slate-100">{confirmedOrder.status}</strong> ·{' '}
                {formatPaymentMethodLabel(confirmedOrder.paymentMethod)} · Payment:{' '}
                <strong className="text-amber-700 dark:text-amber-300">
                  {formatPaymentStatusLabel(confirmedOrder.paymentStatus)}
                </strong>
              </p>

              {confirmedOrder.paymentReferenceId && (
                <p className="text-xs font-mono text-slate-700 dark:text-slate-300 mt-1.5">
                  UPI Reference / UTR ID: <strong>{confirmedOrder.paymentReferenceId}</strong>
                </p>
              )}

              {confirmedOrder.paymentMethod === 'upi_qr' && (
                <div className="mt-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 space-y-2">
                  <div>
                    <strong>Payment Verification Pending:</strong>{' '}
                    {confirmedOrder.paymentProofUrl
                      ? 'Your payment screenshot and UPI reference ID have been securely saved. Our store team will review and confirm your payment shortly.'
                      : 'Your order is saved, but your payment screenshot did not finish uploading. Upload it below or via your Account Orders tab.'}
                  </div>
                  {!confirmedOrder.paymentProofUrl && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={paymentReferenceId || confirmedOrder.paymentReferenceId || ''}
                        onChange={(e) => setPaymentReferenceId(e.target.value)}
                        placeholder="UPI Transaction / Reference ID"
                        className="px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        {retryingProofUpload ? 'Uploading...' : 'Upload Payment Screenshot'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          disabled={retryingProofUpload}
                          onChange={(e) => {
                            handleRetryProofUpload(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-600 dark:text-slate-400">Recipient</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {confirmedOrder.shippingAddress.recipientName} ({confirmedOrder.customerPhone})
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-600 dark:text-slate-400">Delivery Address</span>
              <span className="text-right text-slate-900 dark:text-slate-100">
                {confirmedOrder.shippingAddress.line1}, {confirmedOrder.shippingAddress.city},{' '}
                {confirmedOrder.shippingAddress.state} - {confirmedOrder.shippingAddress.pinCode}
              </span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700">
              <span className="font-semibold text-[#0F2547] dark:text-slate-100">Order Total</span>
              <span className="font-mono tabular-nums font-bold text-[#0F2547] dark:text-cyan-400">
                {formatInr(confirmedOrder.totalInr)}
              </span>
            </div>
          </div>

          {/* Customer Support (WhatsApp + Call) */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
            <div className="text-xs font-semibold text-[#0F2547] dark:text-slate-100">
              Need payment verification help or fast dispatch assistance?
            </div>
            <div className="flex flex-wrap gap-3">
              <a
                href={confirmedWhatsAppHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                Send Order Details on WhatsApp
              </a>
              <a
                href={supportCallHref}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border border-[#0F2547] dark:border-cyan-500 text-[#0F2547] dark:text-cyan-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
              >
                <Phone className="w-4 h-4" />
                Call +91 {settings.phone || '7989114508'}
              </a>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate('account')}
              className="px-5 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl cursor-pointer"
            >
              Track Order in Account
            </button>
            <button
              type="button"
              onClick={() => navigate('catalog')}
              className="px-5 py-2.5 text-sm font-semibold border border-slate-300 dark:border-slate-700 text-[#0F2547] dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Continue Shopping
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (resolvedItems.length === 0) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100">
          No items in cart for checkout
        </h1>
        <button
          type="button"
          onClick={() => navigate('catalog')}
          className="mt-5 px-5 py-2.5 text-sm font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-xl cursor-pointer"
        >
          Browse Catalogue
        </button>
      </div>
    );
  }

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !auth.currentUser.emailVerified) {
      showToast('Please sign in with a verified email to place an order.', 'error');
      return;
    }
    if (!/^[0-9]{6}$/.test(pinCode.trim())) {
      showToast('Please enter a valid 6-digit PIN code.', 'error');
      return;
    }
    if ((hasRestrictedInCart || hasHazardousInCart) && complianceRef.trim().length < 4) {
      showToast(
        'Please enter your Institution Registration / Lab Authorization / GSTIN reference for regulated items.',
        'error'
      );
      return;
    }

    if (paymentMethod === 'upi_qr') {
      if (!upiConfigured) {
        showToast(
          'Official shop UPI QR code is not configured yet. Please select Cash on Delivery or Request a Quote.',
          'error'
        );
        return;
      }
      if (paymentReferenceId.trim().length < 4) {
        showToast('Please enter your UPI Transaction / Reference ID (UTR) after scanning the QR code.', 'error');
        return;
      }
      if (!screenshotFile) {
        showToast('Please upload your UPI payment screenshot before placing the order.', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          customerName: customerName.trim(),
          customerEmail: customerEmail.trim(),
          customerPhone: customerPhone.trim(),
          shippingAddress: {
            recipientName: customerName.trim(),
            phone: customerPhone.trim(),
            line1: line1.trim(),
            line2: line2.trim(),
            city: city.trim(),
            state: stateName.trim(),
            pinCode: pinCode.trim(),
          },
          items: resolvedItems.map(({ product, quantity }) => ({
            productId: product.id,
            quantity,
          })),
          paymentMethod,
          paymentReferenceId: paymentMethod === 'upi_qr' ? paymentReferenceId.trim() : undefined,
          complianceDocumentRef: complianceRef.trim(),
          notes: notes.trim(),
        }),
      });

      const json = (await res.json()) as { order?: Order; error?: string };
      if (!res.ok || !json.order) {
        throw new Error(json.error || 'Unable to submit order.');
      }

      let finalOrder = json.order;

      if (finalOrder.paymentMethod === 'upi_qr' && screenshotFile) {
        try {
          finalOrder = await uploadPaymentProofForOrder(
            finalOrder.id,
            idToken,
            screenshotFile,
            paymentReferenceId.trim()
          );
        } catch (proofErr) {
          showToast(
            proofErr instanceof Error
              ? `Order #${finalOrder.orderNumber} created, but screenshot upload failed: ${proofErr.message}. You can re-upload below.`
              : `Order #${finalOrder.orderNumber} created, please re-upload screenshot below.`,
            'error'
          );
        }
      }

      await clearCart();
      await refreshAccountData();
      setConfirmedOrder(finalOrder);

      if (finalOrder.paymentMethod === 'upi_qr' && finalOrder.paymentProofUrl) {
        showToast(
          `Order #${finalOrder.orderNumber} submitted — Payment Verification Pending.`,
          'success'
        );
      } else if (finalOrder.paymentMethod !== 'upi_qr') {
        showToast(`Order #${finalOrder.orderNumber} submitted.`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to submit order.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls =
    'w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-[#0891B2] dark:focus:border-cyan-400';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100">
          Checkout
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Complete delivery details, regulatory checks, and payment proof submission.
        </p>
      </div>

      {!user ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-[#0891B2] dark:text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">
                Sign in required to place and track orders
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                Your shopping cart will remain intact after signing in.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <button
              type="button"
              onClick={loginWithGoogle}
              className="px-4 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
            >
              Sign in with Google
            </button>
            <button
              type="button"
              onClick={() => navigate('account')}
              className="px-4 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Email Sign In / Register
            </button>
          </div>
        </div>
      ) : !user.emailVerified ? (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-5 text-sm text-amber-950 dark:text-amber-200">
          Please verify your email address (check your inbox or visit your Account page) before submitting an order.
        </div>
      ) : null}

      <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-6">
          {addresses.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#0F2547] dark:text-slate-100">
                Saved Delivery Addresses
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {addresses.map((addr) => (
                  <button
                    key={addr.id}
                    type="button"
                    onClick={() => {
                      setCustomerName(addr.recipientName);
                      setCustomerPhone(addr.phone);
                      setLine1(addr.line1);
                      setLine2(addr.line2 || '');
                      setCity(addr.city);
                      setStateName(addr.state);
                      setPinCode(addr.pinCode);
                    }}
                    className="text-left p-3.5 border border-slate-200 dark:border-slate-700 hover:border-[#0891B2] dark:hover:border-cyan-400 rounded-lg text-xs space-y-1 cursor-pointer bg-slate-50/50 dark:bg-slate-800/40"
                  >
                    <div className="font-semibold text-[#0F2547] dark:text-slate-100">{addr.label}</div>
                    <div className="text-slate-700 dark:text-slate-300">{addr.recipientName}</div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {addr.line1}, {addr.city} - {addr.pinCode}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
              Customer &amp; Delivery Details
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name / Lab Contact *
                </label>
                <input
                  required
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Mobile Number *
                </label>
                <input
                  required
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className={inputCls}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Address *
              </label>
              <input
                required
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Delivery Address Line 1 *
              </label>
              <input
                required
                type="text"
                value={line1}
                onChange={(e) => setLine1(e.target.value)}
                placeholder="Department / Building / Street Address"
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Address Line 2 / Landmark
              </label>
              <input
                type="text"
                value={line2}
                onChange={(e) => setLine2(e.target.value)}
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  City *
                </label>
                <input
                  required
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  State *
                </label>
                <input
                  required
                  type="text"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  PIN Code (6 digits) *
                </label>
                <input
                  required
                  type="text"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={pinCode}
                  onChange={(e) => setPinCode(e.target.value)}
                  className={`${inputCls} font-mono tabular-nums`}
                />
              </div>
            </div>
          </div>

          {(hasRestrictedInCart || hasHazardousInCart) && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-6 space-y-3">
              <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
                <div>
                  <h2 className="font-display text-base font-semibold">
                    Regulatory &amp; Institutional Documentation Required
                  </h2>
                  <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-200/90 mt-1">
                    Your order contains hazardous or restricted chemicals. Provide your Institution ID, Laboratory License Number, or GSTIN for verification prior to dispatch.
                  </p>
                </div>
              </div>
              <input
                required
                type="text"
                value={complianceRef}
                onChange={(e) => setComplianceRef(e.target.value)}
                placeholder="e.g., Institutional PO # / College Lab ID / GSTIN"
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-slate-900 dark:text-slate-100 rounded-lg"
              />
            </div>
          )}

          {/* ================= PAYMENT SECTION (Official UPI QR + COD + Quote) ================= */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
                Payment
              </h2>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0891B2] dark:text-cyan-400" />
                Manual Store Verification
              </span>
            </div>

            <div className="space-y-3">
              {settings.upiPaymentEnabled !== false && !hasRestrictedInCart && (
                <div
                  className={`border rounded-xl p-4 transition-colors ${
                    paymentMethod === 'upi_qr'
                      ? 'border-[#0891B2] dark:border-cyan-400 bg-cyan-50/30 dark:bg-cyan-950/20'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="radio"
                      name="paymentMethod"
                      checked={paymentMethod === 'upi_qr'}
                      onChange={() => setPaymentMethod('upi_qr')}
                      className="mt-1"
                    />
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                          <QrCode className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
                          Pay via Official UPI QR Code
                        </div>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                          Verification Pending
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Scan the shop&apos;s official UPI QR code, pay {formatInr(cartTotalInr)}, then enter your UPI transaction ID and upload your payment screenshot.
                      </p>
                    </div>
                  </label>

                  {paymentMethod === 'upi_qr' && (
                    <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700/80 space-y-4">
                      {!upiConfigured ? (
                        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                          The shop owner has not uploaded the official UPI QR code yet. Please contact us on WhatsApp or Call below for UPI payment instructions, or select Cash on Delivery / Request a Quote.
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
                            <div className="sm:col-span-5 flex flex-col items-center justify-center">
                              {settings.upiQrUrl ? (
                                <img
                                  src={settings.upiQrUrl}
                                  alt={`${settings.businessName} Official UPI QR Code`}
                                  className="w-48 h-48 object-contain rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-2"
                                />
                              ) : (
                                <div className="w-48 h-48 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center p-4 text-center text-xs text-slate-500">
                                  <QrCode className="w-8 h-8 mb-2 text-slate-400" />
                                  Pay using official UPI ID shown beside
                                </div>
                              )}
                              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-2 text-center">
                                Official {settings.businessName} QR
                              </div>
                            </div>

                            <div className="sm:col-span-7 space-y-2.5 text-xs">
                              <div className="font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                                Amount to Pay:{' '}
                                <span className="font-mono text-[#0891B2] dark:text-cyan-400">
                                  {formatInr(cartTotalInr)}
                                </span>
                              </div>
                              {settings.upiId && (
                                <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                                  <span className="text-slate-500 dark:text-slate-400">UPI ID:</span>
                                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                    {settings.upiId}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard?.writeText(settings.upiId || '');
                                      showToast('UPI ID copied to clipboard.', 'success');
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" />
                                    Copy
                                  </button>
                                </div>
                              )}
                              <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                                <li>Scan the QR code in GPay, PhonePe, Paytm, or BHIM.</li>
                                <li>Complete payment for exact total {formatInr(cartTotalInr)}.</li>
                                <li>Enter your 12-digit UTR / UPI Reference ID below.</li>
                                <li>Upload a clear payment screenshot and submit order.</li>
                              </ol>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-4">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                UPI Transaction / Reference ID (UTR) *
                              </label>
                              <input
                                required={paymentMethod === 'upi_qr'}
                                type="text"
                                minLength={4}
                                maxLength={100}
                                value={paymentReferenceId}
                                onChange={(e) => setPaymentReferenceId(e.target.value)}
                                placeholder="e.g. 432981234567 / UTR number from your UPI app"
                                className={`${inputCls} font-mono`}
                              />
                            </div>

                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                                Payment Screenshot * (PNG, JPEG, or WebP, max 8 MB)
                              </label>
                              <div className="flex flex-wrap items-center gap-4">
                                <label className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer">
                                  <Upload className="w-4 h-4" />
                                  {screenshotFile ? 'Change Screenshot' : 'Upload Payment Screenshot'}
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp,image/gif"
                                    onChange={(e) => {
                                      handleSelectScreenshot(e.target.files?.[0]);
                                      e.target.value = '';
                                    }}
                                    className="hidden"
                                  />
                                </label>

                                {screenshotFile && (
                                  <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5">
                                    <ImageIcon className="w-4 h-4 text-[#0891B2] dark:text-cyan-400 shrink-0" />
                                    <span className="truncate max-w-[200px] font-medium">
                                      {screenshotFile.name}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setScreenshotFile(null)}
                                      className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                      aria-label="Remove screenshot"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>

                              {screenshotPreviewUrl && (
                                <div className="mt-3 p-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl inline-block">
                                  <img
                                    src={screenshotPreviewUrl}
                                    alt="Selected payment screenshot preview"
                                    className="max-h-44 w-auto rounded-lg object-contain"
                                  />
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-950 dark:text-amber-200 leading-relaxed">
                            New UPI orders are always saved as{' '}
                            <strong>Payment Verification Pending</strong>. Payment is never marked as paid automatically and will be confirmed manually by Tharun Scientifics after verifying your screenshot and transaction ID.
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {settings.codEnabled && !hasRestrictedInCart && (
                <label className="flex items-start gap-3 p-4 border border-slate-200 dark:border-slate-700 rounded-xl cursor-pointer hover:border-[#0891B2] dark:hover:border-cyan-400">
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'cod'}
                    onChange={() => setPaymentMethod('cod')}
                    className="mt-1"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                      <Truck className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
                      Cash on Delivery (COD)
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Pay upon verified delivery at your Kadapa / Andhra Pradesh laboratory or residence.
                    </p>
                  </div>
                </label>
              )}

              {settings.quoteRequestEnabled && (
                <label className="flex items-start gap-3 p-4 border border-slate-200 dark:border-slate-700 rounded-xl cursor-pointer hover:border-[#0891B2] dark:hover:border-cyan-400">
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'quote_request'}
                    onChange={() => setPaymentMethod('quote_request')}
                    className="mt-1"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                      <FileText className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
                      Request a Quote / Institutional Purchase Order
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Submits your order for formal proforma invoice, GST confirmation, and compliance verification before dispatch.
                    </p>
                  </div>
                </label>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Order Notes / GST Invoice Instructions (Optional)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          {/* ================= CUSTOMER ASSISTANCE: WHATSAPP & CALL BUTTONS ================= */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#0F2547] dark:text-slate-100">
                  Need Assistance with Payment or Order?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Reach {settings.businessName} directly. WhatsApp automatically includes your order details and total.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <a
                href={checkoutWhatsAppHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                Chat on WhatsApp
              </a>
              <a
                href={supportCallHref}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border border-[#0F2547] dark:border-cyan-500 text-[#0F2547] dark:text-cyan-300 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors"
              >
                <Phone className="w-4 h-4" />
                Call +91 {settings.phone || '7989114508'}
              </a>
            </div>
          </div>
        </div>

        <aside className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 lg:sticky lg:top-24">
          <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
            Order Summary ({resolvedItems.length} items)
          </h2>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto pr-1">
            {resolvedItems.map(({ product, quantity }) => (
              <div key={product.id} className="py-3 flex justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{product.name}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {product.sku} × {quantity}
                  </div>
                </div>
                <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 shrink-0">
                  {formatInr(product.priceInr * quantity)}
                </div>
              </div>
            ))}
          </div>

          <dl className="space-y-2 text-sm border-t border-slate-200 dark:border-slate-800 pt-4">
            <div className="flex justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Subtotal</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{formatInr(cartSubtotalInr)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600 dark:text-slate-400">GST ({settings.gstPercent}%)</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{formatInr(cartGstInr)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Delivery</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {cartDeliveryInr === 0 ? 'Free' : formatInr(cartDeliveryInr)}
              </dd>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-base font-bold text-[#0F2547] dark:text-cyan-400">
              <dt>Total</dt>
              <dd className="font-mono tabular-nums">{formatInr(cartTotalInr)}</dd>
            </div>
          </dl>

          <button
            type="submit"
            disabled={
              submitting ||
              !user ||
              !user.emailVerified ||
              (paymentMethod === 'upi_qr' && !upiConfigured)
            }
            className="w-full py-3 px-5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            {submitting
              ? 'Submitting Order & Payment Proof...'
              : paymentMethod === 'upi_qr'
              ? `Place Order & Submit Payment Proof (${formatInr(cartTotalInr)})`
              : paymentMethod === 'quote_request'
              ? 'Submit Quote & Compliance Order'
              : 'Confirm COD Order'}
          </button>
        </aside>
      </form>
    </div>
  );
}
