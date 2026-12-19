import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { importJWK, jwtVerify } from 'jose';
import { createApp } from '../src/broker-app.js';
import { readConfig } from '../src/config.js';
import { type UpstreamOidc } from '../src/oidc/upstream.js';
import { hashToken, pkceS256Challenge } from '../src/storage/crypto.js';
import { MemoryStore } from '../src/storage/memory-store.js';
import { createTokenService } from '../src/tokens/token-service.js';

const clientVerifier = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
const providerVerifier = 'provider-verifier-value-that-is-long-enough-for-pkce';

function createConfig() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return readConfig({
    AUTH_ORIGIN: 'https://auth.example.test',
    UPSTREAM_OIDC_ISSUER: 'https://identity.example.test',
    UPSTREAM_OIDC_CLIENT_ID: 'broker-client',
    UPSTREAM_OIDC_CLIENT_SECRET: 'upstream-secret',
    AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SIGNING_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    AUTH_STORAGE: 'memory',
    AUTH_ALLOWED_EMAIL_DOMAINS: 'example.test'
  });
}

function formRequest(params: URLSearchParams) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  };
}

test('authorization flow binds state, nonce, redirect, and PKCE through one-time code exchange', async () => {
  const config = createConfig();
  const store = new MemoryStore();
  let upstreamState = '';
  let upstreamBegins = 0;
  const upstream: UpstreamOidc = {
    async begin(state) {
      upstreamBegins += 1;
      upstreamState = state;
      return {
        state,
        verifier: providerVerifier,
        nonce: 'upstream-nonce',
        authorizationUrl: 'https://identity.example.test/authorize'
      };
    },
    async complete(url, flow) {
      assert.equal(url.searchParams.get('code'), 'provider-code');
      assert.equal(flow.state, upstreamState);
      assert.equal(flow.verifier, providerVerifier);
      assert.equal(flow.nonce, 'upstream-nonce');
      return {
        issuer: config.UPSTREAM_OIDC_ISSUER,
        subject: 'provider-subject',
        email: 'member@example.test',
        emailVerified: true,
        name: 'Member'
      };
    }
  };
  const tokens = await createTokenService(config);
  const app = createApp(config, store, upstream, tokens, () => '192.0.2.1');
  const discoveryResponse = await app.request('/.well-known/openid-configuration');
  assert.equal(discoveryResponse.status, 200);
  const discovery = await discoveryResponse.json() as { issuer: string; token_endpoint: string; jwks_uri: string };
  assert.equal(discovery.issuer, config.origin);
  assert.equal(discovery.token_endpoint, `${config.origin}/oauth/token`);
  assert.equal(discovery.jwks_uri, `${config.origin}/.well-known/jwks.json`);
  const jwksResponse = await app.request('/.well-known/jwks.json');
  assert.equal(jwksResponse.status, 200);
  const publishedKeys = await jwksResponse.json() as { keys: Array<Record<string, unknown>> };
  assert.ok(publishedKeys.keys.length > 0);
  assert.equal('d' in publishedKeys.keys[0]!, false);
  const codeChallenge = pkceS256Challenge(clientVerifier);
  const authorize = new URLSearchParams({
    client_id: 'robotics',
    redirect_uri: 'http://localhost:3000/api/auth/callback',
    response_type: 'code',
    state: 'client-state',
    nonce: 'client-nonce',
    scope: 'openid profile email',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256'
  });

  const authorizationResponse = await app.request(`/authorize?${authorize}`);
  assert.equal(authorizationResponse.status, 302);
  assert.equal(authorizationResponse.headers.get('location'), 'https://identity.example.test/authorize');

  const callbackResponse = await app.request(`/callback?state=${encodeURIComponent(upstreamState)}&code=provider-code`);
  assert.equal(callbackResponse.status, 302);
  const callbackUrl = new URL(callbackResponse.headers.get('location')!);
  assert.equal(callbackUrl.origin + callbackUrl.pathname, 'http://localhost:3000/api/auth/callback');
  assert.equal(callbackUrl.searchParams.get('state'), 'client-state');
  const code = callbackUrl.searchParams.get('code');
  assert.ok(code);
  const replayedCallback = await app.request(`/callback?state=${encodeURIComponent(upstreamState)}&code=provider-code`);
  assert.equal(replayedCallback.status, 400);
  const setCookie = callbackResponse.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Path=\//);
  assert.doesNotMatch(setCookie, /Domain=/i);
  assert.equal(callbackResponse.headers.get('cache-control'), 'no-store');
  const sessionCookieValue = /__Host-pcss-auth-session=([^;]+)/.exec(setCookie)?.[1];
  assert.ok(sessionCookieValue);

  const wrongVerifier = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: 'robotics',
    client_secret: 'local-client-secret',
    code,
    redirect_uri: 'http://localhost:3000/api/auth/callback',
    code_verifier: `${clientVerifier}wrong`
  });
  const wrongRedirect = new URLSearchParams(wrongVerifier);
  wrongRedirect.set('redirect_uri', 'http://localhost:3000/api/auth/other');
  const rejectedRedirect = await app.request('/oauth/token', formRequest(wrongRedirect));
  assert.equal(rejectedRedirect.status, 400);

  const rejectedExchange = await app.request('/oauth/token', formRequest(wrongVerifier));
  assert.equal(rejectedExchange.status, 400);

  const validVerifier = new URLSearchParams(wrongVerifier);
  validVerifier.set('code_verifier', clientVerifier);

  const unsupportedContentType = await app.request('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(validVerifier))
  });
  assert.equal(unsupportedContentType.status, 400);

  const duplicateCode = new URLSearchParams(validVerifier);
  duplicateCode.append('code', code);
  const duplicateParameter = await app.request('/oauth/token', formRequest(duplicateCode));
  assert.equal(duplicateParameter.status, 400);

  const invalidSecret = new URLSearchParams(validVerifier);
  invalidSecret.set('client_secret', 'incorrect-secret');
  const rejectedClient = await app.request('/oauth/token', formRequest(invalidSecret));
  assert.equal(rejectedClient.status, 401);

  await store.setClientEnabled('robotics', false, 'test');
  const disabledClient = await app.request('/oauth/token', formRequest(validVerifier));
  assert.equal(disabledClient.status, 401);
  await store.setClientEnabled('robotics', true, 'test');

  await store.rotateClientSecret('robotics', hashToken('replacement-secret'), Date.now() - 1, 'test');
  const expiredSecret = await app.request('/oauth/token', formRequest(validVerifier));
  assert.equal(expiredSecret.status, 401);
  validVerifier.set('client_secret', 'replacement-secret');

  const tokenResponse = await app.request('/oauth/token', formRequest(validVerifier));
  assert.equal(tokenResponse.status, 200);
  assert.equal(tokenResponse.headers.get('cache-control'), 'no-store');
  assert.equal(tokenResponse.headers.get('pragma'), 'no-cache');
  const tokenBody = await tokenResponse.json() as { access_token: string; id_token: string };
  const jwks = tokens.getJwks();
  const signingKey = await importJWK(jwks.keys[0]!, 'RS256');
  const verifiedIdToken = await jwtVerify(tokenBody.id_token, signingKey, {
    issuer: config.origin,
    audience: 'robotics'
  });
  assert.equal(verifiedIdToken.payload.nonce, 'client-nonce');
  assert.equal(verifiedIdToken.payload.email, 'member@example.test');

  const replayResponse = await app.request('/oauth/token', formRequest(validVerifier));
  assert.equal(replayResponse.status, 400);

  const userinfoResponse = await app.request('/userinfo', {
    headers: { authorization: `Bearer ${tokenBody.access_token}` }
  });
  assert.equal(userinfoResponse.status, 200);
  assert.equal(userinfoResponse.headers.get('cache-control'), 'no-store');
  const userinfo = await userinfoResponse.json() as { sub: string; email: string; name: string };
  assert.equal(userinfo.email, 'member@example.test');
  assert.equal(userinfo.name, 'Member');

  assert.equal((await app.request('/userinfo')).status, 401);
  assert.equal((await app.request('/userinfo', {
    headers: { authorization: 'Bearer invalid-token' }
  })).status, 401);

  const storedUser = await store.getUser(config.UPSTREAM_OIDC_ISSUER, 'provider-subject');
  assert.ok(storedUser);
  const openidOnlyToken = await tokens.issueAccessToken({ user: storedUser, scopes: ['openid'] });
  const openidOnlyUserinfo = await app.request('/userinfo', {
    headers: { authorization: `Bearer ${openidOnlyToken}` }
  });
  assert.deepEqual(await openidOnlyUserinfo.json(), { sub: storedUser.id });

  const reusedSession = await app.request(`/authorize?${authorize}`, {
    headers: { cookie: `__Host-pcss-auth-session=${sessionCookieValue}` }
  });
  assert.equal(reusedSession.status, 302);
  const reusedCallback = new URL(reusedSession.headers.get('location')!);
  assert.equal(reusedCallback.origin + reusedCallback.pathname, 'http://localhost:3000/api/auth/callback');
  assert.equal(upstreamBegins, 1);

  const silentAuthorize = new URLSearchParams(authorize);
  silentAuthorize.set('prompt', 'none');
  const silentGuest = await app.request(`/authorize?${silentAuthorize}`);
  assert.equal(silentGuest.status, 302);
  const silentGuestCallback = new URL(silentGuest.headers.get('location')!);
  assert.equal(silentGuestCallback.origin + silentGuestCallback.pathname, 'http://localhost:3000/api/auth/callback');
  assert.equal(silentGuestCallback.searchParams.get('error'), 'login_required');
  assert.equal(silentGuestCallback.searchParams.get('state'), 'client-state');
  assert.equal(silentGuest.headers.get('cache-control'), 'no-store');
  assert.equal(upstreamBegins, 1);
  const silentMember = await app.request(`/authorize?${silentAuthorize}`, {
    headers: { cookie: `__Host-pcss-auth-session=${sessionCookieValue}` }
  });
  assert.equal(silentMember.status, 302);
  assert.ok(new URL(silentMember.headers.get('location')!).searchParams.has('code'));
  assert.equal(upstreamBegins, 1);

  const rejectedLogout = await app.request('/logout?client_id=robotics&post_logout_redirect_uri=https%3A%2F%2Fevil.example%2F', {
    headers: { cookie: `__Host-pcss-auth-session=${sessionCookieValue}` }
  });
  assert.equal(rejectedLogout.status, 400);
  assert.ok(await store.getSession(hashToken(sessionCookieValue)));

  const logoutUrl = `/logout?client_id=robotics&post_logout_redirect_uri=${encodeURIComponent('http://localhost:3000/')}&state=logout-state`;
  const logoutResponse = await app.request(logoutUrl, { headers: { cookie: `__Host-pcss-auth-session=${sessionCookieValue}` } });
  assert.equal(logoutResponse.status, 302);
  assert.equal(new URL(logoutResponse.headers.get('location')!).searchParams.get('state'), 'logout-state');
  assert.equal(await store.getSession(hashToken(sessionCookieValue)), null);

  await app.request(`/authorize?${authorize}`, { headers: { cookie: `__Host-pcss-auth-session=${sessionCookieValue}` } });
  assert.equal(upstreamBegins, 2);
});

