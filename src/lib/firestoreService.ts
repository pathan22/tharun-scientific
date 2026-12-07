import { auth, isClientFirebaseConfigured } from './firebase';
import type { CartItem, SavedAddress, UserProfile } from '../types/store';

async function getCustomerIdToken(): Promise<string> {
  if (!isClientFirebaseConfigured || !auth?.currentUser) {
    throw new Error('Customer Firebase sign-in is required.');
  }
  return auth.currentUser.getIdToken();
}

async function customerApiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const idToken = await getCustomerIdToken();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    ...options,
    headers,
    cache: 'no-store',
  });
  let payload: unknown = {};
  try {
    payload = await res.json();
  } catch {
    payload = {};
  }
  if (!res.ok) {
    const errMsg =
      typeof payload === 'object' &&
      payload !== null &&
      'error' in payload &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? String((payload as { error: string }).error)
        : `Request failed (HTTP ${res.status}).`;
    throw new Error(errMsg);
  }
  return payload as T;
}

export function formatFirestoreErrorMessage(err: unknown, fallback = 'Operation failed.'): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  let inner = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      inner = parsed.error.trim();
    }
  } catch {
    // raw message is already plain text
  }
  const lower = inner.toLowerCase();
  if (lower.includes('missing or insufficient permissions') || lower.includes('permission_denied')) {
    return 'Permission denied. Please ensure your email is verified and reload your session.';
  }
  if (lower.includes('no document to update') || lower.includes('not_found')) {
    return 'Account profile record was missing and could not be updated. Please refresh and try again.';
  }
  return inner || fallback;
}

// Customer Profile & Addresses (authenticated via backend Admin SDK)
export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string
): Promise<UserProfile> {
  const res = await customerApiRequest<{ ok: boolean; profile?: UserProfile }>('/api/customers/sync', {
    method: 'POST',
    body: JSON.stringify({
      displayName: displayName || email.split('@')[0] || 'Customer',
    }),
  });
  if (res.profile) return res.profile;
  const now = new Date().toISOString();
  return {
    uid,
    displayName: displayName || email.split('@')[0] || 'Customer',
    email,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateUserProfile(
  _uid: string,
  updates: Pick<UserProfile, 'displayName' | 'phone' | 'institutionName' | 'gstNumber'> & {
    email?: string;
  }
): Promise<void> {
  await customerApiRequest<{ ok: boolean; profile?: UserProfile }>('/api/account/profile', {
    method: 'PUT',
    body: JSON.stringify({
      displayName: updates.displayName,
      phone: updates.phone || '',
      institutionName: updates.institutionName || '',
      gstNumber: updates.gstNumber || '',
    }),
  });
}

export async function fetchUserAddresses(_uid: string): Promise<SavedAddress[]> {
  if (!isClientFirebaseConfigured || !auth?.currentUser) return [];
  const res = await customerApiRequest<{ ok: boolean; addresses?: SavedAddress[] }>(
    '/api/account/addresses'
  );
  return Array.isArray(res.addresses) ? res.addresses : [];
}

export async function saveUserAddress(_uid: string, address: SavedAddress): Promise<void> {
  await customerApiRequest<{ ok: boolean; address?: SavedAddress }>('/api/account/addresses', {
    method: 'POST',
    body: JSON.stringify(address),
  });
}

export async function deleteUserAddress(_uid: string, addressId: string): Promise<void> {
  await customerApiRequest<{ ok: boolean }>(
    `/api/account/addresses/${encodeURIComponent(addressId)}`,
    {
      method: 'DELETE',
    }
  );
}

// Persistent Cart (authenticated via backend Admin SDK)
export async function fetchUserCart(_uid: string): Promise<CartItem[]> {
  if (!isClientFirebaseConfigured || !auth?.currentUser) return [];
  const res = await customerApiRequest<{ ok: boolean; items?: CartItem[] }>('/api/account/cart');
  return Array.isArray(res.items) ? res.items : [];
}

export async function setUserCartItem(
  _uid: string,
  productId: string,
  quantity: number
): Promise<void> {
  if (!isClientFirebaseConfigured || !auth?.currentUser) return;
  await customerApiRequest<{ ok: boolean }>('/api/account/cart', {
    method: 'PUT',
    body: JSON.stringify({ productId, quantity }),
  });
}

export async function clearUserCart(_uid: string): Promise<void> {
  if (!isClientFirebaseConfigured || !auth?.currentUser) return;
  await customerApiRequest<{ ok: boolean }>('/api/account/cart', {
    method: 'DELETE',
  });
}
