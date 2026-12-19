import { randomBytes, randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { AuthConfig } from '../config.js';
import type { ClientAddressResolver } from '../http/client-address.js';
import { singleParameter } from '../http/parameters.js';
import { rateLimitRetryAfter } from '../http/rate-limit.js';
import { managedClientUri, validManagedClientId } from '../lab/domain.js';
import { labAuthorized, labAvailable, sameOrigin } from '../lab/security.js';
import { hashToken, newToken, verifySecretHash } from '../storage/crypto.js';
import type { Store, User } from '../storage/store.js';
import { adminPage, ownerPage, unavailablePage } from './view.js';
import { schoolUser } from './identity.js';

async function formBody(c: Context) {
  if (c.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') return null;
  return new URLSearchParams(await c.req.text());
}

function requestValues(form: URLSearchParams, config: AuthConfig) {
  const clubName = (singleParameter(form, 'club_name') ?? '').trim();
  const campus = singleParameter(form, 'campus') ?? '';
  const advisorEmail = (singleParameter(form, 'advisor_email') ?? '').trim().toLowerCase();
  const redirectUri = managedClientUri((singleParameter(form, 'redirect_uri') ?? '').trim());
  const logoutUri = managedClientUri((singleParameter(form, 'logout_uri') ?? '').trim());
  const advisorDomain = advisorEmail.slice(advisorEmail.lastIndexOf('@') + 1);
  if (!clubName || clubName.length > 100 || /[\x00-\x1f\x7f]/.test(clubName)
    || !['pcss1', 'pcss2'].includes(campus)
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(advisorEmail) || advisorEmail.length > 254
    || !config.allowedEmailDomains.includes(advisorDomain)
    || !redirectUri || !logoutUri) return null;
  const callback = new URL(redirectUri);
  const logout = new URL(logoutUri);
  if (callback.origin !== logout.origin) return null;
  if (config.NODE_ENV === 'production' && (callback.protocol !== 'https:' || callback.port
    || !callback.hostname.endsWith('.pcssclubs.org')
    || ['auth.pcssclubs.org', 'www.pcssclubs.org'].includes(callback.hostname))) return null;
  return { clubName, campus, advisorEmail, redirectUri, logoutUri };
}

export function mountClubRequestRoutes(app: Hono, config: AuthConfig, store: Store, resolveAddress: ClientAddressResolver) {
  const ownerAvailable = () => Boolean(config.AUTH_CLIENT_ADMIN_KEY && config.allowedEmailDomains.length);
  const limited = async (c: Context, action: string, maximum: number) => {
    const retryAfter = await rateLimitRetryAfter(c, store, config, resolveAddress, `client-request:${action}`, maximum);
    if (retryAfter === null) return false;
    c.header('Retry-After', String(retryAfter));
    return true;
  };
  const ownerReply = async (c: Context, user: User | null, message = '', secret?: string, clientId?: string, status: 200 | 400 | 401 | 403 | 409 | 429 | 503 = 200) =>
    ownerPage(c, user, user ? await store.listClientRequests(user.id) : [], message, secret, clientId, status);

  app.get('/clubs/credentials', async c => ownerAvailable() ? ownerReply(c, await schoolUser(c, config, store)) : unavailablePage(c));

  app.post('/clubs/credentials/request', async c => {
    if (!ownerAvailable()) return unavailablePage(c);
    const user = await schoolUser(c, config, store);
    if (!user) return ownerReply(c, null, 'Sign in with a verified school account first.', undefined, undefined, 401);
    if (!sameOrigin(c, config)) return ownerReply(c, user, 'This form must be sent from the login service page.', undefined, undefined, 403);
    if (await limited(c, 'submit', 5)) return ownerReply(c, user, 'Too many requests. Try again in a minute.', undefined, undefined, 429);
    const form = await formBody(c);
    if (!form) return c.json({ error: 'invalid_content_type' }, 415);
    const values = requestValues(form, config);
    if (!values) return ownerReply(c, user, 'Check the club, advisor school email, and exact callback and logout URLs.', undefined, undefined, 400);
    if ((await store.listClientRequests(user.id)).filter(item => item.status === 'pending').length >= 3) {
      return ownerReply(c, user, 'You already have three requests awaiting review.', undefined, undefined, 429);
    }
    try {
      await store.createClientRequest({ id: randomUUID(), clientId: `club-${randomBytes(10).toString('hex')}`, ownerUserId: user.id, ...values });
    } catch {
      return ownerReply(c, user, 'The request could not be saved. Please try again later.', undefined, undefined, 503);
    }
    return ownerReply(c, user, 'Request saved. A site administrator must verify the club and hostname before you can claim credentials.');
  });

  app.post('/clubs/credentials/claim', async c => {
    if (!ownerAvailable()) return unavailablePage(c);
    const user = await schoolUser(c, config, store);
    if (!user) return ownerReply(c, null, 'Sign in with a verified school account first.', undefined, undefined, 401);
    if (!sameOrigin(c, config)) return ownerReply(c, user, 'This form must be sent from the login service page.', undefined, undefined, 403);
    if (await limited(c, 'claim', 5)) return ownerReply(c, user, 'Too many attempts. Try again in a minute.', undefined, undefined, 429);
    const form = await formBody(c);
    if (!form) return c.json({ error: 'invalid_content_type' }, 415);
    const requestId = singleParameter(form, 'request_id') ?? '';
    if (!/^[0-9a-f-]{36}$/.test(requestId)) return ownerReply(c, user, 'Invalid request ID.', undefined, undefined, 400);
    const secret = `pcss_${newToken()}`;
    try {
      const claimed = await store.claimClientRequest(requestId, user.id, hashToken(secret));
      if (!claimed) return ownerReply(c, user, 'This request is not approved for your account or was already claimed.', undefined, undefined, 409);
      return ownerPage(c, user, [claimed], 'Client created. Copy the secret now; it cannot be retrieved later.', secret, claimed.clientId);
    } catch {
      return ownerReply(c, user, 'The client could not be created. Contact the site administrator.', undefined, undefined, 503);
    }
  });

  app.post('/clubs/credentials/rotate', async c => {
    if (!ownerAvailable()) return unavailablePage(c);
    const user = await schoolUser(c, config, store);
    if (!user) return ownerReply(c, null, 'Sign in with a verified school account first.', undefined, undefined, 401);
    if (!sameOrigin(c, config)) return ownerReply(c, user, 'This form must be sent from the login service page.', undefined, undefined, 403);
    if (await limited(c, 'rotate', 5)) return ownerReply(c, user, 'Too many attempts. Try again in a minute.', undefined, undefined, 429);
    const form = await formBody(c);
    if (!form) return c.json({ error: 'invalid_content_type' }, 415);
    const clientId = (singleParameter(form, 'client_id') ?? '').trim();
    if (!validManagedClientId(clientId) || singleParameter(form, 'confirm_client_id') !== clientId) {
      return ownerReply(c, user, 'Type your exact client ID to confirm rotation.', undefined, undefined, 400);
    }
    const secret = `pcss_${newToken()}`;
    try {
      const rotated = await store.rotateOwnedClientSecret(clientId, user.id, hashToken(secret), Date.now() + 60 * 60_000);
      if (!rotated) return ownerReply(c, user, 'This client is not assigned to your account.', undefined, undefined, 403);
      return ownerPage(c, user, [], 'Secret rotated. Update your website within one hour.', secret, clientId);
    } catch {
      return ownerReply(c, user, 'The secret could not be rotated. Contact the site administrator.', undefined, undefined, 503);
    }
  });

  app.get('/lab/requests', async c => {
    if (!config.AUTH_CLIENT_ADMIN_KEY || !labAvailable(config, resolveAddress(c))) return c.notFound();
    if (!labAuthorized(c, config)) return adminPage(c, [], 'Unlock the Lab first.', 401);
    if (!await schoolUser(c, config, store)) return adminPage(c, [], 'First, sign in with your school account through the Lab or a portal connected to this login service.', 401);
    return adminPage(c, []);
  });

  app.post('/lab/requests', async c => {
    if (!config.AUTH_CLIENT_ADMIN_KEY || !labAvailable(config, resolveAddress(c))) return c.notFound();
    if (!labAuthorized(c, config)) return adminPage(c, [], 'Unlock the Lab first.', 401);
    const reviewer = await schoolUser(c, config, store);
    if (!reviewer) return adminPage(c, [], 'First, sign in with your school account through the Lab or a portal connected to this login service.', 401);
    if (!sameOrigin(c, config)) return adminPage(c, [], 'This form must be sent from the login service page.', 403);
    if (await limited(c, 'review', 20)) return adminPage(c, [], 'Too many review attempts. Try again in a minute.', 429);
    const form = await formBody(c);
    if (!form) return c.json({ error: 'invalid_content_type' }, 415);
    const adminKey = singleParameter(form, 'admin_key') ?? '';
    if (!verifySecretHash(adminKey, hashToken(config.AUTH_CLIENT_ADMIN_KEY))) return adminPage(c, [], 'Administrator key did not match.', 401);
    const action = singleParameter(form, 'action');
    let message = '';
    if (action === 'approve' || action === 'deny') {
      const requestId = singleParameter(form, 'request_id') ?? '';
      if (!/^[0-9a-f-]{36}$/.test(requestId) || singleParameter(form, 'confirm_request_id') !== requestId
        || (action === 'approve' && singleParameter(form, 'verified') !== 'yes')) {
        return adminPage(c, [], 'Confirm the request ID and verify the club and hostname before approval.', 400);
      }
      const changed = await store.decideClientRequest(requestId, action === 'approve', reviewer.id);
      message = changed ? `Request ${action === 'approve' ? 'approved' : 'denied'}.` : 'Request is no longer pending or belongs to your account.';
    } else if (action !== 'list') return adminPage(c, [], 'Choose a review action.', 400);
    const pending = await store.listClientRequests();
    if (action === 'list' && pending.length === 0) message = 'No pending requests.';
    const details = await Promise.all(pending.map(async request => ({ request, ownerEmail: (await store.getUserById(request.ownerUserId))?.email ?? 'Unknown account' })));
    return adminPage(c, details, message);
  });
}
