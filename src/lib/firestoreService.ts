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
import { db, handleFirestoreError, OperationType } from './firebase';
import type { CartItem, SavedAddress, UserProfile } from '../types/store';

// Customer Profile & Addresses
export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string
): Promise<UserProfile> {
  const ref = doc(db, 'users', uid);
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
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function fetchUserAddresses(uid: string): Promise<SavedAddress[]> {
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'addresses'));
    return snap.docs.map((d) => d.data() as SavedAddress);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/addresses`);
  }
}

export async function saveUserAddress(uid: string, address: SavedAddress): Promise<void> {
  const cleanId = address.id.replace(/[^a-zA-Z0-9_-]/g, '-');
  try {
    await setDoc(doc(db, 'users', uid, 'addresses', cleanId), {
      ...address,
      id: cleanId,
      userId: uid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/addresses/${cleanId}`);
  }
}

export async function deleteUserAddress(uid: string, addressId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'addresses', addressId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/addresses/${addressId}`);
  }
}

// Persistent Cart
export async function fetchUserCart(uid: string): Promise<CartItem[]> {
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'cart'));
    return snap.docs.map((d) => d.data() as CartItem);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/cart`);
  }
}

export async function setUserCartItem(uid: string, productId: string, quantity: number): Promise<void> {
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
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'cart'));
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/cart`);
  }
}
