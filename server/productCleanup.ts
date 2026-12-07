import crypto from 'crypto';
import type {
  Product,
  R2CleanupTask,
  R2ObjectTarget,
  R2SkippedSharedObject,
} from '../src/types/store.ts';
import { getDataStore, type UploadedAssetWithStorageKey } from './dataStore.ts';
import {
  deleteR2Object,
  resolvePublicR2UrlToStorageKey,
  sanitizeStorageKey,
} from './r2Storage.ts';

const RESERVED_SYSTEM_PREFIXES = [
  'invoices/',
  'payment-proofs/',
  'catalogues/',
  'brand/',
];

export interface SynchronizedProductDeleteResult {
  ok: boolean;
  status: 'deleted' | 'pending_r2_cleanup' | 'not_found';
  productId: string;
  productName: string;
  productSku: string;
  deletedObjects: R2ObjectTarget[];
  skippedSharedObjects: R2SkippedSharedObject[];
  failedObjects: R2ObjectTarget[];
  deletedAssetIds: string[];
  task?: R2CleanupTask;
  error?: string;
}

function canonicalKey(bucketType: 'public' | 'private', storageKey: string): string {
  return `${bucketType}:${storageKey}`;
}

function parseR2ProtocolUrl(raw: string): { bucketType: 'public' | 'private'; storageKey: string } | null {
  const trimmed = String(raw || '').trim();
  const match = trimmed.match(/^r2:\/\/(public|private)\/(.+)$/i);
  if (!match) return null;
  try {
    return {
      bucketType: match[1].toLowerCase() as 'public' | 'private',
      storageKey: sanitizeStorageKey(match[2].split('?')[0].split('#')[0]),
    };
  } catch {
    return null;
  }
}

function looksLikeAssetReference(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  return (
    /^https?:\/\//i.test(trimmed) ||
    /^r2:\/\/(public|private)\//i.test(trimmed) ||
    trimmed.startsWith('/api/') ||
    trimmed.startsWith('/uploads/')
  );
}

function extractProductReferenceStrings(product: Product): string[] {
  const refs: string[] = [];
  if (Array.isArray(product.images)) {
    for (const img of product.images) {
      if (typeof img === 'string' && img.trim()) {
        refs.push(img.trim());
      }
    }
  }
  if (product.specifications && typeof product.specifications === 'object') {
    for (const val of Object.values(product.specifications)) {
      if (looksLikeAssetReference(val)) {
        refs.push(val.trim());
      }
    }
  }
  return Array.from(new Set(refs));
}

function resolveRefToR2Target(
  rawRef: string,
  assetsByUrl: Map<string, UploadedAssetWithStorageKey>,
  assetsByCanonical: Map<string, UploadedAssetWithStorageKey>
): R2ObjectTarget | null {
  const clean = String(rawRef || '').trim();
  if (!clean) return null;

  const assetMatch = assetsByUrl.get(clean);
  if (
    assetMatch &&
    assetMatch.storageKey &&
    (assetMatch.bucketType === 'public' || assetMatch.bucketType === 'private')
  ) {
    try {
      const storageKey = sanitizeStorageKey(assetMatch.storageKey);
      return {
        bucketType: assetMatch.bucketType,
        storageKey,
        sourceUrl: clean,
        assetId: assetMatch.id,
      };
    } catch {
      // fall through to URL resolution
    }
  }

  const r2Proto = parseR2ProtocolUrl(clean);
  if (r2Proto) {
    const matchedAsset = assetsByCanonical.get(canonicalKey(r2Proto.bucketType, r2Proto.storageKey));
    return {
      bucketType: r2Proto.bucketType,
      storageKey: r2Proto.storageKey,
      sourceUrl: clean,
      assetId: matchedAsset?.id,
    };
  }

  const publicKey = resolvePublicR2UrlToStorageKey(clean);
  if (publicKey) {
    const matchedAsset = assetsByCanonical.get(canonicalKey('public', publicKey));
    return {
      bucketType: 'public',
      storageKey: publicKey,
      sourceUrl: clean,
      assetId: matchedAsset?.id,
    };
  }

  return null;
}

interface SharedReferenceIndex {
  sharedKeys: Map<string, string>; // canonicalKey -> human-readable reason
  sharedUrls: Map<string, string>; // raw trimmed url -> reason
}