test('authorization rejects unregistered redirects and missing downstream PKCE', async () => {
  const config = createConfig();
  const store = new MemoryStore();
  const upstream: UpstreamOidc = {
    async begin(state) {
      return { state, verifier: providerVerifier, nonce: 'upstream-nonce', authorizationUrl: 'https://identity.example.test/authorize' };
    },
    async complete() {
      throw new Error('Not expected to be called.');
    }
  };
  const app = createApp(config, store, upstream, await createTokenService(config), () => '192.0.2.1');

  const badRedirect = await app.request('/authorize?client_id=robotics&redirect_uri=https%3A%2F%2Fevil.example%2Fcallback');
  assert.equal(badRedirect.status, 400);

  const missingPkce = await app.request('/authorize?client_id=robotics&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fcallback&state=s&nonce=n');
  assert.equal(missingPkce.status, 400);
});

test('authorization rejects ambiguous and unsupported parameters before starting upstream login', async () => {
  const config = createConfig();
  const store = new MemoryStore();
  let upstreamBegins = 0;
  const upstream: UpstreamOidc = {
    async begin(state) {
      upstreamBegins += 1;
      return { state, verifier: providerVerifier, nonce: 'upstream-nonce', authorizationUrl: 'https://identity.example.test/authorize' };
    },
    async complete() {
      throw new Error('Not expected to be called.');
    }
  };
  const app = createApp(config, store, upstream, await createTokenService(config), () => '192.0.2.1');
  const makeValidRequest = () => new URLSearchParams({
    client_id: 'robotics',
    redirect_uri: 'http://localhost:3000/api/auth/callback',
    response_type: 'code',
    state: 'client-state',
    nonce: 'client-nonce',
    scope: 'openid profile email',
    code_challenge: pkceS256Challenge(clientVerifier),
    code_challenge_method: 'S256'
  });
  const invalidRequests: Array<[string, (params: URLSearchParams) => void]> = [
    ['duplicate client id', params => params.append('client_id', 'robotics')],
    ['duplicate redirect URI', params => params.append('redirect_uri', 'http://localhost:3000/api/auth/callback')],
    ['duplicate state', params => params.append('state', 'another-state')],
    ['control character in state', params => params.set('state', 'bad\u0000state')],
    ['oversized state', params => params.set('state', 's'.repeat(513))],
    ['unsupported response type', params => params.set('response_type', 'token')],
    ['unsupported scope', params => params.set('scope', 'openid admin')],
    ['duplicate scope', params => params.set('scope', 'openid openid')],
    ['duplicate scope parameter', params => params.append('scope', 'openid')],
    ['invalid challenge encoding', params => params.set('code_challenge', 'x'.repeat(42))],
    ['non-S256 PKCE', params => params.set('code_challenge_method', 'plain')],
    ['unsupported prompt', params => params.set('prompt', 'consent')],
    ['duplicate prompt', params => {
      params.set('prompt', 'login');
      params.append('prompt', 'login');
    }]
  ];

  for (const [description, mutate] of invalidRequests) {
    const params = makeValidRequest();
    mutate(params);
    const response = await app.request(`/authorize?${params}`);
    assert.equal(response.status, 400, description);
  }
  assert.equal(upstreamBegins, 0);

  const oversizedTokenRequest = await app.request('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'x'.repeat(16_385)
  });
  assert.equal(oversizedTokenRequest.status, 413);
  assert.equal(oversizedTokenRequest.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await oversizedTokenRequest.json(), { error: 'request_too_large' });
});

