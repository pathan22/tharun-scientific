import crypto from 'crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { StorageBucketStats } from '../src/types/store.ts';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBucket: string;
  publicBaseUrl: string;
  privateBucket: string;
  signedUrlTtlSeconds: number;
}

export interface R2ObjectSummary {
  key: string;
  sizeBytes: number;
  lastModified: string;
  etag?: string;
}

export interface R2TransportClient {
  send(command: unknown): Promise<unknown>;
}

function cleanEnvValue(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeR2AccountId(raw: string | undefined): string {
  let val = cleanEnvValue(raw);
  val = val.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const r2SuffixMatch = val.match(/^([a-zA-Z0-9_-]+)\.r2\.cloudflarestorage\.com$/i);
  if (r2SuffixMatch) {
    val = r2SuffixMatch[1];
  }
  return val.trim();
}

export function getR2Config(): R2Config {
  const rawBaseInput = cleanEnvValue(process.env.R2_PUBLIC_BASE_URL).replace(/\/+$/, '');
  const rawBaseUrl =
    rawBaseInput && !/^https?:\/\//i.test(rawBaseInput)
      ? `https://${rawBaseInput}`
      : rawBaseInput;
  const rawTtl = Number(process.env.R2_SIGNED_URL_TTL_SECONDS || 300);
  const signedUrlTtlSeconds = Number.isFinite(rawTtl)
    ? Math.max(60, Math.min(3600, Math.floor(rawTtl)))
    : 300;

  return {
    accountId: normalizeR2AccountId(process.env.R2_ACCOUNT_ID),
    accessKeyId: cleanEnvValue(process.env.R2_ACCESS_KEY_ID),
    secretAccessKey: cleanEnvValue(process.env.R2_SECRET_ACCESS_KEY),
    publicBucket: cleanEnvValue(process.env.R2_PUBLIC_BUCKET),
    publicBaseUrl: rawBaseUrl,
    privateBucket: cleanEnvValue(process.env.R2_PRIVATE_BUCKET),
    signedUrlTtlSeconds,
  };
}

export function isR2Configured(): boolean {
  const cfg = getR2Config();
  return Boolean(
    cfg.accountId &&
      cfg.accessKeyId &&
      cfg.secretAccessKey &&
      cfg.publicBucket &&
      cfg.publicBaseUrl &&
      cfg.privateBucket
  );
}

let cachedS3Client: R2TransportClient | null = null;
let cachedEndpointKey = '';
let testTransportOverride: R2TransportClient | null = null;
let testSignedUrlGeneratorOverride:
  | ((bucket: string, key: string, expiresIn: number) => Promise<string>)
  | null = null;

export function setR2TestTransport(
  transport: R2TransportClient | null,
  signedUrlGen?: ((bucket: string, key: string, expiresIn: number) => Promise<string>) | null
) {
  testTransportOverride = transport;
  testSignedUrlGeneratorOverride = signedUrlGen ?? null;
  cachedS3Client = null;
  cachedEndpointKey = '';
}

function getS3Client(): R2TransportClient {
  if (testTransportOverride) return testTransportOverride;
  const cfg = getR2Config();
  if (!cfg.accountId || !cfg.accessKeyId || !cfg.secretAccessKey) {
    throw new Error(
      'Cloudflare R2 credentials are not configured (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY).'
    );
  }
  const cacheKey = `${cfg.accountId}:${cfg.accessKeyId}`;
  if (!cachedS3Client || cachedEndpointKey !== cacheKey) {
    cachedS3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
      forcePathStyle: true,
    });
    cachedEndpointKey = cacheKey;
  }
  return cachedS3Client;
}

export function sanitizeStorageKey(key: string): string {
  const clean = key
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  if (!clean) throw new Error('Invalid R2 storage key.');
  return clean;
}

export function resolvePublicR2UrlToStorageKey(assetUrl: string): string | null {
  const cfg = getR2Config();
  const clean = String(assetUrl || '').trim();
  if (!clean || !cfg.publicBaseUrl) return null;

  let rawKey = '';
  const prefix = `${cfg.publicBaseUrl}/`;
  if (clean.startsWith(prefix)) {
    rawKey = clean.slice(prefix.length).split('?')[0].split('#')[0];
  } else {
    try {
      const baseParsed = new URL(cfg.publicBaseUrl);
      const assetParsed = new URL(clean);
      const basePath = baseParsed.pathname.replace(/\/+$/, '');
      const expectedPrefix = `${basePath}/`;
      if (
        assetParsed.origin.toLowerCase() === baseParsed.origin.toLowerCase() &&
        assetParsed.pathname.startsWith(expectedPrefix)
      ) {
        rawKey = assetParsed.pathname.slice(expectedPrefix.length);
      }
    } catch {
      return null;
    }
  }
  if (!rawKey) return null;
  try {
    return sanitizeStorageKey(decodeURIComponent(rawKey));
  } catch {
    return null;
  }
}

export function isTrustedPublicR2Url(assetUrl: string): boolean {
  return resolvePublicR2UrlToStorageKey(assetUrl) !== null;
}

