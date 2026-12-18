import type { Context, Hono } from 'hono';
import type { AuthConfig } from '../config.js';
import type { ClientAddressResolver } from '../http/client-address.js';
import { singleParameter } from '../http/parameters.js';
import { hashToken, verifySecretHash } from '../storage/crypto.js';
import type { Store } from '../storage/store.js';
import type { TokenService } from '../tokens/token-service.js';
import { checkRegistration, labReady, validRegistrationInput, type LabFlow, type LabView, type RegistrationInput } from './domain.js';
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
    if (!validRegistrationInput(input)) return renderLabPage(c, config, store, { message: 'Enter a valid client ID, secret, and callback URL.' }, 400);
    return renderLabPage(c, config, store, await checkRegistration(input, store));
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
