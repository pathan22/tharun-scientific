import fs from 'fs';
import {
  cert,
  getApp,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const OWNER_GOOGLE_EMAIL = (
  process.env.OWNER_DRIVE_EMAIL ||
  process.env.BOOTSTRAP_OWNER_EMAIL ||
  'vadlacharan2000@gmail.com'
)
  .trim()
  .toLowerCase();

export type FirebaseCredentialSource =
  | 'service_account_json'
  | 'env_client_email_key'
  | 'google_application_credentials'
  | 'firestore_emulator'
  | 'unconfigured';

function unwrapOuterQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('"') && trimmed.endsWith('"')))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const rawJson = unwrapOuterQuotes(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
  if (rawJson) {
    let decoded = rawJson;
    if (!decoded.startsWith('{')) {
      try {
        decoded = unwrapOuterQuotes(Buffer.from(rawJson, 'base64').toString('utf8'));
      } catch {
        // leave as-is and let JSON.parse report error
      }
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(decoded) as Record<string, unknown>;
    } catch {
      throw new Error(
        'FIREBASE_SERVICE_ACCOUNT_JSON is set but could not be parsed as valid JSON. Paste the raw single-line JSON (or base64-encoded JSON) without extra surrounding quotes.'
      );
    }
    const projectId = String(
      parsed.project_id || parsed.projectId || process.env.FIREBASE_PROJECT_ID || 'tharun-scientific'
    ).trim();
    const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
    const privateKey = String(parsed.private_key || parsed.privateKey || '')
      .replace(/\\\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .trim();
    if (!clientEmail || !privateKey) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.');
    }
    return { projectId, clientEmail, privateKey };
  }

  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const rawKey = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
  if (clientEmail && rawKey) {
    const cleanedKey = unwrapOuterQuotes(rawKey)
      .replace(/\\\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .trim();
    return {
      projectId: getConfiguredProjectId(),
      clientEmail,
      privateKey: cleanedKey,
    };
  }

  return null;
}

export function getConfiguredProjectId(): string {
  const explicit = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    ''
  ).trim();
  if (explicit) return explicit;

  const rawJson = unwrapOuterQuotes(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
  if (rawJson) {
    try {
      const decoded = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded) as Record<string, unknown>;
      const pid = String(parsed.project_id || parsed.projectId || '').trim();
      if (pid) return pid;
    } catch {
      // ignore invalid JSON here; parseServiceAccountFromEnv surfaces details
    }
  }
  return 'tharun-scientific';
}

export function normalizeFirestoreDatabaseId(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === '(default)' || trimmed.toLowerCase() === 'default') {
    return '(default)';
  }
  return trimmed;
}

export function getConfiguredDatabaseId(): string {
  const raw =
    process.env.FIRESTORE_DATABASE_ID ||
    process.env.FIREBASE_DATABASE_ID ||
    '(default)';
  return normalizeFirestoreDatabaseId(raw);
}

export function getFirebaseCredentialSource(): FirebaseCredentialSource {
  if ((process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim()) {
    return 'service_account_json';
  }
  if ((process.env.FIREBASE_CLIENT_EMAIL || '').trim() && (process.env.FIREBASE_PRIVATE_KEY || '').trim()) {
    return 'env_client_email_key';
  }
  const gac = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (gac && fs.existsSync(gac)) {
    return 'google_application_credentials';
  }
  if ((process.env.FIRESTORE_EMULATOR_HOST || '').trim()) {
    return 'firestore_emulator';
  }
  return 'unconfigured';
}

export function isFirebaseAdminConfigured(): boolean {
  return getFirebaseCredentialSource() !== 'unconfigured';
}

export function validateFirebaseAdminConfig(): {
  configured: boolean;
  valid: boolean;
  source: FirebaseCredentialSource;
  error?: string;
} {
  const source = getFirebaseCredentialSource();
  if (source === 'unconfigured') {
    return {
      configured: false,
      valid: false,
      source,
      error:
        'Firebase Admin SDK credentials are missing (set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY).',
    };
  }
  if (source === 'service_account_json' || source === 'env_client_email_key') {
    try {
      const sa = parseServiceAccountFromEnv();
      if (!sa) {
        return { configured: false, valid: false, source, error: 'Missing Firebase Admin credentials.' };
      }
      return { configured: true, valid: true, source };
    } catch (err) {
      return {
        configured: true,
        valid: false,
        source,
        error: err instanceof Error ? err.message : 'Invalid Firebase Admin credentials.',
      };
    }
  }
  return { configured: true, valid: true, source };
}

let cachedApp: App | null = null;
let cachedFirestore: Firestore | null = null;
let cachedAuth: Auth | null = null;
let settingsApplied = false;

export function getAdminApp(): App {
  if (cachedApp) return cachedApp;
  if (getApps().length > 0) {
    cachedApp = getApp();
    return cachedApp;
  }

  const source = getFirebaseCredentialSource();
  const projectId = getConfiguredProjectId();

  if (source === 'service_account_json' || source === 'env_client_email_key') {
    const sa = parseServiceAccountFromEnv();
    if (!sa) {
      throw new Error('Firebase Admin credentials could not be parsed from environment variables.');
    }
    cachedApp = initializeApp({
      credential: cert(sa),
      projectId: sa.projectId || projectId,
    });
    return cachedApp;
  }

  if (source === 'google_application_credentials') {
    const gacPath = process.env.GOOGLE_APPLICATION_CREDENTIALS!.trim();
    const raw = fs.readFileSync(gacPath, 'utf8');
    const parsed = JSON.parse(raw) as ServiceAccount & { project_id?: string };
    cachedApp = initializeApp({
      credential: cert(parsed),
      projectId: parsed.project_id || parsed.projectId || projectId,
    });
    return cachedApp;
  }

  if (source === 'firestore_emulator') {
    cachedApp = initializeApp({ projectId });
    return cachedApp;
  }

  throw new Error(
    'Firebase Admin SDK is not configured. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON).'
  );
}

export function getAdminFirestore(): Firestore {
  if (cachedFirestore) return cachedFirestore;
  const app = getAdminApp();
  const dbId = getConfiguredDatabaseId();
  cachedFirestore =
    !dbId || dbId === '(default)' || dbId.toLowerCase() === 'default'
      ? getFirestore(app)
      : getFirestore(app, dbId);
  if (!settingsApplied) {
    try {
      cachedFirestore.settings({ ignoreUndefinedProperties: true });
    } catch {
      // ignore if already initialized
    }
    settingsApplied = true;
  }
  return cachedFirestore;
}

export function getAdminAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  cachedAuth = getAuth(getAdminApp());
  return cachedAuth;
}

