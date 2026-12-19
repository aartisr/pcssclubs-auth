import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { AuthConfig } from '../config.js';
import { rateLimitRetryAfter } from '../http/rate-limit.js';
import type { ClientAddressResolver } from '../http/client-address.js';
import { decryptSecret, encryptSecret, hashToken, verifySecretHash } from '../storage/crypto.js';
import type { Store } from '../storage/store.js';

export type LabCookieKind = 'access' | 'flow' | 'result' | 'start';

function cookieName(config: AuthConfig, kind: LabCookieKind) {
  return `${config.origin.startsWith('https:') ? '__Host-' : ''}pcss-lab-${kind}`;
}

function cookieOptions(config: AuthConfig, seconds: number) {
  return { httpOnly: true, secure: config.origin.startsWith('https:'), sameSite: 'Lax' as const, path: '/', maxAge: seconds };
}

export function readLabCookie<T>(c: Context, config: AuthConfig, kind: LabCookieKind): T | null {
  const value = getCookie(c, cookieName(config, kind));
  if (!value) return null;
  try {
    const envelope = JSON.parse(decryptSecret(value, config.sessionKey)) as { kind?: string; value?: T };
    return envelope.kind === kind && envelope.value != null ? envelope.value : null;
  }
  catch { return null; }
}

export function writeLabCookie(c: Context, config: AuthConfig, kind: LabCookieKind, value: unknown, seconds: number) {
  setCookie(c, cookieName(config, kind), encryptSecret(JSON.stringify({ kind, value }), config.sessionKey), cookieOptions(config, seconds));
}

export function clearLabCookie(c: Context, config: AuthConfig, kind: LabCookieKind) {
  if (getCookie(c, cookieName(config, kind))) deleteCookie(c, cookieName(config, kind), cookieOptions(config, 0));
}

export function labAvailable(config: AuthConfig, clientAddress: string) {
  if (config.AUTH_LAB_ACCESS_KEY) return true;
  const host = new URL(config.origin).hostname;
  const localHost = host === 'localhost' || host === '127.0.0.1';
  const loopbackPeer = clientAddress === '127.0.0.1' || clientAddress === '::1' || clientAddress === '::ffff:127.0.0.1';
  return config.NODE_ENV !== 'production' && localHost && loopbackPeer;
}

export function labAuthorized(c: Context, config: AuthConfig) {
  if (!config.AUTH_LAB_ACCESS_KEY) return true;
  const access = readLabCookie<{ purpose?: string; expiresAt?: number; keyHash?: string }>(c, config, 'access');
  return Boolean(access?.purpose === 'lab-access' && typeof access.expiresAt === 'number' && access.expiresAt > Date.now()
    && config.AUTH_LAB_ACCESS_KEY && access.keyHash && verifySecretHash(config.AUTH_LAB_ACCESS_KEY, access.keyHash));
}

export function sameOrigin(c: Context, config: AuthConfig) {
  return c.req.header('origin') === config.origin;
}

export function labRetryAfter(c: Context, config: AuthConfig, store: Store, resolveAddress: ClientAddressResolver, action: string, maximum: number) {
  return rateLimitRetryAfter(c, store, config, resolveAddress, `lab:${action}`, maximum);
}
