import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import zlib from 'zlib';
import { google } from 'googleapis';
import {
  BRAND_ASSETS_DIR,
  CATALOGUE_DOCS_DIR,
  PAYMENT_PROOFS_DIR,
  PRODUCT_IMAGES_DIR,
} from './catalogueImport.ts';
import { DataStoreError, getDataStore, type FullBackupSnapshot } from './dataStore.ts';
import { getConfiguredDatabaseId, getConfiguredProjectId } from './firebaseAdmin.ts';
import { buildTaxInvoicePdf } from './invoicePdf.ts';
import { getR2ObjectBuffer, isR2Configured, listR2BucketObjects } from './r2Storage.ts';
import { constantTimeEqualString, signHmacHex } from './security.ts';
import type {
  BackupLogEntry,
  BackupStorageStatus,
  GoogleDriveBackupFileEntry,
  Order,
} from '../src/types/store.ts';

export const REQUIRED_OWNER_DRIVE_EMAIL = (
  process.env.OWNER_DRIVE_EMAIL || 'vadlacharan2000@gmail.com'
)
  .trim()
  .toLowerCase();

export const DRIVE_ROOT_FOLDER_NAME =
  (process.env.GOOGLE_DRIVE_ROOT_FOLDER_NAME || 'Tharun Scientifics Backups').trim() ||
  'Tharun Scientifics Backups';

const DRIVE_SUBFOLDERS = {
  firestore: 'Firestore-Exports',
  invoices: 'Invoices-PDF',
  catalogues: 'Catalogues',
  businessDocs: 'Business-Documents',
  r2Public: 'R2-Public-Files',
  r2Private: 'R2-Private-Files',
} as const;

const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.email',
];

export interface EncryptedTokenPayload {
  encryptedRefreshToken: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType?: string;
  size?: string | number;
  createdTime?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
}

export interface DriveTransportAdapter {
  getAbout(): Promise<{
    emailAddress: string;
    storageQuota?: {
      limitBytes: number;
      usageBytes: number;
      usageInDriveBytes: number;
    };
  }>;
  findFolder(name: string, parentId?: string): Promise<DriveFileMeta | null>;
  createFolder(name: string, parentId?: string): Promise<DriveFileMeta>;
  listFiles(parentId: string): Promise<DriveFileMeta[]>;
  uploadOrUpdateFile(params: {
    existingFileId?: string;
    parentId: string;
    name: string;
    mimeType: string;
    buffer: Buffer;
    appProperties?: Record<string, string>;
  }): Promise<DriveFileMeta>;
  downloadFile(fileId: string): Promise<Buffer>;
  deleteFile(fileId: string): Promise<void>;
  getFileMeta(fileId: string): Promise<DriveFileMeta | null>;
}

export interface OAuthExchangeAdapter {
  generateAuthUrl(state: string): string;
  exchangeCode(code: string): Promise<{
    accessToken?: string;
    refreshToken?: string;
  }>;
  getVerifiedUserEmail(tokens: { accessToken?: string; refreshToken?: string }): Promise<{
    email: string;
    verifiedEmail: boolean;
  }>;
  revokeToken(token: string): Promise<void>;
  createDriveAdapter(refreshToken: string): DriveTransportAdapter;
}

let testOAuthAdapterOverride: OAuthExchangeAdapter | null = null;
let retryBaseDelayMs = 600;

export function setDriveClientFactoryForTesting(
  adapter: OAuthExchangeAdapter | null,
  options?: { retryBaseDelayMs?: number }
) {
  testOAuthAdapterOverride = adapter;
  retryBaseDelayMs = options?.retryBaseDelayMs ?? 600;
}

