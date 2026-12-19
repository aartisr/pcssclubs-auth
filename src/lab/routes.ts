import type { Context, Hono } from 'hono';
import type { AuthConfig } from '../config.js';
import type { ClientAddressResolver } from '../http/client-address.js';
import { singleParameter } from '../http/parameters.js';
import { hashToken, newToken, verifySecretHash } from '../storage/crypto.js';
import type { Store } from '../storage/store.js';
import type { TokenService } from '../tokens/token-service.js';
import { schoolUser } from '../club-requests/identity.js';
import { checkRegistration, labReady, managedClientUri, validManagedClientId, validRegistrationInput, type LabFlow, type LabView, type RegistrationInput } from './domain.js';
import { clearLabCookie, labAuthorized, labAvailable, labRetryAfter, readLabCookie, sameOrigin, writeLabCookie } from './security.js';
import { beginSimulation, completeSimulation } from './simulation.js';
import { renderLabPage } from './view.js';

async function readForm(c: Context): Promise<URLSearchParams | null> {
  if (c.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') return null;
  return new URLSearchParams(await c.req.text());
}

function finish(c: Context, config: AuthConfig, view: LabView) {
  writeLabCookie(c, config, 'result', view, 90);
  c.header('Cache-Control', 'no-store');
  return c.redirect('/lab', 303);
}

export function mountLab(app: Hono, config: AuthConfig, store: Store, tokens: TokenService, resolveAddress: ClientAddressResolver) {
  const available = (c: Context) => labAvailable(config, resolveAddress(c)) ? null : c.notFound();
  const rateLimited = async (c: Context, action: string, maximum: number) => {
    const retryAfter = await labRetryAfter(c, config, store, resolveAddress, action, maximum);
    if (retryAfter === null) return false;
    c.header('Retry-After', String(retryAfter));
    return true;
  };

  app.get('/lab', async c => {
    const missing = available(c);
    if (missing) return missing;
    const view = readLabCookie<LabView>(c, config, 'result') ?? {};
    clearLabCookie(c, config, 'result');
    return renderLabPage(c, config, store, view);
  });

  app.post('/lab/unlock', async c => {
    const missing = available(c);
    if (missing) return missing;
    if (!sameOrigin(c, config)) return c.json({ error: 'invalid_origin' }, 403);
    if (await rateLimited(c, 'unlock', 5)) return renderLabPage(c, config, store, { message: 'Too many attempts. Wait a minute and try again.' }, 429);
    const form = await readForm(c);
    if (!form) return c.json({ error: 'invalid_content_type' }, 415);
    const supplied = singleParameter(form, 'access_key') ?? '';
    if (!config.AUTH_LAB_ACCESS_KEY || !verifySecretHash(supplied, hashToken(config.AUTH_LAB_ACCESS_KEY))) {
      return renderLabPage(c, config, store, { message: 'That access key did not match this environment.' }, 401);
    }
    writeLabCookie(c, config, 'access', {
      purpose: 'lab-access', expiresAt: Date.now() + 8 * 60 * 60_000,
      keyHash: hashToken(config.AUTH_LAB_ACCESS_KEY)
    }, 8 * 60 * 60);
    c.header('Cache-Control', 'no-store');
    return c.redirect('/lab', 303);
  });

  app.post('/lab/check', async c => {
    const missing = available(c);
    if (missing) return missing;
    if (!labAuthorized(c, config)) return renderLabPage(c, config, store, { message: 'Unlock the lab before checking club credentials.' }, 401);
    if (!sameOrigin(c, config)) return c.json({ error: 'invalid_origin' }, 403);
    if (await rateLimited(c, 'check', 20)) return renderLabPage(c, config, store, { message: 'Check limit reached. Try again in a minute.' }, 429);
    const form = await readForm(c);
    if (!form) return c.json({ error: 'invalid_content_type' }, 415);
    const input: RegistrationInput = {
      clientId: (singleParameter(form, 'client_id') ?? '').trim(),
      secret: singleParameter(form, 'client_secret') ?? '',
      redirectUri: (singleParameter(form, 'redirect_uri') ?? '').trim(),
      logoutUri: (singleParameter(form, 'logout_uri') ?? '').trim()
    };
    if (!validRegistrationInput(input)) return renderLabPage(c, config, store, { message: 'Check the client ID, secret, and callback URL, then try again.', clubId: input.clientId, redirectUri: input.redirectUri, logoutUri: input.logoutUri }, 400);
    return renderLabPage(c, config, store, await checkRegistration(input, store));
  });

  app.post('/lab/clients', async c => {
    const missing = available(c);
    if (missing) return missing;
    if (!config.AUTH_CLIENT_ADMIN_KEY) return c.notFound();
    if (!labAuthorized(c, config)) return renderLabPage(c, config, store, { message: 'Unlock the lab before managing clients.' }, 401);
    const administrator = await schoolUser(c, config, store);
    if (!administrator) return renderLabPage(c, config, store, { message: 'Sign in with your school Google account in step 1, then return here to issue a client secret. If sign-in says Setup needed, ask the site administrator to configure the Lab client in Vercel and redeploy.' }, 401);
    if (!sameOrigin(c, config)) return c.json({ error: 'invalid_origin' }, 403);
    if (await rateLimited(c, 'client-admin', 5)) return renderLabPage(c, config, store, { message: 'Too many client changes. Wait a minute and try again.' }, 429);
    const form = await readForm(c);
    if (!form) return c.json({ error: 'invalid_content_type' }, 415);
    const adminKey = singleParameter(form, 'admin_key') ?? '';
    if (!verifySecretHash(adminKey, hashToken(config.AUTH_CLIENT_ADMIN_KEY))) {
      return renderLabPage(c, config, store, { message: 'Administrator key did not match.' }, 401);
    }
    const action = singleParameter(form, 'action');
    const clientId = (singleParameter(form, 'client_id') ?? '').trim();
    if (!validManagedClientId(clientId)) return renderLabPage(c, config, store, { message: 'Enter a valid client ID.' }, 400);
    if (action === 'create') {
      const displayName = (singleParameter(form, 'display_name') ?? '').trim();
      const redirectUri = managedClientUri((singleParameter(form, 'redirect_uri') ?? '').trim());
      const rawLogoutUri = (singleParameter(form, 'logout_uri') ?? '').trim();
      const logoutUri = rawLogoutUri ? managedClientUri(rawLogoutUri) : null;
      if (!displayName || displayName.length > 120 || !redirectUri || (rawLogoutUri && !logoutUri)) {
        return renderLabPage(c, config, store, { message: 'Enter a name and exact HTTPS callback and logout URLs.' }, 400);
      }
      if (await store.getClient(clientId)) return renderLabPage(c, config, store, { message: 'That client ID already exists. Use rotation if its secret was lost.' }, 400);
      const secret = `pcss_${newToken()}`;
      try {
        await store.createClient({ clientId, displayName, redirectUris: [redirectUri], logoutUris: logoutUri ? [logoutUri] : [], enabled: true, clientSecretHash: hashToken(secret) }, administrator.id);
      } catch {
        return renderLabPage(c, config, store, { message: 'Client could not be created. Check the login service logs and try again.' }, 503);
      }
      return renderLabPage(c, config, store, { message: 'Client created. Copy the new secret now; it cannot be shown again.', success: true, clubId: clientId, issuedSecret: secret, issuedAction: 'created' });
    }
    if (action === 'rotate') {
      const confirmation = (singleParameter(form, 'confirm_client_id') ?? '').trim();
      if (confirmation !== clientId) return renderLabPage(c, config, store, { message: 'Type the same client ID in the confirmation field before rotating.' }, 400);
      const client = await store.getClient(clientId);
      if (!client?.enabled) return renderLabPage(c, config, store, { message: 'An enabled client with that ID was not found.' }, 400);
      const secret = `pcss_${newToken()}`;
      try {
        await store.rotateClientSecret(clientId, hashToken(secret), Date.now() + 60 * 60_000, administrator.id);
      } catch {
        return renderLabPage(c, config, store, { message: 'Secret could not be rotated. Check the login service logs and try again.' }, 503);
      }
      return renderLabPage(c, config, store, { message: 'Secret rotated. Copy the new value now and update the client within one hour.', success: true, clubId: clientId, issuedSecret: secret, issuedAction: 'rotated' });
    }
    return renderLabPage(c, config, store, { message: 'Choose create or rotate.' }, 400);
  });

  app.post('/lab/start', async c => {
    const missing = available(c);
    if (missing) return missing;
    if (!labAuthorized(c, config)) return renderLabPage(c, config, store, { message: 'Unlock the lab before starting a sign-in.' }, 401);
    if (!sameOrigin(c, config)) return c.json({ error: 'invalid_origin' }, 403);
    if (await rateLimited(c, 'start', 10)) return renderLabPage(c, config, store, { message: 'Too many sign-in starts. Try again in a minute.' }, 429);
    if (!(await labReady(config, store))) return renderLabPage(c, config, store, { message: 'The lab client is not ready. Provision auth-lab and configure its secret.' }, 400);
    const { flow, authorizationUrl } = beginSimulation(config);
    writeLabCookie(c, config, 'flow', flow, 300);
    c.header('Cache-Control', 'no-store');
    return c.redirect(authorizationUrl, 303);
  });

  app.get('/lab/start', async c => {
    const missing = available(c);
    if (missing) return missing;
    if (!labAuthorized(c, config)) return renderLabPage(c, config, store, { message: 'Unlock the lab before starting a sign-in.' }, 401);
    const tokens = new URL(c.req.url).searchParams.getAll('token');
    const expected = readLabCookie<string>(c, config, 'start');
    clearLabCookie(c, config, 'start');
    if (tokens.length !== 1 || !tokens[0] || !expected || !verifySecretHash(tokens[0], hashToken(expected))) {
      return renderLabPage(c, config, store, { message: 'That sign-in link expired. Use the fresh button below to try again.' }, 400);
    }
    if (await rateLimited(c, 'start', 10)) return renderLabPage(c, config, store, { message: 'Too many sign-in starts. Try again in a minute.' }, 429);
    if (!(await labReady(config, store))) return renderLabPage(c, config, store, { message: 'The Lab sign-in is not ready. Ask the site administrator to check its client setup.' }, 400);
    const { flow, authorizationUrl } = beginSimulation(config);
    writeLabCookie(c, config, 'flow', flow, 300);
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    return c.redirect(authorizationUrl, 303);
  });

  app.get('/lab/callback', async c => {
    const missing = available(c);
    if (missing) return missing;
    if (!labAuthorized(c, config)) return finish(c, config, { message: 'Lab access expired during sign-in. Unlock and retry.' });
    const flow = readLabCookie<LabFlow>(c, config, 'flow');
    clearLabCookie(c, config, 'flow');
    const view = await completeSimulation(config, flow, new URL(c.req.url), store, tokens);
    return finish(c, config, view);
  });
}