async function buildSharedReferenceIndex(excludeProductId: string): Promise<SharedReferenceIndex> {
  const store = getDataStore();
  const [
    products,
    settings,
    websiteContent,
    catalogueDocs,
    uploadedAssets,
    orders,
    offlineSales,
  ] = await Promise.all([
    store.listProducts(),
    store.getStoreSettingsRow(),
    store.getWebsiteContentRow(),
    store.listCatalogueDocuments(),
    store.listUploadedAssets(),
    store.listOrders(),
    store.listOfflineSales(500),
  ]);

  const assetsByUrl = new Map<string, UploadedAssetWithStorageKey>();
  const assetsByCanonical = new Map<string, UploadedAssetWithStorageKey>();
  for (const asset of uploadedAssets) {
    if (asset.fileUrl) {
      assetsByUrl.set(asset.fileUrl.trim(), asset);
    }
    if (asset.storageKey && (asset.bucketType === 'public' || asset.bucketType === 'private')) {
      try {
        const cleanKey = sanitizeStorageKey(asset.storageKey);
        assetsByCanonical.set(canonicalKey(asset.bucketType, cleanKey), asset);
      } catch {
        // ignore invalid key
      }
    }
  }

  const sharedKeys = new Map<string, string>();
  const sharedUrls = new Map<string, string>();

  const registerRef = (rawRef: string | undefined | null, reason: string) => {
    const clean = String(rawRef || '').trim();
    if (!clean) return;
    if (!sharedUrls.has(clean)) {
      sharedUrls.set(clean, reason);
    }
    const target = resolveRefToR2Target(clean, assetsByUrl, assetsByCanonical);
    if (target) {
      const ck = canonicalKey(target.bucketType, target.storageKey);
      if (!sharedKeys.has(ck)) {
        sharedKeys.set(ck, reason);
      }
    }
  };

  const registerDirectKey = (
    bucketType: 'public' | 'private' | undefined,
    storageKey: string | undefined,
    reason: string
  ) => {
    if (!storageKey || (bucketType !== 'public' && bucketType !== 'private')) return;
    try {
      const ck = canonicalKey(bucketType, sanitizeStorageKey(storageKey));
      if (!sharedKeys.has(ck)) {
        sharedKeys.set(ck, reason);
      }
    } catch {
      // ignore invalid key
    }
  };

  // 1. Other products in catalogue
  for (const prod of products) {
    if (prod.id === excludeProductId) continue;
    const refs = extractProductReferenceStrings(prod);
    for (const ref of refs) {
      registerRef(ref, `Referenced by active product ${prod.name} (${prod.sku})`);
    }
  }

  // 2. Store & Website brand / invoice / QR assets
  registerRef(settings.upiQrUrl, 'Referenced by store UPI QR settings');
  registerRef(settings.invoiceQrUrl, 'Referenced by store invoice QR settings');
  registerRef(settings.invoiceStampUrl, 'Referenced by store invoice stamp settings');
  registerRef(settings.invoiceSignatureUrl, 'Referenced by store invoice signature settings');
  registerRef(websiteContent.logoUrl, 'Referenced by website header logo');

  // 3. Non-product uploaded_assets (logos, UPI QR, stamps, signatures) & supplier catalogue documents
  for (const asset of uploadedAssets) {
    if (asset.kind !== 'product_image') {
      registerRef(asset.fileUrl, `Protected ${asset.kind} media asset`);
      if (asset.bucketType === 'public' || asset.bucketType === 'private') {
        registerDirectKey(asset.bucketType, asset.storageKey, `Protected ${asset.kind} media asset`);
      }
    }
  }

  for (const doc of catalogueDocs) {
    registerRef(doc.fileUrl, `Protected supplier catalogue document (${doc.filename})`);
    if (doc.bucketType === 'public' || doc.bucketType === 'private') {
      registerDirectKey(
        doc.bucketType,
        doc.storageKey,
        `Protected supplier catalogue document (${doc.filename})`
      );
    }
  }

  // 4. Historical orders (payment proofs) & offline sales (archived invoices)
  for (const ord of orders) {
    if (ord.paymentProofFile) {
      registerDirectKey('private', ord.paymentProofFile, `Protected payment proof for order ${ord.orderNumber}`);
    }
  }
  for (const sale of offlineSales) {
    if (sale.invoicePdfStorageKey) {
      registerDirectKey('private', sale.invoicePdfStorageKey, `Protected invoice archive for sale ${sale.receiptNumber}`);
    }
  }

  return { sharedKeys, sharedUrls };
}

