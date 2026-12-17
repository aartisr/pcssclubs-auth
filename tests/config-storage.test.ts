import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { readConfig } from '../src/config.js';
import { createStore } from '../src/storage/create-store.js';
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

test('memory storage is limited to non-production and PostgreSQL stores initialize without implicit connection', async () => {
  const memoryConfig = readConfig(validEnvironment());
  assert.throws(() => createStore(memoryConfig, 'production'), /not permitted/);
  const developmentStore = createStore(memoryConfig, 'development');
  await developmentStore.initialize();
  await developmentStore.close();

  const postgresConfig = readConfig(validEnvironment({
    AUTH_STORAGE: 'postgres',
    DATABASE_URL: 'postgres://user:password@localhost:5432/auth'
  }));
  const postgresStore = createStore(postgresConfig, 'production');
  await postgresStore.close();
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
