import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import test from 'node:test';
import app from '../src/index.js';

test('Vercel has one unambiguous Hono entrypoint', () => {
  const supported = ['app.ts', 'index.ts', 'server.ts', 'src/app.ts', 'src/index.ts', 'src/server.ts'];
  const root = new URL('../', import.meta.url);
  const found = supported.filter(path => existsSync(new URL(path, root)));
  assert.deepEqual(found, ['src/index.ts']);
  assert.equal(typeof app.fetch, 'function');
});

test('Vercel entrypoint serves the shared Hono app with development memory storage', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const environment = {
    NODE_ENV: process.env.NODE_ENV,
    AUTH_ORIGIN: process.env.AUTH_ORIGIN,
    UPSTREAM_OIDC_ISSUER: process.env.UPSTREAM_OIDC_ISSUER,
    UPSTREAM_OIDC_CLIENT_ID: process.env.UPSTREAM_OIDC_CLIENT_ID,
    UPSTREAM_OIDC_CLIENT_SECRET: process.env.UPSTREAM_OIDC_CLIENT_SECRET,
    AUTH_SESSION_SECRET: process.env.AUTH_SESSION_SECRET,
    AUTH_SIGNING_PRIVATE_KEY: process.env.AUTH_SIGNING_PRIVATE_KEY,
    AUTH_STORAGE: process.env.AUTH_STORAGE,
    AUTH_COOKIE_NAME: process.env.AUTH_COOKIE_NAME
  };
  Object.assign(process.env, {
    NODE_ENV: 'development',
    AUTH_ORIGIN: 'https://auth.example.test',
    UPSTREAM_OIDC_ISSUER: 'https://identity.example.test',
    UPSTREAM_OIDC_CLIENT_ID: 'test-broker',
    UPSTREAM_OIDC_CLIENT_SECRET: 'test-upstream-secret',
    AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SIGNING_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    AUTH_STORAGE: 'memory',
    AUTH_COOKIE_NAME: '__Host-pcss-auth-session'
  });

  try {
    process.env.AUTH_SIGNING_PRIVATE_KEY = 'invalid-test-key';
    const failedStartup = await app.request('/health/ready');
    assert.equal(failedStartup.status, 500);
    assert.deepEqual(await failedStartup.json(), { error: 'server_error' });

    process.env.AUTH_SIGNING_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const [health, discovery] = await Promise.all([
      app.request('/health/ready'),
      app.request('/.well-known/openid-configuration')
    ]);
    assert.equal(health.status, 200);
    assert.equal((await discovery.json()).issuer, 'https://auth.example.test');
    const response = await app.request('/authorize', {
      headers: { 'x-real-ip': '192.0.2.10' }
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_client_or_redirect_uri' });
  } finally {
    for (const [key, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