function getProtectedReason(
  target: R2ObjectTarget,
  shared: SharedReferenceIndex
): string | null {
  const ck = canonicalKey(target.bucketType, target.storageKey);
  if (shared.sharedKeys.has(ck)) {
    return shared.sharedKeys.get(ck)!;
  }
  if (target.sourceUrl && shared.sharedUrls.has(target.sourceUrl.trim())) {
    return shared.sharedUrls.get(target.sourceUrl.trim())!;
  }
  const lowerKey = target.storageKey.toLowerCase();
  for (const prefix of RESERVED_SYSTEM_PREFIXES) {
    if (lowerKey.startsWith(prefix)) {
      return `Protected ${prefix.replace('/', '')} storage prefix`;
    }
  }
  return null;
}

function dedupeTargets(list: R2ObjectTarget[]): R2ObjectTarget[] {
  const map = new Map<string, R2ObjectTarget>();
  for (const item of list) {
    try {
      const cleanKey = sanitizeStorageKey(item.storageKey);
      const ck = canonicalKey(item.bucketType, cleanKey);
      const existing = map.get(ck);
      if (!existing) {
        map.set(ck, { ...item, storageKey: cleanKey });
      } else {
        map.set(ck, {
          ...existing,
          sourceUrl: existing.sourceUrl || item.sourceUrl,
          assetId: existing.assetId || item.assetId,
          lastError: item.lastError || existing.lastError,
        });
      }
    } catch {
      // skip invalid target
    }
  }
  return Array.from(map.values());
}

function dedupeSkipped(list: R2SkippedSharedObject[]): R2SkippedSharedObject[] {
  const map = new Map<string, R2SkippedSharedObject>();
  for (const item of list) {
    map.set(canonicalKey(item.bucketType, item.storageKey), item);
  }
  return Array.from(map.values());
}

async function gatherCandidatesForProduct(
  product: Product,
  uploadedAssets: UploadedAssetWithStorageKey[],
  priorPendingObjects: R2ObjectTarget[] = []
): Promise<R2ObjectTarget[]> {
  const assetsByUrl = new Map<string, UploadedAssetWithStorageKey>();
  const assetsByCanonical = new Map<string, UploadedAssetWithStorageKey>();
  for (const asset of uploadedAssets) {
    if (asset.fileUrl) {
      assetsByUrl.set(asset.fileUrl.trim(), asset);
    }
    if (asset.storageKey && (asset.bucketType === 'public' || asset.bucketType === 'private')) {
      try {
        const cleanKey = sanitizeStorageKey(asset.storageKey);
        assetsByCanonical.set(canonicalKey(asset.bucketType, cleanKey), asset);
      } catch {
        // ignore invalid key
      }
    }
  }

  const candidates: R2ObjectTarget[] = [...priorPendingObjects];
  const productRefs = extractProductReferenceStrings(product);
  for (const ref of productRefs) {
    const target = resolveRefToR2Target(ref, assetsByUrl, assetsByCanonical);
    if (target) {
      candidates.push(target);
    }
  }

  // Also include any uploaded_asset stored directly under a product-scoped prefix `products/<productId>/`
  const scopedPrefix = `products/${product.id}/`;
  for (const asset of uploadedAssets) {
    if (
      asset.storageKey &&
      (asset.bucketType === 'public' || asset.bucketType === 'private')
    ) {
      try {
        const cleanKey = sanitizeStorageKey(asset.storageKey);
        if (cleanKey.startsWith(scopedPrefix)) {
          candidates.push({
            bucketType: asset.bucketType,
            storageKey: cleanKey,
            sourceUrl: asset.fileUrl,
            assetId: asset.id,
          });
        }
      } catch {
        // ignore invalid key
      }
    }
  }

  return dedupeTargets(candidates);
}

