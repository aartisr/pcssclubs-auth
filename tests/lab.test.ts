import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApp } from '../src/broker-app.js';
import { clientSecretMatches } from '../src/clients/credentials.js';
import { readConfig } from '../src/config.js';
import { MemoryStore } from '../src/storage/memory-store.js';
import { hashToken, newToken } from '../src/storage/crypto.js';
import { createTokenService } from '../src/tokens/token-service.js';
import type { UpstreamOidc } from '../src/oidc/upstream.js';

function setup(accessKey?: string, adminKey?: string) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const config = readConfig({
    NODE_ENV: 'development',
    AUTH_ORIGIN: 'http://localhost:4000',
    UPSTREAM_OIDC_ISSUER: 'https://identity.example.test',
    UPSTREAM_OIDC_CLIENT_ID: 'upstream-client',
    UPSTREAM_OIDC_CLIENT_SECRET: 'upstream-secret',
    AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SIGNING_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    AUTH_STORAGE: 'memory',
    AUTH_LAB_ACCESS_KEY: accessKey,
    AUTH_CLIENT_ADMIN_KEY: adminKey
  });
  const store = new MemoryStore(config.origin);
  let upstreamState = '';
  const upstream: UpstreamOidc = {
    async begin(state) {
      upstreamState = state;
      return { state, verifier: 'upstream-verifier', nonce: 'upstream-nonce', authorizationUrl: 'https://identity.example.test/authorize' };
    },
    async complete(url, flow) {
      assert.equal(url.searchParams.get('code'), 'provider-code');
      assert.equal(flow.state, upstreamState);
      return { issuer: config.UPSTREAM_OIDC_ISSUER, subject: 'student-1', email: 'student@example.test', emailVerified: true, name: 'Student' };
    }
  };
  return { config, store, upstream, upstreamState: () => upstreamState };
}

async function schoolSessionCookie(config: ReturnType<typeof readConfig>, store: MemoryStore) {
  const user = await store.upsertUser({ issuer: config.UPSTREAM_OIDC_ISSUER, subject: `admin-${newToken()}`, email: 'admin@pioneercss.org', emailVerified: true, disabled: false });
  const token = newToken();
  await store.putSession({ hash: hashToken(token), userId: user.id, expiresAt: Date.now() + 60_000 });
  return { cookie: `${config.AUTH_COOKIE_NAME}=${token}`, user };
}

