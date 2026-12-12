import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  signOut,
  testFirestoreConnection,
  isClientFirebaseConfigured,
  formatFirebaseAuthError,
} from '../lib/firebase';
import {
  clearUserCart,
  ensureUserProfile,
  fetchUserAddresses,
  fetchUserCart,
  setUserCartItem,
} from '../lib/firestoreService';
import {
  INITIAL_BANNERS,
  INITIAL_CATEGORIES,
  INITIAL_STORE_SETTINGS,
} from '../data/storeDefaults';
import type {
  AppRoute,
  Banner,
  CartItem,
  Category,
  Order,
  OrderGstBreakdownItem,
  Product,
  Review,
  SavedAddress,
  StoreSettings,
  UserProfile,
  WebsiteContent,
} from '../types/store';
import {
  calculateOrderPricing,
  type CalculatedOrderLine,
} from '../utils/pricing';

const GUEST_CART_KEY = 'tharun_scientific_guest_cart_v1';

function readGuestCart(): CartItem[] {
  try {
    const raw = localStorage.getItem(GUEST_CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeGuestCart(items: CartItem[]): void {
  try {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export interface RouteState {
  route: AppRoute;
  param?: string;
  search?: string;
  category?: string;
  mode?: string;
  redirect?: AppRoute;
}

function parseCurrentRoute(): RouteState {
  const pathname = window.location.pathname.toLowerCase();
  const hashRaw = window.location.hash.replace(/^#/, '');

  if (!hashRaw && (pathname === '/admin/login' || pathname === '/admin/login/')) {
    return { route: 'admin-login' };
  }
  if (!hashRaw && (pathname === '/admin' || pathname === '/admin/')) {
    return { route: 'admin' };
  }

  const raw = hashRaw || '/home';
  const [pathPart, queryPart] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const params = new URLSearchParams(queryPart || '');
  const head = (segments[0] || 'home').toLowerCase();
  const second = (segments[1] || '').toLowerCase();

  if (head === 'admin' && second === 'login') {
    return { route: 'admin-login' };
  }

  const validRoutes: AppRoute[] = [
    'home',
    'catalog',
    'product',
    'cart',
    'checkout',
    'account',
    'admin',
    'admin-login',
    'about',
    'contact',
    'faqs',
    'shipping',
    'returns',
    'privacy',
    'terms',
  ];

  const route = validRoutes.includes(head as AppRoute) ? (head as AppRoute) : 'home';
  const rawRedirect = (params.get('redirect') || '').toLowerCase() as AppRoute;
  const redirect = validRoutes.includes(rawRedirect) ? rawRedirect : undefined;
  return {
    route,
    param: segments[1],
    search: params.get('q') || undefined,
    category: params.get('cat') || undefined,
    mode: params.get('mode') || undefined,
    redirect,
  };
}

const DEFAULT_WEBSITE_CONTENT: WebsiteContent = {
  logoUrl: '',
  defaultTheme: 'system',
  aboutHeading: 'About Tharun Scientific',
  aboutStory:
    'Tharun Scientific is a dedicated scientific and laboratory supplies store based in Kadapa, Andhra Pradesh, India.',
  aboutHighlights:
    'Serving academic institutions, diagnostic centers, and industrial quality-control labs.',
  faqs: [],
  shippingPolicy: '',
  returnsPolicy: '',
  privacyPolicy: '',
  termsPolicy: '',
  updatedAt: '',
};

interface AdminAuthState {
  mode: 'env' | 'claimed' | 'unclaimed';
  authenticated: boolean;
  adminEmail?: string;
  adminUsername?: string;
  loading: boolean;
  error?: string;
}

interface StoreContextValue {
  routeState: RouteState;
  navigate: (
    route: AppRoute,
    opts?: { param?: string; search?: string; category?: string; mode?: string; redirect?: AppRoute }
  ) => void;
  products: Product[];
  categories: Category[];
  banners: Banner[];
  reviews: Review[];
  settings: StoreSettings;
  websiteContent: WebsiteContent;
  aiEnabled: boolean;
  loadingCatalogue: boolean;
  catalogueError: string | null;
  refreshCatalogue: () => Promise<void>;

  user: User | null;
  authReady: boolean;
  profile: UserProfile | null;
  addresses: SavedAddress[];
  orders: Order[];
  refreshAccountData: (options?: { forceTokenRefresh?: boolean }) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;

  adminAuth: AdminAuthState;
  setAdminSession: (token: string, email: string, username?: string) => void;
  refreshAdminAuth: () => Promise<void>;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  adminUploadFormData: <T = unknown>(
    url: string,
    formData: FormData,
    onProgress?: (percent: number) => void
  ) => Promise<{ ok: boolean; status: number; data: T }>;
  adminLogout: () => Promise<void>;

  cart: CartItem[];
  cartCount: number;
  cartSubtotalInr: number;
  cartGstInr: number;
  cartGstBreakdown: OrderGstBreakdownItem[];
  cartLinePricing: Record<string, CalculatedOrderLine>;
  cartDeliveryInr: number;
  cartIsFreeDelivery: boolean;
  cartRoundOffInr: number;
  cartTotalInr: number;
  hasRestrictedInCart: boolean;
  hasHazardousInCart: boolean;
  addToCart: (productId: string, quantity?: number) => Promise<void>;
  updateCartQuantity: (productId: string, quantity: number) => Promise<void>;
  removeFromCart: (productId: string) => Promise<void>;
  clearCart: () => Promise<void>;

  toast: { message: string; type: 'info' | 'success' | 'error' } | null;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [routeState, setRouteState] = useState<RouteState>(() => parseCurrentRoute());
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>(INITIAL_CATEGORIES);
  const [banners, setBanners] = useState<Banner[]>(INITIAL_BANNERS);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [settings, setSettings] = useState<StoreSettings>(INITIAL_STORE_SETTINGS);
  const [websiteContent, setWebsiteContent] = useState<WebsiteContent>(DEFAULT_WEBSITE_CONTENT);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [loadingCatalogue, setLoadingCatalogue] = useState(true);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [, setAuthRevision] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);

  // In-memory Admin session token (never stored in localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const adminTokenRef = useRef<string | null>(null);
  const [adminAuth, setAdminAuth] = useState<AdminAuthState>({
    mode: 'claimed',
    authenticated: false,
    loading: true,
  });

  const [cart, setCart] = useState<CartItem[]>(() => readGuestCart());
  const [toast, setToast] = useState<{ message: string; type: 'info' | 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const catalogueReqIdRef = useRef(0);
  const hasLoadedCatalogueRef = useRef(false);
  const adminAuthReqIdRef = useRef(0);

  const showToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ message, type });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  const navigate = useCallback(
    (
      route: AppRoute,
      opts?: { param?: string; search?: string; category?: string; mode?: string; redirect?: AppRoute }
    ) => {
      if (route === 'admin-login') {
        window.history.pushState(null, '', '/admin/login');
        window.location.hash = '#/admin/login';
      } else {
        if (window.location.pathname !== '/') {
          window.history.pushState(null, '', '/');
        }
        let hash = `#/${route}`;
        if (opts?.param) hash += `/${encodeURIComponent(opts.param)}`;
        const q = new URLSearchParams();
        if (opts?.search) q.set('q', opts.search);
        if (opts?.category) q.set('cat', opts.category);
        if (opts?.mode) q.set('mode', opts.mode);
        if (opts?.redirect) q.set('redirect', opts.redirect);
        const qStr = q.toString();
        if (qStr) hash += `?${qStr}`;
        window.location.hash = hash;
      }
      setRouteState(parseCurrentRoute());
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  useEffect(() => {
    const onRouteChange = () => setRouteState(parseCurrentRoute());
    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('popstate', onRouteChange);
    return () => {
      window.removeEventListener('hashchange', onRouteChange);
      window.removeEventListener('popstate', onRouteChange);
    };
  }, []);

  const adminFetch = useCallback((url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers || {});
    headers.set('X-Requested-With', 'XMLHttpRequest');
    const activeToken = adminTokenRef.current;
    if (activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    }
    return fetch(url, {
      ...init,
      headers,
      credentials: 'include',
    });
  }, []);

  const adminUploadFormData = useCallback(
    <T = unknown>(
      url: string,
      formData: FormData,
      onProgress?: (percent: number) => void
    ): Promise<{ ok: boolean; status: number; data: T }> => {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        xhr.withCredentials = true;
        xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
        const activeToken = adminTokenRef.current;
        if (activeToken) {
          xhr.setRequestHeader('Authorization', `Bearer ${activeToken}`);
        }
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && onProgress) {
            onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onload = () => {
          let parsed: unknown = {};
          try {
            parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
          } catch {
            parsed = { error: xhr.responseText || `HTTP ${xhr.status}` };
          }
          resolve({
            ok: xhr.status >= 200 && xhr.status < 300,
            status: xhr.status,
            data: parsed as T,
          });
        };
        xhr.onerror = () => reject(new Error('Network error during file upload.'));
        xhr.send(formData);
      });
    },
    []
  );

  const refreshAdminAuth = useCallback(async () => {
    const reqId = ++adminAuthReqIdRef.current;
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      const activeToken = adminTokenRef.current;
      if (activeToken) headers.Authorization = `Bearer ${activeToken}`;
      const res = await fetch('/api/admin/auth/status', {
        headers,
        credentials: 'include',
        cache: 'no-store',
      });
      if (reqId !== adminAuthReqIdRef.current) return;
      if (res.ok) {
        const data = (await res.json()) as {
          mode: 'env' | 'claimed' | 'unclaimed';
          authenticated: boolean;
          adminEmail?: string;
          adminUsername?: string;
        };
        if (reqId !== adminAuthReqIdRef.current) return;
        setAdminAuth({
          mode: data.mode,
          authenticated: Boolean(data.authenticated),
          adminEmail: data.adminEmail,
          adminUsername: data.adminUsername,
          loading: false,
          error: undefined,
        });
      } else {
        let errorMsg = `Unable to check administrator status (HTTP ${res.status}).`;
        try {
          const errData = (await res.json()) as { error?: string };
          if (errData?.error) errorMsg = errData.error;
        } catch {
          // ignore non-JSON error body
        }
        if (reqId !== adminAuthReqIdRef.current) return;
        setAdminAuth((prev) => ({ ...prev, loading: false, error: errorMsg }));
      }
    } catch {
      if (reqId !== adminAuthReqIdRef.current) return;
      setAdminAuth((prev) => ({
        ...prev,
        loading: false,
        error: 'Unable to reach backend server to check administrator status.',
      }));
    }
  }, []);

  const setAdminSession = useCallback((token: string, email: string, username?: string) => {
    adminTokenRef.current = token;
    setAdminToken(token);
    setAdminAuth((prev) => ({
      ...prev,
      mode: prev.mode === 'unclaimed' ? 'claimed' : prev.mode,
      authenticated: true,
      adminEmail: email,
      adminUsername: username !== undefined ? username : prev.adminUsername,
      loading: false,
      error: undefined,
    }));
  }, []);

  const adminLogout = useCallback(async () => {
    try {
      await adminFetch('/api/admin/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with local session clearance even if network request fails
    }
    adminTokenRef.current = null;
    setAdminToken(null);
    setAdminAuth((prev) => ({
      ...prev,
      authenticated: false,
      adminEmail: undefined,
      adminUsername: undefined,
    }));
    await refreshAdminAuth();
    showToast('Signed out of Admin Portal.', 'info');
    navigate('admin-login');
  }, [adminFetch, navigate, refreshAdminAuth, showToast]);

  const refreshCatalogue = useCallback(async () => {
    const reqId = ++catalogueReqIdRef.current;
    if (!hasLoadedCatalogueRef.current) {
      setLoadingCatalogue(true);
    }
    try {
      const res = await fetch('/api/store/bootstrap', { cache: 'no-store' });
      if (reqId !== catalogueReqIdRef.current) return;
      if (res.ok) {
        const data = (await res.json()) as {
          products: Product[];
          categories: Category[];
          banners: Banner[];
          reviews: Review[];
          settings: StoreSettings;
          websiteContent: WebsiteContent;
          aiEnabled: boolean;
        };
        if (reqId !== catalogueReqIdRef.current) return;
        hasLoadedCatalogueRef.current = true;
        setProducts(Array.isArray(data.products) ? data.products : []);
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        setBanners(Array.isArray(data.banners) ? data.banners : []);
        setReviews(Array.isArray(data.reviews) ? data.reviews : []);
        setSettings(data.settings);
        setWebsiteContent(data.websiteContent);
        setAiEnabled(Boolean(data.aiEnabled));
        setCatalogueError(null);
      } else {
        setCatalogueError(`Unable to load live catalogue (HTTP ${res.status}).`);
      }
    } catch (err) {
      if (reqId !== catalogueReqIdRef.current) return;
      console.error('Catalogue bootstrap error:', err);
      setCatalogueError('Network error while fetching live catalogue.');
    } finally {
      if (reqId === catalogueReqIdRef.current) {
        setLoadingCatalogue(false);
      }
    }
  }, []);

  useEffect(() => {
    const iconHref = websiteContent.logoUrl?.trim() || '/favicon-32x32.png';
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/png"]') ||
      document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = iconHref;
  }, [websiteContent.logoUrl]);

  useEffect(() => {
    testFirestoreConnection();
    refreshCatalogue();
    refreshAdminAuth();
  }, [refreshCatalogue, refreshAdminAuth]);

  const refreshAccountData = useCallback(async (options?: { forceTokenRefresh?: boolean }) => {
    if (!isClientFirebaseConfigured || !auth?.currentUser) return;
    const current = auth.currentUser;
    if (options?.forceTokenRefresh) {
      setAuthRevision((v) => v + 1);
    }
    try {
      const idToken = await current.getIdToken(Boolean(options?.forceTokenRefresh));

      if (current.email) {
        try {
          const syncedProfile = await ensureUserProfile(
            current.uid,
            current.displayName || current.email.split('@')[0] || 'Customer',
            current.email
          );
          setProfile(syncedProfile);
        } catch (profErr) {
          console.warn('Customer profile sync deferred:', profErr);
        }
      }

      if (current.emailVerified) {
        const [addrsResult, ordResResult] = await Promise.allSettled([
          fetchUserAddresses(current.uid),
          fetch('/api/orders/mine', {
            headers: { Authorization: `Bearer ${idToken}` },
          }),
        ]);
        if (addrsResult.status === 'fulfilled') {
          setAddresses(addrsResult.value);
        }
        if (ordResResult.status === 'fulfilled' && ordResResult.value.ok) {
          const ordData = (await ordResResult.value.json()) as { orders: Order[] };
          setOrders(ordData.orders || []);
        }
      }

      try {
        const cloudCart = await fetchUserCart(current.uid);
        const guestCart = readGuestCart();
        if (guestCart.length > 0) {
          const merged = new Map<string, CartItem>();
          cloudCart.forEach((item) => merged.set(item.productId, item));
          for (const g of guestCart) {
            const existing = merged.get(g.productId);
            const nextQty = Math.min(99, (existing?.quantity || 0) + g.quantity);
            merged.set(g.productId, {
              productId: g.productId,
              quantity: nextQty,
              updatedAt: new Date().toISOString(),
            });
            await setUserCartItem(current.uid, g.productId, nextQty);
          }
          writeGuestCart([]);
          setCart(Array.from(merged.values()));
        } else {
          setCart(cloudCart);
        }
      } catch (cartErr) {
        console.warn('Failed to sync cloud cart:', cartErr);
      }
    } catch (err) {
      console.error('Failed to sync account data:', err);
    }
  }, []);

  useEffect(() => {
    if (!isClientFirebaseConfigured || !auth) {
      setProfile(null);
      setAddresses([]);
      setOrders([]);
      setCart(readGuestCart());
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await refreshAccountData();
      } else {
        setProfile(null);
        setAddresses([]);
        setOrders([]);
        setCart(readGuestCart());
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [refreshAccountData]);

  const loginWithGoogle = useCallback(async () => {
    if (!isClientFirebaseConfigured || !auth) {
      throw new Error('Firebase Authentication is not configured in this build yet.');
    }
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Signed in successfully.', 'success');
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err, 'Google sign-in failed.'));
    }
  }, [showToast]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      if (!isClientFirebaseConfigured || !auth) {
        throw new Error('Firebase Authentication is not configured in this build yet.');
      }
      try {
        await signInWithEmailAndPassword(auth, email, password);
        showToast('Signed in successfully.', 'success');
      } catch (err) {
        throw new Error(formatFirebaseAuthError(err, 'Sign-in failed.'));
      }
    },
    [showToast]
  );

  const registerWithEmail = useCallback(
    async (name: string, email: string, password: string) => {
      if (!isClientFirebaseConfigured || !auth) {
        throw new Error('Firebase Authentication is not configured in this build yet.');
      }
      try {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim() });
        }
        await sendEmailVerification(cred.user);
        await refreshAccountData({ forceTokenRefresh: true });
        showToast(
          'Account created. Please check your inbox to verify your email before placing orders.',
          'info'
        );
      } catch (err) {
        throw new Error(formatFirebaseAuthError(err, 'Registration failed.'));
      }
    },
    [refreshAccountData, showToast]
  );

  const resetPassword = useCallback(
    async (email: string) => {
      if (!isClientFirebaseConfigured || !auth) {
        throw new Error('Firebase Authentication is not configured in this build yet.');
      }
      try {
        await sendPasswordResetEmail(auth, email);
        showToast('Password reset link sent to your email.', 'success');
      } catch (err) {
        throw new Error(formatFirebaseAuthError(err, 'Unable to send password reset email.'));
      }
    },
    [showToast]
  );

  const logout = useCallback(async () => {
    if (!isClientFirebaseConfigured || !auth) return;
    await signOut(auth);
    showToast('Signed out.', 'info');
  }, [showToast]);

  const addToCart = useCallback(
    async (productId: string, quantity = 1) => {
      const prod = products.find((p) => p.id === productId);
      if (!prod) return;
      if (prod.availability === 'unconfirmed') {
        showToast('Stock quantity is unconfirmed for this item. Please request a quote or contact our Kadapa store.', 'info');
        return;
      }
      if (prod.availability === 'out_of_stock' || prod.stockQuantity <= 0) {
        showToast('This item is currently out of stock.', 'error');
        return;
      }

      const currentQty = cart.find((c) => c.productId === productId)?.quantity || 0;
      const nextQty = Math.min(prod.stockQuantity, currentQty + Math.max(1, quantity));

      const nextCart = [
        ...cart.filter((c) => c.productId !== productId),
        { productId, quantity: nextQty, updatedAt: new Date().toISOString() },
      ];
      setCart(nextCart);
      if (user) {
        await setUserCartItem(user.uid, productId, nextQty);
      } else {
        writeGuestCart(nextCart);
      }
      showToast(`Added ${prod.name} to cart.`, 'success');
    },
    [cart, products, showToast, user]
  );

  const updateCartQuantity = useCallback(
    async (productId: string, quantity: number) => {
      const prod = products.find((p) => p.id === productId);
      const maxStock = prod ? Math.max(1, prod.stockQuantity) : 99;
      const cleanQty = Math.min(maxStock, Math.floor(quantity));

      if (cleanQty <= 0) {
        const nextCart = cart.filter((c) => c.productId !== productId);
        setCart(nextCart);
        if (user) await setUserCartItem(user.uid, productId, 0);
        else writeGuestCart(nextCart);
        return;
      }

      const nextCart = cart.map((c) =>
        c.productId === productId
          ? { ...c, quantity: cleanQty, updatedAt: new Date().toISOString() }
          : c
      );
      setCart(nextCart);
      if (user) await setUserCartItem(user.uid, productId, cleanQty);
      else writeGuestCart(nextCart);
    },
    [cart, products, user]
  );

  const removeFromCart = useCallback(
    async (productId: string) => {
      const nextCart = cart.filter((c) => c.productId !== productId);
      setCart(nextCart);
      if (user) await setUserCartItem(user.uid, productId, 0);
      else writeGuestCart(nextCart);
      showToast('Item removed from cart.', 'info');
    },
    [cart, showToast, user]
  );

  const clearCart = useCallback(async () => {
    setCart([]);
    if (user) await clearUserCart(user.uid);
    else writeGuestCart([]);
  }, [user]);

  const cartSummary = useMemo(() => {
    const pricedEntries: Array<{ product: Product; quantity: number }> = [];
    let count = 0;
    let restricted = false;
    let hazardous = false;

    for (const item of cart) {
      const prod = products.find((p) => p.id === item.productId);
      if (!prod) continue;
      const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
      pricedEntries.push({ product: prod, quantity: qty });
      count += qty;
      if (prod.safetyClass === 'restricted') restricted = true;
      if (prod.safetyClass === 'hazardous') hazardous = true;
    }

    const pricing = calculateOrderPricing(pricedEntries);
    const lineMap: Record<string, CalculatedOrderLine> = {};
    for (const line of pricing.lines) {
      lineMap[line.productId] = line;
    }

    return {
      cartCount: count,
      cartSubtotalInr: pricing.subtotalInr,
      cartGstInr: pricing.gstInr,
      cartGstBreakdown: pricing.gstBreakdown,
      cartLinePricing: lineMap,
      cartDeliveryInr: pricing.deliveryChargeInr,
      cartIsFreeDelivery: pricing.isFreeDelivery,
      cartRoundOffInr: pricing.roundOffInr,
      cartTotalInr: pricing.totalInr,
      hasRestrictedInCart: restricted,
      hasHazardousInCart: hazardous,
    };
  }, [cart, products]);

  const value: StoreContextValue = {
    routeState,
    navigate,
    products,
    categories,
    banners,
    reviews,
    settings,
    websiteContent,
    aiEnabled,
    loadingCatalogue,
    catalogueError,
    refreshCatalogue,
    user,
    authReady,
    profile,
    addresses,
    orders,
    refreshAccountData,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    resetPassword,
    logout,
    adminAuth,
    setAdminSession,
    refreshAdminAuth,
    adminFetch,
    adminUploadFormData,
    adminLogout,
    cart,
    ...cartSummary,
    addToCart,
    updateCartQuantity,
    removeFromCart,
    clearCart,
    toast,
    showToast,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
