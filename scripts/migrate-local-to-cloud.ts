import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { exportSqliteGenuineSnapshot } from '../server/dataStore.ts';
import {
  BRAND_ASSETS_DIR,
  CATALOGUE_DOCS_DIR,
  PAYMENT_PROOFS_DIR,
  PRODUCT_IMAGES_DIR,
} from '../server/catalogueImport.ts';
import {
  getAdminFirestore,
  getConfiguredDatabaseId,
  getConfiguredProjectId,
  isFirebaseAdminConfigured,
} from '../server/firebaseAdmin.ts';
import { FirestoreDataStore, type FirestoreLike } from '../server/firestoreDb.ts';
import {
  getR2Config,
  isR2Configured,
  r2ObjectExists,
  uploadPrivateFileToR2,
  uploadPublicAssetToR2,
} from '../server/r2Storage.ts';

function guessMimeFromExt(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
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
    case '.bmp':
      return 'image/bmp';
    case '.ico':
      return 'image/x-icon';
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

function listFilesSafe(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const includeTestOrders = args.has('--include-test-orders');

  console.log('=== Tharun Scientifics Local SQLite & Disk -> Firestore + Cloudflare R2 Migration ===');
  console.log(`Mode: ${dryRun ? 'DRY RUN (no cloud writes)' : 'LIVE MIGRATION'}`);
  console.log(`Test customers & orders: ${includeTestOrders ? 'INCLUDED' : 'EXCLUDED (fresh start)'}`);

  if (!dryRun && !isFirebaseAdminConfigured()) {
    throw new Error(
      'Firebase Admin SDK credentials are not configured. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON) before running live migration.'
    );
  }
  if (!dryRun && !isR2Configured()) {
    throw new Error(
      'Cloudflare R2 credentials are not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_BUCKET, R2_PUBLIC_BASE_URL, and R2_PRIVATE_BUCKET before running live migration.'
    );
  }

  const snapshot = await exportSqliteGenuineSnapshot(includeTestOrders);
  console.log('SQLite genuine snapshot counts:', snapshot.counts);

  const r2Cfg = getR2Config();
  const urlRewriteMap = new Map<string, string>();
  const assetStorageMap = new Map<string, { storageKey: string; bucketType: 'public' | 'private' }>();

  const productImageFiles = listFilesSafe(PRODUCT_IMAGES_DIR);
  const brandAssetFiles = listFilesSafe(BRAND_ASSETS_DIR);
  const catalogueFiles = listFilesSafe(CATALOGUE_DOCS_DIR);
  const proofFiles = includeTestOrders ? listFilesSafe(PAYMENT_PROOFS_DIR) : [];

  let uploadedPublic = 0;
  let skippedPublic = 0;
  let uploadedPrivate = 0;
  let skippedPrivate = 0;

  // 1. Public product images & brand assets
  const publicBatches: Array<{ folder: 'products' | 'brand'; dir: string; files: string[] }> = [
    { folder: 'products', dir: PRODUCT_IMAGES_DIR, files: productImageFiles },
    { folder: 'brand', dir: BRAND_ASSETS_DIR, files: brandAssetFiles },
  ];

  for (const group of publicBatches) {
    for (const filename of group.files) {
      const localUrl = `/uploads/${group.folder}/${filename}`;
      const storageKey = `${group.folder}/${filename}`;
      const targetUrl = r2Cfg.publicBaseUrl ? `${r2Cfg.publicBaseUrl}/${storageKey}` : localUrl;
      urlRewriteMap.set(localUrl, targetUrl);
      assetStorageMap.set(localUrl, { storageKey, bucketType: 'public' });

      if (dryRun) {
        console.log(`[DRY RUN] Public R2 upload: ${localUrl} -> r2://${r2Cfg.publicBucket || '<public>'}/${storageKey}`);
        continue;
      }

      const exists = await r2ObjectExists('public', storageKey);
      if (exists) {
        skippedPublic += 1;
        continue;
      }
      const buffer = fs.readFileSync(path.join(group.dir, filename));
      await uploadPublicAssetToR2({
        storageKey,
        buffer,
        contentType: guessMimeFromExt(filename),
      });
      uploadedPublic += 1;
    }
  }

  // 2. Private supplier catalogues
  for (const filename of catalogueFiles) {
    const localUrl = `/uploads/catalogues/${filename}`;
    const storageKey = `catalogues/${filename}`;
    assetStorageMap.set(localUrl, { storageKey, bucketType: 'private' });

    if (dryRun) {
      console.log(`[DRY RUN] Private R2 upload: ${localUrl} -> r2://${r2Cfg.privateBucket || '<private>'}/${storageKey}`);
      continue;
    }

    const exists = await r2ObjectExists('private', storageKey);
    if (exists) {
      skippedPrivate += 1;
      continue;
    }
    const buffer = fs.readFileSync(path.join(CATALOGUE_DOCS_DIR, filename));
    await uploadPrivateFileToR2({
      storageKey,
      buffer,
      contentType: guessMimeFromExt(filename),
    });
    uploadedPrivate += 1;
  }

  // 3. Private payment proofs (only if --include-test-orders)
  const migratedProofKeys = new Set<string>();
  for (const ord of snapshot.collections.orders) {
    const rawProof = ord.paymentProofFile;
    if (!rawProof || rawProof.startsWith('payment-proofs/')) continue;
    if (!proofFiles.includes(rawProof)) continue;
    const storageKey = `payment-proofs/${rawProof}`;
    ord.paymentProofFile = storageKey;
    ord.paymentProofUrl = `/api/orders/${ord.id}/payment-proof`;
    migratedProofKeys.add(rawProof);
    if (dryRun) {
      console.log(`[DRY RUN] Private proof upload: ${rawProof} -> r2://${r2Cfg.privateBucket || '<private>'}/${storageKey}`);
      continue;
    }
    const exists = await r2ObjectExists('private', storageKey);
    if (!exists) {
      const buffer = fs.readFileSync(path.join(PAYMENT_PROOFS_DIR, rawProof));
      await uploadPrivateFileToR2({
        storageKey,
        buffer,
        contentType: guessMimeFromExt(rawProof),
      });
      uploadedPrivate += 1;
    } else {
      skippedPrivate += 1;
    }
  }

  // 4. Rewrite URLs inside genuine snapshot records
  const rewriteUrl = (val?: string): string => {
    const clean = String(val || '').trim();
    if (!clean) return '';
    return urlRewriteMap.get(clean) || clean;
  };

  snapshot.collections.products = snapshot.collections.products.map((p) => ({
    ...p,
    images: (p.images || []).map((img) => rewriteUrl(img)).filter(Boolean),
  }));

  snapshot.collections.uploaded_assets = snapshot.collections.uploaded_assets.map((asset) => {
    const mapped = assetStorageMap.get(asset.fileUrl);
    return {
      ...asset,
      fileUrl: rewriteUrl(asset.fileUrl),
      storageKey: asset.storageKey || mapped?.storageKey,
      bucketType: asset.bucketType || mapped?.bucketType || 'local',
    };
  });

  snapshot.collections.catalogue_documents = snapshot.collections.catalogue_documents.map((doc) => {
    const mapped = assetStorageMap.get(doc.fileUrl);
    if (!mapped) return doc;
    return {
      ...doc,
      storageKey: doc.storageKey || mapped.storageKey,
      bucketType: 'private',
      fileUrl: `/api/admin/catalogue-documents/${doc.id}/file`,
    };
  });

  if (snapshot.collections.settings?.store) {
    const st = snapshot.collections.settings.store;
    st.upiQrUrl = rewriteUrl(st.upiQrUrl);
    st.invoiceQrUrl = rewriteUrl(st.invoiceQrUrl);
    st.invoiceStampUrl = rewriteUrl(st.invoiceStampUrl);
    st.invoiceSignatureUrl = rewriteUrl(st.invoiceSignatureUrl);
  }
  if (snapshot.collections.settings?.website) {
    const wc = snapshot.collections.settings.website;
    wc.logoUrl = rewriteUrl(wc.logoUrl);
  }

  if (dryRun) {
    console.log('\nDry run completed successfully. Local files and SQLite database were not modified.');
    return;
  }

  const firestoreStore = new FirestoreDataStore(
    getAdminFirestore() as unknown as FirestoreLike
  );
  const { restoredCounts } = await firestoreStore.restoreBusinessSnapshot(snapshot, {
    includeAdminAccounts: true,
  });

  // Verification readback
  const [verifiedProducts, verifiedCategories] = await Promise.all([
    firestoreStore.listProducts(),
    firestoreStore.listCategories(),
  ]);

  console.log('\n=== Cloud Migration Summary ===');
  console.log(`Target Firebase Project: ${getConfiguredProjectId()} (database: ${getConfiguredDatabaseId()})`);
  console.log(`R2 Public Objects: uploaded=${uploadedPublic}, skippedExisting=${skippedPublic}`);
  console.log(`R2 Private Objects: uploaded=${uploadedPrivate}, skippedExisting=${skippedPrivate}`);
  console.log('Firestore restored counts:', restoredCounts);
  console.log(
    `Firestore live readback check: products=${verifiedProducts.length}, categories=${verifiedCategories.length}`
  );
  console.log('Local SQLite DB and uploads/ folder were preserved untouched as offline safety backup.');
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