test('lab checks registered club credentials and exact URLs without reflecting a secret', async () => {
  const { config, store, upstream } = setup();
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  const landing = await app.request('/lab');
  assert.equal(landing.status, 200);
  assert.match(await landing.text(), /Get your website/);
  assert.equal(landing.headers.get('cache-control'), 'no-store');

  const body = new URLSearchParams({
    client_id: 'auth-lab',
    client_secret: 'local-lab-client-secret',
    redirect_uri: `${config.origin}/lab/callback`,
    logout_uri: `${config.origin}/lab`
  });
  const request = (form: URLSearchParams, origin = config.origin) => app.request('/lab/check', {
    method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString()
  });
  const good = await request(body);
  assert.equal(good.status, 200);
  const goodHtml = await good.text();
  assert.match(goodHtml, /5 of 5 passed/);
  assert.doesNotMatch(goodHtml, /local-lab-client-secret/);
  assert.match(goodHtml, /value="http:\/\/localhost:4000\/lab\/callback"/);

  const wrong = new URLSearchParams(body);
  wrong.set('client_secret', 'incorrect-secret');
  wrong.set('redirect_uri', `${config.origin}/wrong`);
  const badHtml = await (await request(wrong)).text();
  assert.match(badHtml, /3 of 5 passed/);
  assert.match(badHtml, /The secret is missing, expired, or does not match/);
  assert.doesNotMatch(badHtml, /incorrect-secret/);
  assert.equal((await request(body, 'https://evil.example.test')).status, 403);
  const oversized = new URLSearchParams(body);
  oversized.set('client_secret', 'x'.repeat(9_000));
  assert.equal((await request(oversized)).status, 413);

  await store.createClient({
    clientId: 'sample-club', displayName: '<img src=x onerror=alert(1)>', enabled: true,
    clientSecretHash: 'unused', redirectUris: ['https://club.example.test/callback'], logoutUris: []
  }, 'test');
  const unusual = new URLSearchParams({ client_id: 'sample-club', client_secret: 'wrong', redirect_uri: 'https://club.example.test/callback' });
  const unusualHtml = await (await request(unusual)).text();
  assert.match(unusualHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(unusualHtml, /<img src=x onerror=/);
});

test('lab simulates club authorization, code exchange, and signed token validation', async () => {
  const { config, store, upstream, upstreamState } = setup();
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  const start = await app.request('/lab/start', { method: 'POST', headers: { origin: config.origin } });
  assert.equal(start.status, 303);
  const flowCookie = start.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(flowCookie);
  const authorizationUrl = new URL(start.headers.get('location')!);
  assert.equal(authorizationUrl.pathname, '/authorize');
  assert.equal(authorizationUrl.searchParams.get('client_id'), 'auth-lab');
  assert.equal(authorizationUrl.searchParams.get('redirect_uri'), `${config.origin}/lab/callback`);

  const brokerAuthorization = await app.request(`${authorizationUrl.pathname}${authorizationUrl.search}`);
  assert.equal(brokerAuthorization.status, 302);
  assert.equal(brokerAuthorization.headers.get('location'), 'https://identity.example.test/authorize');

  const brokerCallback = await app.request(`/callback?state=${encodeURIComponent(upstreamState())}&code=provider-code`);
  assert.equal(brokerCallback.status, 302);
  const clubCallback = new URL(brokerCallback.headers.get('location')!);
  assert.equal(clubCallback.pathname, '/lab/callback');
  const result = await app.request(`${clubCallback.pathname}${clubCallback.search}`, { headers: { cookie: flowCookie } });
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('location'), '/lab');
  const resultCookie = result.headers.getSetCookie().find(value => value.includes('pcss-lab-result='))?.split(';', 1)[0];
  assert.ok(resultCookie);
  const resultPage = await app.request('/lab', { headers: { cookie: resultCookie } });
  assert.match(await resultPage.text(), /Club sign-in succeeded/);
  config.AUTH_CLIENT_ADMIN_KEY = 'A'.repeat(32);
  const unauthorisedAdminPage = await app.request('/lab', { headers: { cookie: resultCookie } });
  assert.match(await unauthorisedAdminPage.text(), /this account cannot manage clients/);
  assert.match(result.headers.getSetCookie().join(' '), /Max-Age=0/);

  const replay = await app.request(`${clubCallback.pathname}${clubCallback.search}`, { headers: { cookie: flowCookie } });
  assert.equal(replay.status, 303);
  const replayCookie = replay.headers.getSetCookie().find(value => value.includes('pcss-lab-result='))?.split(';', 1)[0];
  assert.ok(replayCookie);
  assert.match(await (await app.request('/lab', { headers: { cookie: replayCookie } })).text(), /Code exchange failed/);
});

test('lab sign-in link navigates to authorization once without a form submission', async () => {
  const { config, store, upstream } = setup();
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  const page = await app.request('/lab');
  const html = await page.text();
  const token = html.match(/href="\/lab\/start\?token=([^"]+)"/)?.[1];
  const startCookie = page.headers.getSetCookie().find(value => value.includes('pcss-lab-start='))?.split(';', 1)[0];
  assert.ok(token);
  assert.ok(startCookie);
  assert.doesNotMatch(html, /<form action="\/lab\/start"/);
  assert.equal((await app.request(`/lab/start?token=${token}`)).status, 400);
  const start = await app.request(`/lab/start?token=${token}`, { headers: { cookie: startCookie } });
  assert.equal(start.status, 303);
  assert.match(start.headers.get('location') ?? '', /\/authorize\?/);
  assert.equal(start.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(start.headers.getSetCookie().some(value => value.includes('pcss-lab-start=') && value.includes('Max-Age=0')), true);
});

