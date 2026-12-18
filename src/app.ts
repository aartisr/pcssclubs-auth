import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { AuthConfig } from './config.js';
import { decryptSecret, encryptSecret, hashRateLimitKey, hashToken, isValidPkceChallenge, isValidPkceVerifier, newToken, pkceS256Challenge, verifySecretHash } from './storage/crypto.js';
import type { Store, User } from './storage/store.js';
import type { TokenService } from './tokens/token-service.js';
import type { UpstreamOidc } from './oidc/upstream.js';

const flowLifetimeMs = 5 * 60_000;
const codeLifetimeMs = 60_000;
const rateLimitWindowMs = 60_000;
const rateLimits = {
  authorize: 120,
  callback: 60,
  token: 30,
  userinfo: 120,
  logout: 60,
  cleanup: 2
} as const;
const allowedScopes = new Set(['openid', 'profile', 'email']);
const operationLabels = new Map([
  ['GET /authorize', 'authorization'],
  ['GET /callback', 'callback'],
  ['POST /oauth/token', 'token_exchange'],
  ['GET /userinfo', 'userinfo'],
  ['GET /logout', 'logout'],
  ['POST /logout', 'logout'],
  ['GET /internal/cleanup', 'maintenance']
]);
type RateLimitRoute = keyof typeof rateLimits;
export type ClientAddressResolver = (context: Context) => string;

function isValidOpaqueValue(value: string) {
  return value.length > 0 && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);
}

async function checkRateLimit(
  context: Context,
  store: Store,
  config: AuthConfig,
  resolveClientAddress: ClientAddressResolver,
  route: RateLimitRoute
) {
  const clientAddress = resolveClientAddress(context);
  if (!clientAddress || clientAddress.length > 128) throw new Error('Client address resolver returned an invalid address.');
  const bucketHash = hashRateLimitKey(`${route}:${clientAddress}`, config.sessionKey);
  const counter = await store.incrementRateLimit(bucketHash, rateLimitWindowMs);
  if (counter.count <= rateLimits[route]) return null;

  context.header('Retry-After', String(counter.retryAfterSeconds));
  context.header('Cache-Control', 'no-store');
  return context.json({ error: 'rate_limit_exceeded' }, 429);
}

function getSingleParameter(params: URLSearchParams, name: string) {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : null;
}

function parseScopes(value: string | null) {
  const scopes = value?.trim().split(/\s+/).filter(Boolean) ?? ['openid'];
  if (!scopes.includes('openid') || new Set(scopes).size !== scopes.length || scopes.some(scope => !allowedScopes.has(scope))) return null;
  return scopes;
}

function getAuthorizeParameter(params: URLSearchParams, name: string) {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : null;
}

async function createCodeRedirect(
  store: Store,
  flow: { clientId: string; redirectUri: string; codeChallenge: string; downstreamNonce: string; scopes: string[]; clientState: string },
  user: User
) {
  const code = newToken();
  await store.putCode({
    hash: hashToken(code),
    clientId: flow.clientId,
    userId: user.id,
    redirectUri: flow.redirectUri,
    codeChallenge: flow.codeChallenge,
    nonce: flow.downstreamNonce,
    scopes: flow.scopes,
    expiresAt: Date.now() + codeLifetimeMs
  });
  const target = new URL(flow.redirectUri);
  target.searchParams.set('code', code);
  target.searchParams.set('state', flow.clientState);
  return target.href;
}

function isEmailAllowed(email: string | undefined, verified: boolean, allowedDomains: string[]) {
  if (!allowedDomains.length) return true;
  if (!email || !verified) return false;
  const separator = email.lastIndexOf('@');
  if (separator <= 0 || separator === email.length - 1) return false;
  return allowedDomains.includes(email.slice(separator + 1).toLowerCase());
}

function isValidClientSecret(secret: string, hashes: { hash: string; expiresAt?: number }[]) {
  let valid = false;
  for (const candidate of hashes) {
    const matches = verifySecretHash(secret, candidate.hash);
    valid = valid || (matches && (candidate.expiresAt === undefined || candidate.expiresAt > Date.now()));
  }
  return valid;
}

