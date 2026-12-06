import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tharun-cloud-verify-'));
process.env.NODE_ENV = 'development';
process.env.DATA_DIR = path.join(tempRoot, 'data');
process.env.UPLOADS_DIR = path.join(tempRoot, 'uploads');
process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.OWNER_DRIVE_EMAIL = 'vadlacharan2000@gmail.com';
process.env.R2_ACCOUNT_ID = 'test-account-id';
process.env.R2_ACCESS_KEY_ID = 'test-access-key';
process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.R2_PUBLIC_BUCKET = 'tharun-test-public';
process.env.R2_PUBLIC_BASE_URL = 'https://pub-test.r2.dev';
process.env.R2_PRIVATE_BUCKET = 'tharun-test-private';
// Ensure Firebase Admin isn't triggered in isolated local test
delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

async function main() {
  const { getDataStore } = await import('../server/dataStore.ts');
  const r2 = await import('../server/r2Storage.ts');
  const driveBackup = await import('../server/googleDriveBackup.ts');

  const store = getDataStore();
  await store.saveStoreSettingsRow({
    businessName: 'Tharun Scientifics',
    address: 'Kadapa',
    city: 'Kadapa',
    state: 'Andhra Pradesh',
    pinCode: '516001',
    phone: '+91 9000000000',
    email: 'info@tharunscientifics.in',
    openingHours: '9:30 AM - 7:00 PM',
    gstPercent: 18,
    freeDeliveryThresholdInr: 5000,
    standardDeliveryFeeInr: 150,
    codEnabled: true,
    quoteRequestEnabled: true,
    upiPaymentEnabled: true,
    upiQrUrl: '',
    upiId: 'tharun@upi',
    updatedAt: new Date().toISOString(),
  });
  await store.saveWebsiteContentRow({
    logoUrl: '',
    defaultTheme: 'light',
    aboutHeading: 'About Tharun Scientifics',
    aboutStory: 'Lab supplies',
    aboutHighlights: '',
    faqs: [],
    shippingPolicy: '',
    returnsPolicy: '',
    privacyPolicy: '',
    termsPolicy: '',
    updatedAt: new Date().toISOString(),
  });

  // 1. Test AES-256-GCM encryption & tamper rejection
  const sampleRefreshToken = '1//0gFakeSecretRefreshTokenNeverExpose_123456789';
  const encrypted = driveBackup.encryptRefreshToken(sampleRefreshToken);
  assert.notStrictEqual(encrypted.encryptedRefreshToken, sampleRefreshToken);
  assert.strictEqual(driveBackup.decryptRefreshToken(encrypted), sampleRefreshToken);

  assert.throws(() => {
    driveBackup.decryptRefreshToken({
      ...encrypted,
      authTag: Buffer.from(crypto.randomBytes(16)).toString('base64'),
    });
  }, 'Tampered authTag must throw');

  // 2. Fake in-memory R2 bucket transport
  const fakeR2Objects: Record<string, Record<string, { buffer: Buffer; contentType: string }>> = {
    'tharun-test-public': {
      'products/flask-500ml.png': {
        buffer: Buffer.from('PNG_FAKE_IMAGE_DATA_500ML'),
        contentType: 'image/png',
      },
    },
    'tharun-test-private': {
      'payment-proofs/ord-1-proof.png': {
        buffer: Buffer.from('PNG_FAKE_PAYMENT_PROOF'),
        contentType: 'image/png',
      },
      'catalogues/borosil-2026.pdf': {
        buffer: Buffer.from('%PDF-1.4\nFAKE_CATALOGUE'),
        contentType: 'application/pdf',
      },
    },
  };

  r2.setR2TestTransport({
    async send(command: unknown) {
      const cmd = command as { constructor?: { name?: string }; input?: Record<string, unknown> };
      const name = cmd?.constructor?.name || '';
      const input = cmd?.input || {};
      const bucket = String(input.Bucket || '');
      const key = String(input.Key || '');

      if (name === 'HeadBucketCommand') {
        if (!fakeR2Objects[bucket]) throw new Error('NoSuchBucket');
        return {};
      }
      if (name === 'ListObjectsV2Command') {
        const prefix = String(input.Prefix || '');
        const contents = Object.entries(fakeR2Objects[bucket] || {})
          .filter(([k]) => !prefix || k.startsWith(prefix))
          .map(([k, v]) => ({
            Key: k,
            Size: v.buffer.byteLength,
            LastModified: new Date(),
            ETag: `"${crypto.createHash('md5').update(v.buffer).digest('hex')}"`,
          }));
        return { Contents: contents, IsTruncated: false };
      }
      if (name === 'GetObjectCommand') {
        const obj = fakeR2Objects[bucket]?.[key];
        if (!obj) throw new Error('NoSuchKey');
        return { Body: obj.buffer, ContentType: obj.contentType };
      }
      if (name === 'HeadObjectCommand') {
        if (!fakeR2Objects[bucket]?.[key]) throw new Error('NotFound');
        return {};
      }
      if (name === 'PutObjectCommand') {
        fakeR2Objects[bucket] = fakeR2Objects[bucket] || {};
        fakeR2Objects[bucket][key] = {
          buffer: Buffer.from(input.Body as Buffer),
          contentType: String(input.ContentType || 'application/octet-stream'),
        };
        return {};
      }
      throw new Error(`Unexpected R2 command in test: ${name}`);
    },
  });

  const r2Health = await r2.checkAllR2Health();
  assert.strictEqual(r2Health.publicBucket.accessible, true);
  assert.strictEqual(r2Health.publicBucket.objectCount, 1);
  assert.strictEqual(r2Health.privateBucket.accessible, true);
  assert.strictEqual(r2Health.privateBucket.objectCount, 2);

  // 3. Fake Drive + OAuth transport testing non-owner rejection and owner acceptance
  interface FakeDriveItem {
    id: string;
    name: string;
    mimeType: string;
    parentId?: string;
    buffer?: Buffer;
    appProperties?: Record<string, string>;
    createdTime: string;
    modifiedTime: string;
  }
  const driveItems = new Map<string, FakeDriveItem>();
  let nextDriveSeq = 1;
  const revokedTokens: string[] = [];
  let simulatedLoginEmail = 'attacker@gmail.com';

  const makeDriveAdapter = (ownerEmail: string) => ({
    async getAbout() {
      return {
        emailAddress: ownerEmail,
        storageQuota: {
          limitBytes: 5 * 1024 * 1024 * 1024 * 1024,
          usageBytes: 1024 * 1024,
          usageInDriveBytes: 1024 * 1024,
        },
      };
    },
    async findFolder(name: string, parentId?: string) {
      for (const item of driveItems.values()) {
        if (
          item.mimeType === 'application/vnd.google-apps.folder' &&
          item.name === name &&
          (parentId ? item.parentId === parentId : !item.parentId)
        ) {
          return {
            id: item.id,
            name: item.name,
            mimeType: item.mimeType,
            webViewLink: `https://drive.google.com/drive/folders/${item.id}`,
          };
        }
      }
      return null;
    },
    async createFolder(name: string, parentId?: string) {
      const id = `fld-${nextDriveSeq++}`;
      const now = new Date().toISOString();
      driveItems.set(id, {
        id,
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parentId,
        createdTime: now,
        modifiedTime: now,
      });
      return {
        id,
        name,
        mimeType: 'application/vnd.google-apps.folder',
        webViewLink: `https://drive.google.com/drive/folders/${id}`,
      };
    },
    async listFiles(parentId: string) {
      return Array.from(driveItems.values())
        .filter((it) => it.parentId === parentId && it.mimeType !== 'application/vnd.google-apps.folder')
        .map((it) => ({
          id: it.id,
          name: it.name,
          mimeType: it.mimeType,
          size: it.buffer?.byteLength || 0,
          createdTime: it.createdTime,
          modifiedTime: it.modifiedTime,
          appProperties: it.appProperties,
          webViewLink: `https://drive.google.com/file/d/${it.id}/view`,
        }));
    },
    async uploadOrUpdateFile(params: {
      existingFileId?: string;
      parentId: string;
      name: string;
      mimeType: string;
      buffer: Buffer;
      appProperties?: Record<string, string>;
    }) {
      const id = params.existingFileId || `fil-${nextDriveSeq++}`;
      const now = new Date().toISOString();
      const prev = driveItems.get(id);
      driveItems.set(id, {
        id,
        name: params.name,
        mimeType: params.mimeType,
        parentId: params.parentId,
        buffer: Buffer.from(params.buffer),
        appProperties: params.appProperties,
        createdTime: prev?.createdTime || now,
        modifiedTime: now,
      });
      return {
        id,
        name: params.name,
        mimeType: params.mimeType,
        size: params.buffer.byteLength,
        createdTime: prev?.createdTime || now,
        modifiedTime: now,
        appProperties: params.appProperties,
      };
    },
    async downloadFile(fileId: string) {
      const item = driveItems.get(fileId);
      if (!item?.buffer) throw new Error('File not found');
      return Buffer.from(item.buffer);
    },
    async deleteFile(fileId: string) {
      driveItems.delete(fileId);
    },
    async getFileMeta(fileId: string) {
      const it = driveItems.get(fileId);
      if (!it) return null;
      return {
        id: it.id,
        name: it.name,
        mimeType: it.mimeType,
        size: it.buffer?.byteLength || 0,
        createdTime: it.createdTime,
        modifiedTime: it.modifiedTime,
        appProperties: it.appProperties,
      };
    },
  });

  driveBackup.setDriveClientFactoryForTesting(
    {
      generateAuthUrl(state: string) {
        return `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`;
      },
      async exchangeCode() {
        return { accessToken: 'fake-access', refreshToken: sampleRefreshToken };
      },
      async getVerifiedUserEmail() {
        return { email: simulatedLoginEmail, verifiedEmail: true };
      },
      async revokeToken(token: string) {
        revokedTokens.push(token);
      },
      createDriveAdapter() {
        return makeDriveAdapter(simulatedLoginEmail);
      },
    },
    { retryBaseDelayMs: 5 }
  );

  // Reject non-owner Google account and revoke token
  const badUrlRes = await driveBackup.createGoogleDriveAuthUrl('admin@tharunscientifics.in');
  const badState = new URL(badUrlRes.authUrl).searchParams.get('state') || '';
  await assert.rejects(
    () => driveBackup.handleGoogleDriveOAuthCallback({ code: 'bad-code', state: badState }),
    /restricted strictly to vadlacharan2000@gmail\.com/i
  );
  assert.strictEqual(revokedTokens.length, 1, 'Non-owner token must be immediately revoked');
  assert.strictEqual(await store.getGoogleDriveAuthRecord(), null, 'No record may be saved for non-owner');

  // Accept exact owner account vadlacharan2000@gmail.com
  simulatedLoginEmail = 'vadlacharan2000@gmail.com';
  const goodUrlRes = await driveBackup.createGoogleDriveAuthUrl('admin@tharunscientifics.in');
  const goodState = new URL(goodUrlRes.authUrl).searchParams.get('state') || '';
  const connected = await driveBackup.handleGoogleDriveOAuthCallback({
    code: 'good-code',
    state: goodState,
  });
  assert.strictEqual(connected.connectedEmail, 'vadlacharan2000@gmail.com');

  const summary = await driveBackup.getGoogleDriveConnectionSummary();
  assert.strictEqual(summary.connected, true);
  assert.strictEqual(summary.connectedEmail, 'vadlacharan2000@gmail.com');
  assert.strictEqual(
    JSON.stringify(summary).includes(sampleRefreshToken),
    false,
    'Refresh token must NEVER appear in connection summary'
  );

  // 4. Add a sample verified product, run full backup, verify skip-unchanged & checksum restore
  const nowIso = new Date().toISOString();
  await store.upsertProductRow({
    id: 'prod-verify-1',
    slug: 'borosilicate-conical-flask-500ml',
    sku: 'TS-VFY-01',
    barcode: 'TSVFY01',
    hsnCode: '70179090',
    name: 'Borosilicate Conical Flask 500ml',
    categoryId: 'glassware',
    categoryName: 'Glassware',
    brand: 'Borosil',
    priceInr: 450,
    mrpInr: 500,
    gstRate: 18,
    deliveryChargeInr: 0,
    freeDelivery: true,
    stockQuantity: 12,
    availability: 'in_stock',
    packagingSize: '500 ml',
    description: 'Verified test flask',
    safetyClass: 'standard',
    requiresDocumentation: false,
    images: [],
    keywords: ['flask', 'borosil'],
    specifications: {},
    isSampleData: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  const backup1 = await driveBackup.runFullBackupToGoogleDrive({
    trigger: 'manual',
    triggeredBy: 'verify-script',
  });
  assert.strictEqual(backup1.status, 'completed');
  assert.strictEqual(backup1.r2PublicFilesArchivedCount, 1);
  assert.strictEqual(backup1.r2PrivateFilesArchivedCount, 2);
  assert.strictEqual(backup1.cataloguesArchivedCount, 1);
  assert.ok(backup1.firestoreExportFileId, 'Firestore export file ID must be recorded');

  // Second run skips unchanged R2 objects
  const backup2 = await driveBackup.runFullBackupToGoogleDrive({
    trigger: 'scheduled',
    triggeredBy: 'cron-endpoint',
  });
  assert.strictEqual(backup2.status, 'completed');
  assert.strictEqual(backup2.r2PublicFilesArchivedCount, 0);
  assert.strictEqual(backup2.r2PrivateFilesArchivedCount, 0);
  assert.strictEqual(backup2.r2SkippedUnchangedCount, 3);

  // Delete product locally then restore from backup1 snapshot
  await store.deleteProductRow('prod-verify-1');
  assert.strictEqual(await store.getProductById('prod-verify-1'), null);

  const verifiedPreview = await driveBackup.verifyAndPrepareDriveRestore(
    backup1.firestoreExportFileId!
  );
  assert.strictEqual(verifiedPreview.expectedSha256Matched, true);
  assert.strictEqual(verifiedPreview.counts.products, 1);

  await driveBackup.executeDriveRestore(backup1.firestoreExportFileId!);
  const restoredProduct = await store.getProductById('prod-verify-1');
  assert.ok(restoredProduct, 'Product must exist after snapshot restore');
  assert.strictEqual(restoredProduct?.name, 'Borosilicate Conical Flask 500ml');

  // Corrupted snapshot checksum rejection test
  const exportedItem = driveItems.get(backup1.firestoreExportFileId!);
  assert.ok(exportedItem?.buffer);
  exportedItem!.buffer = Buffer.from('corrupted-gzip-bytes');
  await assert.rejects(
    () => driveBackup.verifyAndPrepareDriveRestore(backup1.firestoreExportFileId!),
    /checksum verification failed/i
  );

  // Clean up test transport overrides and temp directory
  driveBackup.setDriveClientFactoryForTesting(null);
  r2.setR2TestTransport(null);
  fs.rmSync(tempRoot, { recursive: true, force: true });

  console.log('ALL CLOUD STORAGE, ENCRYPTION, OAUTH OWNER LOCK, BACKUP & RESTORE TESTS PASSED');
}

main().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