test('upstream denial returns only the registered downstream redirect and state', async () => {
  const config = createConfig();
  const store = new MemoryStore();
  let upstreamState = '';
  let upstreamCompletions = 0;
  const upstream: UpstreamOidc = {
    async begin(state) {
      upstreamState = state;
      return { state, verifier: providerVerifier, nonce: 'upstream-nonce', authorizationUrl: 'https://identity.example.test/authorize' };
    },
    async complete() {
      upstreamCompletions += 1;
      throw new Error('Provider denial must not exchange a code.');
    }
  };
  const app = createApp(config, store, upstream, await createTokenService(config), () => '192.0.2.1');
  const authorize = new URLSearchParams({
    client_id: 'robotics',
    redirect_uri: 'http://localhost:3000/api/auth/callback',
    response_type: 'code',
    state: 'client-state',
    nonce: 'client-nonce',
    scope: 'openid',
    code_challenge: pkceS256Challenge(clientVerifier),
    code_challenge_method: 'S256'
  });
  assert.equal((await app.request(`/authorize?${authorize}`)).status, 302);

  const duplicateState = await app.request(
    `https://auth.example.test/callback?state=${encodeURIComponent(upstreamState)}&state=another-state`
  );
  assert.equal(duplicateState.status, 400);

  const providerDenial = await app.request(
    `https://auth.example.test/callback?state=${encodeURIComponent(upstreamState)}&error=access_denied`
  );
  assert.equal(providerDenial.status, 302);
  const downstreamUrl = new URL(providerDenial.headers.get('location')!);
  assert.equal(downstreamUrl.origin + downstreamUrl.pathname, 'http://localhost:3000/api/auth/callback');
  assert.equal(downstreamUrl.searchParams.get('error'), 'access_denied');
  assert.equal(downstreamUrl.searchParams.get('state'), 'client-state');
  assert.equal(upstreamCompletions, 0);
});

