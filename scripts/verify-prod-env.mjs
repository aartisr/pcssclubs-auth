import { readFileSync, existsSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';
import dotenv from 'dotenv';
import { readConfig, readMigrationDatabaseUrl } from '../dist/config.js';
import { createTokenService } from '../dist/tokens/token-service.js';

const required = [
  'UPSTREAM_OIDC_CLIENT_ID', 'UPSTREAM_OIDC_CLIENT_SECRET',
  'DATABASE_URL', 'DATABASE_DIRECT_URL'
];

try {
  const prod = dotenv.parse(readFileSync('.env.prod', 'utf8'));
  const missing = required.filter(name => !prod[name]?.trim());
  if (missing.length) throw new Error(`Fill these production fields: ${missing.join(', ')}`);

  const config = readConfig(prod);
  if (config.NODE_ENV !== 'production' || config.AUTH_STORAGE !== 'postgres'
    || config.origin !== 'https://auth.pcssclubs.org') {
    throw new Error('Expected production PostgreSQL configuration for https://auth.pcssclubs.org.');
  }
  if (config.UPSTREAM_OIDC_ISSUER !== 'https://accounts.google.com'
    || !config.UPSTREAM_OIDC_CLIENT_ID.endsWith('.apps.googleusercontent.com')) {
    throw new Error('Expected a Google web-client ID and Google issuer.');
  }
  if (!config.CRON_SECRET || !config.AUTH_SIGNING_PRIVATE_KEY) {
    throw new Error('CRON_SECRET and AUTH_SIGNING_PRIVATE_KEY are required for Production.');
  }

  const pooled = new URL(config.DATABASE_URL);
  const direct = new URL(readMigrationDatabaseUrl(prod));
  if (!pooled.hostname.endsWith('.neon.tech') || !pooled.hostname.includes('-pooler.')
    || !direct.hostname.endsWith('.neon.tech') || direct.hostname.includes('-pooler.')) {
    throw new Error('Expected pooled and direct Neon Production URLs.');
  }

  const local = existsSync('.env.local') ? dotenv.parse(readFileSync('.env.local', 'utf8')) : {};
  for (const name of ['UPSTREAM_OIDC_CLIENT_ID', 'UPSTREAM_OIDC_CLIENT_SECRET',
    'AUTH_SESSION_SECRET', 'AUTH_SIGNING_PRIVATE_KEY']) {
    if (local[name] && prod[name] === local[name]) {
      throw new Error(`${name} reuses the development value.`);
    }
  }
  if (local.DATABASE_URL && new URL(local.DATABASE_URL).hostname === pooled.hostname) {
    throw new Error('Production DATABASE_URL points to the development Neon endpoint.');
  }

  const privateKey = createPrivateKey(config.AUTH_SIGNING_PRIVATE_KEY.replace(/\\n/g, '\n'));
  if (privateKey.asymmetricKeyType !== 'rsa' || (privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('Production signing key must be RSA with at least 2048 bits.');
  }
  await createTokenService(config);
  console.log('Production file passes static checks: distinct credentials, matching Neon URLs, secure origin, and signing key.');
  console.log(config.AUTH_LAB_CLIENT_SECRET
    ? 'Lab client secret is configured; the Vercel build will create or verify its database registration.'
    : 'Lab simulation awaits AUTH_LAB_CLIENT_SECRET in Vercel Production; the build creates its client registration.');
  console.log('Google callback registration, live Neon connectivity, DNS, and Vercel variables still require external verification.');
} catch (error) {
  console.error(`Production file is not ready: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
