import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { readConfig } from '../src/config.js';
import { createService } from '../src/service.js';
import type { UpstreamOidc } from '../src/oidc/upstream.js';
import { MemoryStore } from '../src/storage/memory-store.js';
import { pkceS256Challenge } from '../src/storage/crypto.js';
import type { TokenService } from '../src/tokens/token-service.js';

const signingKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

function configFor(origin: string, overrides: Record<string, string> = {}) {
  return readConfig({
    AUTH_ORIGIN: origin,
    UPSTREAM_OIDC_ISSUER: 'https://identity.example.test',
    UPSTREAM_OIDC_CLIENT_ID: 'broker-client',
    UPSTREAM_OIDC_CLIENT_SECRET: 'upstream-test-secret',
    AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SIGNING_PRIVATE_KEY: signingKey,
    AUTH_STORAGE: 'memory',
    NODE_ENV: 'test',
    ...overrides
  });
}

class LifecycleStore extends MemoryStore {
  initializations = 0;
  closures = 0;
  initializationError?: Error;
  closeError?: Error;

  override async initialize() {
    this.initializations += 1;
    if (this.initializationError) throw this.initializationError;
  }

  override async close() {
    this.closures += 1;
    if (this.closeError) throw this.closeError;
  }
}

test('service instances isolate configuration, storage, and client-address resolvers', async () => {
  const firstConfig = configFor('https://first.example.test');
  const secondConfig = configFor('https://second.example.test');
  let firstResolutions = 0;
  let secondResolutions = 0;
  const first = await createService({
    config: firstConfig,
    resolveClientAddress: () => { firstResolutions += 1; return '192.0.2.1'; }
  });
  const second = await createService({
    config: secondConfig,
    resolveClientAddress: () => { secondResolutions += 1; return '192.0.2.2'; }
  });

  try {
    for (const [service, config] of [[first, firstConfig], [second, secondConfig]] as const) {
      const discovery = await service.app.request('/.well-known/openid-configuration');
      assert.equal((await discovery.json()).issuer, config.origin);
      assert.equal((await service.app.request('/authorize')).status, 400);
    }
    await first.store.upsertUser({
      issuer: firstConfig.UPSTREAM_OIDC_ISSUER,
      subject: 'isolated-user',
      emailVerified: true,
      disabled: false
    });
    assert.equal(await second.store.getUser(firstConfig.UPSTREAM_OIDC_ISSUER, 'isolated-user'), null);
    assert.equal(firstResolutions, 1);
    assert.equal(secondResolutions, 1);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test('service composes supplied upstream, storage, and token adapters through a complete flow', async () => {
  const config = configFor('https://injected.example.test');
  const store = new LifecycleStore();
  let upstreamCompletions = 0;
  let issuedSubject = '';
  const upstream: UpstreamOidc = {
    async begin(state) {
      return {
        state,
        nonce: 'provider-nonce',
        verifier: 'provider-verifier',
        authorizationUrl: `https://identity.example.test/authorize?state=${state}`
      };
    },
    async complete(url, flow) {
      assert.equal(url.searchParams.get('state'), flow.state);
      upstreamCompletions += 1;
      return { issuer: config.UPSTREAM_OIDC_ISSUER, subject: 'injected-user', emailVerified: true };
    }
  };
  const tokens: TokenService = {
    getJwks: () => ({ keys: [] }),
    async issueIdToken({ clientId, nonce, user }) {
      assert.equal(clientId, 'robotics');
      assert.equal(nonce, 'downstream-nonce');
      issuedSubject = user.id;
      return 'injected-id-token';
    },
    async issueAccessToken() { return 'injected-access-token'; },
    async verifyAccessToken(token) {
      assert.equal(token, 'injected-access-token');
      return { subject: issuedSubject, scopes: ['openid'] };
    }
  };
  const service = await createService({ config, store, upstream, tokens, resolveClientAddress: () => '192.0.2.1' });
  try {
    assert.equal(store.initializations, 1);
    const verifier = 'x'.repeat(43);
    const authorize = new URLSearchParams({
      client_id: 'robotics',
      redirect_uri: 'http://localhost:3000/api/auth/callback',
      response_type: 'code',
      state: 'downstream-state',
      nonce: 'downstream-nonce',
      code_challenge: pkceS256Challenge(verifier),
      code_challenge_method: 'S256'
    });
    const started = await service.app.request(`/authorize?${authorize}`);
    assert.equal(started.status, 302);
    const state = new URL(started.headers.get('location')!).searchParams.get('state')!;
    const callback = await service.app.request(`/callback?state=${encodeURIComponent(state)}&code=provider-code`);
    assert.equal(callback.status, 302);
    const code = new URL(callback.headers.get('location')!).searchParams.get('code')!;
    const exchanged = await service.app.request('/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: 'robotics',
        client_secret: 'local-client-secret',
        redirect_uri: 'http://localhost:3000/api/auth/callback',
        code,
        code_verifier: verifier
      }).toString()
    });
    assert.equal(exchanged.status, 200);
    assert.equal((await exchanged.json()).id_token, 'injected-id-token');
    const userinfo = await service.app.request('/userinfo', {
      headers: { authorization: 'Bearer injected-access-token' }
    });
    assert.equal(userinfo.status, 200);
    assert.deepEqual(await userinfo.json(), { sub: issuedSubject });
    assert.equal(upstreamCompletions, 1);
    assert.ok(await store.getUserById(issuedSubject));
  } finally {
    await service.close();
  }
  assert.equal(store.closures, 1);
});

test('failed initialization closes storage and preserves initialization and cleanup errors', async () => {
  const config = configFor('https://failure.example.test');
  const initializationError = new Error('test initialization failed');
  const store = new LifecycleStore();
  store.initializationError = initializationError;
  await assert.rejects(
    createService({ config, store, resolveClientAddress: () => '192.0.2.1' }),
    error => error === initializationError
  );
  assert.equal(store.closures, 1);

  const cleanupError = new Error('test cleanup failed');
  store.closeError = cleanupError;
  await assert.rejects(
    createService({ config, store, resolveClientAddress: () => '192.0.2.1' }),
    error => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [initializationError, cleanupError]);
      return true;
    }
  );
  assert.equal(store.closures, 2);
});

test('token setup failure releases initialized storage', async () => {
  const store = new LifecycleStore();
  await assert.rejects(createService({
    config: configFor('https://failure.example.test', { AUTH_SIGNING_PRIVATE_KEY: 'invalid-test-key' }),
    store,
    resolveClientAddress: () => '192.0.2.1'
  }));
  assert.equal(store.initializations, 1);
  assert.equal(store.closures, 1);
});

test('concurrent service closure is idempotent and cleanup failures remain observable', async () => {
  const store = new LifecycleStore();
  const service = await createService({
    config: configFor('https://closure.example.test'),
    store,
    resolveClientAddress: () => '192.0.2.1'
  });
  const closeError = new Error('test close failed');
  store.closeError = closeError;
  const results = await Promise.allSettled([service.close(), service.close()]);
  assert.equal(store.closures, 1);
  for (const result of results) {
    assert.equal(result.status, 'rejected');
    if (result.status === 'rejected') assert.equal(result.reason, closeError);
  }
  await assert.rejects(service.close(), error => error === closeError);
  assert.equal(store.closures, 1);
});

test('default service creation still rejects production memory storage', async () => {
  await assert.rejects(createService({
    config: configFor('https://production.example.test', { NODE_ENV: 'production' }),
    resolveClientAddress: () => '192.0.2.1'
  }), /not permitted/);
});