test('lab requires an access key when configured and never accepts cross-origin unlock', async () => {
  const { config, store, upstream } = setup('A'.repeat(32));
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  const landing = await app.request('/lab');
  assert.match(await landing.text(), /Unlock the lab/);
  assert.equal(landing.headers.get('referrer-policy'), 'same-origin');
  const body = new URLSearchParams({ access_key: 'A'.repeat(32) });
  const post = (origin: string) => app.request('/lab/unlock', { method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  assert.equal((await post('https://evil.example.test')).status, 403);
  assert.equal((await post('null')).status, 403);
  const unlocked = await post(config.origin);
  assert.equal(unlocked.status, 303);
  assert.match(unlocked.headers.get('set-cookie') ?? '', /HttpOnly/);
  const cookie = unlocked.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(cookie);
  assert.doesNotMatch(cookie, /A{32}/);
  assert.doesNotMatch(await (await app.request('/lab', { headers: { cookie } })).text(), /Unlock the lab/);
  const swappedFlowCookie = cookie.replace('pcss-lab-access=', 'pcss-lab-flow=');
  const swapped = await app.request('/lab/callback?state=anything&code=anything', { headers: { cookie: `${cookie}; ${swappedFlowCookie}` } });
  assert.equal(swapped.status, 303);
  const swappedResult = swapped.headers.getSetCookie().find(value => value.includes('pcss-lab-result='))?.split(';', 1)[0];
  assert.ok(swappedResult);
  assert.match(await (await app.request('/lab', { headers: { cookie: `${cookie}; ${swappedResult}` } })).text(), /state expired or did not match/);
  config.AUTH_LAB_ACCESS_KEY = 'B'.repeat(32);
  assert.match(await (await app.request('/lab', { headers: { cookie } })).text(), /Unlock the lab/);
});

test('client administration requires a separate key and only shows a new secret once', async () => {
  const { config, store, upstream } = setup('L'.repeat(32), 'A'.repeat(32));
  config.allowedEmailDomains = ['pioneercss.org'];
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  const form = new URLSearchParams({
    action: 'create', admin_key: 'A'.repeat(32), client_id: 'portal-prod',
    display_name: 'Pioneer Clubs portal', redirect_uri: 'https://pcssclubs.org/api/auth/callback',
    logout_uri: 'https://pcssclubs.org/'
  });
  const post = (body: URLSearchParams, cookie = '', origin = config.origin) => app.request('/lab/clients', {
    method: 'POST', headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString()
  });
  assert.equal((await post(form)).status, 401);
  const unlock = await app.request('/lab/unlock', {
    method: 'POST', headers: { origin: config.origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access_key: 'L'.repeat(32) }).toString()
  });
  const cookie = unlock.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  assert.ok(cookie);
  const beforeSchoolSignIn = await (await app.request('/lab', { headers: { cookie } })).text();
  assert.match(beforeSchoolSignIn, /Sign in with school Google/);
  assert.match(beforeSchoolSignIn, /After sign-in/);
  assert.doesNotMatch(beforeSchoolSignIn, /Create client and show secret/);
  assert.equal((await post(form, cookie)).status, 401);
  const school = await schoolSessionCookie(config, store);
  const authorizedCookie = `${cookie}; ${school.cookie}`;
  const signedInPage = await (await app.request('/lab', { headers: { cookie: authorizedCookie } })).text();
  assert.match(signedInPage, /School sign-in complete/);
  assert.match(signedInPage, /Create client and show secret/);
  assert.match(signedInPage, /<summary>Already have a client\? Rotate a lost secret<\/summary>/);
  assert.equal((await post(form, authorizedCookie, 'https://evil.example.test')).status, 403);
  const wrongKey = new URLSearchParams(form);
  wrongKey.set('admin_key', 'wrong');
  assert.equal((await post(wrongKey, authorizedCookie)).status, 401);
  const created = await post(form, authorizedCookie);
  assert.equal(created.status, 200);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const html = await created.text();
  const secret = html.match(/pcss_[A-Za-z0-9_-]{43}/)?.[0];
  assert.ok(secret);
  assert.match(html, /Copy this secret now/);
  assert.ok(clientSecretMatches(await store.getClient('portal-prod'), secret));
  assert.ok(store.auditEvents.some(event => event.action === 'client.created' && event.actor === school.user.id));
  assert.doesNotMatch(await (await app.request('/lab', { headers: { cookie } })).text(), new RegExp(secret));
  const duplicate = await post(form, authorizedCookie);
  assert.equal(duplicate.status, 400);
  assert.doesNotMatch(await duplicate.text(), new RegExp(secret));
});

test('client administration rotates only after exact confirmation', async () => {
  const { config, store, upstream } = setup('L'.repeat(32), 'A'.repeat(32));
  config.allowedEmailDomains = ['pioneercss.org'];
  await store.createClient({ clientId: 'portal-prod', displayName: 'Portal', redirectUris: ['https://pcssclubs.org/api/auth/callback'], logoutUris: ['https://pcssclubs.org/'], enabled: true, clientSecretHash: 'old-hash' }, 'test');
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  const unlock = await app.request('/lab/unlock', {
    method: 'POST', headers: { origin: config.origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access_key: 'L'.repeat(32) }).toString()
  });
  const cookie = unlock.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  const school = await schoolSessionCookie(config, store);
  const authorizedCookie = `${cookie}; ${school.cookie}`;
  const form = new URLSearchParams({ action: 'rotate', admin_key: 'A'.repeat(32), client_id: 'portal-prod', confirm_client_id: 'wrong' });
  const post = () => app.request('/lab/clients', {
    method: 'POST', headers: { origin: config.origin, cookie: authorizedCookie, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString()
  });
  assert.equal((await post()).status, 400);
  form.set('confirm_client_id', 'portal-prod');
  const rotated = await post();
  assert.equal(rotated.status, 200);
  const secret = (await rotated.text()).match(/pcss_[A-Za-z0-9_-]{43}/)?.[0];
  assert.ok(secret);
  assert.ok(clientSecretMatches(await store.getClient('portal-prod'), secret));
  assert.ok(store.auditEvents.some(event => event.action === 'client.secret.rotated' && event.actor === school.user.id));
  assert.doesNotMatch(await (await app.request('/lab', { headers: { cookie } })).text(), new RegExp(secret));
});

test('client administration is absent without its own key', async () => {
  const { config, store, upstream } = setup();
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  assert.doesNotMatch(await (await app.request('/lab')).text(), /Issue a client secret/);
  assert.equal((await app.request('/lab/clients', { method: 'POST', headers: { origin: config.origin } })).status, 404);
  assert.throws(() => readConfig({
    AUTH_ORIGIN: config.AUTH_ORIGIN, UPSTREAM_OIDC_ISSUER: config.UPSTREAM_OIDC_ISSUER,
    UPSTREAM_OIDC_CLIENT_ID: config.UPSTREAM_OIDC_CLIENT_ID, UPSTREAM_OIDC_CLIENT_SECRET: config.UPSTREAM_OIDC_CLIENT_SECRET,
    AUTH_SESSION_SECRET: config.AUTH_SESSION_SECRET,
    AUTH_LAB_ACCESS_KEY: 'same'.repeat(8), AUTH_CLIENT_ADMIN_KEY: 'same'.repeat(8)
  }), /must differ/);
});

test('lab is absent in production when no operator key is configured', async () => {
  const { config, store, upstream } = setup();
  config.NODE_ENV = 'production';
  const app = createApp(config, store, upstream, await createTokenService(config), () => '127.0.0.1');
  assert.equal((await app.request('/lab')).status, 404);
  assert.equal((await app.request('/lab/start', { method: 'POST', headers: { origin: config.origin } })).status, 404);
});

test('keyless lab refuses non-loopback peers even when they spoof the Origin header', async () => {
  const { config, store, upstream } = setup();
  const app = createApp(config, store, upstream, await createTokenService(config), () => '192.0.2.99');
  assert.equal((await app.request('/lab')).status, 404);
  assert.equal((await app.request('/lab/start', { method: 'POST', headers: { origin: config.origin } })).status, 404);
});
