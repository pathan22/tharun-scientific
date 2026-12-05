import {
  CheckCircle2,
  Eye,
  LogOut,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Plus,
  Star,
  Trash2,
  Truck,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatInr } from '../components/ProductCard';
import { useStore } from '../context/StoreContext';
import { auth, sendEmailVerification } from '../lib/firebase';
import {
  deleteUserAddress,
  saveUserAddress,
  updateUserProfile,
} from '../lib/firestoreService';
import type { OrderStatus } from '../types/store';
import { formatPaymentMethodLabel, formatPaymentStatusLabel } from '../utils/payments';

type AuthMode = 'login' | 'register' | 'reset';
type AccountTab = 'orders' | 'profile' | 'addresses' | 'review';

const TRACKING_STEPS: OrderStatus[] = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered'];

function normalizeIndianWhatsAppNumber(rawPhone?: string): string {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return '917989114508';
}

export function AccountPage() {
  const {
    user,
    authReady,
    profile,
    addresses,
    orders,
    settings,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    resetPassword,
    logout,
    refreshAccountData,
    refreshCatalogue,
    navigate,
    showToast,
  } = useStore();

  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<AccountTab>('orders');

  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [institutionName, setInstitutionName] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [addrLabel, setAddrLabel] = useState('Laboratory');
  const [addrRecipient, setAddrRecipient] = useState('');
  const [addrPhone, setAddrPhone] = useState('');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrCity, setAddrCity] = useState('Kadapa');
  const [addrState, setAddrState] = useState('Andhra Pradesh');
  const [addrPin, setAddrPin] = useState('516001');

  const [revOrg, setRevOrg] = useState('');
  const [revRating, setRevRating] = useState(5);
  const [revComment, setRevComment] = useState('');

  const [proofUrlsMap, setProofUrlsMap] = useState<Record<string, string>>({});
  const [loadingProofId, setLoadingProofId] = useState<string | null>(null);
  const [uploadingProofOrderId, setUploadingProofOrderId] = useState<string | null>(null);
  const [utrDraftMap, setUtrDraftMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName || '');
      setPhone(profile.phone || '');
      setInstitutionName(profile.institutionName || '');
      setGstNumber(profile.gstNumber || '');
    }
  }, [profile]);

  useEffect(() => {
    return () => {
      Object.values(proofUrlsMap).forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      });
    };
  }, [proofUrlsMap]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    try {
      if (authMode === 'login') {
        await loginWithEmail(authEmail.trim(), authPassword);
      } else if (authMode === 'register') {
        await registerWithEmail(authName.trim(), authEmail.trim(), authPassword);
      } else {
        await resetPassword(authEmail.trim());
        setAuthMode('login');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Authentication failed.', 'error');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !auth.currentUser) return;
    setSavingProfile(true);
    try {
      await updateUserProfile(user.uid, {
        displayName: displayName.trim(),
        phone: phone.trim(),
        institutionName: institutionName.trim(),
        gstNumber: gstNumber.trim(),
      });
      await refreshAccountData();
      showToast('Profile updated.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!/^[0-9]{6}$/.test(addrPin.trim())) {
      showToast('PIN Code must be 6 digits.', 'error');
      return;
    }
    try {
      await saveUserAddress(user.uid, {
        id: `addr-${Date.now()}`,
        userId: user.uid,
        label: addrLabel.trim(),
        recipientName: addrRecipient.trim(),
        phone: addrPhone.trim(),
        line1: addrLine1.trim(),
        city: addrCity.trim(),
        state: addrState.trim(),
        pinCode: addrPin.trim(),
        isDefault: addresses.length === 0,
        createdAt: new Date().toISOString(),
      });
      setAddrRecipient('');
      setAddrPhone('');
      setAddrLine1('');
      await refreshAccountData();
      showToast('Address saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save address.', 'error');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !user?.emailVerified) return;
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          authorName: profile?.displayName || user.displayName || 'Customer',
          organization: revOrg.trim() || profile?.institutionName || '',
          rating: revRating,
          comment: revComment.trim(),
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || 'Unable to post review.');
      }
      setRevComment('');
      await refreshCatalogue();
      showToast('Thank you! Your review has been published.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to post review.', 'error');
    }
  };

  const handleCancelOrder = async (orderId: string, orderNumber: string) => {
    if (!auth.currentUser) return;
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || 'Could not cancel order.');
      }
      await refreshAccountData();
      showToast(`Order #${orderNumber} cancelled.`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cancellation failed.', 'error');
    }
  };

  const handleViewPaymentProof = async (orderId: string) => {
    if (proofUrlsMap[orderId]) {
      URL.revokeObjectURL(proofUrlsMap[orderId]);
      setProofUrlsMap((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      return;
    }
    if (!auth.currentUser) return;
    setLoadingProofId(orderId);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/payment-proof`, {
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (!res.ok) {
        throw new Error(`Could not load payment screenshot (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      setProofUrlsMap((prev) => ({ ...prev, [orderId]: objectUrl }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load payment screenshot.', 'error');
    } finally {
      setLoadingProofId(null);
    }
  };

  const handleUploadOrderPaymentProof = async (
    orderId: string,
    file: File | undefined,
    referenceId?: string
  ) => {
    if (!file || !auth.currentUser) return;
    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      showToast('Payment screenshot must be under 10 MB.', 'error');
      return;
    }
    setUploadingProofOrderId(orderId);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const formData = new FormData();
      formData.append('screenshot', file, file.name);
      if (referenceId?.trim()) {
        formData.append('paymentReferenceId', referenceId.trim());
      }
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/payment-proof`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: formData,
      });
      const out = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(out.error || 'Failed to upload payment proof.');
      }
      if (proofUrlsMap[orderId]) {
        URL.revokeObjectURL(proofUrlsMap[orderId]);
        setProofUrlsMap((prev) => {
          const next = { ...prev };
          delete next[orderId];
          return next;
        });
      }
      await refreshAccountData();
      showToast('Payment screenshot uploaded. Verification pending admin review.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploadingProofOrderId(null);
    }
  };

  const inputCls =
    'w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-[#0891B2] dark:focus:border-cyan-400';

  if (!authReady) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-16 text-center text-sm text-slate-500 dark:text-slate-400">
        Loading account...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 sm:px-6 py-12">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-7 space-y-6">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100">
              {authMode === 'login'
                ? 'Customer Sign In'
                : authMode === 'register'
                ? 'Create Customer Account'
                : 'Reset Password'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Manage saved addresses, view order history, and track deliveries.
            </p>
          </div>

          <button
            type="button"
            onClick={loginWithGoogle}
            className="w-full py-2.5 px-4 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl transition-colors cursor-pointer"
          >
            Continue with Google
          </button>

          <div className="relative text-center text-xs text-slate-400 dark:text-slate-500">
            <span className="bg-white dark:bg-slate-900 px-3 relative z-10">or use email</span>
            <div className="absolute inset-x-0 top-1/2 border-t border-slate-200 dark:border-slate-800" />
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {authMode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name
                </label>
                <input
                  required
                  type="text"
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  className={inputCls}
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Address
              </label>
              <input
                required
                type="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                className={inputCls}
              />
            </div>

            {authMode !== 'reset' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Password
                </label>
                <input
                  required
                  minLength={6}
                  type="password"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  className={inputCls}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-2.5 px-4 text-sm font-semibold border border-[#0F2547] dark:border-slate-700 text-[#0F2547] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              {authBusy
                ? 'Please wait...'
                : authMode === 'login'
                ? 'Sign In with Email'
                : authMode === 'register'
                ? 'Register Account'
                : 'Send Reset Link'}
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            {authMode === 'login' ? (
              <>
                <button
                  type="button"
                  onClick={() => setAuthMode('register')}
                  className="text-[#0891B2] dark:text-cyan-400 font-medium hover:underline cursor-pointer"
                >
                  Create new account
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('reset')}
                  className="hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className="text-[#0891B2] dark:text-cyan-400 font-medium hover:underline cursor-pointer"
              >
                Back to Sign In
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100">
            {profile?.displayName || user.displayName || 'Customer Account'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            {user.email} · {user.emailVerified ? 'Verified Account' : 'Email Verification Pending'}
          </p>
        </div>

        <button
          type="button"
          onClick={logout}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer self-start"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>

      {!user.emailVerified && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-950 dark:text-amber-200">
          <span>
            Please verify your email address to enable profile updates, saved addresses, and order placement.
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={async () => {
                if (auth.currentUser) {
                  await sendEmailVerification(auth.currentUser);
                  showToast('Verification email resent.', 'success');
                }
              }}
              className="px-3 py-1.5 text-xs font-semibold bg-amber-900 dark:bg-amber-600 text-white rounded-lg cursor-pointer"
            >
              Resend Verification
            </button>
            <button
              type="button"
              onClick={async () => {
                await auth.currentUser?.reload();
                await refreshAccountData();
              }}
              className="px-3 py-1.5 text-xs font-semibold border border-amber-400 dark:border-amber-600 rounded-lg cursor-pointer"
            >
              I Have Verified
            </button>
          </div>
        </div>
      )}

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
        {(
          [
            { id: 'orders', label: 'Orders & Tracking', icon: Package },
            { id: 'profile', label: 'Profile', icon: UserIcon },
            { id: 'addresses', label: 'Saved Addresses', icon: MapPin },
            { id: 'review', label: 'Write Review', icon: Star },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-slate-800 text-[#0F2547] dark:text-cyan-300 shadow-sm font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'orders' && (
        <div className="space-y-4">
          {orders.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-400">You have not placed any orders yet.</p>
              <button
                type="button"
                onClick={() => navigate('catalog')}
                className="mt-4 px-4 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer"
              >
                Browse Catalogue
              </button>
            </div>
          ) : (
            orders.map((ord) => {
              const currentStepIdx = TRACKING_STEPS.indexOf(ord.status);
              const waDigits = normalizeIndianWhatsAppNumber(settings.phone);
              const telNumber = (settings.phone || '7989114508').replace(/\s+/g, '');
              const waText = [
                `Hello ${settings.businessName}, I need assistance regarding my order.`,
                `Order ID: ${ord.orderNumber}`,
                `Order Total: ₹${ord.totalInr.toLocaleString('en-IN')}`,
                `Payment Status: ${formatPaymentStatusLabel(ord.paymentStatus)}`,
                ...(ord.paymentReferenceId ? [`UPI Reference ID: ${ord.paymentReferenceId}`] : []),
              ].join('\n');
              const waUrl = `https://wa.me/${waDigits}?text=${encodeURIComponent(waText)}`;
              const canUploadProof =
                ord.paymentMethod === 'upi_qr' &&
                (ord.paymentStatus === 'payment_verification_pending' ||
                  ord.paymentStatus === 'payment_rejected');

              return (
                <div
                  key={ord.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="font-mono font-semibold text-base text-[#0F2547] dark:text-slate-100">
                        Order #{ord.orderNumber}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>Placed {new Date(ord.createdAt).toLocaleString('en-IN')}</span>
                        <span>·</span>
                        <span>{formatPaymentMethodLabel(ord.paymentMethod)}</span>
                        <span>·</span>
                        <span
                          className={`inline-block px-2 py-0.5 rounded font-semibold ${
                            ord.paymentStatus === 'paid_verified'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : ord.paymentStatus === 'payment_rejected'
                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              : ord.paymentStatus === 'payment_verification_pending'
                              ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {formatPaymentStatusLabel(ord.paymentStatus)}
                        </span>
                        {ord.paymentReferenceId ? (
                          <span className="font-mono">· UTR: {ord.paymentReferenceId}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="font-mono tabular-nums font-bold text-base text-[#0F2547] dark:text-cyan-400">
                        {formatInr(ord.totalInr)}
                      </span>
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-md ${
                          ord.status === 'Delivered'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : ord.status === 'Cancelled'
                            ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                            : 'bg-cyan-50 dark:bg-cyan-950/60 text-[#0891B2] dark:text-cyan-300'
                        }`}
                      >
                        Order: {ord.status}
                      </span>
                    </div>
                  </div>

                  {ord.status !== 'Cancelled' && (
                    <div className="grid grid-cols-5 gap-2 py-2">
                      {TRACKING_STEPS.map((step, idx) => {
                        const reached = currentStepIdx >= idx;
                        return (
                          <div key={step} className="text-center">
                            <div
                              className={`h-1.5 rounded-full mb-1.5 ${
                                reached ? 'bg-[#0891B2] dark:bg-cyan-400' : 'bg-slate-200 dark:bg-slate-700'
                              }`}
                            />
                            <span
                              className={`text-[11px] font-medium ${
                                reached ? 'text-[#0F2547] dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {step}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {ord.trackingNumber && (
                    <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2.5 text-xs flex flex-wrap items-center gap-3">
                      <Truck className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
                      <span className="font-semibold text-[#0F2547] dark:text-slate-100">
                        Tracking: <span className="font-mono">{ord.trackingNumber}</span>
                      </span>
                      {ord.carrierName && (
                        <span className="text-slate-600 dark:text-slate-400">Carrier: {ord.carrierName}</span>
                      )}
                    </div>
                  )}

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {ord.items.map((item, i) => (
                      <div key={i} className="py-2 flex justify-between gap-3">
                        <span className="text-slate-800 dark:text-slate-200">
                          {item.name} <span className="font-mono text-xs text-slate-500 dark:text-slate-400">({item.sku})</span> × {item.quantity}
                        </span>
                        <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatInr(item.lineTotalInr)}
                        </span>
                      </div>
                    ))}
                  </div>

                  {(ord.paymentVerificationNote || ord.paymentProofUrl || canUploadProof) && (
                    <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-3.5 text-xs space-y-2.5">
                      {ord.paymentVerificationNote && (
                        <div className="text-slate-700 dark:text-slate-300">
                          <span className="font-semibold text-[#0F2547] dark:text-slate-100">
                            Verification Note:{' '}
                          </span>
                          {ord.paymentVerificationNote}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-3">
                        {ord.paymentProofUrl && (
                          <button
                            type="button"
                            onClick={() => handleViewPaymentProof(ord.id)}
                            disabled={loadingProofId === ord.id}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 text-[#0F2547] dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            {loadingProofId === ord.id
                              ? 'Loading...'
                              : proofUrlsMap[ord.id]
                              ? 'Hide Payment Screenshot'
                              : 'View Payment Screenshot'}
                          </button>
                        )}

                        {canUploadProof && (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              placeholder="UTR / Reference ID"
                              value={utrDraftMap[ord.id] ?? ord.paymentReferenceId ?? ''}
                              onChange={(e) =>
                                setUtrDraftMap((prev) => ({ ...prev, [ord.id]: e.target.value }))
                              }
                              className="px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-slate-100"
                            />
                            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg cursor-pointer hover:bg-[#163361] dark:hover:bg-cyan-500">
                              <Upload className="w-3.5 h-3.5" />
                              {uploadingProofOrderId === ord.id
                                ? 'Uploading...'
                                : ord.paymentProofUrl
                                ? 'Re-upload Screenshot'
                                : 'Upload Payment Screenshot'}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/gif"
                                disabled={uploadingProofOrderId === ord.id}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  handleUploadOrderPaymentProof(
                                    ord.id,
                                    f,
                                    utrDraftMap[ord.id] ?? ord.paymentReferenceId
                                  );
                                }}
                                className="hidden"
                              />
                            </label>
                          </div>
                        )}
                      </div>

                      {proofUrlsMap[ord.id] && (
                        <img
                          src={proofUrlsMap[ord.id]}
                          alt={`Payment screenshot for Order #${ord.orderNumber}`}
                          className="max-h-60 w-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white object-contain"
                        />
                      )}
                    </div>
                  )}

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp Assistance
                      </a>
                      <a
                        href={`tel:${telNumber}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 text-[#0F2547] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        Call {settings.phone || '7989114508'}
                      </a>
                    </div>

                    {ord.status === 'Pending' && (
                      <button
                        type="button"
                        onClick={() => handleCancelOrder(ord.id, ord.orderNumber)}
                        className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        Cancel Pending Order
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {activeTab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-2xl space-y-4"
        >
          <h2 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
            Customer &amp; Institutional Profile
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Name</label>
              <input
                required
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Mobile Number</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Institution / Lab Name
              </label>
              <input
                type="text"
                value={institutionName}
                onChange={(e) => setInstitutionName(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">GSTIN (Optional)</label>
              <input
                type="text"
                value={gstNumber}
                onChange={(e) => setGstNumber(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={savingProfile || !user.emailVerified}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl disabled:bg-slate-300 dark:disabled:bg-slate-800 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {savingProfile ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      )}

      {activeTab === 'addresses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-6 space-y-3">
            <h2 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
              Saved Addresses
            </h2>
            {addresses.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-sm text-slate-500 dark:text-slate-400">
                No saved addresses yet.
              </div>
            ) : (
              addresses.map((a) => (
                <div
                  key={a.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-start justify-between gap-3"
                >
                  <div className="text-sm">
                    <div className="font-semibold text-[#0F2547] dark:text-slate-100">{a.label}</div>
                    <div className="text-slate-700 dark:text-slate-300">{a.recipientName} · {a.phone}</div>
                    <div className="text-slate-600 dark:text-slate-400 text-xs mt-1">
                      {a.line1}, {a.city}, {a.state} - {a.pinCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteUserAddress(user.uid, a.id);
                      await refreshAccountData();
                    }}
                    aria-label="Delete address"
                    className="p-2 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleAddAddress}
            className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3 className="font-display text-base font-semibold text-[#0F2547] dark:text-slate-100">
              Add New Address
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <input
                required
                placeholder="Label (e.g., Lab)"
                value={addrLabel}
                onChange={(e) => setAddrLabel(e.target.value)}
                className={inputCls}
              />
              <input
                required
                placeholder="Recipient Name"
                value={addrRecipient}
                onChange={(e) => setAddrRecipient(e.target.value)}
                className={inputCls}
              />
            </div>
            <input
              required
              placeholder="Phone Number"
              value={addrPhone}
              onChange={(e) => setAddrPhone(e.target.value)}
              className={inputCls}
            />
            <input
              required
              placeholder="Street / Building / Institution"
              value={addrLine1}
              onChange={(e) => setAddrLine1(e.target.value)}
              className={inputCls}
            />
            <div className="grid grid-cols-3 gap-3">
              <input
                required
                placeholder="City"
                value={addrCity}
                onChange={(e) => setAddrCity(e.target.value)}
                className={inputCls}
              />
              <input
                required
                placeholder="State"
                value={addrState}
                onChange={(e) => setAddrState(e.target.value)}
                className={inputCls}
              />
              <input
                required
                maxLength={6}
                placeholder="PIN Code"
                value={addrPin}
                onChange={(e) => setAddrPin(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
            <button
              type="submit"
              disabled={!user.emailVerified}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-800"
            >
              <Plus className="w-4 h-4" />
              Save Address
            </button>
          </form>
        </div>
      )}

      {activeTab === 'review' && (
        <form
          onSubmit={handleSubmitReview}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-xl space-y-4"
        >
          <h2 className="font-display text-lg font-semibold text-[#0F2547] dark:text-slate-100">
            Share Your Experience with Tharun Scientific
          </h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Institution / Organization (Optional)
            </label>
            <input
              type="text"
              value={revOrg}
              onChange={(e) => setRevOrg(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Rating</label>
            <select
              value={revRating}
              onChange={(e) => setRevRating(Number(e.target.value))}
              className="px-3.5 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
            >
              {[5, 4, 3, 2, 1].map((r) => (
                <option key={r} value={r}>
                  {r} Stars
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Review</label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={revComment}
              onChange={(e) => setRevComment(e.target.value)}
              className={inputCls}
            />
          </div>
          <button
            type="submit"
            disabled={!user.emailVerified}
            className="px-5 py-2.5 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-800"
          >
            Publish Review
          </button>
        </form>
      )}
    </div>
  );
}
