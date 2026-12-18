import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { exportJWK, generateKeyPair, importJWK, SignJWT, jwtVerify } from 'jose';
import type { CustomFetch } from 'openid-client';
import { createApp } from '../src/broker-app.js';
import { readConfig } from '../src/config.js';
import { createUpstreamOidc } from '../src/oidc/upstream.js';
import { MemoryStore } from '../src/storage/memory-store.js';
import { createTokenService } from '../src/tokens/token-service.js';

const clientVerifier = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';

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

async function createTestIssuer(
  config: ReturnType<typeof createConfig>,
  issuerOptions: {
    discoveryIssuer?: string;
    tokenIssuer?: string;
    tokenAudience?: string;
    tokenNonce?: (expectedNonce: string) => string;
    publishWrongSigningKey?: boolean;
  } = {}
) {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwksPublicKey = issuerOptions.publishWrongSigningKey
    ? (await generateKeyPair('RS256')).publicKey
    : publicKey;
  const publicJwk = { ...await exportJWK(jwksPublicKey), kid: 'test-issuer-key', alg: 'RS256', use: 'sig' };
  let authorizationParameters: URLSearchParams | undefined;
  let tokenRequests = 0;
  let discoveryRequests = 0;

  const customFetch: CustomFetch = async (input, requestOptions) => {
    const url = new URL(input);
    if (url.pathname === '/.well-known/openid-configuration') {
      discoveryRequests += 1;
      return Response.json({
        issuer: issuerOptions.discoveryIssuer ?? config.UPSTREAM_OIDC_ISSUER,
        authorization_endpoint: `${config.UPSTREAM_OIDC_ISSUER}/authorize`,
        token_endpoint: `${config.UPSTREAM_OIDC_ISSUER}/token`,
        jwks_uri: `${config.UPSTREAM_OIDC_ISSUER}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        token_endpoint_auth_methods_supported: ['client_secret_post']
      });
    }

    if (url.pathname === '/jwks') return Response.json({ keys: [publicJwk] });

    if (url.pathname === '/token' && requestOptions.method === 'POST') {
      tokenRequests += 1;
      const body = new URLSearchParams(String(requestOptions.body));
      const verifier = body.get('code_verifier') ?? '';
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      assert.equal(body.get('grant_type'), 'authorization_code');
      assert.equal(body.get('code'), 'upstream-code');
      assert.equal(body.get('client_id'), config.UPSTREAM_OIDC_CLIENT_ID);
      assert.equal(body.get('client_secret'), config.UPSTREAM_OIDC_CLIENT_SECRET);
      assert.equal(body.get('redirect_uri'), `${config.origin}/callback`);
      assert.equal(
        challenge,
        authorizationParameters?.get('code_challenge'),
        'the issuer must receive the verifier matching the S256 authorization challenge'
      );

      const idToken = await new SignJWT({
        email: 'member@example.test',
        email_verified: true,
        name: 'Member',
        nonce: issuerOptions.tokenNonce?.(authorizationParameters?.get('nonce') ?? '')
          ?? authorizationParameters?.get('nonce')
      })
        .setProtectedHeader({ alg: 'RS256', kid: publicJwk.kid })
        .setIssuer(issuerOptions.tokenIssuer ?? config.UPSTREAM_OIDC_ISSUER)
        .setAudience(issuerOptions.tokenAudience ?? config.UPSTREAM_OIDC_CLIENT_ID)
        .setSubject('provider-subject')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      return Response.json({
        access_token: 'provider-access-token',
        token_type: 'Bearer',
        expires_in: 300,
        id_token: idToken
      });
    }

    throw new Error(`Unexpected test issuer request: ${requestOptions.method} ${url.pathname}`);
  };

  return {
    customFetch,
    get tokenRequests() {
      return tokenRequests;
    },
    get discoveryRequests() {
      return discoveryRequests;
    },
    captureAuthorizationUrl(url: string) {
      authorizationParameters = new URL(url).searchParams;
    }
  };
}

function formRequest(params: URLSearchParams) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  };
}

test('upstream OIDC login completes the broker authorization and token exchange', async () => {
  const config = createConfig();
  const issuer = await createTestIssuer(config);
  const upstream = createUpstreamOidc(config, { customFetch: issuer.customFetch });
  const store = new MemoryStore();
  const tokens = await createTokenService(config);
  const app = createApp(config, store, upstream, tokens, () => '192.0.2.1');
  const authorize = new URLSearchParams({
    client_id: 'robotics',
    redirect_uri: 'http://localhost:3000/api/auth/callback',
    response_type: 'code',
    state: 'client-state',
    nonce: 'client-nonce',
    scope: 'openid profile email',
    code_challenge: createHash('sha256').update(clientVerifier).digest('base64url'),
    code_challenge_method: 'S256'
  });

  const authorizeResponse = await app.request(`/authorize?${authorize}`);
  assert.equal(authorizeResponse.status, 302);
  const providerAuthorizationUrl = authorizeResponse.headers.get('location');
  assert.ok(providerAuthorizationUrl);
  issuer.captureAuthorizationUrl(providerAuthorizationUrl);

  const providerParameters = new URL(providerAuthorizationUrl).searchParams;
  assert.equal(providerParameters.get('response_type'), 'code');
  assert.equal(providerParameters.get('code_challenge_method'), 'S256');
  assert.ok(providerParameters.get('state'));
  assert.ok(providerParameters.get('nonce'));

  const providerCallback = new URL('/callback', config.origin);
  providerCallback.searchParams.set('state', providerParameters.get('state')!);
  providerCallback.searchParams.set('code', 'upstream-code');
  const callbackResponse = await app.request(providerCallback);
  assert.equal(callbackResponse.status, 302);

  const downstreamCallback = new URL(callbackResponse.headers.get('location')!);
  assert.equal(downstreamCallback.searchParams.get('state'), 'client-state');
  const code = downstreamCallback.searchParams.get('code');
  assert.ok(code);

  const tokenParameters = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: 'robotics',
    client_secret: 'local-client-secret',
    code,
    redirect_uri: 'http://localhost:3000/api/auth/callback',
    code_verifier: clientVerifier
  });
  const tokenResponse = await app.request('/oauth/token', formRequest(tokenParameters));
  assert.equal(tokenResponse.status, 200);
  const tokenBody = await tokenResponse.json() as { id_token: string; access_token: string };
  const brokerJwk = tokens.getJwks().keys[0]!;
  const brokerKey = await importJWK(brokerJwk, 'RS256');
  const verified = await jwtVerify(tokenBody.id_token, brokerKey, {
    issuer: config.origin,
    audience: 'robotics'
  });
  assert.equal(verified.payload.email, 'member@example.test');
  assert.equal(verified.payload.nonce, 'client-nonce');
  assert.ok(tokenBody.access_token);
});

test('upstream OIDC client rejects mismatched callback state before requesting tokens', async () => {
  const config = createConfig();
  const issuer = await createTestIssuer(config);
  const upstream = createUpstreamOidc(config, { customFetch: issuer.customFetch });
  const flow = await upstream.begin('expected-state');
  issuer.captureAuthorizationUrl(flow.authorizationUrl);

  const callback = new URL('/callback?code=upstream-code&state=wrong-state', config.origin);
  await assert.rejects(() => upstream.complete(callback, flow));
  assert.equal(issuer.tokenRequests, 0);
});

test('upstream OIDC discovery is shared by concurrent authorization requests', async () => {
  const config = createConfig();
  const issuer = await createTestIssuer(config);
  const upstream = createUpstreamOidc(config, { customFetch: issuer.customFetch });

  const flows = await Promise.all([
    upstream.begin('state-one'),
    upstream.begin('state-two')
  ]);
  assert.equal(issuer.discoveryRequests, 1);
  assert.notEqual(flows[0]?.verifier, flows[1]?.verifier);
  assert.notEqual(flows[0]?.nonce, flows[1]?.nonce);
});

test('upstream OIDC client rejects an ID token with a mismatched nonce', async () => {
  const config = createConfig();
  const issuer = await createTestIssuer(config, { tokenNonce: () => 'wrong-nonce' });
  const upstream = createUpstreamOidc(config, { customFetch: issuer.customFetch });
  const flow = await upstream.begin('expected-state');
  issuer.captureAuthorizationUrl(flow.authorizationUrl);

  const callback = new URL('/callback?code=upstream-code&state=expected-state', config.origin);
  await assert.rejects(() => upstream.complete(callback, flow));
  assert.equal(issuer.tokenRequests, 1);
});

test('upstream OIDC client rejects an ID token whose signature does not match the discovered JWKS', async () => {
  const config = createConfig();
  const issuer = await createTestIssuer(config, { publishWrongSigningKey: true });
  const upstream = createUpstreamOidc(config, { customFetch: issuer.customFetch });
  const flow = await upstream.begin('expected-state');
  issuer.captureAuthorizationUrl(flow.authorizationUrl);

  const callback = new URL('/callback?code=upstream-code&state=expected-state', config.origin);
  await assert.rejects(() => upstream.complete(callback, flow));
});

test('upstream OIDC client rejects an ID token with the wrong audience or issuer', async t => {
  for (const [label, issuerOptions] of [
    ['audience', { tokenAudience: 'another-client' }],
    ['issuer', { tokenIssuer: 'https://attacker.example.test' }]
  ] as const) {
    await t.test(label, async () => {
      const config = createConfig();
      const issuer = await createTestIssuer(config, issuerOptions);
      const upstream = createUpstreamOidc(config, { customFetch: issuer.customFetch });
      const flow = await upstream.begin('expected-state');
      issuer.captureAuthorizationUrl(flow.authorizationUrl);

      const callback = new URL('/callback?code=upstream-code&state=expected-state', config.origin);
      await assert.rejects(() => upstream.complete(callback, flow));
    });
  }
});

test('upstream OIDC client rejects discovery metadata for a different issuer', async () => {
  const config = createConfig();
  const issuer = await createTestIssuer(config, { discoveryIssuer: 'https://attacker.example.test' });
  const upstream = createUpstreamOidc(config, { customFetch: issuer.customFetch });

  await assert.rejects(() => upstream.begin('expected-state'));
  await assert.rejects(() => upstream.begin('expected-state'));
  assert.equal(issuer.discoveryRequests, 2);
  assert.equal(issuer.tokenRequests, 0);
});
