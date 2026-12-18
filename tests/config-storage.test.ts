import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { readConfig, readMigrationDatabaseUrl } from '../src/config.js';
import { createStore } from '../src/storage/create-store.js';
import { postgresConnectionUrl } from '../src/storage/postgres/connection-url.js';
import { createTokenService } from '../src/tokens/token-service.js';
import {
  hashRateLimitKey,
  hashToken,
  isValidPkceChallenge,
  isValidPkceVerifier,
  newToken,
  pkceS256Challenge
} from '../src/storage/crypto.js';

function validEnvironment(overrides: Record<string, string | undefined> = {}) {
  return {
    AUTH_ORIGIN: 'https://auth.example.test',
    UPSTREAM_OIDC_ISSUER: 'https://identity.example.test',
    UPSTREAM_OIDC_CLIENT_ID: 'broker-client',
    UPSTREAM_OIDC_CLIENT_SECRET: 'upstream-secret',
    AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_STORAGE: 'memory',
    ...overrides
  };
}

test('configuration rejects weak session secrets, insecure public origins, and PostgreSQL without a URL', () => {
  assert.throws(
    () => readConfig(validEnvironment({ AUTH_SESSION_SECRET: 'short' })),
    /AUTH_SESSION_SECRET/
  );
  assert.throws(
    () => readConfig(validEnvironment({ AUTH_SESSION_SECRET: `${'A'.repeat(42)}!` })),
    /base64url/
  );
  assert.throws(
    () => readConfig(validEnvironment({ AUTH_ORIGIN: 'http://auth.example.test' })),
    /HTTPS/
  );
  assert.throws(
    () => readConfig(validEnvironment({ AUTH_STORAGE: 'postgres' })),
    /DATABASE_URL/
  );
});

test('Neon migrations select a direct URL for the same branch and database', () => {
  const runtime = 'postgresql://app:secret@ep-example-pooler.us-east-2.aws.neon.tech/pcss_auth?sslmode=require';
  const direct = 'postgresql://admin:secret@ep-example.us-east-2.aws.neon.tech/pcss_auth?sslmode=require';
  assert.equal(readMigrationDatabaseUrl({ DATABASE_URL: runtime, DATABASE_DIRECT_URL: direct }), direct);
  assert.throws(() => readMigrationDatabaseUrl({ DATABASE_URL: runtime }), /DATABASE_DIRECT_URL/);
  assert.throws(() => readMigrationDatabaseUrl({
    DATABASE_URL: runtime,
    DATABASE_DIRECT_URL: direct.replace('ep-example.', 'ep-other.')
  }), /same Neon branch/);
  assert.throws(() => readMigrationDatabaseUrl({
    DATABASE_URL: runtime,
    DATABASE_DIRECT_URL: direct.replace('/pcss_auth?', '/wrong_database?')
  }), /same Neon branch/);
  assert.equal(readMigrationDatabaseUrl({ DATABASE_URL: direct }), direct);
});

test('Neon connections explicitly verify TLS certificates and hostnames', () => {
  const neon = 'postgresql://app:secret@ep-example-pooler.us-east-2.aws.neon.tech/db?sslmode=require';
  const normalized = new URL(postgresConnectionUrl(neon));
  assert.equal(normalized.searchParams.get('sslmode'), 'verify-full');
  assert.equal(normalized.hostname, 'ep-example-pooler.us-east-2.aws.neon.tech');
  const other = 'postgresql://app:secret@db.example.test/db?sslmode=require';
  assert.equal(postgresConnectionUrl(other), other);
});

test('development memory initializes and PostgreSQL construction does not implicitly connect', async () => {
  const memoryConfig = readConfig(validEnvironment({ NODE_ENV: 'development' }));
  const developmentStore = createStore(memoryConfig);
  await developmentStore.initialize();
  await developmentStore.close();

  const postgresConfig = readConfig(validEnvironment({
    AUTH_STORAGE: 'postgres',
    DATABASE_URL: 'postgres://user:password@localhost:5432/auth',
    NODE_ENV: 'production'
  }));
  const postgresStore = createStore(postgresConfig);
  await postgresStore.close();
});

test('explicit production configuration enforces storage and signing requirements without ambient NODE_ENV', async () => {
  const config = readConfig(validEnvironment({ NODE_ENV: 'production' }));
  assert.throws(() => createStore(config), /not permitted/);
  await assert.rejects(() => createTokenService(config), /AUTH_SIGNING_PRIVATE_KEY is required/);
});

test('configuration imports do not load environment files; explicit loading preserves precedence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'auth-config-import-'));
  try {
    await writeFile(join(directory, '.env'), 'AUTH_CONFIG_TEST_IMPORT=base\nAUTH_CONFIG_TEST_EXISTING=base\n');
    await writeFile(join(directory, '.env.local'), 'AUTH_CONFIG_TEST_IMPORT=local\nAUTH_CONFIG_TEST_EXISTING=local\n');
    const environment: NodeJS.ProcessEnv = { ...process.env, AUTH_CONFIG_TEST_EXISTING: 'inherited' };
    delete environment.AUTH_CONFIG_TEST_IMPORT;
    await promisify(execFile)(process.execPath, [
      '--import', import.meta.resolve('tsx'),
      '--input-type=module',
      '--eval', `
        import assert from 'node:assert/strict';
        const config = await import(${JSON.stringify(new URL('../src/config.ts', import.meta.url).href)});
        assert.equal(process.env.AUTH_CONFIG_TEST_IMPORT, undefined);
        config.loadEnvironment();
        assert.equal(process.env.AUTH_CONFIG_TEST_IMPORT, 'local');
        assert.equal(process.env.AUTH_CONFIG_TEST_EXISTING, 'inherited');
      `
    ], { cwd: directory, env: environment, timeout: 10_000 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('opaque tokens and client-address rate-limit buckets use one-way, keyed hashes', () => {
  const token = newToken();
  const key = randomBytes(32);
  assert.notEqual(hashToken(token), token);
  assert.equal(hashToken(token), hashToken(token));
  assert.notEqual(hashRateLimitKey('authorize:192.0.2.1', key), 'authorize:192.0.2.1');
  assert.notEqual(
    hashRateLimitKey('authorize:192.0.2.1', key),
    hashRateLimitKey('authorize:192.0.2.1', randomBytes(32))
  );
});

test('PKCE accepts only canonical S256 challenges and verifier bounds', () => {
  const verifier = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
  const challenge = pkceS256Challenge(verifier);
  assert.equal(isValidPkceVerifier(verifier), true);
  assert.equal(isValidPkceChallenge(challenge), true);
  assert.equal(isValidPkceVerifier('x'.repeat(42)), false);
  assert.equal(isValidPkceVerifier('x'.repeat(129)), false);
  assert.equal(isValidPkceVerifier(`${verifier}!`), false);
  assert.equal(isValidPkceChallenge(`${challenge}=`), false);
  assert.equal(isValidPkceChallenge('!'.repeat(43)), false);
  assert.equal(isValidPkceChallenge('A'.repeat(42)), false);
});