test('callback denies unverified, out-of-domain, and wrong-issuer identities without creating sessions', async () => {
  const config = createConfig();
  const store = new MemoryStore();
  let upstreamState = '';
  let identity = {
    issuer: config.UPSTREAM_OIDC_ISSUER,
    subject: 'unverified-user',
    email: 'member@example.test',
    emailVerified: false
  };
  const upstream: UpstreamOidc = {
    async begin(state) {
      upstreamState = state;
      return { state, verifier: providerVerifier, nonce: 'upstream-nonce', authorizationUrl: 'https://identity.example.test/authorize' };
    },
    async complete() {
      return identity;
    }
  };
  const app = createApp(config, store, upstream, await createTokenService(config), () => '192.0.2.1');
  const rejectedIdentities = [
    { ...identity, subject: 'unverified-user' },
    { ...identity, subject: 'outside-domain-user', email: 'member@outside.test', emailVerified: true },
    { ...identity, subject: 'wrong-issuer-user', issuer: 'https://attacker.example.test', emailVerified: true }
  ];

  for (const [index, rejectedIdentity] of rejectedIdentities.entries()) {
    identity = rejectedIdentity;
    const authorize = new URLSearchParams({
      client_id: 'robotics',
      redirect_uri: 'http://localhost:3000/api/auth/callback',
      response_type: 'code',
      state: `client-state-${index}`,
      nonce: `client-nonce-${index}`,
      scope: 'openid',
      code_challenge: pkceS256Challenge(clientVerifier),
      code_challenge_method: 'S256'
    });
    assert.equal((await app.request(`/authorize?${authorize}`)).status, 302);
    const callback = await app.request(
      `https://auth.example.test/callback?state=${encodeURIComponent(upstreamState)}&code=provider-code`
    );
    assert.equal(callback.status, index === 2 ? 400 : 403);
    assert.equal(callback.headers.get('set-cookie'), null);
    assert.equal(await store.getUser(rejectedIdentity.issuer, rejectedIdentity.subject), null);
  }
});