export function isGoogleDriveOAuthConfigured(redirectFallback?: string): boolean {
  if (testOAuthAdapterOverride) return true;
  const hasClient = Boolean(
    (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim() &&
      (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim()
  );
  if (!hasClient) return false;
  if (redirectFallback === undefined) {
    return true;
  }
  return Boolean((process.env.GOOGLE_DRIVE_REDIRECT_URI || redirectFallback || '').trim());
}

export function isEncryptionKeyConfigured(): boolean {
  try {
    deriveEncryptionKey();
    return true;
  } catch {
    return false;
  }
}

export function deriveEncryptionKey(): Buffer {
  const raw = (process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    throw new Error(
      'GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY is not configured. A dedicated 32-byte key is required in environment variables.'
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(raw)) {
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === 32) {
      return decoded;
    }
  }
  if (Buffer.byteLength(raw, 'utf8') >= 32) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  throw new Error(
    'GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY must be a 64-character hex string, 32-byte base64 key, or >= 32 characters.'
  );
}

export function encryptRefreshToken(plainRefreshToken: string): EncryptedTokenPayload {
  const clean = plainRefreshToken.trim();
  if (!clean) {
    throw new Error('Cannot encrypt an empty Google Drive refresh token.');
  }
  const key = deriveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedRefreshToken: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: 'v1',
  };
}

export function decryptRefreshToken(payload: EncryptedTokenPayload): string {
  const key = deriveEncryptionKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  const encrypted = Buffer.from(payload.encryptedRefreshToken, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  if (!decrypted) {
    throw new Error('Decrypted Google Drive refresh token is empty.');
  }
  return decrypted;
}

function isTransientDriveError(err: unknown): boolean {
  const anyErr = err as {
    code?: string | number;
    status?: number;
    response?: { status?: number };
    message?: string;
  };
  const status = Number(anyErr?.response?.status ?? anyErr?.status ?? anyErr?.code ?? 0);
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  const code = String(anyErr?.code || '').toUpperCase();
  if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN'].includes(code)) return true;
  const msg = String(anyErr?.message || '');
  return /\b(429|500|502|503|504|rateLimitExceeded|userRateLimitExceeded|backendError|ETIMEDOUT|ECONNRESET)\b/i.test(
    msg
  );
}

export async function withRetryBackoff<T>(
  operation: () => Promise<T>,
  maxAttempts = 3
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientDriveError(err)) {
        throw err;
      }
      const delayMs = retryBaseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function createGoogleOAuthClient(redirectOverride?: string, requireRedirect = true) {
  const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const redirectUri = (
    process.env.GOOGLE_DRIVE_REDIRECT_URI ||
    redirectOverride ||
    ''
  ).trim();
  if (!clientId || !clientSecret || (requireRedirect && !redirectUri)) {
    throw new DataStoreError(
      'Google Drive OAuth is not configured (set GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, and GOOGLE_DRIVE_REDIRECT_URI).',
      503
    );
  }
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri || undefined);
}

function createRealDriveAdapter(oauth2Client: InstanceType<typeof google.auth.OAuth2>): DriveTransportAdapter {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });

  const escapeQ = (val: string) => val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  return {
    async getAbout() {
      const resp = await withRetryBackoff(() =>
        drive.about.get({ fields: 'user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive)' })
      );
      const user = resp.data.user;
      const quota = resp.data.storageQuota;
      return {
        emailAddress: String(user?.emailAddress || '').trim().toLowerCase(),
        storageQuota: quota
          ? {
              limitBytes: Number(quota.limit || 0),
              usageBytes: Number(quota.usage || 0),
              usageInDriveBytes: Number(quota.usageInDrive || 0),
            }
          : undefined,
      };
    },

    async findFolder(name: string, parentId?: string) {
      const parentClause = parentId
        ? `'${escapeQ(parentId)}' in parents`
        : "'root' in parents";
      const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeQ(name)}' and ${parentClause} and trashed = false`;
      const resp = await withRetryBackoff(() =>
        drive.files.list({
          q,
          spaces: 'drive',
          fields: 'files(id,name,mimeType,createdTime,modifiedTime,webViewLink,parents)',
          pageSize: 5,
        })
      );
      const first = resp.data.files?.[0];
      if (!first?.id) return null;
      return {
        id: first.id,
        name: first.name || name,
        mimeType: first.mimeType || undefined,
        createdTime: first.createdTime || undefined,
        modifiedTime: first.modifiedTime || undefined,
        webViewLink: first.webViewLink || undefined,
        parents: first.parents || undefined,
      };
    },

    async createFolder(name: string, parentId?: string) {
      const resp = await withRetryBackoff(() =>
        drive.files.create({
          requestBody: {
            name,
            mimeType: 'application/vnd.google-apps.folder',
            parents: parentId ? [parentId] : undefined,
          },
          fields: 'id,name,mimeType,createdTime,modifiedTime,webViewLink,parents',
        })
      );
      return {
        id: String(resp.data.id),
        name: String(resp.data.name || name),
        mimeType: resp.data.mimeType || undefined,
        createdTime: resp.data.createdTime || undefined,
        modifiedTime: resp.data.modifiedTime || undefined,
        webViewLink: resp.data.webViewLink || undefined,
        parents: resp.data.parents || undefined,
      };
    },

    async listFiles(parentId: string) {
      const files: DriveFileMeta[] = [];
      let pageToken: string | undefined;
      do {
        const resp = await withRetryBackoff(() =>
          drive.files.list({
            q: `'${escapeQ(parentId)}' in parents and trashed = false`,
            spaces: 'drive',
            fields:
              'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,webViewLink,parents,appProperties)',
            pageSize: 200,
            orderBy: 'modifiedTime desc',
            pageToken,
          })
        );
        for (const f of resp.data.files || []) {
          if (!f.id) continue;
          files.push({
            id: f.id,
            name: f.name || '',
            mimeType: f.mimeType || undefined,
            size: f.size || 0,
            createdTime: f.createdTime || undefined,
            modifiedTime: f.modifiedTime || undefined,
            webViewLink: f.webViewLink || undefined,
            parents: f.parents || undefined,
            appProperties: f.appProperties || undefined,
          });
        }
        pageToken = resp.data.nextPageToken || undefined;
      } while (pageToken);
      return files;
    },

    async uploadOrUpdateFile(params) {
      const media = {
        mimeType: params.mimeType,
        body: Readable.from(params.buffer),
      };
      const resp = await withRetryBackoff(() =>
        params.existingFileId
          ? drive.files.update({
              fileId: params.existingFileId,
              requestBody: {
                name: params.name,
                appProperties: params.appProperties,
              },
              media,
              fields: 'id,name,mimeType,size,createdTime,modifiedTime,webViewLink,parents,appProperties',
            })
          : drive.files.create({
              requestBody: {
                name: params.name,
                parents: [params.parentId],
                appProperties: params.appProperties,
              },
              media,
              fields: 'id,name,mimeType,size,createdTime,modifiedTime,webViewLink,parents,appProperties',
            })
      );
      return {
        id: String(resp.data.id),
        name: String(resp.data.name || params.name),
        mimeType: resp.data.mimeType || params.mimeType,
        size: resp.data.size || params.buffer.byteLength,
        createdTime: resp.data.createdTime || undefined,
        modifiedTime: resp.data.modifiedTime || undefined,
        webViewLink: resp.data.webViewLink || undefined,
        parents: resp.data.parents || undefined,
        appProperties: resp.data.appProperties || params.appProperties,
      };
    },

    async downloadFile(fileId: string) {
      const resp = await withRetryBackoff(() =>
        drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' })
      );
      return Buffer.from(resp.data as ArrayBuffer);
    },

    async deleteFile(fileId: string) {
      await withRetryBackoff(() => drive.files.delete({ fileId }));
    },

    async getFileMeta(fileId: string) {
      try {
        const resp = await withRetryBackoff(() =>
          drive.files.get({
            fileId,
            fields: 'id,name,mimeType,size,createdTime,modifiedTime,webViewLink,parents,appProperties',
          })
        );
        if (!resp.data.id) return null;
        return {
          id: resp.data.id,
          name: resp.data.name || '',
          mimeType: resp.data.mimeType || undefined,
          size: resp.data.size || 0,
          createdTime: resp.data.createdTime || undefined,
          modifiedTime: resp.data.modifiedTime || undefined,
          webViewLink: resp.data.webViewLink || undefined,
          parents: resp.data.parents || undefined,
          appProperties: resp.data.appProperties || undefined,
        };
      } catch {
        return null;
      }
    },
  };
}

