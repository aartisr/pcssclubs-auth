import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

export function loadEnvironment() {
  loadEnv({ path: '.env.local', quiet: true });
  loadEnv({ path: '.env', quiet: true });
}

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  AUTH_ORIGIN: z.string().url(),
  UPSTREAM_OIDC_ISSUER: z.string().url(),
  UPSTREAM_OIDC_CLIENT_ID: z.string().min(1),
  UPSTREAM_OIDC_CLIENT_SECRET: z.string().min(1),
  AUTH_SESSION_SECRET: z.string().min(43),
  AUTH_SIGNING_PRIVATE_KEY: z.string().optional(),
  AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS: z.string().optional(),
  CRON_SECRET: z.string().min(32).optional(),
  DATABASE_URL: z.string().url().optional(),
  DATABASE_DIRECT_URL: z.string().url().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),
  AUTH_SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(28_800),
  AUTH_STORAGE: z.enum(['memory', 'postgres']).default('memory'),
  AUTH_COOKIE_NAME: z.string().min(1).optional(),
  AUTH_ALLOWED_EMAIL_DOMAINS: z.string().optional(),
  AUTH_LAB_ACCESS_KEY: z.string().min(32).optional(),
  AUTH_CLIENT_ADMIN_KEY: z.string().min(32).optional(),
  AUTH_LAB_CLIENT_SECRET: z.string().min(16).optional()
});

export function readConfig(env = process.env) {
  const value = schema.parse(env);
  if (value.AUTH_CLIENT_ADMIN_KEY && value.AUTH_CLIENT_ADMIN_KEY === value.AUTH_LAB_ACCESS_KEY) {
    throw new Error('AUTH_CLIENT_ADMIN_KEY must differ from AUTH_LAB_ACCESS_KEY.');
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(value.AUTH_SESSION_SECRET)) {
    throw new Error('AUTH_SESSION_SECRET must be 32 random bytes encoded as base64url.');
  }
  const key = Buffer.from(value.AUTH_SESSION_SECRET, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== value.AUTH_SESSION_SECRET) {
    throw new Error('AUTH_SESSION_SECRET must be 32 random bytes encoded as base64url.');
  }
  const origin = new URL(value.AUTH_ORIGIN);
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname)) throw new Error('AUTH_ORIGIN must use HTTPS outside local development.');
  const cookieName = value.AUTH_COOKIE_NAME ?? (origin.protocol === 'https:' ? '__Host-pcss-auth-session' : 'pcss-auth-session');
  if (origin.protocol === 'https:' && !cookieName.startsWith('__Host-')) throw new Error('HTTPS deployments must use a __Host- session cookie name.');
  if (value.AUTH_STORAGE === 'postgres' && !value.DATABASE_URL) throw new Error('DATABASE_URL is required when AUTH_STORAGE=postgres.');
  return {
    ...value,
    origin: origin.origin,
    sessionKey: key,
    AUTH_COOKIE_NAME: cookieName,
    allowedEmailDomains: (value.AUTH_ALLOWED_EMAIL_DOMAINS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
  };
}

export function readDatabaseUrl(env = process.env) {
  return z.string().url().parse(env.DATABASE_URL);
}

/** Migrations need a direct Neon connection; the runtime can use its pooler. */
export function readMigrationDatabaseUrl(env = process.env) {
  const runtime = new URL(readDatabaseUrl(env));
  const direct = env.DATABASE_DIRECT_URL ? new URL(z.string().url().parse(env.DATABASE_DIRECT_URL)) : null;
  const selected = direct ?? runtime;
  const isNeon = (url: URL) => url.hostname.endsWith('.neon.tech');
  const isPooled = (url: URL) => url.hostname.includes('-pooler.');

  if (isNeon(selected) && isPooled(selected)) {
    throw new Error('Neon migrations require DATABASE_DIRECT_URL with a direct, non-pooler connection.');
  }
  if (isNeon(runtime) && direct) {
    const expectedHost = runtime.hostname.replace(/-pooler(?=\.)/, '');
    if (direct.hostname !== expectedHost || direct.pathname !== runtime.pathname) {
      throw new Error('DATABASE_DIRECT_URL must point to the same Neon branch and database as DATABASE_URL.');
    }
  }
  return selected.href;
}

export type AuthConfig = ReturnType<typeof readConfig>;