export async function verifyFirebaseIdToken(
  authHeaderOrToken?: string,
  fallbackApiKey?: string
): Promise<{
  ok: boolean;
  uid?: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
}> {
  if (!authHeaderOrToken) return { ok: false };
  const idToken = authHeaderOrToken.startsWith('Bearer ')
    ? authHeaderOrToken.slice('Bearer '.length).trim()
    : authHeaderOrToken.trim();
  if (!idToken) return { ok: false };

  if (isFirebaseAdminConfigured()) {
    try {
      const decoded = await getAdminAuth().verifyIdToken(idToken);
      return {
        ok: true,
        uid: decoded.uid,
        email: decoded.email,
        displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
        emailVerified: Boolean(decoded.email_verified),
      };
    } catch {
      return { ok: false };
    }
  }

  // Non-production dev fallback if Firebase Admin is not configured yet
  if (process.env.NODE_ENV !== 'production' && fallbackApiKey) {
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fallbackApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!resp.ok) return { ok: false };
      const data = (await resp.json()) as {
        users?: Array<{
          localId: string;
          email?: string;
          displayName?: string;
          emailVerified?: boolean;
        }>;
      };
      const u = data.users?.[0];
      if (!u) return { ok: false };
      return {
        ok: true,
        uid: u.localId,
        email: u.email,
        displayName: u.displayName,
        emailVerified: Boolean(u.emailVerified),
      };
    } catch {
      return { ok: false };
    }
  }

  return { ok: false };
}

export async function checkFirebaseConnectivity(): Promise<{
  configured: boolean;
  connected: boolean;
  projectId: string;
  databaseId: string;
  credentialSource: FirebaseCredentialSource;
  mode: 'firestore' | 'sqlite_preview_fallback' | 'misconfigured_production';
  error?: string;
}> {
  const projectId = getConfiguredProjectId();
  const databaseId = getConfiguredDatabaseId();
  const credentialSource = getFirebaseCredentialSource();
  const configured = credentialSource !== 'unconfigured';

  if (!configured) {
    return {
      configured: false,
      connected: false,
      projectId,
      databaseId,
      credentialSource,
      mode:
        process.env.NODE_ENV === 'production'
          ? 'misconfigured_production'
          : 'sqlite_preview_fallback',
      error:
        'Firebase Admin credentials (FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY or FIREBASE_SERVICE_ACCOUNT_JSON) are not configured.',
    };
  }

  try {
    const db = getAdminFirestore();
    await Promise.race([
      db.collection('settings').doc('store').get(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Firestore probe timed out after 5s')), 5000)
      ),
    ]);
    return {
      configured: true,
      connected: true,
      projectId,
      databaseId,
      credentialSource,
      mode: 'firestore',
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unable to reach Firestore.';
    return {
      configured: true,
      connected: false,
      projectId,
      databaseId,
      credentialSource,
      mode: 'firestore',
      error: `${rawMsg} (project=${projectId}, database=${databaseId})`,
    };
  }
}