export function createApp(
  config: AuthConfig,
  store: Store,
  upstream: UpstreamOidc,
  tokens: TokenService,
  resolveClientAddress: ClientAddressResolver
) {
  const app = new Hono();

  app.use('*', async (c, next) => {
    const operation = operationLabels.get(`${c.req.method} ${c.req.path}`);
    if (!operation) return next();

    const startedAt = performance.now();
    await next();
    console.info(JSON.stringify({
      level: 'info',
      event: 'authentication_request_completed',
      operation,
      status: c.res.status,
      durationMs: Math.round(performance.now() - startedAt)
    }));
  });
  app.use('/oauth/token', bodyLimit({
    maxSize: 16 * 1024,
    onError: c => {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');
      return c.json({ error: 'request_too_large' }, 413);
    }
  }));
  app.use('/callback', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
  });
  app.use('/oauth/token', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
  });
  app.use('/userinfo', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
  });
  app.onError((error, c) => {
    console.error(JSON.stringify({
      level: 'error',
      event: 'authentication_request_failed',
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      error: error.name
    }));
    return c.json({ error: 'server_error' }, 500);
  });

  app.get('/health', c => c.json({ ok: true, service: 'pcssclubs-auth' }));
  app.get('/health/live', c => c.json({ ok: true, service: 'pcssclubs-auth' }));
  app.get('/health/ready', async c => {
    try {
      await store.checkHealth();
      return c.json({ ok: true, service: 'pcssclubs-auth' });
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'readiness_check_failed',
        error: error instanceof Error ? error.name : 'UnknownError'
      }));
      return c.json({ ok: false, service: 'pcssclubs-auth' }, 503);
    }
  });
  app.get('/internal/cleanup', async c => {
    const limited = await checkRateLimit(c, store, config, resolveClientAddress, 'cleanup');
    if (limited) return limited;
    const expectedSecretHash = config.CRON_SECRET ? hashToken(config.CRON_SECRET) : null;
    const authorization = c.req.header('authorization') ?? '';
    const suppliedSecret = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
    if (!expectedSecretHash || !suppliedSecret || !verifySecretHash(suppliedSecret, expectedSecretHash)) {
      return c.json({ error: 'unauthorized' }, 401);
    }

    const deleted = await store.cleanupExpiredRecords(250);
    return c.json({ ok: true, deleted });
  });
  app.get('/.well-known/openid-configuration', c => c.json({
    issuer: config.origin,
    authorization_endpoint: `${config.origin}/authorize`,
    token_endpoint: `${config.origin}/oauth/token`,
    userinfo_endpoint: `${config.origin}/userinfo`,
    jwks_uri: `${config.origin}/.well-known/jwks.json`,
    end_session_endpoint: `${config.origin}/logout`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: ['client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [...allowedScopes]
  }));
  app.get('/.well-known/jwks.json', c => c.json(tokens.getJwks()));

  app.get('/authorize', async c => {
    const limited = await checkRateLimit(c, store, config, resolveClientAddress, 'authorize');
    if (limited) return limited;
    const url = new URL(c.req.url);
    const clientId = getAuthorizeParameter(url.searchParams, 'client_id') ?? '';
    const redirectUri = getAuthorizeParameter(url.searchParams, 'redirect_uri') ?? '';
    const client = await store.getClient(clientId);
    if (!client || !client.enabled || !client.redirectUris.includes(redirectUri)) {
      return c.json({ error: 'invalid_client_or_redirect_uri' }, 400);
    }

    const clientState = getAuthorizeParameter(url.searchParams, 'state') ?? '';
    const downstreamNonce = getAuthorizeParameter(url.searchParams, 'nonce') ?? '';
    const responseType = getAuthorizeParameter(url.searchParams, 'response_type');
    const challenge = getAuthorizeParameter(url.searchParams, 'code_challenge') ?? '';
    const challengeMethod = getAuthorizeParameter(url.searchParams, 'code_challenge_method');
    const scopeParameters = url.searchParams.getAll('scope');
    const scopes = scopeParameters.length > 1 ? null : parseScopes(scopeParameters[0] ?? null);
    const prompt = getAuthorizeParameter(url.searchParams, 'prompt');
    if (!isValidOpaqueValue(clientState) || !isValidOpaqueValue(downstreamNonce)
      || responseType !== 'code' || challengeMethod !== 'S256' || !isValidPkceChallenge(challenge) || !scopes
      || (url.searchParams.has('prompt') && prompt !== 'login')) {
      return c.json({ error: 'invalid_authorization_request' }, 400);
    }

    const downstreamFlow = { clientId, redirectUri, codeChallenge: challenge, downstreamNonce, scopes, clientState };
    if (prompt !== 'login') {
      const sessionCookie = getCookie(c, config.AUTH_COOKIE_NAME);
      if (sessionCookie) {
        const session = await store.getSession(hashToken(sessionCookie));
        if (session) {
          const user = await store.getUserById(session.userId);
          if (user && !user.disabled) return c.redirect(await createCodeRedirect(store, downstreamFlow, user));
        }
      }
    }

    const state = newToken();
    const flow = await upstream.begin(state, prompt === 'login' ? 'login' : undefined);
    await store.putFlow({
      stateHash: hashToken(state),
      clientState,
      clientId,
      redirectUri,
      codeChallenge: challenge,
      verifierCiphertext: encryptSecret(flow.verifier, config.sessionKey),
      upstreamNonce: flow.nonce,
      downstreamNonce,
      scopes,
      expiresAt: Date.now() + flowLifetimeMs
    });
    return c.redirect(flow.authorizationUrl);
  });

  app.get('/callback', async c => {
    const limited = await checkRateLimit(c, store, config, resolveClientAddress, 'callback');
    if (limited) return limited;
    const url = new URL(c.req.url);
    const states = url.searchParams.getAll('state');
    if (states.length !== 1 || !states[0]) return c.text('Authentication flow expired.', 400);
    const flow = await store.consumeFlow(hashToken(states[0]));
    if (!flow) return c.text('Authentication flow expired.', 400);

    if (url.searchParams.has('error')) {
      const target = new URL(flow.redirectUri);
      target.searchParams.set('error', 'access_denied');
      target.searchParams.set('state', flow.clientState);
      return c.redirect(target.href);
    }

    const identity = await upstream.complete(url, {
      state: states[0],
      nonce: flow.upstreamNonce,
      verifier: decryptSecret(flow.verifierCiphertext, config.sessionKey)
    });
    if (identity.issuer !== config.UPSTREAM_OIDC_ISSUER.replace(/\/$/, '') || !identity.subject) {
      return c.text('Invalid identity.', 400);
    }
    if (!isEmailAllowed(identity.email, identity.emailVerified, config.allowedEmailDomains)) {
      return c.text('Account is not allowed.', 403);
    }

    const user = await store.upsertUser({
      issuer: identity.issuer,
      subject: identity.subject,
      email: identity.email,
      emailVerified: identity.emailVerified,
      name: identity.name,
      disabled: false
    });
    if (user.disabled) return c.text('Account is disabled.', 403);

    const oldSession = getCookie(c, config.AUTH_COOKIE_NAME);
    if (oldSession) await store.revokeSession(hashToken(oldSession));
    const sessionToken = newToken();
    const expiresAt = Date.now() + config.AUTH_SESSION_TTL_SECONDS * 1000;
    await store.putSession({ hash: hashToken(sessionToken), userId: user.id, expiresAt });
    setCookie(c, config.AUTH_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      secure: config.origin.startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      maxAge: config.AUTH_SESSION_TTL_SECONDS
    });
    return c.redirect(await createCodeRedirect(store, flow, user));
  });

  app.post('/oauth/token', async c => {
    const limited = await checkRateLimit(c, store, config, resolveClientAddress, 'token');
    if (limited) return limited;
    const contentType = c.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (contentType !== 'application/x-www-form-urlencoded') {
      return c.json({ error: 'invalid_request' }, 400);
    }
    const params = new URLSearchParams(await c.req.text());
    const grantType = getSingleParameter(params, 'grant_type');
    const clientId = getSingleParameter(params, 'client_id');
    const clientSecret = getSingleParameter(params, 'client_secret');
    const codeValue = getSingleParameter(params, 'code');
    const redirectUri = getSingleParameter(params, 'redirect_uri');
    const verifier = getSingleParameter(params, 'code_verifier');
    if (grantType !== 'authorization_code' || !clientId || !clientSecret || !codeValue || !redirectUri
      || !verifier || !isValidPkceVerifier(verifier)) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    const client = await store.getClient(clientId);
    if (!client || !client.enabled || !isValidClientSecret(clientSecret, client.clientSecrets)) {
      return c.json({ error: 'invalid_client' }, 401);
    }

    const code = await store.consumeCode(
      hashToken(codeValue),
      clientId,
      redirectUri,
      pkceS256Challenge(verifier)
    );
    if (!code) return c.json({ error: 'invalid_grant' }, 400);
    const user = await store.getUserById(code.userId);
    if (!user || user.disabled) return c.json({ error: 'invalid_grant' }, 400);

    const [accessToken, idToken] = await Promise.all([
      tokens.issueAccessToken({ user, scopes: code.scopes }),
      tokens.issueIdToken({ clientId, user, nonce: code.nonce, scopes: code.scopes })
    ]);
    return c.json({ access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: idToken });
  });

  app.get('/userinfo', async c => {
    const limited = await checkRateLimit(c, store, config, resolveClientAddress, 'userinfo');
    if (limited) return limited;
    const authorization = c.req.header('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(authorization);
    if (!match) return c.json({ error: 'invalid_token' }, 401);
    const verified = await tokens.verifyAccessToken(match[1]);
    if (!verified || !verified.scopes.includes('openid')) return c.json({ error: 'invalid_token' }, 401);
    const user = await store.getUserById(verified.subject);
    if (!user || user.disabled) return c.json({ error: 'invalid_token' }, 401);
    const response: Record<string, unknown> = { sub: user.id };
    if (verified.scopes.includes('email') && user.email) {
      response.email = user.email;
      response.email_verified = user.emailVerified;
    }
    if (verified.scopes.includes('profile') && user.name) response.name = user.name;
    return c.json(response);
  });

  app.post('/logout', async c => {
    const limited = await checkRateLimit(c, store, config, resolveClientAddress, 'logout');
    if (limited) return limited;
    const sessionCookie = getCookie(c, config.AUTH_COOKIE_NAME);
    if (sessionCookie) await store.revokeSession(hashToken(sessionCookie));
    deleteCookie(c, config.AUTH_COOKIE_NAME, {
      httpOnly: true,
      secure: config.origin.startsWith('https://'),
      sameSite: 'Lax',
      path: '/'
    });
    return c.json({ ok: true });
  });

  app.get('/logout', async c => {
    const limited = await checkRateLimit(c, store, config, resolveClientAddress, 'logout');
    if (limited) return limited;
    const url = new URL(c.req.url);
    const clientId = getAuthorizeParameter(url.searchParams, 'client_id');
    const redirectUri = getAuthorizeParameter(url.searchParams, 'post_logout_redirect_uri');
    const state = getAuthorizeParameter(url.searchParams, 'state');
    if ((url.searchParams.has('client_id') && !clientId)
      || (url.searchParams.has('post_logout_redirect_uri') && !redirectUri)
      || (url.searchParams.has('state') && !state)
      || Boolean(clientId) !== Boolean(redirectUri)
      || (state !== null && !isValidOpaqueValue(state))) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    if (clientId && redirectUri) {
      const client = await store.getClient(clientId);
      if (!client || !client.enabled || !client.logoutUris.includes(redirectUri)) {
        return c.json({ error: 'invalid_client_or_post_logout_redirect_uri' }, 400);
      }
    }

    const sessionCookie = getCookie(c, config.AUTH_COOKIE_NAME);
    if (sessionCookie) await store.revokeSession(hashToken(sessionCookie));
    deleteCookie(c, config.AUTH_COOKIE_NAME, {
      httpOnly: true,
      secure: config.origin.startsWith('https://'),
      sameSite: 'Lax',
      path: '/'
    });
    if (redirectUri) {
      const target = new URL(redirectUri);
      if (state) target.searchParams.set('state', state);
      return c.redirect(target.href);
    }
    return c.json({ ok: true });
  });

  return app;
}