function getOAuthAdapter(redirectOverride?: string): OAuthExchangeAdapter {
  if (testOAuthAdapterOverride) return testOAuthAdapterOverride;
  return {
    generateAuthUrl(state: string) {
      const oauth2 = createGoogleOAuthClient(redirectOverride);
      return oauth2.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: true,
        scope: DRIVE_SCOPES,
        state,
        login_hint: REQUIRED_OWNER_DRIVE_EMAIL,
      });
    },

    async exchangeCode(code: string) {
      const oauth2 = createGoogleOAuthClient(redirectOverride);
      const { tokens } = await oauth2.getToken(code);
      return {
        accessToken: tokens.access_token || undefined,
        refreshToken: tokens.refresh_token || undefined,
      };
    },

    async getVerifiedUserEmail(tokens) {
      const oauth2 = createGoogleOAuthClient(redirectOverride);
      oauth2.setCredentials({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
      });
      const oauth2Api = google.oauth2({ version: 'v2', auth: oauth2 });
      const info = await oauth2Api.userinfo.get();
      return {
        email: String(info.data.email || '').trim().toLowerCase(),
        verifiedEmail: Boolean(info.data.verified_email),
      };
    },

    async revokeToken(token: string) {
      try {
        const oauth2 = createGoogleOAuthClient(redirectOverride, false);
        await oauth2.revokeToken(token);
      } catch {
        // Best-effort revocation
      }
    },

    createDriveAdapter(refreshToken: string) {
      const oauth2 = createGoogleOAuthClient(redirectOverride, false);
      oauth2.setCredentials({ refresh_token: refreshToken });
      return createRealDriveAdapter(oauth2);
    },
  };
}

export async function createGoogleDriveAuthUrl(
  adminEmail: string,
  reqOrigin?: string
): Promise<{ authUrl: string }> {
  const redirectFallback = reqOrigin
    ? `${reqOrigin.replace(/\/+$/, '')}/api/admin/backups/google-drive/callback`
    : undefined;
  const adapter = getOAuthAdapter(redirectFallback);
  if (!testOAuthAdapterOverride && !isGoogleDriveOAuthConfigured(redirectFallback)) {
    throw new DataStoreError(
      'Google Drive OAuth environment variables (GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET) are not configured.',
      503
    );
  }
  if (!isEncryptionKeyConfigured()) {
    throw new DataStoreError(
      'GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY must be configured in server environment variables before authorizing Google Drive.',
      503
    );
  }

  const nonce = crypto.randomBytes(24).toString('hex');
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const payloadToSign = `${nonce}:${adminEmail}:${expiresAt}`;
  const sig = await signHmacHex(payloadToSign);

  await getDataStore().saveBackupOAuthState({
    nonce,
    adminEmail,
    sig,
    expiresAt,
    createdAt,
  });

  const state = `${nonce}.${sig}`;
  return { authUrl: adapter.generateAuthUrl(state) };
}

async function ensureFolder(
  drive: DriveTransportAdapter,
  name: string,
  parentId?: string
): Promise<DriveFileMeta> {
  const existing = await drive.findFolder(name, parentId);
  if (existing) return existing;
  return drive.createFolder(name, parentId);
}

export async function handleGoogleDriveOAuthCallback(params: {
  code: string;
  state: string;
  reqOrigin?: string;
}): Promise<{
  connectedEmail: string;
  rootFolderId: string;
  rootFolderUrl?: string;
}> {
  const dotIdx = params.state.indexOf('.');
  if (dotIdx <= 0) {
    throw new DataStoreError('Invalid OAuth state parameter.', 400);
  }
  const nonce = params.state.slice(0, dotIdx);
  const sig = params.state.slice(dotIdx + 1);
  if (!nonce || !sig) {
    throw new DataStoreError('Malformed OAuth state parameter.', 400);
  }

  const savedState = await getDataStore().consumeBackupOAuthState(nonce);
  if (!savedState) {
    throw new DataStoreError('Google Drive authorization state expired or was already used.', 400);
  }
  if (new Date(savedState.expiresAt).getTime() <= Date.now()) {
    throw new DataStoreError('Google Drive authorization session expired. Please try connecting again.', 400);
  }
  const expectedSig = await signHmacHex(
    `${savedState.nonce}:${savedState.adminEmail}:${savedState.expiresAt}`
  );
  if (!constantTimeEqualString(sig, expectedSig)) {
    throw new DataStoreError('Invalid OAuth state signature.', 403);
  }

  if (!isEncryptionKeyConfigured()) {
    throw new DataStoreError(
      'GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY is missing. Cannot securely store refresh token.',
      503
    );
  }

  const redirectFallback = params.reqOrigin
    ? `${params.reqOrigin.replace(/\/+$/, '')}/api/admin/backups/google-drive/callback`
    : undefined;
  const adapter = getOAuthAdapter(redirectFallback);
  const tokens = await adapter.exchangeCode(params.code);
  const userInfo = await adapter.getVerifiedUserEmail(tokens);

  if (
    !userInfo.verifiedEmail ||
    userInfo.email.toLowerCase() !== REQUIRED_OWNER_DRIVE_EMAIL.toLowerCase()
  ) {
    const tokenToRevoke = tokens.refreshToken || tokens.accessToken;
    if (tokenToRevoke) {
      await adapter.revokeToken(tokenToRevoke);
    }
    throw new DataStoreError(
      `Unauthorized Google account (${userInfo.email || 'unknown'}). Google Drive backup authorization is restricted strictly to ${REQUIRED_OWNER_DRIVE_EMAIL}.`,
      403
    );
  }

  if (!tokens.refreshToken) {
    throw new DataStoreError(
      'Google did not return an offline refresh token. Remove prior app access in Google Account permissions and reconnect with consent.',
      400
    );
  }

  const encrypted = encryptRefreshToken(tokens.refreshToken);
  const drive = adapter.createDriveAdapter(tokens.refreshToken);
  const about = await drive.getAbout();
  if (about.emailAddress.toLowerCase() !== REQUIRED_OWNER_DRIVE_EMAIL.toLowerCase()) {
    await adapter.revokeToken(tokens.refreshToken);
    throw new DataStoreError(
      `Drive account verification mismatch (${about.emailAddress}). Expected ${REQUIRED_OWNER_DRIVE_EMAIL}.`,
      403
    );
  }

  const rootFolder = await ensureFolder(drive, DRIVE_ROOT_FOLDER_NAME);
  const now = new Date().toISOString();

  await getDataStore().saveGoogleDriveAuthRecord({
    ownerEmail: REQUIRED_OWNER_DRIVE_EMAIL,
    encryptedRefreshToken: encrypted.encryptedRefreshToken,
    iv: encrypted.iv,
    authTag: encrypted.authTag,
    keyVersion: encrypted.keyVersion,
    rootFolderId: rootFolder.id,
    rootFolderUrl: rootFolder.webViewLink,
    authorizedAt: now,
    connectedByAdmin: savedState.adminEmail,
    updatedAt: now,
  });

  return {
    connectedEmail: REQUIRED_OWNER_DRIVE_EMAIL,
    rootFolderId: rootFolder.id,
    rootFolderUrl: rootFolder.webViewLink,
  };
}