export async function uploadPublicAssetToR2(params: {
  storageKey: string;
  buffer: Buffer;
  contentType: string;
}): Promise<{
  bucket: string;
  bucketType: 'public';
  storageKey: string;
  fileUrl: string;
  sha256: string;
}> {
  const cfg = getR2Config();
  if (!cfg.publicBucket || !cfg.publicBaseUrl) {
    throw new Error('R2_PUBLIC_BUCKET and R2_PUBLIC_BASE_URL must be configured.');
  }
  const key = sanitizeStorageKey(params.storageKey);
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
  const client = getS3Client();
  await client.send(
    new PutObjectCommand({
      Bucket: cfg.publicBucket,
      Key: key,
      Body: params.buffer,
      ContentType: params.contentType || 'application/octet-stream',
      CacheControl: 'public, max-age=31536000, immutable',
      Metadata: { sha256 },
    })
  );
  return {
    bucket: cfg.publicBucket,
    bucketType: 'public',
    storageKey: key,
    fileUrl: `${cfg.publicBaseUrl}/${key}`,
    sha256,
  };
}

export async function uploadPrivateFileToR2(params: {
  storageKey: string;
  buffer: Buffer;
  contentType: string;
}): Promise<{
  bucket: string;
  bucketType: 'private';
  storageKey: string;
  sha256: string;
}> {
  const cfg = getR2Config();
  if (!cfg.privateBucket) {
    throw new Error('R2_PRIVATE_BUCKET must be configured.');
  }
  const key = sanitizeStorageKey(params.storageKey);
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
  const client = getS3Client();
  await client.send(
    new PutObjectCommand({
      Bucket: cfg.privateBucket,
      Key: key,
      Body: params.buffer,
      ContentType: params.contentType || 'application/octet-stream',
      CacheControl: 'private, no-store',
      Metadata: { sha256 },
    })
  );
  return {
    bucket: cfg.privateBucket,
    bucketType: 'private',
    storageKey: key,
    sha256,
  };
}

export async function getPrivateR2SignedUrl(
  storageKey: string,
  expiresInSeconds?: number
): Promise<string> {
  const cfg = getR2Config();
  if (!cfg.privateBucket) {
    throw new Error('R2_PRIVATE_BUCKET is not configured.');
  }
  const key = sanitizeStorageKey(storageKey);
  const ttl = expiresInSeconds
    ? Math.max(60, Math.min(3600, Math.floor(expiresInSeconds)))
    : cfg.signedUrlTtlSeconds;

  if (testSignedUrlGeneratorOverride) {
    return testSignedUrlGeneratorOverride(cfg.privateBucket, key, ttl);
  }

  const client = getS3Client();
  const cmd = new GetObjectCommand({
    Bucket: cfg.privateBucket,
    Key: key,
    ResponseCacheControl: 'private, no-store',
  });
  return getSignedUrl(client as unknown as S3Client, cmd, { expiresIn: ttl });
}

async function bodyToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof (body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray === 'function') {
    const arr = await (body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
    return Buffer.from(arr);
  }
  if (typeof (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  return Buffer.alloc(0);
}

export async function getR2ObjectBuffer(
  bucketType: 'public' | 'private',
  storageKey: string
): Promise<{ buffer: Buffer; contentType: string; etag?: string }> {
  const cfg = getR2Config();
  const bucket = bucketType === 'public' ? cfg.publicBucket : cfg.privateBucket;
  if (!bucket) {
    throw new Error(`R2 ${bucketType} bucket is not configured.`);
  }
  const key = sanitizeStorageKey(storageKey);
  const client = getS3Client();
  const resp = (await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key })
  )) as {
    Body?: unknown;
    ContentType?: string;
    ETag?: string;
  };
  const buffer = await bodyToBuffer(resp.Body);
  return {
    buffer,
    contentType: resp.ContentType || 'application/octet-stream',
    etag: resp.ETag,
  };
}

export async function r2ObjectExists(
  bucketType: 'public' | 'private',
  storageKey: string
): Promise<boolean> {
  const cfg = getR2Config();
  const bucket = bucketType === 'public' ? cfg.publicBucket : cfg.privateBucket;
  if (!bucket) return false;
  try {
    const key = sanitizeStorageKey(storageKey);
    await getS3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch {
    return false;
  }
}

export async function deleteR2Object(
  bucketType: 'public' | 'private',
  storageKey: string
): Promise<void> {
  const cfg = getR2Config();
  const bucket = bucketType === 'public' ? cfg.publicBucket : cfg.privateBucket;
  if (!bucket) {
    throw new Error(
      `Cloudflare R2 ${bucketType} bucket is not configured (${bucketType === 'public' ? 'R2_PUBLIC_BUCKET' : 'R2_PRIVATE_BUCKET'}).`
    );
  }
  const key = sanitizeStorageKey(storageKey);
  await getS3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export async function listR2BucketObjects(
  bucketType: 'public' | 'private',
  prefix?: string
): Promise<R2ObjectSummary[]> {
  const cfg = getR2Config();
  const bucket = bucketType === 'public' ? cfg.publicBucket : cfg.privateBucket;
  if (!bucket) return [];

  const client = getS3Client();
  const items: R2ObjectSummary[] = [];
  let continuationToken: string | undefined;

  do {
    const resp = (await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
        MaxKeys: 1000,
      })
    )) as {
      Contents?: Array<{
        Key?: string;
        Size?: number;
        LastModified?: Date | string;
        ETag?: string;
      }>;
      IsTruncated?: boolean;
      NextContinuationToken?: string;
    };

    for (const obj of resp.Contents || []) {
      if (!obj.Key) continue;
      items.push({
        key: obj.Key,
        sizeBytes: Number(obj.Size || 0),
        lastModified: obj.LastModified
          ? new Date(obj.LastModified).toISOString()
          : new Date(0).toISOString(),
        etag: obj.ETag ? obj.ETag.replace(/"/g, '') : undefined,
      });
    }
    continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
  } while (continuationToken);

  return items;
}

