import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { decryptSecret, encryptSecret, hashRateLimitKey, hashToken, newToken } from '../src/storage/crypto.js';
import { MemoryStore } from '../src/storage/memory-store.js';

test('memory store registers Robotics port 3010 separately from port 3000', async () => {
  const store = new MemoryStore();
  const robotics = await store.getClient('robotics-3010');
  assert.deepEqual(robotics?.redirectUris, ['http://localhost:3010/api/auth/callback']);
  assert.deepEqual(robotics?.logoutUris, ['http://localhost:3010/']);
  assert.equal(robotics?.clientSecrets[0]?.hash, hashToken('local-robotics-3010-secret'));
  assert.deepEqual((await store.getClient('robotics'))?.redirectUris, ['http://localhost:3000/api/auth/callback']);
});

test('memory store preserves disabled status on subsequent identity updates', async () => {
  const store = new MemoryStore();
  const disabledUser = await store.upsertUser({
    issuer: 'https://identity.example',
    subject: 'user-1',
    emailVerified: true,
    disabled: true
  });

  const updatedUser = await store.upsertUser({
    issuer: 'https://identity.example',
    subject: 'user-1',
    email: 'user@example.test',
    emailVerified: true,
    disabled: false
  });

  assert.equal(updatedUser.id, disabledUser.id);
  assert.equal(updatedUser.disabled, true);
});

test('memory store allows an authorization code to be consumed only once', async () => {
  const store = new MemoryStore();
  const codeHash = hashToken(newToken());
  await store.putCode({
    hash: codeHash,
    clientId: 'robotics',
    userId: 'user-1',
    redirectUri: 'http://localhost:3000/api/auth/callback',
    codeChallenge: 'challenge',
    nonce: 'nonce',
    scopes: ['openid'],
    expiresAt: Date.now() + 60_000
  });

  const results = await Promise.all([
    store.consumeCode(codeHash, 'robotics', 'http://localhost:3000/api/auth/callback', 'challenge'),
    store.consumeCode(codeHash, 'robotics', 'http://localhost:3000/api/auth/callback', 'challenge')
  ]);

  assert.equal(results.filter(Boolean).length, 1);
});

test('memory store rejects expired authorization codes', async () => {
  const store = new MemoryStore();
  const codeHash = hashToken(newToken());
  await store.putCode({
    hash: codeHash,
    clientId: 'robotics',
    userId: 'user-1',
    redirectUri: 'http://localhost:3000/api/auth/callback',
    codeChallenge: 'challenge',
    nonce: 'nonce',
    scopes: ['openid'],
    expiresAt: Date.now() - 1
  });

  assert.equal(await store.consumeCode(codeHash, 'robotics', 'http://localhost:3000/api/auth/callback', 'challenge'), null);
});

test('encrypted flow secrets authenticate ciphertext and reject tampering', () => {
  const key = randomBytes(32);
  const encrypted = encryptSecret('pkce-verifier', key);
  assert.equal(decryptSecret(encrypted, key), 'pkce-verifier');
  const tampered = encrypted.split('.');
  const tag = tampered[2]!;
  tampered[2] = `${tag[0] === 'A' ? 'B' : 'A'}${tag.slice(1)}`;
  assert.throws(() => decryptSecret(tampered.join('.'), key));
});

test('memory store rotates client secrets with a bounded overlap', async () => {
  const store = new MemoryStore();
  const original = await store.getClient('robotics');
  assert.ok(original);
  const replacementHash = hashToken(newToken());
  const overlapEndsAt = Date.now() + 60_000;

  await store.rotateClientSecret('robotics', replacementHash, overlapEndsAt, 'test-admin');
  const duringOverlap = await store.getClient('robotics');
  assert.equal(duringOverlap?.clientSecrets.length, 2);

  await store.rotateClientSecret('robotics', hashToken(newToken()), Date.now() - 1, 'test-admin');
  const afterRotation = await store.getClient('robotics');
  assert.equal(afterRotation?.clientSecrets.length, 1);
  assert.equal(afterRotation?.clientSecrets[0]?.hash === replacementHash, false);
});

test('memory store disables clients immediately and rejects duplicate registration', async () => {
  const store = new MemoryStore();
  await assert.rejects(() => store.createClient({
    clientId: 'robotics',
    displayName: 'Duplicate robotics',
    clientSecretHash: hashToken(newToken()),
    redirectUris: ['https://robotics.example.test/callback'],
    logoutUris: [],
    enabled: true
  }, 'test-admin'));

  await store.setClientEnabled('robotics', false, 'test-admin');
  assert.equal((await store.getClient('robotics'))?.enabled, false);
  assert.equal(store.auditEvents.at(-1)?.action, 'client.disabled');
});

test('memory store enforces session expiry and revocation', async () => {
  const store = new MemoryStore();
  const hash = hashToken(newToken());
  await store.putSession({ hash, userId: 'user-1', expiresAt: Date.now() + 60_000 });
  assert.ok(await store.getSession(hash));
  await store.revokeSession(hash);
  assert.equal(await store.getSession(hash), null);

  const expiredHash = hashToken(newToken());
  await store.putSession({ hash: expiredHash, userId: 'user-1', expiresAt: Date.now() - 1 });
  assert.equal(await store.getSession(expiredHash), null);
});

test('memory store increments isolated rate-limit windows and cleans expired entries in bounded batches', async () => {
  const store = new MemoryStore();
  const key = Buffer.from('stable-test-key');
  const bucketHash = hashRateLimitKey('authorize:192.0.2.1', key);
  const otherBucketHash = hashRateLimitKey('authorize:192.0.2.2', key);
  const first = await store.incrementRateLimit(bucketHash, 60_000);
  const second = await store.incrementRateLimit(bucketHash, 60_000);
  const otherBucket = await store.incrementRateLimit(otherBucketHash, 60_000);
  assert.equal(first.count, 1);
  assert.equal(second.count, 2);
  assert.equal(otherBucket.count, 1);
  assert.ok(first.retryAfterSeconds >= 1 && first.retryAfterSeconds <= 60);

  const cleanupStore = new MemoryStore();
  await cleanupStore.incrementRateLimit(hashRateLimitKey('expired', key), 1);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(await cleanupStore.cleanupExpiredRecords(1), 1);
  await assert.rejects(() => store.cleanupExpiredRecords(0), /positive integer/);
});