async function resolveActiveDriveRefreshToken(): Promise<{
  refreshToken: string;
  tokenSource: 'encrypted_firestore' | 'env_refresh_token';
  storedMeta?: Awaited<ReturnType<ReturnType<typeof getDataStore>['getGoogleDriveAuthRecord']>>;
}> {
  const envRefresh = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  const stored = await getDataStore().getGoogleDriveAuthRecord();

  if (stored) {
    if (stored.ownerEmail.toLowerCase() !== REQUIRED_OWNER_DRIVE_EMAIL.toLowerCase()) {
      throw new DataStoreError(
        `Stored Google Drive authorization belongs to ${stored.ownerEmail}, not ${REQUIRED_OWNER_DRIVE_EMAIL}.`,
        403
      );
    }
    try {
      const refreshToken = decryptRefreshToken(stored);
      return { refreshToken, tokenSource: 'encrypted_firestore', storedMeta: stored };
    } catch (err) {
      if (envRefresh) {
        return { refreshToken: envRefresh, tokenSource: 'env_refresh_token', storedMeta: stored };
      }
      throw new DataStoreError(
        `Failed to decrypt Google Drive refresh token: ${err instanceof Error ? err.message : 'key mismatch'}`,
        500
      );
    }
  }

  if (envRefresh) {
    return { refreshToken: envRefresh, tokenSource: 'env_refresh_token' };
  }

  throw new DataStoreError(
    `Google Drive is not authorized for ${REQUIRED_OWNER_DRIVE_EMAIL}. Connect Google Drive from the Admin Panel first.`,
    400
  );
}

export async function disconnectGoogleDrive(): Promise<void> {
  const stored = await getDataStore().getGoogleDriveAuthRecord();
  if (stored) {
    try {
      const refreshToken = decryptRefreshToken(stored);
      await getOAuthAdapter().revokeToken(refreshToken);
    } catch {
      // Proceed to delete record even if token revocation or decryption fails
    }
  }
  await getDataStore().deleteGoogleDriveAuthRecord();
}

export async function getGoogleDriveConnectionSummary(): Promise<BackupStorageStatus['googleDrive']> {
  const oauthConfigured = isGoogleDriveOAuthConfigured();
  const encryptionKeyConfigured = isEncryptionKeyConfigured();
  const envRefresh = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  const stored = await getDataStore().getGoogleDriveAuthRecord().catch(() => null);

  if (!stored && !envRefresh) {
    return {
      oauthConfigured,
      encryptionKeyConfigured,
      connected: false,
      tokenSource: 'none',
      requiredOwnerEmail: REQUIRED_OWNER_DRIVE_EMAIL,
    };
  }

  try {
    const resolved = await resolveActiveDriveRefreshToken();
    const drive = getOAuthAdapter().createDriveAdapter(resolved.refreshToken);
    const about = await drive.getAbout();
    const emailMatches =
      about.emailAddress.toLowerCase() === REQUIRED_OWNER_DRIVE_EMAIL.toLowerCase();
    if (!emailMatches) {
      return {
        oauthConfigured,
        encryptionKeyConfigured,
        connected: false,
        tokenSource: resolved.tokenSource,
        requiredOwnerEmail: REQUIRED_OWNER_DRIVE_EMAIL,
        connectedEmail: about.emailAddress,
        error: `Connected Google account (${about.emailAddress}) does not match required owner account (${REQUIRED_OWNER_DRIVE_EMAIL}).`,
      };
    }

    return {
      oauthConfigured,
      encryptionKeyConfigured,
      connected: true,
      tokenSource: resolved.tokenSource,
      requiredOwnerEmail: REQUIRED_OWNER_DRIVE_EMAIL,
      connectedEmail: about.emailAddress,
      authorizedAt: resolved.storedMeta?.authorizedAt,
      connectedByAdmin: resolved.storedMeta?.connectedByAdmin,
      rootFolderId: resolved.storedMeta?.rootFolderId,
      rootFolderUrl: resolved.storedMeta?.rootFolderUrl,
      storageQuota: about.storageQuota,
    };
  } catch (err) {
    return {
      oauthConfigured,
      encryptionKeyConfigured,
      connected: false,
      tokenSource: stored ? 'encrypted_firestore' : envRefresh ? 'env_refresh_token' : 'none',
      requiredOwnerEmail: REQUIRED_OWNER_DRIVE_EMAIL,
      authorizedAt: stored?.authorizedAt,
      connectedByAdmin: stored?.connectedByAdmin,
      error: err instanceof Error ? err.message : 'Unable to verify Google Drive connection.',
    };
  }
}

