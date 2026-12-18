import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApp } from '../src/broker-app.js';
import { clientSecretMatches } from '../src/clients/credentials.js';
import { readConfig } from '../src/config.js';
import type { UpstreamOidc } from '../src/oidc/upstream.js';
import { hashToken, newToken } from '../src/storage/crypto.js';
import { MemoryStore } from '../src/storage/memory-store.js';
import { createTokenService } from '../src/tokens/token-service.js';

test('club owner request needs separate school administrator approval before one-time credential claim', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const config = readConfig({
    NODE_ENV: 'development', AUTH_ORIGIN: 'http://localhost:4000', AUTH_STORAGE: 'memory',
    UPSTREAM_OIDC_ISSUER: 'https://identity.example.test', UPSTREAM_OIDC_CLIENT_ID: 'upstream',
    UPSTREAM_OIDC_CLIENT_SECRET: 'upstream-secret', AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SIGNING_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    AUTH_ALLOWED_EMAIL_DOMAINS: 'pioneercss.org', AUTH_LAB_ACCESS_KEY: 'L'.repeat(32), AUTH_CLIENT_ADMIN_KEY: 'A'.repeat(32)
  });
  const store = new MemoryStore(config.origin);
  const upstream: UpstreamOidc = {
    async begin() { throw new Error('Not used'); },
    async complete() { throw new Error('Not used'); }
  };
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  const owner = await store.upsertUser({ issuer: config.UPSTREAM_OIDC_ISSUER, subject: 'owner', email: 'owner@pioneercss.org', emailVerified: true, name: 'Club Owner', disabled: false });
  const reviewer = await store.upsertUser({ issuer: config.UPSTREAM_OIDC_ISSUER, subject: 'reviewer', email: 'reviewer@pioneercss.org', emailVerified: true, name: 'Reviewer', disabled: false });
  const outsider = await store.upsertUser({ issuer: config.UPSTREAM_OIDC_ISSUER, subject: 'outsider', email: 'outsider@pioneercss.org', emailVerified: true, name: 'Outsider', disabled: false });
  async function cookie(userId: string) {
    const token = newToken();
    await store.putSession({ hash: hashToken(token), userId, expiresAt: Date.now() + 60_000 });
    return `${config.AUTH_COOKIE_NAME}=${token}`;
  }
  const ownerCookie = await cookie(owner.id);
  const reviewerCookie = await cookie(reviewer.id);
  const outsiderCookie = await cookie(outsider.id);
  const post = (path: string, fields: Record<string, string>, cookieValue: string, origin = config.origin) => app.request(path, {
    method: 'POST', headers: { origin, cookie: cookieValue, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString()
  });
  const fields = { club_name: 'Robotics', campus: 'pcss2', advisor_email: 'advisor@pioneercss.org',
    redirect_uri: 'https://pcssii.robotics.pcssclubs.org/api/auth/callback', logout_uri: 'https://pcssii.robotics.pcssclubs.org/' };
  assert.match(await (await app.request('/clubs/credentials')).text(), /Sign in with your school account/);
  assert.equal((await post('/clubs/credentials/request', fields, '')).status, 401);
  assert.equal((await post('/clubs/credentials/request', fields, ownerCookie, 'https://evil.example.test')).status, 403);
  config.NODE_ENV = 'production';
  assert.equal((await post('/clubs/credentials/request', { ...fields, redirect_uri: 'https://evil.example.test/callback', logout_uri: 'https://evil.example.test/' }, ownerCookie)).status, 400);
  assert.equal((await post('/clubs/credentials/request', { ...fields, redirect_uri: 'https://auth.pcssclubs.org/callback', logout_uri: 'https://auth.pcssclubs.org/' }, ownerCookie)).status, 400);
  const requested = await post('/clubs/credentials/request', fields, ownerCookie);
  assert.equal(requested.status, 200);
  assert.match(await requested.text(), /Awaiting administrator review/);
  const [request] = await store.listClientRequests(owner.id);
  assert.ok(request);
  assert.equal((await post('/clubs/credentials/claim', { request_id: request.id }, ownerCookie)).status, 409);

  const unlock = await post('/lab/unlock', { access_key: 'L'.repeat(32) }, reviewerCookie);
  assert.equal(unlock.status, 303);
  const labCookie = unlock.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(labCookie);
  const reviewerAndLab = `${reviewerCookie}; ${labCookie}`;
  assert.equal((await post('/lab/requests', { action: 'list', admin_key: 'wrong' }, reviewerAndLab)).status, 401);
  const list = await post('/lab/requests', { action: 'list', admin_key: 'A'.repeat(32) }, reviewerAndLab);
  assert.equal(list.status, 200);
  assert.match(await list.text(), /owner@pioneercss.org/);
  assert.equal((await post('/lab/requests', { action: 'approve', admin_key: 'A'.repeat(32), request_id: request.id, confirm_request_id: request.id }, reviewerAndLab)).status, 400);
  const ownLab = await post('/lab/unlock', { access_key: 'L'.repeat(32) }, ownerCookie);
  const ownerAndLab = `${ownerCookie}; ${ownLab.headers.get('set-cookie')?.split(';', 1)[0]}`;
  await post('/lab/requests', { action: 'approve', admin_key: 'A'.repeat(32), request_id: request.id, confirm_request_id: request.id, verified: 'yes' }, ownerAndLab);
  assert.equal((await store.listClientRequests(owner.id))[0]?.status, 'pending');
  const approved = await post('/lab/requests', { action: 'approve', admin_key: 'A'.repeat(32), request_id: request.id, confirm_request_id: request.id, verified: 'yes' }, reviewerAndLab);
  assert.equal(approved.status, 200);
  assert.equal((await store.listClientRequests(owner.id))[0]?.status, 'approved');
  assert.equal((await post('/clubs/credentials/claim', { request_id: request.id }, outsiderCookie)).status, 409);

  const claimed = await post('/clubs/credentials/claim', { request_id: request.id }, ownerCookie);
  assert.equal(claimed.status, 200);
  assert.equal(claimed.headers.get('cache-control'), 'no-store');
  const secret = (await claimed.text()).match(/pcss_[A-Za-z0-9_-]{43}/)?.[0];
  assert.ok(secret);
  assert.ok(clientSecretMatches(await store.getClient(request.clientId), secret));
  assert.doesNotMatch(await (await app.request('/clubs/credentials', { headers: { cookie: ownerCookie } })).text(), new RegExp(secret));
  assert.equal((await post('/clubs/credentials/claim', { request_id: request.id }, ownerCookie)).status, 409);
  assert.equal((await post('/clubs/credentials/rotate', { client_id: request.clientId, confirm_client_id: request.clientId }, outsiderCookie)).status, 403);
  assert.equal((await post('/clubs/credentials/rotate', { client_id: request.clientId, confirm_client_id: 'wrong' }, ownerCookie)).status, 400);
  const rotated = await post('/clubs/credentials/rotate', { client_id: request.clientId, confirm_client_id: request.clientId }, ownerCookie);
  assert.equal(rotated.status, 200);
  const nextSecret = (await rotated.text()).match(/pcss_[A-Za-z0-9_-]{43}/)?.[0];
  assert.ok(nextSecret && nextSecret !== secret);
  assert.ok(clientSecretMatches(await store.getClient(request.clientId), nextSecret));
  assert.ok(store.auditEvents.some(event => event.action === 'client.request.approved' && event.actor === reviewer.id));
  assert.ok(store.auditEvents.some(event => event.action === 'client.secret.rotated' && event.actor === owner.id));
  config.AUTH_CLIENT_ADMIN_KEY = undefined;
  assert.equal((await app.request('/clubs/credentials', { headers: { cookie: ownerCookie } })).status, 503);
});