test('disabled accounts cannot reuse sessions, call userinfo, or complete login', async () => {
  const config = createConfig();
  const store = new MemoryStore();
  const disabledUser = await store.upsertUser({
    issuer: config.UPSTREAM_OIDC_ISSUER,
    subject: 'disabled-provider-subject',
    email: 'disabled@example.test',
    emailVerified: true,
    disabled: true
  });
  const sessionToken = 'existing-session-token';
  await store.putSession({
    hash: hashToken(sessionToken),
    userId: disabledUser.id,
    expiresAt: Date.now() + 60_000
  });
  let upstreamState = '';
  let upstreamBegins = 0;
  const upstream: UpstreamOidc = {
    async begin(state) {
      upstreamBegins += 1;
      upstreamState = state;
      return { state, verifier: providerVerifier, nonce: 'upstream-nonce', authorizationUrl: 'https://identity.example.test/authorize' };
    },
    async complete() {
      return {
        issuer: config.UPSTREAM_OIDC_ISSUER,
        subject: 'disabled-provider-subject',
        email: 'disabled@example.test',
        emailVerified: true
      };
    }
  };
  const tokens = await createTokenService(config);
  const accessToken = await tokens.issueAccessToken({ user: disabledUser, scopes: ['openid'] });
  const app = createApp(config, store, upstream, tokens, () => '192.0.2.1');
  assert.equal((await app.request('/userinfo', {
    headers: { authorization: `Bearer ${accessToken}` }
  })).status, 401);

  const authorize = new URLSearchParams({
    client_id: 'robotics',
    redirect_uri: 'http://localhost:3000/api/auth/callback',
    response_type: 'code',
    state: 'client-state',
    nonce: 'client-nonce',
    scope: 'openid',
    code_challenge: pkceS256Challenge(clientVerifier),
    code_challenge_method: 'S256'
  });
  const authorization = await app.request(`/authorize?${authorize}`, {
    headers: { cookie: `${config.AUTH_COOKIE_NAME}=${sessionToken}` }
  });
  assert.equal(authorization.status, 302);
  assert.equal(upstreamBegins, 1);
  assert.match(authorization.headers.get('location') ?? '', /^https:\/\/identity\.example\.test\//);

  const callback = await app.request(
    `https://auth.example.test/callback?state=${encodeURIComponent(upstreamState)}&code=provider-code`
  );
  assert.equal(callback.status, 403);
  assert.equal(callback.headers.get('set-cookie'), null);
});

test('sensitive endpoints reject requests over the shared rate limit', async () => {
  const config = createConfig();
  const store = new class extends MemoryStore {
    override async incrementRateLimit() {
      return { count: 121, retryAfterSeconds: 30 };
    }
  };
  const upstream: UpstreamOidc = {
    async begin() {
      throw new Error('Not expected to be called.');
    },
    async complete() {
      throw new Error('Not expected to be called.');
    }
  };
  const app = createApp(config, store, upstream, await createTokenService(config), () => '192.0.2.1');

  const response = await app.request('/authorize');
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('retry-after') ?? '', /^\d+$/);
  assert.deepEqual(await response.json(), { error: 'rate_limit_exceeded' });
});