function formatR2ProbeError(err: unknown, bucketType: 'public' | 'private', bucketName: string): string {
  const anyErr = err as {
    name?: string;
    message?: string;
    Code?: string;
    code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const status = anyErr?.$metadata?.httpStatusCode;
  const code = anyErr?.Code || anyErr?.code || (anyErr?.name && anyErr.name !== 'Error' && anyErr.name !== 'Unknown' ? anyErr.name : '');
  const rawMessage = err instanceof Error ? err.message : String(err || '');

  if (rawMessage && rawMessage !== 'UnknownError') {
    return status ? `${rawMessage} (HTTP ${status})` : rawMessage;
  }

  if (status === 403 || code === 'AccessDenied' || code === 'InvalidAccessKeyId' || code === 'SignatureDoesNotMatch') {
    return `R2 access denied for bucket "${bucketName}" (HTTP ${status || 403}${code ? `, ${code}` : ''}). Verify R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, and Object Read & Write token permissions.`;
  }
  if (status === 404 || code === 'NoSuchBucket') {
    return `R2 ${bucketType} bucket "${bucketName}" was not found (HTTP 404). Verify the exact bucket name in Cloudflare R2.`;
  }
  if (status) {
    return `R2 ${bucketType} bucket "${bucketName}" returned HTTP ${status}${code ? ` (${code})` : ''}. Verify R2_ACCOUNT_ID and API token credentials.`;
  }
  return `Unable to access R2 ${bucketType} bucket "${bucketName}" (${code || 'UnknownError'}).`;
}

export async function checkR2BucketHealth(
  bucketType: 'public' | 'private'
): Promise<StorageBucketStats> {
  const cfg = getR2Config();
  const bucketName = bucketType === 'public' ? cfg.publicBucket : cfg.privateBucket;
  const baseConfigured = Boolean(
    cfg.accountId && cfg.accessKeyId && cfg.secretAccessKey && bucketName &&
      (bucketType === 'private' || cfg.publicBaseUrl)
  );

  if (!baseConfigured) {
    return {
      bucketName: bucketName || '(not configured)',
      configured: false,
      accessible: false,
      objectCount: 0,
      totalBytes: 0,
      error: `Cloudflare R2 ${bucketType} bucket environment variables are not configured.`,
    };
  }

  try {
    const client = getS3Client();
    let headError: unknown = null;
    try {
      await Promise.race([
        client.send(new HeadBucketCommand({ Bucket: bucketName })),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('R2 HeadBucket probe timed out after 5s')), 5000)
        ),
      ]);
    } catch (err) {
      headError = err;
    }

    // Also run ListObjectsV2: it works with bucket-scoped R2 Object Read & Write tokens
    // even when HeadBucket returns 403/UnknownError, and surfaces detailed S3 XML errors if invalid.
    try {
      const objects = await Promise.race([
        listR2BucketObjects(bucketType),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('R2 ListObjectsV2 probe timed out after 8s')), 8000)
        ),
      ]);
      const totalBytes = objects.reduce((acc, o) => acc + o.sizeBytes, 0);
      return {
        bucketName,
        configured: true,
        accessible: true,
        objectCount: objects.length,
        totalBytes,
      };
    } catch (listErr) {
      throw headError && (!(listErr instanceof Error) || listErr.message === 'UnknownError')
        ? headError
        : listErr;
    }
  } catch (err) {
    return {
      bucketName,
      configured: true,
      accessible: false,
      objectCount: 0,
      totalBytes: 0,
      error: formatR2ProbeError(err, bucketType, bucketName),
    };
  }
}

export async function checkAllR2Health(): Promise<{
  configured: boolean;
  publicBaseUrl?: string;
  signedUrlTtlSeconds: number;
  publicBucket: StorageBucketStats;
  privateBucket: StorageBucketStats;
}> {
  const cfg = getR2Config();
  const [publicBucket, privateBucket] = await Promise.all([
    checkR2BucketHealth('public'),
    checkR2BucketHealth('private'),
  ]);
  return {
    configured: isR2Configured(),
    publicBaseUrl: cfg.publicBaseUrl || undefined,
    signedUrlTtlSeconds: cfg.signedUrlTtlSeconds,
    publicBucket,
    privateBucket,
  };
}
