import { ArrowLeft, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useStore } from '../context/StoreContext';
import {
  auth,
  formatFirebaseAuthError,
  googleProvider,
  isClientFirebaseConfigured,
  signInWithPopup,
} from '../lib/firebase';

export function AdminLoginPage() {
  const { adminAuth, setAdminSession, refreshAdminAuth, navigate, showToast, settings, websiteContent } = useStore();

  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [forgotMode, setForgotMode] = useState(false);
  const [resetNewEmail, setResetNewEmail] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({ identifier: email.trim(), password }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        email?: string;
        username?: string;
        sessionToken?: string;
        error?: string;
      };
      if (!res.ok || !data.sessionToken || !data.email) {
        throw new Error(data.error || 'Authentication failed.');
      }
      setPassword('');
      setAdminSession(data.sessionToken, data.email, data.username);
      await refreshAdminAuth();
      showToast('Signed in to Tharun Scientifics Admin Portal.', 'success');
      navigate('admin');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid credentials.');
    } finally {
      setBusy(false);
    }
  };

  const handleFirstRunSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (password.length < 8) {
      setErrorMsg('Administrator password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/admin/auth/setup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({
          username: username.trim() || undefined,
          email: email.trim(),
          password,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        email?: string;
        username?: string;
        sessionToken?: string;
        error?: string;
      };
      if (!res.ok || !data.sessionToken || !data.email) {
        throw new Error(data.error || 'Setup failed.');
      }
      setAdminSession(data.sessionToken, data.email, data.username);
      showToast('Administrator account created and signed in.', 'success');
      navigate('admin');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete admin setup.');
    } finally {
      setBusy(false);
    }
  };

  const handleOwnerGoogleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (resetNewPassword.length < 8) {
      setErrorMsg('New password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      if (!isClientFirebaseConfigured || !auth) {
        throw new Error('Firebase Web Auth is not configured yet (set VITE_FIREBASE_API_KEY).');
      }
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/admin/auth/reset-with-owner', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({
          firebaseIdToken: idToken,
          newEmail: resetNewEmail.trim() || cred.user.email || undefined,
          newPassword: resetNewPassword,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; email?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Owner verification failed.');
      }
      await refreshAdminAuth();
      setEmail(data.email || '');
      setPassword('');
      setForgotMode(false);
      showToast('Admin password reset. Please sign in with your new credentials.', 'success');
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err, 'Password reset failed.'));
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    'w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-[#0891B2] dark:focus:border-cyan-400';

  if (adminAuth.loading) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center text-sm text-slate-500 dark:text-slate-400">
        Checking administrator session...
      </div>
    );
  }

  if (adminAuth.authenticated) {
    return (
      <div className="max-w-md mx-auto px-4 sm:px-6 py-14">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-bold text-[#0F2547] dark:text-slate-100">
            Administrator Session Active
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Signed in as{' '}
            <span className="font-semibold text-[#0F2547] dark:text-slate-100">
              {adminAuth.adminUsername ? `${adminAuth.adminUsername} (${adminAuth.adminEmail})` : adminAuth.adminEmail}
            </span>.
          </p>
          <div className="pt-2 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => navigate('admin')}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl cursor-pointer"
            >
              Open Admin Portal
            </button>
            <button
              type="button"
              onClick={() => navigate('home')}
              className="w-full py-2 px-4 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#0F2547] dark:hover:text-slate-200 cursor-pointer"
            >
              Return to Storefront
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 sm:px-6 py-12">
      <button
        type="button"
        onClick={() => navigate('home')}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#0F2547] dark:hover:text-cyan-400 mb-5 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to {settings.businessName}
      </button>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-7 sm:p-8 space-y-6 shadow-sm">
        <div className="flex items-start gap-3">
          {websiteContent.logoUrl ? (
            <img
              src={websiteContent.logoUrl}
              alt={settings.businessName}
              referrerPolicy="no-referrer"
              className="h-11 w-auto max-w-[140px] object-contain rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1 shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-[#0F2547] dark:bg-slate-800 text-cyan-400 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
          )}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0891B2] dark:text-cyan-400">
              Restricted Store Management
            </div>
            <h1 className="font-display text-2xl font-bold text-[#0F2547] dark:text-slate-100 mt-0.5">
              {adminAuth.mode === 'unclaimed'
                ? 'Initialize Admin Account'
                : forgotMode
                ? 'Reset Admin Password'
                : 'Admin Portal Sign In'}
            </h1>
          </div>
        </div>

        {adminAuth.error && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-950 dark:text-amber-200 font-medium"
          >
            {adminAuth.error}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-900 dark:text-rose-200 font-medium"
          >
            {errorMsg}
          </div>
        )}

        {adminAuth.mode === 'unclaimed' ? (
          <form onSubmit={handleFirstRunSetup} className="space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-cyan-50/70 dark:bg-cyan-950/40 border border-cyan-200 dark:border-cyan-800/70 rounded-xl p-3.5">
              No administrator account has been claimed yet. Create an admin username, email, and strong password (minimum 8 characters) to lock this portal.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Administrator Username
              </label>
              <input
                required
                minLength={3}
                type="text"
                placeholder="admin"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Administrator Email
              </label>
              <input
                required
                type="email"
                placeholder="tharunscientifics.kdp@gmail.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Create Password (min 8 characters)
              </label>
              <input
                required
                minLength={8}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirm Password
              </label>
              <input
                required
                minLength={8}
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={inputCls}
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl disabled:bg-slate-300 dark:disabled:bg-slate-800 cursor-pointer"
            >
              {busy ? 'Creating Admin Account...' : 'Claim & Open Admin Portal'}
            </button>
          </form>
        ) : forgotMode ? (
          adminAuth.mode === 'env' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-950 dark:text-amber-200 leading-relaxed space-y-2">
                <p className="font-semibold">Passcode Managed via Environment Secrets</p>
                <p>
                  This portal is currently configured via server environment variables (<span className="font-mono">ADMIN_EMAIL</span> and <span className="font-mono">ADMIN_PASSCODE</span>).
                </p>
                <p>
                  To change or reset the passcode, update <span className="font-mono">ADMIN_PASSCODE</span> in AI Studio Settings &rarr; Secrets and restart the server.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setForgotMode(false);
                  setErrorMsg('');
                }}
                className="w-full py-2.5 px-4 text-sm font-semibold border border-slate-300 dark:border-slate-700 text-[#0F2547] dark:text-slate-200 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Back to Sign In
              </button>
            </div>
          ) : (
            <form onSubmit={handleOwnerGoogleReset} className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5">
                To reset the claimed administrator password, enter your new password below and verify store ownership by signing in with the authorized owner Google account.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Admin Email (Optional — leave blank to keep owner email)
                </label>
                <input
                  type="email"
                  value={resetNewEmail}
                  onChange={(e) => setResetNewEmail(e.target.value)}
                  placeholder="Admin email"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  New Password (min 8 characters)
                </label>
                <input
                  required
                  minLength={8}
                  type="password"
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  className={inputCls}
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl disabled:bg-slate-300 dark:disabled:bg-slate-800 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                {busy ? 'Verifying Owner...' : 'Verify with Google & Reset Password'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setForgotMode(false);
                  setErrorMsg('');
                }}
                className="w-full py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#0F2547] dark:hover:text-slate-200 cursor-pointer"
              >
                Back to Sign In
              </button>
            </form>
          )
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Authorized personnel only. Customer accounts cannot access store management routes.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Administrator Username or Email
              </label>
              <input
                required
                type="text"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="username or tharunscientifics.kdp@gmail.com"
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Password
              </label>
              <input
                required
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputCls}
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-[#0F2547] hover:bg-[#163361] dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-xl disabled:bg-slate-300 dark:disabled:bg-slate-800 cursor-pointer"
            >
              {busy ? 'Signing In...' : 'Sign In to Admin Portal'}
            </button>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setForgotMode(true);
                  setErrorMsg('');
                }}
                className="text-[#0891B2] dark:text-cyan-400 font-medium hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
              <span className="text-slate-400 dark:text-slate-500">Protected Session</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