function csvEscape(value: unknown): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildInventoryValuationCsv(snapshot: FullBackupSnapshot): string {
  const invMap = new Map(snapshot.collections.inventory.map((i) => [i.productId, i]));
  const header = [
    'Product ID',
    'SKU',
    'Barcode',
    'Name',
    'Brand',
    'Category',
    'Unit Price (INR)',
    'GST Rate (%)',
    'Total Qty',
    'Reserved Qty',
    'Available Qty',
    'Min Threshold',
    'Stock Status',
    'Stock Value (INR)',
  ];
  const lines = [header.map(csvEscape).join(',')];
  for (const p of snapshot.collections.products) {
    const inv = invMap.get(p.id);
    const avail = inv?.availableQuantity ?? p.stockQuantity;
    const total = inv?.totalQuantity ?? p.stockQuantity;
    const reserved = inv?.reservedQuantity ?? 0;
    const threshold = inv?.minThreshold ?? 5;
    const status = inv?.status ?? p.availability;
    lines.push(
      [
        p.id,
        p.sku,
        p.barcode || '',
        p.name,
        p.brand,
        p.categoryName,
        p.priceInr,
        p.gstRate,
        total,
        reserved,
        avail,
        threshold,
        status,
        Math.round(avail * p.priceInr * 100) / 100,
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\n');
}

function buildGstOrdersCsv(snapshot: FullBackupSnapshot): string {
  const header = [
    'Order ID',
    'Order Number',
    'Invoice Number',
    'Invoice Date',
    'Customer Name',
    'Customer Email',
    'Customer GSTIN',
    'Place of Supply',
    'Order Status',
    'Payment Method',
    'Payment Status',
    'Taxable Subtotal (INR)',
    'GST (INR)',
    'Delivery (INR)',
    'Round Off (INR)',
    'Total (INR)',
    'Created At',
  ];
  const lines = [header.map(csvEscape).join(',')];
  for (const o of snapshot.collections.orders) {
    lines.push(
      [
        o.id,
        o.orderNumber,
        o.invoiceNumber || o.orderNumber,
        o.invoiceDate || o.createdAt,
        o.billingName || o.customerName,
        o.customerEmail,
        o.customerGstin || '',
        o.placeOfSupply || o.customerState || '',
        o.status,
        o.paymentMethod,
        o.paymentStatus,
        o.subtotalInr,
        o.gstInr,
        o.deliveryChargeInr,
        o.roundOffInr || 0,
        o.totalInr,
        o.createdAt,
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\n');
}

function guessMimeFromName(name: string): string {
  const ext = path.extname(name).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    case '.pdf':
      return 'application/pdf';
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case '.xls':
      return 'application/vnd.ms-excel';
    case '.csv':
      return 'text/csv';
    default:
      return 'application/octet-stream';
  }
}

export async function runFullBackupToGoogleDrive(params: {
  trigger: 'manual' | 'scheduled';
  triggeredBy: string;
}): Promise<BackupLogEntry> {
  const store = getDataStore();
  const lockHolder = `${params.trigger}:${params.triggeredBy}:${crypto.randomUUID().slice(0, 8)}`;
  const lockAcquired = await store.acquireBackupLock(lockHolder, 15 * 60 * 1000);
  if (!lockAcquired) {
    throw new DataStoreError(
      'Another Google Drive backup is currently in progress. Please wait for it to finish.',
      409
    );
  }

  const startedAtMs = Date.now();
  const logId = `bkp-${startedAtMs}-${crypto.randomUUID().slice(0, 6)}`;
  const entry: BackupLogEntry = {
    id: logId,
    trigger: params.trigger,
    triggeredBy: params.triggeredBy,
    status: 'running',
    startedAt: new Date(startedAtMs).toISOString(),
    invoicesArchivedCount: 0,
    invoicesSkippedCount: 0,
    cataloguesArchivedCount: 0,
    r2PublicFilesArchivedCount: 0,
    r2PrivateFilesArchivedCount: 0,
    r2SkippedUnchangedCount: 0,
    businessDocsArchivedCount: 0,
    totalUploadedBytes: 0,
    errors: [],
  };
  await store.saveBackupLog(entry);

  try {
    const resolved = await resolveActiveDriveRefreshToken();
    const drive = getOAuthAdapter().createDriveAdapter(resolved.refreshToken);
    const about = await drive.getAbout();
    if (about.emailAddress.toLowerCase() !== REQUIRED_OWNER_DRIVE_EMAIL.toLowerCase()) {
      throw new DataStoreError(
        `Google Drive backup aborted: authenticated account ${about.emailAddress} does not match ${REQUIRED_OWNER_DRIVE_EMAIL}.`,
        403
      );
    }

    entry.ownerEmail = about.emailAddress;

    const rootFolder = await ensureFolder(drive, DRIVE_ROOT_FOLDER_NAME);
    entry.driveRootFolderId = rootFolder.id;
    entry.driveRootFolderUrl = rootFolder.webViewLink;

    const [
      firestoreFolder,
      invoicesFolder,
      cataloguesFolder,
      businessDocsFolder,
      r2PublicFolder,
      r2PrivateFolder,
    ] = await Promise.all([
      ensureFolder(drive, DRIVE_SUBFOLDERS.firestore, rootFolder.id),
      ensureFolder(drive, DRIVE_SUBFOLDERS.invoices, rootFolder.id),
      ensureFolder(drive, DRIVE_SUBFOLDERS.catalogues, rootFolder.id),
      ensureFolder(drive, DRIVE_SUBFOLDERS.businessDocs, rootFolder.id),
      ensureFolder(drive, DRIVE_SUBFOLDERS.r2Public, rootFolder.id),
      ensureFolder(drive, DRIVE_SUBFOLDERS.r2Private, rootFolder.id),
    ]);

    // 1. Export full Firestore business database snapshot
    const snapshot = await store.exportAllBusinessData(
      getConfiguredProjectId(),
      getConfiguredDatabaseId()
    );
    entry.firestoreCollectionCounts = snapshot.counts;

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const jsonBytes = Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8');
    const gzipped = zlib.gzipSync(jsonBytes, { level: 9 });
    const sha256 = crypto.createHash('sha256').update(gzipped).digest('hex');
    const rawSha256 = crypto.createHash('sha256').update(jsonBytes).digest('hex');
    const exportFilename = `firestore-backup-${stamp}.json.gz`;

    const exportFile = await drive.uploadOrUpdateFile({
      parentId: firestoreFolder.id,
      name: exportFilename,
      mimeType: 'application/gzip',
      buffer: gzipped,
      appProperties: {
        sha256,
        rawSha256,
        exportedAt: snapshot.exportedAt,
        projectId: snapshot.projectId,
        databaseId: snapshot.databaseId,
      },
    });
    entry.firestoreExportFilename = exportFilename;
    entry.firestoreExportFileId = exportFile.id;
    entry.firestoreExportSha256 = sha256;
    entry.firestoreExportBytes = gzipped.byteLength;
    entry.totalUploadedBytes += gzipped.byteLength;

    const manifestPayload = {
      version: 1,
      backupId: logId,
      exportedAt: snapshot.exportedAt,
      projectId: snapshot.projectId,
      databaseId: snapshot.databaseId,
      exportFileId: exportFile.id,
      exportFilename,
      gzipSha256: sha256,
      rawJsonSha256: rawSha256,
      gzipBytes: gzipped.byteLength,
      rawJsonBytes: jsonBytes.byteLength,
      counts: snapshot.counts,
    };
    const manifestBuffer = Buffer.from(JSON.stringify(manifestPayload, null, 2), 'utf8');
    const manifestFilename = `manifest-${stamp}.json`;
    await drive.uploadOrUpdateFile({
      parentId: firestoreFolder.id,
      name: manifestFilename,
      mimeType: 'application/json',
      buffer: manifestBuffer,
      appProperties: {
        targetFileId: exportFile.id,
        gzipSha256: sha256,
      },
    });
    entry.totalUploadedBytes += manifestBuffer.byteLength;

    // 2. Archive generated Tax Invoice PDFs (incremental by order signature)
    const existingInvoiceFiles = await drive.listFiles(invoicesFolder.id);
    const existingInvoiceByName = new Map(existingInvoiceFiles.map((f) => [f.name, f]));

    for (const ord of snapshot.collections.orders) {
      try {
        const invNumSafe = (ord.invoiceNumber || ord.orderNumber || ord.id)
          .replace(/[^a-zA-Z0-9_-]+/g, '-')
          .slice(0, 64);
        const pdfFilename = `Invoice-${invNumSafe}.pdf`;
        const signature = crypto
          .createHash('sha256')
          .update(
            JSON.stringify({
              id: ord.id,
              invoiceNumber: ord.invoiceNumber,
              invoiceDate: ord.invoiceDate,
              totalInr: ord.totalInr,
              gstInr: ord.gstInr,
              items: ord.items.length,
              updatedAt: ord.updatedAt,
            })
          )
          .digest('hex');

        const existing = existingInvoiceByName.get(pdfFilename);
        if (existing?.appProperties?.orderSignature === signature) {
          entry.invoicesSkippedCount += 1;
          continue;
        }

        const pdfBytes = await buildTaxInvoicePdf(
          ord as Order,
          snapshot.collections.settings.store,
          snapshot.collections.settings.website
        );
        const pdfBuffer = Buffer.from(pdfBytes);
        const pdfSha = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
        await drive.uploadOrUpdateFile({
          existingFileId: existing?.id,
          parentId: invoicesFolder.id,
          name: pdfFilename,
          mimeType: 'application/pdf',
          buffer: pdfBuffer,
          appProperties: {
            orderId: ord.id,
            invoiceNumber: ord.invoiceNumber || ord.orderNumber,
            orderSignature: signature,
            sha256: pdfSha,
          },
        });
        entry.invoicesArchivedCount += 1;
        entry.totalUploadedBytes += pdfBuffer.byteLength;
      } catch (err) {
        entry.errors.push(
          `Invoice ${ord.invoiceNumber || ord.id}: ${err instanceof Error ? err.message : 'PDF generation failed'}`
        );
      }
    }

    // 3. Archive business summary CSVs
    const dateStamp = new Date().toISOString().slice(0, 10);
    const existingDocs = await drive.listFiles(businessDocsFolder.id);
    const existingDocsByName = new Map(existingDocs.map((f) => [f.name, f]));

    const summaryDocs = [
      {
        name: `inventory-valuation-${dateStamp}.csv`,
        content: buildInventoryValuationCsv(snapshot),
      },
      {
        name: `gst-orders-summary-${dateStamp}.csv`,
        content: buildGstOrdersCsv(snapshot),
      },
    ];

    for (const docItem of summaryDocs) {
      try {
        const buf = Buffer.from(docItem.content, 'utf8');
        const docSha = crypto.createHash('sha256').update(buf).digest('hex');
        const prev = existingDocsByName.get(docItem.name);
        if (prev?.appProperties?.sha256 === docSha) continue;
        await drive.uploadOrUpdateFile({
          existingFileId: prev?.id,
          parentId: businessDocsFolder.id,
          name: docItem.name,
          mimeType: 'text/csv',
          buffer: buf,
          appProperties: { sha256: docSha },
        });
        entry.businessDocsArchivedCount += 1;
        entry.totalUploadedBytes += buf.byteLength;
      } catch (err) {
        entry.errors.push(
          `Business doc ${docItem.name}: ${err instanceof Error ? err.message : 'upload failed'}`
        );
      }
    }

    // 4. Archive actual files from Cloudflare R2 public & private buckets (or local fallback in dev)
    const [existingPublicDrive, existingPrivateDrive, existingCataloguesDrive] = await Promise.all([
      drive.listFiles(r2PublicFolder.id),
      drive.listFiles(r2PrivateFolder.id),
      drive.listFiles(cataloguesFolder.id),
    ]);
    const publicByKey = new Map(
      existingPublicDrive.map((f) => [f.appProperties?.storageKey || f.name, f])
    );
    const privateByKey = new Map(
      existingPrivateDrive.map((f) => [f.appProperties?.storageKey || f.name, f])
    );
    const catByKey = new Map(
      existingCataloguesDrive.map((f) => [f.appProperties?.storageKey || f.name, f])
    );

    const archiveSingleObject = async (paramsObj: {
      bucketType: 'public' | 'private';
      storageKey: string;
      buffer: Buffer;
      mimeType: string;
    }) => {
      const objSha = crypto.createHash('sha256').update(paramsObj.buffer).digest('hex');
      const flatName = paramsObj.storageKey.replace(/\//g, '__');

      const targetMap = paramsObj.bucketType === 'public' ? publicByKey : privateByKey;
      const targetFolderId =
        paramsObj.bucketType === 'public' ? r2PublicFolder.id : r2PrivateFolder.id;
      const existingDriveFile = targetMap.get(paramsObj.storageKey) || targetMap.get(flatName);

      if (existingDriveFile?.appProperties?.sha256 === objSha) {
        entry.r2SkippedUnchangedCount += 1;
      } else {
        await drive.uploadOrUpdateFile({
          existingFileId: existingDriveFile?.id,
          parentId: targetFolderId,
          name: flatName,
          mimeType: paramsObj.mimeType,
          buffer: paramsObj.buffer,
          appProperties: {
            storageKey: paramsObj.storageKey,
            bucketType: paramsObj.bucketType,
            sha256: objSha,
          },
        });
        if (paramsObj.bucketType === 'public') {
          entry.r2PublicFilesArchivedCount += 1;
        } else {
          entry.r2PrivateFilesArchivedCount += 1;
        }
        entry.totalUploadedBytes += paramsObj.buffer.byteLength;
      }

      // Mirror supplier catalogues into dedicated Catalogues/ folder as well
      if (paramsObj.bucketType === 'private' && paramsObj.storageKey.startsWith('catalogues/')) {
        const catName = path.basename(paramsObj.storageKey);
        const existingCat = catByKey.get(paramsObj.storageKey) || catByKey.get(catName);
        if (existingCat?.appProperties?.sha256 !== objSha) {
          await drive.uploadOrUpdateFile({
            existingFileId: existingCat?.id,
            parentId: cataloguesFolder.id,
            name: catName,
            mimeType: paramsObj.mimeType,
            buffer: paramsObj.buffer,
            appProperties: {
              storageKey: paramsObj.storageKey,
              sha256: objSha,
            },
          });
          entry.cataloguesArchivedCount += 1;
          entry.totalUploadedBytes += paramsObj.buffer.byteLength;
        }
      }
    };

    if (isR2Configured()) {
      const [pubObjects, privObjects] = await Promise.all([
        listR2BucketObjects('public'),
        listR2BucketObjects('private'),
      ]);

      for (const obj of pubObjects) {
        try {
          const downloaded = await getR2ObjectBuffer('public', obj.key);
          await archiveSingleObject({
            bucketType: 'public',
            storageKey: obj.key,
            buffer: downloaded.buffer,
            mimeType: downloaded.contentType || guessMimeFromName(obj.key),
          });
        } catch (err) {
          entry.errors.push(
            `R2 public object ${obj.key}: ${err instanceof Error ? err.message : 'backup failed'}`
          );
        }
      }

      for (const obj of privObjects) {
        try {
          const downloaded = await getR2ObjectBuffer('private', obj.key);
          await archiveSingleObject({
            bucketType: 'private',
            storageKey: obj.key,
            buffer: downloaded.buffer,
            mimeType: downloaded.contentType || guessMimeFromName(obj.key),
          });
        } catch (err) {
          entry.errors.push(
            `R2 private object ${obj.key}: ${err instanceof Error ? err.message : 'backup failed'}`
          );
        }
      }
    } else {
      // Dev fallback: archive local uploaded files if R2 isn't configured
      const localGroups: Array<{ bucketType: 'public' | 'private'; prefix: string; dir: string }> = [
        { bucketType: 'public', prefix: 'products', dir: PRODUCT_IMAGES_DIR },
        { bucketType: 'public', prefix: 'brand', dir: BRAND_ASSETS_DIR },
        { bucketType: 'private', prefix: 'catalogues', dir: CATALOGUE_DOCS_DIR },
        { bucketType: 'private', prefix: 'payment-proofs', dir: PAYMENT_PROOFS_DIR },
      ];
      for (const grp of localGroups) {
        if (!fs.existsSync(grp.dir)) continue;
        for (const fname of fs.readdirSync(grp.dir)) {
          const full = path.join(grp.dir, fname);
          if (!fs.statSync(full).isFile()) continue;
          try {
            const buf = fs.readFileSync(full);
            await archiveSingleObject({
              bucketType: grp.bucketType,
              storageKey: `${grp.prefix}/${fname}`,
              buffer: buf,
              mimeType: guessMimeFromName(fname),
            });
          } catch (err) {
            entry.errors.push(
              `Local file ${grp.prefix}/${fname}: ${err instanceof Error ? err.message : 'backup failed'}`
            );
          }
        }
      }
    }

    // 5. Retention policy: keep latest 30 daily database exports in Firestore-Exports/
    try {
      const allExports = await drive.listFiles(firestoreFolder.id);
      const dbArchives = allExports
        .filter((f) => f.name.endsWith('.json.gz'))
        .sort((a, b) =>
          String(b.createdTime || b.modifiedTime || '').localeCompare(
            String(a.createdTime || a.modifiedTime || '')
          )
        );
      if (dbArchives.length > 30) {
        const manifestsByTarget = new Map<string, DriveFileMeta>();
        for (const f of allExports) {
          if (f.name.startsWith('manifest-') && f.appProperties?.targetFileId) {
            manifestsByTarget.set(f.appProperties.targetFileId, f);
          }
        }
        for (const obsolete of dbArchives.slice(30)) {
          await drive.deleteFile(obsolete.id);
          const companionManifest = manifestsByTarget.get(obsolete.id);
          if (companionManifest) {
            await drive.deleteFile(companionManifest.id);
          }
        }
      }
    } catch (err) {
      entry.errors.push(
        `Retention cleanup: ${err instanceof Error ? err.message : 'failed'}`
      );
    }

    const completedAtMs = Date.now();
    entry.completedAt = new Date(completedAtMs).toISOString();
    entry.durationMs = completedAtMs - startedAtMs;
    entry.status = entry.errors.length > 0 ? 'partial' : 'completed';
    await store.saveBackupLog(entry);
    return entry;
  } catch (err) {
    const completedAtMs = Date.now();
    entry.completedAt = new Date(completedAtMs).toISOString();
    entry.durationMs = completedAtMs - startedAtMs;
    entry.status = 'failed';
    entry.errors.push(err instanceof Error ? err.message : 'Backup failed unexpectedly.');
    await store.saveBackupLog(entry);
    throw err;
  } finally {
    await store.releaseBackupLock(lockHolder).catch(() => {});
  }
}

export async function listDriveBackupFiles(): Promise<GoogleDriveBackupFileEntry[]> {
  const resolved = await resolveActiveDriveRefreshToken();
  const drive = getOAuthAdapter().createDriveAdapter(resolved.refreshToken);
  const about = await drive.getAbout();
  if (about.emailAddress.toLowerCase() !== REQUIRED_OWNER_DRIVE_EMAIL.toLowerCase()) {
    throw new DataStoreError(
      `Google Drive listing blocked: connected account (${about.emailAddress}) does not match ${REQUIRED_OWNER_DRIVE_EMAIL}.`,
      403
    );
  }

  const root = await drive.findFolder(DRIVE_ROOT_FOLDER_NAME);
  if (!root) return [];

  const subEntries = Object.values(DRIVE_SUBFOLDERS);
  const results: GoogleDriveBackupFileEntry[] = [];

  for (const subName of subEntries) {
    const folder = await drive.findFolder(subName, root.id);
    if (!folder) continue;
    const files = await drive.listFiles(folder.id);
    for (const f of files) {
      results.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType || 'application/octet-stream',
        sizeBytes: Number(f.size || 0),
        createdTime: f.createdTime || '',
        modifiedTime: f.modifiedTime || '',
        sha256: f.appProperties?.sha256 || f.appProperties?.gzipSha256,
        folderName: subName,
        webViewLink: f.webViewLink,
      });
    }
  }

  return results.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
}

export async function verifyAndPrepareDriveRestore(fileId: string): Promise<{
  fileId: string;
  filename: string;
  gzipSha256: string;
  rawJsonSha256: string;
  expectedSha256Matched: boolean;
  exportedAt: string;
  projectId: string;
  databaseId: string;
  counts: Record<string, number>;
  snapshot: FullBackupSnapshot;
}> {
  const resolved = await resolveActiveDriveRefreshToken();
  const drive = getOAuthAdapter().createDriveAdapter(resolved.refreshToken);
  const meta = await drive.getFileMeta(fileId);
  if (!meta) {
    throw new DataStoreError('Backup file not found on Google Drive.', 404);
  }
  const buffer = await drive.downloadFile(fileId);
  const gzipSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  let expectedMatched = true;
  if (meta.appProperties?.sha256) {
    expectedMatched = meta.appProperties.sha256 === gzipSha256;
    if (!expectedMatched) {
      throw new DataStoreError(
        `Backup checksum verification failed! Expected SHA-256 ${meta.appProperties.sha256}, got ${gzipSha256}.`,
        422
      );
    }
  }

  let jsonBuffer: Buffer;
  try {
    jsonBuffer = meta.name.endsWith('.gz') ? zlib.gunzipSync(buffer) : buffer;
  } catch (err) {
    throw new DataStoreError(
      `Failed to decompress backup archive: ${err instanceof Error ? err.message : 'invalid gzip'}`,
      422
    );
  }

  const rawJsonSha256 = crypto.createHash('sha256').update(jsonBuffer).digest('hex');
  if (meta.appProperties?.rawSha256 && meta.appProperties.rawSha256 !== rawJsonSha256) {
    throw new DataStoreError(
      'Decompressed JSON SHA-256 mismatch against backup metadata.',
      422
    );
  }

  let parsed: FullBackupSnapshot;
  try {
    parsed = JSON.parse(jsonBuffer.toString('utf8')) as FullBackupSnapshot;
  } catch {
    throw new DataStoreError('Backup archive does not contain valid JSON.', 422);
  }

  if (!parsed || parsed.version !== 1 || !parsed.collections || !Array.isArray(parsed.collections.products)) {
    throw new DataStoreError('Backup JSON structure is invalid or unsupported.', 422);
  }

  return {
    fileId: meta.id,
    filename: meta.name,
    gzipSha256,
    rawJsonSha256,
    expectedSha256Matched: expectedMatched,
    exportedAt: parsed.exportedAt,
    projectId: parsed.projectId,
    databaseId: parsed.databaseId,
    counts: parsed.counts || {},
    snapshot: parsed,
  };
}

export async function executeDriveRestore(
  fileId: string,
  opts?: { includeAdminAccounts?: boolean }
): Promise<{
  filename: string;
  exportedAt: string;
  gzipSha256: string;
  restoredCounts: Record<string, number>;
}> {
  const verified = await verifyAndPrepareDriveRestore(fileId);
  const { restoredCounts } = await getDataStore().restoreBusinessSnapshot(verified.snapshot, {
    includeAdminAccounts: opts?.includeAdminAccounts,
  });
  return {
    filename: verified.filename,
    exportedAt: verified.exportedAt,
    gzipSha256: verified.gzipSha256,
    restoredCounts,
  };
}

export function getBackupSchedulerInfo() {
  const inProcessEnabled =
    String(process.env.ENABLE_IN_PROCESS_BACKUP_SCHEDULER || '').toLowerCase() === 'true';
  const hour = Math.max(0, Math.min(23, Number(process.env.BACKUP_CRON_HOUR_UTC ?? 20)));
  const minute = Math.max(0, Math.min(59, Number(process.env.BACKUP_CRON_MINUTE_UTC ?? 30)));
  return {
    cronSecretConfigured: Boolean((process.env.CRON_BACKUP_SECRET || '').trim()),
    inProcessEnabled,
    cronTimeUtc: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} UTC`,
    hourUtc: hour,
    minuteUtc: minute,
  };
}

export function startInProcessBackupScheduler(): () => void {
  const info = getBackupSchedulerInfo();
  if (!info.inProcessEnabled) {
    return () => {};
  }

  let lastRunDateKey = '';
  const timer = setInterval(async () => {
    const now = new Date();
    const dateKey = now.toISOString().slice(0, 10);
    if (
      now.getUTCHours() === info.hourUtc &&
      now.getUTCMinutes() === info.minuteUtc &&
      lastRunDateKey !== dateKey
    ) {
      lastRunDateKey = dateKey;
      try {
        await runFullBackupToGoogleDrive({
          trigger: 'scheduled',
          triggeredBy: 'in_process_scheduler',
        });
      } catch (err) {
        console.error(
          'Scheduled in-process backup failed:',
          err instanceof Error ? err.message : err
        );
      }
    }
  }, 60_000);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return () => clearInterval(timer);
}
