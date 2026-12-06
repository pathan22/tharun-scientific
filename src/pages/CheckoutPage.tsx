import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileText,
  Image as ImageIcon,
  Lock,
  LogIn,
  MessageCircle,
  Phone,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatInr } from '../components/ProductCard';
import { useStore } from '../context/StoreContext';
import { auth, formatFirebaseAuthError, sendEmailVerification } from '../lib/firebase';
import type { Order, PaymentMethod } from '../types/store';
import {
  clearCheckoutDraft,
  loadCheckoutDraft,
  saveCheckoutDraft,
} from '../utils/checkoutDraft';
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
    cartGstBreakdown,
    cartLinePricing,
    cartDeliveryInr,
    cartIsFreeDelivery,
    cartRoundOffInr,
    cartTotalInr,
    hasRestrictedInCart,
    hasHazardousInCart,
    clearCart,
    refreshAccountData,
    navigate,
    showToast,
  } = useStore();

  const initialDraftRef = useRef(loadCheckoutDraft());
  const initialDraft = initialDraftRef.current;

  const [customerName, setCustomerName] = useState(initialDraft?.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(initialDraft?.customerPhone || '');
  const [customerEmail, setCustomerEmail] = useState(initialDraft?.customerEmail || '');
  const [line1, setLine1] = useState(initialDraft?.line1 || '');
  const [line2, setLine2] = useState(initialDraft?.line2 || '');
  const [city, setCity] = useState(initialDraft?.city || 'Kadapa');
  const [stateName, setStateName] = useState(initialDraft?.stateName || 'Andhra Pradesh');
  const [pinCode, setPinCode] = useState(initialDraft?.pinCode || '516001');

  const staticQrUrl = (settings.upiQrUrl || '').trim();
  const cleanUpiId = (settings.upiId || '').trim();
  const hasValidUpiId = Boolean(cleanUpiId && cleanUpiId.includes('@'));
  const upiEnabled = settings.upiPaymentEnabled !== false;
  const upiConfigured = upiEnabled && (Boolean(staticQrUrl) || hasValidUpiId);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(() => {
    if (initialDraft?.paymentMethod) return initialDraft.paymentMethod;
    return upiConfigured ? 'upi_qr' : settings.codEnabled ? 'cod' : 'quote_request';
  });
  const paymentTouchedRef = useRef(Boolean(initialDraft?.paymentMethod));

  const [paymentReferenceId, setPaymentReferenceId] = useState(
    initialDraft?.paymentReferenceId || ''
  );
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreviewUrl, setScreenshotPreviewUrl] = useState<string | null>(null);
  const [complianceRef, setComplianceRef] = useState(initialDraft?.complianceRef || '');
  const [notes, setNotes] = useState(initialDraft?.notes || '');
  const [submitting, setSubmitting] = useState(false);
  const [retryingProofUpload, setRetryingProofUpload] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  // Auth modal & verification state
  const [showAuthPromptModal, setShowAuthPromptModal] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);

  // QR rendering & error fallback state
  const [staticQrLoadError, setStaticQrLoadError] = useState(false);
  const [dynamicQrDataUrl, setDynamicQrDataUrl] = useState<string | null>(null);
  const [qrViewMode, setQrViewMode] = useState<'dynamic' | 'static'>('static');

  useEffect(() => {
    setStaticQrLoadError(false);
  }, [staticQrUrl]);

  useEffect(() => {
    if (hasValidUpiId && !staticQrUrl) {
      setQrViewMode('dynamic');
    } else if (staticQrUrl && !hasValidUpiId) {
      setQrViewMode('static');
    } else if (hasValidUpiId && staticQrUrl) {
      setQrViewMode('dynamic');
    }
  }, [hasValidUpiId, staticQrUrl]);

  useEffect(() => {
    let active = true;
    if (!upiEnabled || !hasValidUpiId || cartTotalInr <= 0) {
      setDynamicQrDataUrl(null);
      return;
    }
    const upiIntent = `upi://pay?pa=${encodeURIComponent(cleanUpiId)}&pn=${encodeURIComponent(
      settings.businessName || 'Tharun Scientifics'
    )}&am=${cartTotalInr.toFixed(2)}&cu=INR&tn=${encodeURIComponent(
      `Order Payment - ${settings.businessName || 'Tharun Scientifics'}`
    )}`;
    QRCode.toDataURL(upiIntent, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0F2547', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDynamicQrDataUrl(url);
      })
      .catch(() => {
        if (active) setDynamicQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [cartTotalInr, cleanUpiId, hasValidUpiId, settings.businessName, upiEnabled]);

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

  // Persist guest/customer draft seamlessly during login/signup redirects
  useEffect(() => {
    if (confirmedOrder) return;
    saveCheckoutDraft({
      customerName,
      customerPhone,
      customerEmail,
      line1,
      line2,
      city,
      stateName,
      pinCode,
      paymentMethod,
      paymentReferenceId,
      complianceRef,
      notes,
    });
  }, [
    confirmedOrder,
    customerName,
    customerPhone,
    customerEmail,
    line1,
    line2,
    city,
    stateName,
    pinCode,
    paymentMethod,
    paymentReferenceId,
    complianceRef,
    notes,
  ]);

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
    if (def && !line1 && !initialDraftRef.current?.line1) {
      setCustomerName((prev) => prev || def.recipientName);
      setCustomerPhone((prev) => prev || def.phone);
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
      return;
    }
    if (!paymentTouchedRef.current && upiConfigured) {
      setPaymentMethod('upi_qr');
      return;
    }
    if (!upiEnabled && paymentMethod === 'upi_qr') {
      setPaymentMethod(settings.codEnabled ? 'cod' : 'quote_request');
    } else if (!settings.codEnabled && paymentMethod === 'cod') {
      setPaymentMethod(upiConfigured ? 'upi_qr' : 'quote_request');
    }
  }, [hasRestrictedInCart, paymentMethod, settings.codEnabled, upiConfigured, upiEnabled]);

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

  // Determine the QR image actually available to display
  const activeQrImageSrc = useMemo(() => {
    if (!upiEnabled) return null;
    if (qrViewMode === 'dynamic' && dynamicQrDataUrl) return dynamicQrDataUrl;
    if (staticQrUrl && !staticQrLoadError) return staticQrUrl;
    if (dynamicQrDataUrl) return dynamicQrDataUrl;
    return null;
  }, [dynamicQrDataUrl, qrViewMode, staticQrLoadError, staticQrUrl, upiEnabled]);

  const canPayWithUpiQr = upiEnabled && Boolean(activeQrImageSrc);
  const upiQrErrorReason = useMemo(() => {
    if (paymentMethod !== 'upi_qr') return null;
    if (!upiEnabled) {
      return 'Online payment via QR code is currently turned off in store settings.';
    }
    if (!staticQrUrl && !hasValidUpiId) {
      return 'Payment QR code is not configured by the shop yet. Please contact Tharun Scientifics on WhatsApp/Phone or select Cash on Delivery / Request a Quote.';
    }
    if (staticQrUrl && staticQrLoadError && !dynamicQrDataUrl) {
      return 'The configured payment QR code image could not be loaded. Please contact Tharun Scientifics directly or select Cash on Delivery / Request a Quote.';
    }
    return null;
  }, [dynamicQrDataUrl, hasValidUpiId, paymentMethod, staticQrLoadError, staticQrUrl, upiEnabled]);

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
      showToast('Payment proof uploaded and linked to your order. Awaiting admin verification.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Screenshot upload failed.', 'error');
    } finally {
      setRetryingProofUpload(false);
    }
  };

  const handleRefreshVerificationStatus = async () => {
    if (!auth.currentUser) return;
    setCheckingVerification(true);
    try {
      await auth.currentUser.reload();
      await refreshAccountData({ forceTokenRefresh: true });
      if (auth.currentUser.emailVerified) {
        showToast('Email verified! You can now click Order Now to place your order.', 'success');
      } else {
        showToast('Email is not verified yet. Please click the verification link sent to your inbox.', 'info');
      }
    } catch (err) {
      showToast(formatFirebaseAuthError(err, 'Could not check verification status.'), 'error');
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleGoToAuth = (mode: 'login' | 'register') => {
    saveCheckoutDraft({
      customerName,
      customerPhone,
      customerEmail,
      line1,
      line2,
      city,
      stateName,
      pinCode,
      paymentMethod,
      paymentReferenceId,
      complianceRef,
      notes,
    });
    setShowAuthPromptModal(false);
    navigate('account', { mode, redirect: 'checkout' });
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
                    <strong>Payment submitted – awaiting verification:</strong>{' '}
                    {confirmedOrder.paymentProofUrl
                      ? 'Your UPI reference ID and payment screenshot have been saved. Payment remains pending until our store team manually confirms receipt.'
                      : 'Your UPI reference ID has been submitted and your order is saved as pending verification. You can optionally attach your payment screenshot below or in your Account Orders tab.'}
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
                        {retryingProofUpload ? 'Uploading...' : 'Attach Payment Screenshot (Optional)'}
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

          <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-2.5 text-sm">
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

            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
              {confirmedOrder.items.map((item, idx) => (
                <div key={idx} className="flex justify-between gap-3 text-slate-700 dark:text-slate-300">
                  <span className="truncate">
                    {item.name} × {item.quantity}
                    {typeof item.gstRate === 'number' ? ` (GST ${item.gstRate}%)` : ''}
                  </span>
                  <span className="font-mono shrink-0">{formatInr(item.lineTotalInr)}</span>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Product Subtotal</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatInr(confirmedOrder.subtotalInr)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Product-wise GST</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatInr(confirmedOrder.gstInr)}
                </span>
              </div>
              {confirmedOrder.gstBreakdown && confirmedOrder.gstBreakdown.length > 0 && (
                <div className="pl-3 space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  {confirmedOrder.gstBreakdown.map((slab) => (
                    <div key={slab.gstRate} className="flex justify-between">
                      <span>GST @ {slab.gstRate}%</span>
                      <span>{formatInr(slab.gstAmountInr)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Delivery Charges</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {confirmedOrder.deliveryChargeInr === 0 ? (
                    <span className="font-sans font-semibold text-emerald-700 dark:text-emerald-400">
                      Free Delivery
                    </span>
                  ) : (
                    formatInr(confirmedOrder.deliveryChargeInr)
                  )}
                </span>
              </div>
              {typeof confirmedOrder.roundOffInr === 'number' && confirmedOrder.roundOffInr !== 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Round Off</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {confirmedOrder.roundOffInr > 0 ? '+' : '-'}
                    {formatInr(Math.abs(confirmedOrder.roundOffInr))}
                  </span>
                </div>
              )}
            </div>

            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700">
              <span className="font-semibold text-[#0F2547] dark:text-slate-100">Final Grand Total</span>
              <span className="font-mono tabular-nums font-bold text-[#0F2547] dark:text-cyan-400">
                {formatInr(confirmedOrder.totalInr)}
              </span>
            </div>
          </div>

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
    if (!user || !auth.currentUser) {
      setShowAuthPromptModal(true);
      return;
    }
    if (!user.emailVerified) {
      showToast(
        'Please verify your email address first (check your inbox, then click "I Have Verified").',
        'error'
      );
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
      if (!canPayWithUpiQr) {
        showToast(
          'Online payment QR is currently unavailable. Please contact our shop or choose Cash on Delivery / Request a Quote.',
          'error'
        );
        return;
      }
      if (paymentReferenceId.trim().length < 4) {
        showToast(
          'Please enter your UPI Transaction / Reference ID (UTR) after scanning the QR code.',
          'error'
        );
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
          customerGstin: profile?.gstNumber?.trim() || undefined,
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

      clearCheckoutDraft();
      await clearCart();
      await refreshAccountData();
      setConfirmedOrder(finalOrder);

      if (finalOrder.paymentMethod === 'upi_qr') {
        showToast(
          `Order #${finalOrder.orderNumber} placed — Payment submitted – awaiting verification.`,
          'success'
        );
      } else {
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

  const isOrderNowBlockedByQr = paymentMethod === 'upi_qr' && !canPayWithUpiQr;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F2547] dark:text-slate-100">
          Checkout
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Complete delivery details, regulatory checks, and payment submission.
        </p>
      </div>

      {!user ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-[#0891B2] dark:text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">
                Sign in or create an account to complete your order
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                You can fill in your delivery details and preview payment options now — clicking Order Now will prompt you to sign in while preserving everything.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleGoToAuth('login')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Sign In
            </button>
            <button
              type="button"
              onClick={() => handleGoToAuth('register')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold border border-slate-300 dark:border-slate-700 text-[#0F2547] dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              Create Account
            </button>
          </div>
        </div>
      ) : !user.emailVerified ? (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-amber-950 dark:text-amber-200">
          <div>
            <strong>Email verification required:</strong> Check your inbox ({user.email}) and click the verification link before placing your order. Your cart and delivery details are saved.
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                if (!auth.currentUser) return;
                try {
                  await sendEmailVerification(auth.currentUser);
                  showToast('Verification email resent.', 'success');
                } catch (err) {
                  showToast(formatFirebaseAuthError(err, 'Unable to resend verification email.'), 'error');
                }
              }}
              className="px-3 py-1.5 text-xs font-semibold bg-amber-900 dark:bg-amber-600 text-white rounded-lg cursor-pointer"
            >
              Resend Link
            </button>
            <button
              type="button"
              disabled={checkingVerification}
              onClick={handleRefreshVerificationStatus}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-amber-400 dark:border-amber-600 rounded-lg cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingVerification ? 'animate-spin' : ''}`} />
              {checkingVerification ? 'Checking...' : 'I Have Verified'}
            </button>
          </div>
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

          {/* ================= PAYMENT SECTION (Online Payment UPI QR + COD + Quote) ================= */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
                Payment Method
              </h2>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0891B2] dark:text-cyan-400" />
                Verified Store Checkout
              </span>
            </div>

            <div className="space-y-3">
              {upiEnabled && !hasRestrictedInCart && (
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
                      onChange={() => {
                        paymentTouchedRef.current = true;
                        setPaymentMethod('upi_qr');
                      }}
                      className="mt-1"
                    />
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-semibold text-sm text-[#0F2547] dark:text-slate-100">
                          <QrCode className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
                          Online Payment (UPI QR Code)
                        </div>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-cyan-100 dark:bg-cyan-950/70 text-[#0891B2] dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800">
                          Scan &amp; Pay
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Scan the payment QR code using any UPI app to pay {formatInr(cartTotalInr)}, then enter your UTR / Transaction Reference ID.
                      </p>
                    </div>
                  </label>

                  {paymentMethod === 'upi_qr' && (
                    <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700/80 space-y-4">
                      {upiQrErrorReason || !activeQrImageSrc ? (
                        <div
                          role="alert"
                          className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 space-y-3"
                        >
                          <div className="flex items-start gap-2.5">
                            <AlertTriangle className="w-5 h-5 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                            <div className="space-y-1">
                              <div className="font-semibold text-sm">
                                Payment QR Code Unavailable
                              </div>
                              <p className="leading-relaxed">
                                {upiQrErrorReason ||
                                  'The payment QR code is currently missing or could not be displayed. Please contact Tharun Scientifics directly or select Cash on Delivery / Request a Quote.'}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <a
                              href={checkoutWhatsAppHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              Contact on WhatsApp
                            </a>
                            <a
                              href={supportCallHref}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-white dark:bg-slate-800 border border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200 rounded-lg"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              Call Shop (+91 {settings.phone || '7989114508'})
                            </a>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 sm:p-5">
                            <div className="sm:col-span-5 flex flex-col items-center justify-center">
                              <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                                <img
                                  src={activeQrImageSrc}
                                  alt={`${settings.businessName} Online Payment UPI QR Code`}
                                  onError={() => {
                                    if (qrViewMode === 'static' || !dynamicQrDataUrl) {
                                      setStaticQrLoadError(true);
                                    }
                                  }}
                                  className="w-48 h-48 sm:w-52 sm:h-52 object-contain block"
                                />
                              </div>
                              <div className="text-xs font-semibold text-[#0F2547] dark:text-slate-200 mt-2.5 text-center">
                                {qrViewMode === 'dynamic' && dynamicQrDataUrl
                                  ? `Dynamic Amount QR (${formatInr(cartTotalInr)})`
                                  : `Official ${settings.businessName} QR`}
                              </div>
                              {hasValidUpiId && staticQrUrl && !staticQrLoadError && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQrViewMode((prev) =>
                                      prev === 'dynamic' ? 'static' : 'dynamic'
                                    )
                                  }
                                  className="mt-1.5 text-[11px] font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
                                >
                                  {qrViewMode === 'dynamic'
                                    ? 'Switch to Store Standee QR'
                                    : 'Switch to Exact-Amount QR'}
                                </button>
                              )}
                            </div>

                            <div className="sm:col-span-7 space-y-3 text-xs">
                              <div className="p-3 rounded-lg bg-cyan-50/70 dark:bg-cyan-950/40 border border-cyan-200 dark:border-cyan-800 flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#0F2547] dark:text-slate-100">
                                  Payable Amount
                                </span>
                                <span className="font-mono text-base font-bold text-[#0891B2] dark:text-cyan-300">
                                  {formatInr(cartTotalInr)}
                                </span>
                              </div>

                              {cleanUpiId && (
                                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                                  <div>
                                    <span className="text-slate-500 dark:text-slate-400 mr-1.5">
                                      UPI ID:
                                    </span>
                                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                                      {cleanUpiId}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard?.writeText(cleanUpiId);
                                      showToast('UPI ID copied to clipboard.', 'success');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-md cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" />
                                    Copy
                                  </button>
                                </div>
                              )}

                              <div className="space-y-1">
                                <div className="font-semibold text-[#0F2547] dark:text-slate-200">
                                  Payment Instructions:
                                </div>
                                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                                  <li>Open Google Pay, PhonePe, Paytm, or any UPI app and scan the QR code.</li>
                                  <li>Pay the exact order amount of <strong>{formatInr(cartTotalInr)}</strong>.</li>
                                  <li>Enter your 12-digit Transaction / UTR Reference ID below.</li>
                                  <li>Optionally attach your payment screenshot, then click Order Now.</li>
                                </ol>
                              </div>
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
                                Payment Screenshot (Recommended — PNG, JPEG, or WebP, max 8 MB)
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

                          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                            After submitting, your order payment status will be marked as{' '}
                            <strong>Payment submitted – awaiting verification</strong> until Tharun Scientifics verifies your payment reference.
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
                    onChange={() => {
                      paymentTouchedRef.current = true;
                      setPaymentMethod('cod');
                    }}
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
                    onChange={() => {
                      paymentTouchedRef.current = true;
                      setPaymentMethod('quote_request');
                    }}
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
            {resolvedItems.map(({ product, quantity }) => {
              const line = cartLinePricing[product.id];
              const gstRate = line?.gstRate ?? product.gstRate ?? 18;
              const gstAmt =
                line?.gstAmountInr ??
                Math.round(((product.priceInr * quantity * gstRate) / 100) * 100) / 100;
              return (
                <div key={product.id} className="py-3 flex justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {product.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {product.sku} × {quantity}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                      GST {gstRate}%: {formatInr(gstAmt)} ·{' '}
                      {product.freeDelivery || !(product.deliveryChargeInr && product.deliveryChargeInr > 0) ? (
                        <span className="font-sans text-emerald-700 dark:text-emerald-400 font-medium">
                          Free Delivery
                        </span>
                      ) : (
                        <span>Del: {formatInr(product.deliveryChargeInr)}</span>
                      )}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 shrink-0">
                    {formatInr(product.priceInr * quantity)}
                  </div>
                </div>
              );
            })}
          </div>

          <dl className="space-y-2 text-sm border-t border-slate-200 dark:border-slate-800 pt-4">
            <div className="flex justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Product Subtotal</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatInr(cartSubtotalInr)}
              </dd>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between">
                <dt className="text-slate-600 dark:text-slate-400">Product-wise GST</dt>
                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatInr(cartGstInr)}
                </dd>
              </div>
              {cartGstBreakdown.length > 0 && (
                <div className="pl-3 space-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {cartGstBreakdown.map((slab) => (
                    <div key={slab.gstRate} className="flex justify-between">
                      <span>GST @ {slab.gstRate}%</span>
                      <span>{formatInr(slab.gstAmountInr)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600 dark:text-slate-400">Delivery Charges</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {cartIsFreeDelivery ? (
                  <span className="font-sans font-semibold text-emerald-700 dark:text-emerald-400">
                    Free Delivery
                  </span>
                ) : (
                  formatInr(cartDeliveryInr)
                )}
              </dd>
            </div>
            {cartRoundOffInr !== 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-600 dark:text-slate-400">Round Off</dt>
                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {cartRoundOffInr > 0 ? '+' : '-'}
                  {formatInr(Math.abs(cartRoundOffInr))}
                </dd>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-base font-bold text-[#0F2547] dark:text-cyan-400">
              <dt>Final Grand Total</dt>
              <dd className="font-mono tabular-nums">{formatInr(cartTotalInr)}</dd>
            </div>
          </dl>

          {user && !user.emailVerified && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2"
            >
              <div>
                Please verify your email address ({user.email}) via the link in your inbox before submitting your order.
              </div>
              <button
                type="button"
                disabled={checkingVerification}
                onClick={handleRefreshVerificationStatus}
                className="inline-flex items-center gap-1 font-semibold underline cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3 h-3 ${checkingVerification ? 'animate-spin' : ''}`} />
                {checkingVerification ? 'Checking status...' : 'I Have Verified — Check Again'}
              </button>
            </div>
          )}

          {isOrderNowBlockedByQr && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200"
            >
              Order Now is unavailable for Online Payment because the payment QR code is currently missing or failed to load. Select Cash on Delivery / Quote Request or contact the shop.
            </div>
          )}

          {!user ? (
            <button
              type="button"
              onClick={() => setShowAuthPromptModal(true)}
              className="w-full py-3 px-5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl transition-colors cursor-pointer"
            >
              Order Now ({formatInr(cartTotalInr)})
            </button>
          ) : (
            <button
              type="submit"
              disabled={submitting || isOrderNowBlockedByQr}
              onClick={(e) => {
                if (!user.emailVerified) {
                  e.preventDefault();
                  showToast(
                    'Please verify your email address first (check your inbox, then click "I Have Verified").',
                    'error'
                  );
                }
              }}
              className="w-full py-3 px-5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              {submitting
                ? 'Submitting Order...'
                : `Order Now (${formatInr(cartTotalInr)})`}
            </button>
          )}
        </aside>
      </form>

      {/* ================= SIGN IN / CREATE ACCOUNT POPUP MODAL ================= */}
      {showAuthPromptModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-auth-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/80 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 sm:p-7 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-800 flex items-center justify-center text-[#0891B2] dark:text-cyan-400 shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h2
                    id="checkout-auth-modal-title"
                    className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100"
                  >
                    Account Required
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Your cart &amp; delivery details are saved
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAuthPromptModal(false)}
                aria-label="Close"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              Please sign in or create an account to place your order.
            </p>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => handleGoToAuth('login')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Sign In
              </button>
              <button
                type="button"
                onClick={() => handleGoToAuth('register')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold border border-[#0F2547] dark:border-cyan-500 text-[#0F2547] dark:text-cyan-300 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                Create Account
              </button>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
              <button
                type="button"
                onClick={() => setShowAuthPromptModal(false)}
                className="font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAuthPromptModal(false);
                  navigate('catalog');
                }}
                className="font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline cursor-pointer"
              >
                Continue Shopping
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