async function executeR2TargetsCleanup(params: {
  targets: R2ObjectTarget[];
  shared: SharedReferenceIndex;
  uploadedAssets: UploadedAssetWithStorageKey[];
}): Promise<{
  deletedObjects: R2ObjectTarget[];
  skippedSharedObjects: R2SkippedSharedObject[];
  failedObjects: R2ObjectTarget[];
  deletedAssetIds: string[];
}> {
  const store = getDataStore();
  const deletedObjects: R2ObjectTarget[] = [];
  const skippedSharedObjects: R2SkippedSharedObject[] = [];
  const failedObjects: R2ObjectTarget[] = [];
  const deletedAssetIds: string[] = [];

  for (const target of params.targets) {
    const protectedReason = getProtectedReason(target, params.shared);
    if (protectedReason) {
      skippedSharedObjects.push({
        bucketType: target.bucketType,
        storageKey: target.storageKey,
        reason: protectedReason,
      });
      continue;
    }

    try {
      await deleteR2Object(target.bucketType, target.storageKey);
      deletedObjects.push({
        bucketType: target.bucketType,
        storageKey: target.storageKey,
        sourceUrl: target.sourceUrl,
        assetId: target.assetId,
      });

      // Clean up matching unshared uploaded_assets metadata rows once R2 object is removed
      const matchingAssets = params.uploadedAssets.filter((a) => {
        if (a.id === target.assetId) return true;
        if (a.storageKey && a.bucketType === target.bucketType) {
          try {
            if (sanitizeStorageKey(a.storageKey) === target.storageKey) return true;
          } catch {
            // ignore malformed storageKey
          }
        }
        return Boolean(target.sourceUrl && a.fileUrl?.trim() === target.sourceUrl.trim());
      });

      for (const asset of matchingAssets) {
        if (asset.kind !== 'product_image') continue;
        const assetUrlShared = asset.fileUrl && params.shared.sharedUrls.has(asset.fileUrl.trim());
        if (assetUrlShared) continue;
        await store.deleteUploadedAsset(asset.id);
        deletedAssetIds.push(asset.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloudflare R2 delete request failed.';
      failedObjects.push({
        ...target,
        lastError: msg,
      });
    }
  }

  return {
    deletedObjects: dedupeTargets(deletedObjects),
    skippedSharedObjects: dedupeSkipped(skippedSharedObjects),
    failedObjects: dedupeTargets(failedObjects),
    deletedAssetIds: Array.from(new Set(deletedAssetIds)),
  };
}

export async function deleteProductSynchronized(params: {
  productId: string;
  adminEmail: string;
}): Promise<SynchronizedProductDeleteResult> {
  const store = getDataStore();
  const existingTask = await store.getPendingR2CleanupTaskByProductId(params.productId);
  const product = await store.getProductById(params.productId);

  if (!product) {
    // If product record is already gone (or invalid ID) but a pending cleanup task existed, retry it
    if (existingTask) {
      return retryR2CleanupTask({ taskId: existingTask.id, adminEmail: params.adminEmail });
    }
    return {
      ok: false,
      status: 'not_found',
      productId: params.productId,
      productName: '',
      productSku: '',
      deletedObjects: [],
      skippedSharedObjects: [],
      failedObjects: [],
      deletedAssetIds: [],
      error: 'Product not found.',
    };
  }

  const [uploadedAssets, shared] = await Promise.all([
    store.listUploadedAssets(),
    buildSharedReferenceIndex(product.id),
  ]);

  const candidates = await gatherCandidatesForProduct(
    product,
    uploadedAssets,
    existingTask?.pendingObjects || []
  );

  const cleanupResult = await executeR2TargetsCleanup({
    targets: candidates,
    shared,
    uploadedAssets,
  });

  const now = new Date().toISOString();
  const mergedDeleted = dedupeTargets([
    ...(existingTask?.deletedObjects || []),
    ...cleanupResult.deletedObjects,
  ]);
  const mergedSkipped = dedupeSkipped([
    ...(existingTask?.skippedSharedObjects || []),
    ...cleanupResult.skippedSharedObjects,
  ]);

  if (cleanupResult.failedObjects.length > 0) {
    const errorSummary = cleanupResult.failedObjects
      .map((f) => `[${f.bucketType}:${f.storageKey}] ${f.lastError || 'Delete failed'}`)
      .join('; ')
      .slice(0, 800);

    const task: R2CleanupTask = {
      id: existingTask?.id || `r2clean-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      productId: product.id,
      productName: product.name,
      productSku: product.sku,
      status: 'pending_retry',
      pendingObjects: cleanupResult.failedObjects,
      deletedObjects: mergedDeleted,
      skippedSharedObjects: mergedSkipped,
      attemptCount: (existingTask?.attemptCount || 0) + 1,
      lastError: errorSummary,
      requestedBy: params.adminEmail || 'admin',
      createdAt: existingTask?.createdAt || now,
      updatedAt: now,
    };

    await store.saveR2CleanupTask(task);

    return {
      ok: false,
      status: 'pending_r2_cleanup',
      productId: product.id,
      productName: product.name,
      productSku: product.sku,
      deletedObjects: cleanupResult.deletedObjects,
      skippedSharedObjects: mergedSkipped,
      failedObjects: cleanupResult.failedObjects,
      deletedAssetIds: cleanupResult.deletedAssetIds,
      task,
      error: `Cloudflare R2 cleanup failed for ${cleanupResult.failedObjects.length} object(s). Product "${product.name}" was preserved until R2 cleanup completes: ${errorSummary}`,
    };
  }

  // Only delete product from Firestore/DB AFTER R2 cleanup workflow succeeds completely
  await store.deleteProductRow(product.id);
  store.invalidateCache();

  let resolvedTask: R2CleanupTask | undefined;
  if (existingTask) {
    resolvedTask = {
      ...existingTask,
      status: 'resolved',
      pendingObjects: [],
      deletedObjects: mergedDeleted,
      skippedSharedObjects: mergedSkipped,
      attemptCount: existingTask.attemptCount + 1,
      lastError: undefined,
      updatedAt: now,
      resolvedAt: now,
    };
    await store.saveR2CleanupTask(resolvedTask);
  }

  return {
    ok: true,
    status: 'deleted',
    productId: product.id,
    productName: product.name,
    productSku: product.sku,
    deletedObjects: mergedDeleted,
    skippedSharedObjects: mergedSkipped,
    failedObjects: [],
    deletedAssetIds: cleanupResult.deletedAssetIds,
    task: resolvedTask,
  };
}

export async function retryR2CleanupTask(params: {
  taskId: string;
  adminEmail: string;
}): Promise<SynchronizedProductDeleteResult> {
  const store = getDataStore();
  const task = await store.getR2CleanupTaskById(params.taskId);
  if (!task) {
    return {
      ok: false,
      status: 'not_found',
      productId: '',
      productName: '',
      productSku: '',
      deletedObjects: [],
      skippedSharedObjects: [],
      failedObjects: [],
      deletedAssetIds: [],
      error: 'R2 cleanup task not found.',
    };
  }

  const [product, uploadedAssets, shared] = await Promise.all([
    store.getProductById(task.productId),
    store.listUploadedAssets(),
    buildSharedReferenceIndex(task.productId),
  ]);

  const targets = product
    ? await gatherCandidatesForProduct(product, uploadedAssets, task.pendingObjects || [])
    : dedupeTargets(task.pendingObjects || []);

  const cleanupResult = await executeR2TargetsCleanup({
    targets,
    shared,
    uploadedAssets,
  });

  const now = new Date().toISOString();
  const mergedDeleted = dedupeTargets([
    ...(task.deletedObjects || []),
    ...cleanupResult.deletedObjects,
  ]);
  const mergedSkipped = dedupeSkipped([
    ...(task.skippedSharedObjects || []),
    ...cleanupResult.skippedSharedObjects,
  ]);

  if (cleanupResult.failedObjects.length > 0) {
    const errorSummary = cleanupResult.failedObjects
      .map((f) => `[${f.bucketType}:${f.storageKey}] ${f.lastError || 'Delete failed'}`)
      .join('; ')
      .slice(0, 800);

    const updatedTask: R2CleanupTask = {
      ...task,
      status: 'pending_retry',
      pendingObjects: cleanupResult.failedObjects,
      deletedObjects: mergedDeleted,
      skippedSharedObjects: mergedSkipped,
      attemptCount: task.attemptCount + 1,
      lastError: errorSummary,
      requestedBy: params.adminEmail || task.requestedBy,
      updatedAt: now,
    };
    await store.saveR2CleanupTask(updatedTask);

    return {
      ok: false,
      status: 'pending_r2_cleanup',
      productId: task.productId,
      productName: product?.name || task.productName,
      productSku: product?.sku || task.productSku,
      deletedObjects: cleanupResult.deletedObjects,
      skippedSharedObjects: mergedSkipped,
      failedObjects: cleanupResult.failedObjects,
      deletedAssetIds: cleanupResult.deletedAssetIds,
      task: updatedTask,
      error: `R2 cleanup retry failed for ${cleanupResult.failedObjects.length} object(s): ${errorSummary}`,
    };
  }

  if (product) {
    await store.deleteProductRow(product.id);
  }
  store.invalidateCache();

  const resolvedTask: R2CleanupTask = {
    ...task,
    status: 'resolved',
    pendingObjects: [],
    deletedObjects: mergedDeleted,
    skippedSharedObjects: mergedSkipped,
    attemptCount: task.attemptCount + 1,
    lastError: undefined,
    requestedBy: params.adminEmail || task.requestedBy,
    updatedAt: now,
    resolvedAt: now,
  };
  await store.saveR2CleanupTask(resolvedTask);

  return {
    ok: true,
    status: 'deleted',
    productId: task.productId,
    productName: product?.name || task.productName,
    productSku: product?.sku || task.productSku,
    deletedObjects: mergedDeleted,
    skippedSharedObjects: mergedSkipped,
    failedObjects: [],
    deletedAssetIds: cleanupResult.deletedAssetIds,
    task: resolvedTask,
  };
}
