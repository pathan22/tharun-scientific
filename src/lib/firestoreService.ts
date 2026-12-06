import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, isClientFirebaseConfigured, OperationType } from './firebase';
import type { CartItem, SavedAddress, UserProfile } from '../types/store';

function requireDb() {
  if (!isClientFirebaseConfigured || !db) {
    throw new Error('Firebase client SDK is not configured. Set VITE_FIREBASE_* environment variables.');
  }
  return db;
}

// Customer Profile & Addresses
export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string
): Promise<UserProfile> {
  const firestore = requireDb();
  const ref = doc(firestore, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const now = new Date().toISOString();
    const profile: UserProfile = {
      uid,
      displayName: displayName || email.split('@')[0] || 'Customer',
      email,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(ref, profile);
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: Pick<UserProfile, 'displayName' | 'phone' | 'institutionName' | 'gstNumber'>
): Promise<void> {
  const firestore = requireDb();
  try {
    await updateDoc(doc(firestore, 'users', uid), {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function fetchUserAddresses(uid: string): Promise<SavedAddress[]> {
  if (!isClientFirebaseConfigured || !db) return [];
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'addresses'));
    return snap.docs.map((d) => d.data() as SavedAddress);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/addresses`);
  }
}

export async function saveUserAddress(uid: string, address: SavedAddress): Promise<void> {
  const firestore = requireDb();
  const cleanId = address.id.replace(/[^a-zA-Z0-9_-]/g, '-');
  try {
    await setDoc(doc(firestore, 'users', uid, 'addresses', cleanId), {
      ...address,
      id: cleanId,
      userId: uid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/addresses/${cleanId}`);
  }
}

export async function deleteUserAddress(uid: string, addressId: string): Promise<void> {
  const firestore = requireDb();
  try {
    await deleteDoc(doc(firestore, 'users', uid, 'addresses', addressId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/addresses/${addressId}`);
  }
}

// Persistent Cart
export async function fetchUserCart(uid: string): Promise<CartItem[]> {
  if (!isClientFirebaseConfigured || !db) return [];
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'cart'));
    return snap.docs.map((d) => d.data() as CartItem);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/cart`);
  }
}

export async function setUserCartItem(uid: string, productId: string, quantity: number): Promise<void> {
  if (!isClientFirebaseConfigured || !db) return;
  try {
    if (quantity <= 0) {
      await deleteDoc(doc(db, 'users', uid, 'cart', productId));
    } else {
      await setDoc(doc(db, 'users', uid, 'cart', productId), {
        productId,
        quantity,
        updatedAt: new Date().toISOString(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/cart/${productId}`);
  }
}

export async function clearUserCart(uid: string): Promise<void> {
  if (!isClientFirebaseConfigured || !db) return;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'cart'));
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/cart`);
  }
}
