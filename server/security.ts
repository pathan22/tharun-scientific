import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, getOrCreateServerConfig, insertAuditLog } from './db.ts';

let cachedFallbackSecret: string | null = null;

function getSessionSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret) return envSecret;
  if (!cachedFallbackSecret) {
    cachedFallbackSecret = getOrCreateServerConfig('session_hmac_secret', () =>
      crypto.randomBytes(32).toString('hex')
    );
  }
  return cachedFallbackSecret;
}

export const ADMIN_COOKIE_NAME = 'ts_admin_session';

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function constantTimeEqualString(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) {
    crypto.timingSafeEqual(aBuf, Buffer.alloc(aBuf.length));
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    out[k] = v;
  }
  return out;
}

export function createAdminSession(email: string, role: string): { rawToken: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + 12 * 60 * 60 * 1000); // 12 hours
  db.prepare(
    'INSERT INTO admin_sessions (tokenHash, email, role, expiresAt, createdAt) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, email, role, expires.toISOString(), now.toISOString());
  return { rawToken, expiresAt: expires.toISOString() };
}

export function setAdminSessionCookie(res: Response, rawToken: string): void {
  // Iframe-compatible secure cookie attributes (HttpOnly; Secure; SameSite=None; Partitioned)
  const cookie = `${ADMIN_COOKIE_NAME}=${encodeURIComponent(
    rawToken
  )}; Path=/; Max-Age=${12 * 60 * 60}; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.setHeader('Set-Cookie', cookie);
}

export function clearAdminSessionCookie(res: Response): void {
  const cookie = `${ADMIN_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.setHeader('Set-Cookie', cookie);
}

export function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const t = authHeader.slice('Bearer '.length).trim();
    if (t) return t;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[ADMIN_COOKIE_NAME] || null;
}

export function verifyAdminSessionToken(rawToken: string | null): {
  valid: boolean;
  email?: string;
  role?: string;
} {
  if (!rawToken) return { valid: false };
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare('SELECT email, role, expiresAt FROM admin_sessions WHERE tokenHash = ?')
    .get(tokenHash) as { email: string; role: string; expiresAt: string } | undefined;
  if (!row) return { valid: false };
  if (new Date(row.expiresAt).getTime() <= Date.now()) {
    db.prepare('DELETE FROM admin_sessions WHERE tokenHash = ?').run(tokenHash);
    return { valid: false };
  }
  return { valid: true, email: row.email, role: row.role };
}

export function revokeAdminSessionToken(rawToken: string | null): void {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  db.prepare('DELETE FROM admin_sessions WHERE tokenHash = ?').run(tokenHash);
}

// Sliding-window rate limiter
const rateBuckets = new Map<string, number[]>();

export function createRateLimiter(options: { windowMs: number; maxRequests: number; prefix: string }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip =
      String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
        .split(',')[0]
        .trim();
    const key = `${options.prefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= options.maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Please wait briefly before trying again.',
      });
      return;
    }
    recent.push(now);
    rateBuckets.set(key, recent);
    next();
  };
}

// CSRF protection for mutating admin requests
export function verifyCsrfProtection(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }

  // Bearer token in Authorization header is inherently CSRF-resistant
  if (req.headers.authorization?.startsWith('Bearer ')) {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';

  if (origin) {
    if (!host) {
      res.status(403).json({ error: 'CSRF validation failed for mutating request.' });
      return;
    }
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost === host) {
        next();
        return;
      }
      res.status(403).json({ error: 'CSRF origin mismatch for mutating request.' });
      return;
    } catch {
      res.status(403).json({ error: 'Invalid Origin header for mutating request.' });
      return;
    }
  }

  if (hasCustomHeader) {
    next();
    return;
  }

  res.status(403).json({ error: 'CSRF validation failed for mutating request.' });
}

export interface AdminRequest extends Request {
  adminUser?: {
    email: string;
    role: string;
  };
}

export function requireAdminAuth(req: AdminRequest, res: Response, next: NextFunction) {
  const token = extractSessionToken(req);
  const verified = verifyAdminSessionToken(token);
  if (!verified.valid || !verified.email) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  req.adminUser = {
    email: verified.email,
    role: verified.role || 'owner_admin',
  };
  next();
}

export function getClientIp(req: Request): string {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

export function recordAuditLog(
  req: AdminRequest,
  action: string,
  targetType: string,
  targetId: string,
  details: string,
  actorOverride?: string
): void {
  insertAuditLog({
    id: `aud-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    actorEmail: actorOverride || req.adminUser?.email || 'system',
    action,
    targetType,
    targetId,
    details: details.slice(0, 500),
    ipAddress: getClientIp(req),
    createdAt: new Date().toISOString(),
  });
}
