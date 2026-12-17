import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { Pool } from 'pg';
import { MemoryStore } from '../src/storage/memory-store.js';
import { PostgresStore } from '../src/storage/postgres/store.js';
import { hashRateLimitKey, hashToken, newToken } from '../src/storage/crypto.js';
import type { Store } from '../src/storage/store.js';

async function registerStoreContractTests(context: TestContext, store: Store, namespace: string) {
  const clientId = `contract-${namespace}`;
  const issuer = `https://storage-contract.example.test/${namespace}`;
  const actor = `contract-test-${namespace}`;
  const clientSecretHash = hashToken(newToken());
  const user = await store.upsertUser({
    issuer,
    subject: `subject-${namespace}`,
    email: `member-${namespace}@example.test`,
    emailVerified: true,
    name: 'Contract User',
    disabled: false
  });

  await store.createClient({
    clientId,
    displayName: `Storage contract ${namespace}`,
    clientSecretHash,
    redirectUris: ['https://client.example.test/callback'],
    logoutUris: ['https://client.example.test/'],
    enabled: true
  }, actor);

  await context.test('client secrets rotate with bounded overlap and can be disabled', async () => {
    const first = await store.getClient(clientId);
    assert.ok(first);
    assert.deepEqual(first.clientSecrets.map(secret => secret.hash), [clientSecretHash]);

    const secondSecretHash = hashToken(newToken());
    await store.rotateClientSecret(clientId, secondSecretHash, Date.now() + 60_000, actor);
    const overlapping = await store.getClient(clientId);
    assert.deepEqual(
      new Set(overlapping?.clientSecrets.map(secret => secret.hash)),
      new Set([clientSecretHash, secondSecretHash])
    );

    const thirdSecretHash = hashToken(newToken());
    await store.rotateClientSecret(clientId, thirdSecretHash, Date.now() - 1_000, actor);
    const rotated = await store.getClient(clientId);
    assert.deepEqual(rotated?.clientSecrets.map(secret => secret.hash), [thirdSecretHash]);

    await store.setClientEnabled(clientId, false, actor);
    assert.equal((await store.getClient(clientId))?.enabled, false);
    await store.setClientEnabled(clientId, true, actor);
    assert.equal((await store.getClient(clientId))?.enabled, true);
  });

  await context.test('identity upsert preserves disabled status and supports issuer-subject lookup', async () => {
    const disabledSubject = `disabled-${namespace}`;
    const disabled = await store.upsertUser({
      issuer,
      subject: disabledSubject,
      emailVerified: false,
      disabled: true
    });
    const refreshed = await store.upsertUser({
      issuer,
      subject: disabledSubject,
      email: `updated-${namespace}@example.test`,
      emailVerified: true,
      name: 'Updated User',
      disabled: false
    });

    assert.equal(refreshed.id, disabled.id);
    assert.equal(refreshed.disabled, true);
    assert.equal((await store.getUser(issuer, disabledSubject))?.id, disabled.id);
    assert.equal((await store.getUserById(disabled.id))?.email, `updated-${namespace}@example.test`);
    assert.equal((await store.getUserById(user.id))?.id, user.id);
  });

  await context.test('authorization flows expire and can be consumed only once', async () => {
    const stateHash = hashToken(`flow-${namespace}`);
    await store.putFlow({
      stateHash,
      clientState: `client-state-${namespace}`,
      clientId,
      redirectUri: 'https://client.example.test/callback',
      codeChallenge: `challenge-${namespace}`,
      verifierCiphertext: `encrypted-verifier-${namespace}`,
      upstreamNonce: `upstream-nonce-${namespace}`,
      downstreamNonce: `downstream-nonce-${namespace}`,
      scopes: ['openid', 'email'],
      expiresAt: Date.now() + 60_000
    });

    const flow = await store.consumeFlow(stateHash);
    assert.equal(flow?.clientId, clientId);
    assert.equal(flow?.downstreamNonce, `downstream-nonce-${namespace}`);
    assert.equal(await store.consumeFlow(stateHash), null);

    const expiredStateHash = hashToken(`expired-flow-${namespace}`);
    await store.putFlow({
      stateHash: expiredStateHash,
      clientState: 'expired',
      clientId,
      redirectUri: 'https://client.example.test/callback',
      codeChallenge: `challenge-${namespace}`,
      verifierCiphertext: `encrypted-verifier-${namespace}`,
      upstreamNonce: `upstream-nonce-${namespace}`,
      downstreamNonce: `downstream-nonce-${namespace}`,
      scopes: ['openid'],
      expiresAt: Date.now() - 1
    });
    assert.equal(await store.consumeFlow(expiredStateHash), null);
  });

  await context.test('authorization codes enforce all bindings and are redeemed atomically once', async () => {
    const codeHash = hashToken(`code-${namespace}`);
    const redirectUri = 'https://client.example.test/callback';
    const codeChallenge = `challenge-${namespace}`;
    await store.putCode({
      hash: codeHash,
      clientId,
      userId: user.id,
      redirectUri,
      codeChallenge,
      nonce: `nonce-${namespace}`,
      scopes: ['openid', 'profile'],
      expiresAt: Date.now() + 60_000
    });

    assert.equal(await store.consumeCode(codeHash, 'wrong-client', redirectUri, codeChallenge), null);
    assert.equal(await store.consumeCode(codeHash, clientId, 'https://wrong.example.test/callback', codeChallenge), null);
    assert.equal(await store.consumeCode(codeHash, clientId, redirectUri, 'wrong-challenge'), null);

    const results = await Promise.all([
      store.consumeCode(codeHash, clientId, redirectUri, codeChallenge),
      store.consumeCode(codeHash, clientId, redirectUri, codeChallenge)
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(results.find(Boolean)?.userId, user.id);
    assert.equal(await store.consumeCode(codeHash, clientId, redirectUri, codeChallenge), null);

    const expiredCodeHash = hashToken(`expired-code-${namespace}`);
    await store.putCode({
      hash: expiredCodeHash,
      clientId,
      userId: user.id,
      redirectUri,
      codeChallenge,
      nonce: `expired-nonce-${namespace}`,
      scopes: ['openid'],
      expiresAt: Date.now() - 1
    });
    assert.equal(await store.consumeCode(expiredCodeHash, clientId, redirectUri, codeChallenge), null);
  });

  await context.test('sessions are readable until revoked or expired', async () => {
    const sessionHash = hashToken(`session-${namespace}`);
    await store.putSession({ hash: sessionHash, userId: user.id, expiresAt: Date.now() + 60_000 });
    assert.equal((await store.getSession(sessionHash))?.userId, user.id);
    await store.revokeSession(sessionHash);
    assert.equal(await store.getSession(sessionHash), null);

    const expiredSessionHash = hashToken(`expired-session-${namespace}`);
    await store.putSession({ hash: expiredSessionHash, userId: user.id, expiresAt: Date.now() - 1 });
    assert.equal(await store.getSession(expiredSessionHash), null);
  });

  await context.test('rate limits count requests independently by bucket', async () => {
    const key = Buffer.from(`contract-key-${namespace}`);
    const bucket = hashRateLimitKey(`authorize:${namespace}`, key);
    const otherBucket = hashRateLimitKey(`token:${namespace}`, key);
    const first = await store.incrementRateLimit(bucket, 60_000);
    const second = await store.incrementRateLimit(bucket, 60_000);
    const isolated = await store.incrementRateLimit(otherBucket, 60_000);

    assert.equal(first.count, 1);
    assert.equal(second.count, 2);
    assert.equal(isolated.count, 1);
    assert.ok(first.retryAfterSeconds >= 1 && first.retryAfterSeconds <= 60);
  });

  await context.test('expired records can be cleaned and cleanup batches must be positive', async () => {
    const shortWindowBucket = hashRateLimitKey(`cleanup:${namespace}`, Buffer.from(namespace));
    await store.incrementRateLimit(shortWindowBucket, 1);
    await new Promise(resolve => setTimeout(resolve, 10));

    assert.ok(await store.cleanupExpiredRecords(100) > 0);
    await assert.rejects(() => store.cleanupExpiredRecords(0), /positive integer/);
  });
}

test('MemoryStore satisfies the shared storage contract', async context => {
  const store = new MemoryStore();
  await store.initialize();
  try {
    await store.checkHealth();
    await registerStoreContractTests(context, store, randomBytes(8).toString('hex'));
  } finally {
    await store.close();
  }
});

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  test('PostgresStore satisfies the shared storage contract', {
    skip: 'Set TEST_DATABASE_URL to an isolated disposable PostgreSQL database to run this contract.'
  }, () => {});
} else {
  test('PostgresStore satisfies the shared storage contract in an isolated schema', async context => {
    const schema = `storage_contract_${randomBytes(8).toString('hex')}`;
    const namespace = randomBytes(8).toString('hex');
    const adminPool = new Pool({
      connectionString: testDatabaseUrl,
      max: 1,
      application_name: 'pcssclubs-auth-contract-admin'
    });
    let schemaCreated = false;
    let testStore: PostgresStore | undefined;

    try {
      await adminPool.query(`CREATE SCHEMA "${schema}"`);
      schemaCreated = true;
      const testPool = new Pool({
        connectionString: testDatabaseUrl,
        max: 4,
        application_name: 'pcssclubs-auth-contract',
        options: `-c search_path=${schema}`
      });
      testStore = new PostgresStore(testPool);
      await applyTestMigrations(testPool);
      await testStore.initialize();
      await testStore.checkHealth();
      await registerStoreContractTests(context, testStore, namespace);
    } finally {
      try {
        if (testStore) await testStore.close();
      } finally {
        try {
          if (schemaCreated) await adminPool.query(`DROP SCHEMA "${schema}" CASCADE`);
        } finally {
          await adminPool.end();
        }
      }
    }
  });
}

async function applyTestMigrations(pool: Pool) {
  const migrationsDirectory = new URL('../migrations/', import.meta.url);
  const files = (await readdir(migrationsDirectory))
    .filter(file => /^\d+_.+\.sql$/.test(file))
    .sort();
  if (!files.length) throw new Error('No PostgreSQL migrations were found for the storage contract test.');

  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    await connection.query(
      `CREATE TABLE schema_migrations (
         version text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`
    );
    for (const file of files) {
      const version = file.slice(0, -'.sql'.length);
      await connection.query(await readFile(new URL(file, migrationsDirectory), 'utf8'));
      await connection.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    }
    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }
}
