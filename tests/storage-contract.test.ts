import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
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

  await context.test('approved owner claims a client once and can rotate only their own secret', async () => {
    const reviewer = await store.upsertUser({ issuer, subject: `reviewer-${namespace}`, email: `reviewer-${namespace}@example.test`, emailVerified: true, disabled: false });
    const outsider = await store.upsertUser({ issuer, subject: `outsider-${namespace}`, email: `outsider-${namespace}@example.test`, emailVerified: true, disabled: false });
    const request = {
      id: randomUUID(), clientId: `club-request-${namespace}`, ownerUserId: user.id,
      clubName: 'Robotics', campus: 'pcss2', advisorEmail: 'advisor@example.test',
      redirectUri: 'https://robotics.example.test/api/auth/callback', logoutUri: 'https://robotics.example.test/'
    };
    await store.createClientRequest(request);
    assert.equal((await store.listClientRequests(user.id))[0]?.status, 'pending');
    assert.equal(await store.claimClientRequest(request.id, user.id, hashToken(newToken())), null);
    assert.equal(await store.decideClientRequest(request.id, true, user.id), false);
    assert.equal(await store.decideClientRequest(request.id, true, reviewer.id), true);
    assert.equal((await store.listClientRequests(user.id))[0]?.status, 'approved');
    assert.equal(await store.claimClientRequest(request.id, outsider.id, hashToken(newToken())), null);
    const initialHash = hashToken(newToken());
    const claimed = await store.claimClientRequest(request.id, user.id, initialHash);
    assert.equal(claimed?.status, 'claimed');
    assert.equal(await store.claimClientRequest(request.id, user.id, hashToken(newToken())), null);
    assert.deepEqual((await store.getClient(request.clientId))?.redirectUris, [request.redirectUri]);
    assert.equal(await store.rotateOwnedClientSecret(request.clientId, outsider.id, hashToken(newToken()), Date.now() + 60_000), false);
    const nextHash = hashToken(newToken());
    assert.equal(await store.rotateOwnedClientSecret(request.clientId, user.id, nextHash, Date.now() + 60_000), true);
    assert.equal((await store.getClient(request.clientId))?.clientSecrets.some(secret => secret.hash === nextHash), true);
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

  await context.test('concurrent identity upserts preserve a single stable user ID', async () => {
    const subject = `concurrent-${namespace}`;
    const users = await Promise.all(Array.from({ length: 8 }, () => store.upsertUser({
      issuer,
      subject,
      emailVerified: true,
      disabled: false
    })));
    assert.equal(new Set(users.map(result => result.id)).size, 1);
    assert.equal((await store.getUser(issuer, subject))?.id, users[0]?.id);
  });

  await context.test('stored client and identity records are isolated from caller mutations', async () => {
    const registration = {
      clientId: `snapshot-${namespace}`,
      displayName: 'Snapshot client',
      clientSecretHash: hashToken(newToken()),
      redirectUris: ['https://client.example.test/callback'],
      logoutUris: ['https://client.example.test/'],
      enabled: true
    };
    await store.createClient(registration, actor);
    registration.redirectUris.push('https://other.example.test/callback');
    const client = await store.getClient(registration.clientId);
    assert.ok(client);
    assert.deepEqual(client.redirectUris, ['https://client.example.test/callback']);
    client.redirectUris.length = 0;
    client.logoutUris.length = 0;
    client.clientSecrets[0]!.hash = 'changed-by-caller';
    const storedClient = await store.getClient(registration.clientId);
    assert.deepEqual(storedClient?.redirectUris, ['https://client.example.test/callback']);
    assert.deepEqual(storedClient?.logoutUris, ['https://client.example.test/']);
    assert.equal(storedClient?.clientSecrets[0]?.hash, registration.clientSecretHash);

    const created = await store.upsertUser({
      issuer,
      subject: `snapshot-${namespace}`,
      emailVerified: true,
      disabled: true
    });
    created.disabled = false;
    assert.equal((await store.getUserById(created.id))?.disabled, true);
    const readBack = await store.getUser(issuer, created.subject);
    assert.ok(readBack);
    readBack.disabled = false;
    assert.equal((await store.getUser(issuer, created.subject))?.disabled, true);
    const byId = await store.getUserById(created.id);
    assert.ok(byId);
    byId.disabled = false;
    assert.equal((await store.getUserById(created.id))?.disabled, true);
  });

  await context.test('code and session writes and reads do not expose mutable stored records', async () => {
    const code = {
      hash: hashToken(`snapshot-code-${namespace}`),
      clientId,
      userId: user.id,
      redirectUri: 'https://client.example.test/callback',
      codeChallenge: `snapshot-challenge-${namespace}`,
      nonce: `snapshot-nonce-${namespace}`,
      scopes: ['openid'],
      expiresAt: Date.now() + 60_000
    };
    await store.putCode(code);
    code.scopes.push('email');
    const redeemed = await store.consumeCode(code.hash, clientId, code.redirectUri, code.codeChallenge);
    assert.ok(redeemed);
    assert.deepEqual(redeemed.scopes, ['openid']);
    redeemed.usedAt = undefined;
    assert.equal(await store.consumeCode(code.hash, clientId, code.redirectUri, code.codeChallenge), null);

    const session = {
      hash: hashToken(`snapshot-session-${namespace}`),
      userId: user.id,
      expiresAt: Date.now() + 60_000
    };
    await store.putSession(session);
    session.expiresAt = Date.now() - 1;
    const readBack = await store.getSession(session.hash);
    assert.ok(readBack);
    readBack.expiresAt = Date.now() - 1;
    assert.ok(await store.getSession(session.hash));
  });

  await context.test('authorization flows expire and can be consumed only once', async () => {
    const stateHash = hashToken(`flow-${namespace}`);
    const pendingFlow = {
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
    };
    await store.putFlow(pendingFlow);
    pendingFlow.scopes.push('profile');
    pendingFlow.expiresAt = Date.now() - 1;

    const flow = await store.consumeFlow(stateHash);
    assert.equal(flow?.clientId, clientId);
    assert.equal(flow?.downstreamNonce, `downstream-nonce-${namespace}`);
    assert.deepEqual(flow?.scopes, ['openid', 'email']);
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
