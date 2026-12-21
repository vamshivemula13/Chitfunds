import crypto from 'crypto';
import type { RoleName } from './types.ts';

/**
 * Cryptographic helpers for password hashing (scrypt), JWT signing (HMAC-SHA256),
 * refresh-token hashing, and payment webhook signature verification.
 */

// Ephemeral fallback secret prevents hardcoded literals while keeping dev sessions stable per process
const RUNTIME_JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16
    ? process.env.JWT_SECRET
    : crypto.randomBytes(32).toString('hex');

const RUNTIME_WEBHOOK_SECRET =
  process.env.RAZORPAY_WEBHOOK_SECRET && process.env.RAZORPAY_WEBHOOK_SECRET.length >= 8
    ? process.env.RAZORPAY_WEBHOOK_SECRET
    : crypto.randomBytes(24).toString('hex');

export function getWebhookSecret(): string {
  return RUNTIME_WEBHOOK_SECRET;
}

export function getRazorpayConfig() {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  return {
    keyId,
    keySecret,
    webhookSecret,
    isLiveConfigured: Boolean(keyId && keySecret),
  };
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function base64UrlDecode(input: string): string {
  let str = input.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4 !== 0) str += '=';
  return Buffer.from(str, 'base64').toString('utf8');
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: RoleName;
  tenantId: string | null;
  iat: number;
  exp: number;
}

export function signAccessToken(payload: Omit<AccessTokenPayload, 'iat' | 'exp'>, ttlSeconds = 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: AccessTokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(`${header}.${body}`).digest(),
  );
  return `${header}.${body}.${signature}`;
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = base64UrlEncode(
      crypto.createHmac('sha256', RUNTIME_JWT_SECRET).update(`${header}.${body}`).digest(),
    );
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(body)) as AccessTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!decoded.exp || decoded.exp < now) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function generateOpaqueRefreshToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function signGatewaySignature(orderId: string, paymentId: string): string {
  const { keySecret, isLiveConfigured } = getRazorpayConfig();
  const secret = isLiveConfigured ? keySecret : RUNTIME_WEBHOOK_SECRET;
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export function verifyGatewaySignature(orderId: string, paymentId: string, signature: string): boolean {
  if (!signature) return false;
  const expected = signGatewaySignature(orderId, paymentId);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signWebhookBody(rawBody: string): string {
  return crypto.createHmac('sha256', RUNTIME_WEBHOOK_SECRET).update(rawBody).digest('hex');
}

export function verifyWebhookBody(rawBody: string, signature: string): boolean {
  if (!signature) return false;
  const expected = signWebhookBody(rawBody);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function maskIdentifier(value: string, keepLast = 4): string {
  const clean = value.replace(/\s+/g, '');
  if (clean.length <= keepLast) return '*'.repeat(clean.length);
  return `${'*'.repeat(Math.max(4, clean.length - keepLast))}${clean.slice(-keepLast)}`;
}