test('readiness fails closed when storage is unavailable while liveness stays healthy', async () => {
  const config = createConfig();
  const store = new class extends MemoryStore {
    override async checkHealth() {
      throw new Error('Database connection details must not be returned.');
    }
  };
  const upstream: UpstreamOidc = {
    async begin() {
      throw new Error('Not expected to be called.');
    },
    async complete() {
      throw new Error('Not expected to be called.');
    }
  };
  const app = createApp(config, store, upstream, await createTokenService(config), () => '192.0.2.1');

  const readiness = await app.request('/health/ready');
  assert.equal(readiness.status, 503);
  assert.deepEqual(await readiness.json(), { ok: false, service: 'pcssclubs-auth' });
  const liveness = await app.request('/health/live');
  assert.equal(liveness.status, 200);
});

test('scheduled cleanup requires its bearer secret and runs a bounded batch', async () => {
  const config = { ...createConfig(), CRON_SECRET: 'c'.repeat(43) };
  const store = new class extends MemoryStore {
    cleaned = 0;

    override async cleanupExpiredRecords(batchSize: number) {
      assert.equal(batchSize, 250);
      this.cleaned += 1;
      return 4;
    }
  };
  const upstream: UpstreamOidc = {
    async begin() {
      throw new Error('Not expected to be called.');
    },
    async complete() {
      throw new Error('Not expected to be called.');
    }
  };
  let address = '192.0.2.1';
  const app = createApp(config, store, upstream, await createTokenService(config), () => address);

  const unauthorized = await app.request('/internal/cleanup');
  assert.equal(unauthorized.status, 401);
  assert.equal(store.cleaned, 0);

  address = '192.0.2.2';
  const incorrectSecret = await app.request('/internal/cleanup', {
    headers: { authorization: `Bearer ${'x'.repeat(43)}` }
  });
  assert.equal(incorrectSecret.status, 401);
  assert.equal(store.cleaned, 0);

  address = '192.0.2.3';
  const authorized = await app.request('/internal/cleanup', {
    headers: { authorization: `Bearer ${config.CRON_SECRET}` }
  });
  assert.equal(authorized.status, 200);
  assert.deepEqual(await authorized.json(), { ok: true, deleted: 4 });
  assert.equal(store.cleaned, 1);
});

test('authorization flow state is single-use', async () => {
  const store = new MemoryStore();
  const stateHash = hashToken('state');
  const flow = {
    stateHash,
    clientState: 'client-state',
    clientId: 'robotics',
    redirectUri: 'http://localhost:3000/api/auth/callback',
    codeChallenge: pkceS256Challenge(clientVerifier),
    verifierCiphertext: 'not-used-by-store',
    upstreamNonce: 'upstream-nonce',
    downstreamNonce: 'client-nonce',
    scopes: ['openid'],
    expiresAt: Date.now() + 60_000
  };
  await store.putFlow(flow);

  assert.deepEqual(await store.consumeFlow(stateHash), flow);
  assert.equal(await store.consumeFlow(stateHash), null);
});
