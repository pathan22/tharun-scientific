import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  signOut,
  type Auth,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer, type Firestore } from 'firebase/firestore';
import fallbackConfig from '../../firebase-applet-config.json';

function envStr(key: string, fallback: string): string {
  const val = (import.meta.env as Record<string, string | undefined>)[key];
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

export const firebaseConfig = {
  projectId: envStr('VITE_FIREBASE_PROJECT_ID', fallbackConfig.projectId || 'tharun-scientific'),
  appId: envStr('VITE_FIREBASE_APP_ID', fallbackConfig.appId || ''),
  apiKey: envStr('VITE_FIREBASE_API_KEY', fallbackConfig.apiKey || ''),
  authDomain: envStr(
    'VITE_FIREBASE_AUTH_DOMAIN',
    fallbackConfig.authDomain || 'tharun-scientific.firebaseapp.com'
  ),
  firestoreDatabaseId: envStr(
    'VITE_FIREBASE_DATABASE_ID',
    fallbackConfig.firestoreDatabaseId || '(default)'
  ),
  messagingSenderId: envStr(
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    fallbackConfig.messagingSenderId || ''
  ),
  measurementId: envStr('VITE_FIREBASE_MEASUREMENT_ID', fallbackConfig.measurementId || ''),
};

export const isClientFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    !firebaseConfig.apiKey.startsWith('your-')
);

export const BOOTSTRAP_ADMIN_EMAIL = envStr(
  'VITE_BOOTSTRAP_ADMIN_EMAIL',
  'vadlacharan2000@gmail.com'
);

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;

if (isClientFirebaseConfigured) {
  appInstance = getApps().length ? getApp() : initializeApp({
    projectId: firebaseConfig.projectId,
    appId: firebaseConfig.appId || undefined,
    apiKey: firebaseConfig.apiKey,
    authDomain: firebaseConfig.authDomain,
    messagingSenderId: firebaseConfig.messagingSenderId || undefined,
    measurementId: firebaseConfig.measurementId || undefined,
  });

  // For Firestore Native Mode '(default)', call getFirestore(app) without a named DB ID;
  // only pass a custom database ID if explicitly overridden.
  const dbId = firebaseConfig.firestoreDatabaseId.trim();
  dbInstance =
    !dbId || dbId === '(default)' || dbId.toLowerCase() === 'default'
      ? getFirestore(appInstance)
      : getFirestore(appInstance, dbId);
  authInstance = getAuth(appInstance);
}

export const db = dbInstance as Firestore;
export const auth = authInstance as Auth;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = authInstance?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (!dbInstance) return false;
  try {
    await getDocFromServer(doc(dbInstance, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore client is offline. Please verify Firebase configuration.');
      return false;
    }
    return true;
  }
}

export function formatFirebaseAuthError(
  error: unknown,
  fallbackMessage = 'Authentication failed. Please try again.'
): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please sign in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password is too weak. Please use at least 6 characters.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact Tharun Scientifics support.';
    case 'auth/too-many-requests':
      return 'Too many attempts detected. Please wait a few minutes before trying again.';
    case 'auth/network-request-failed':
      return 'Network connection error. Please check your internet connection and try again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in popup was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups or use email sign-in.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in Firebase Authentication settings yet.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Authentication settings. Add this domain to Firebase Authorized Domains.';
    case 'auth/requires-recent-login':
      return 'For security, please sign out and sign back in before completing this action.';
    default: {
      const msg = error instanceof Error ? error.message.trim() : '';
      if (!msg) return fallbackMessage;
      return msg.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?$/i, '').trim() || fallbackMessage;
    }
  }
}

export {
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  signOut,
};
