import type { AuthConfig } from '../config.js';
import { clientSecretMatches } from './credentials.js';
import { registeredLogout, registeredRedirect } from './registration.js';
import { hashToken } from '../storage/crypto.js';
import type { Store } from '../storage/store.js';

export async function ensureLabClient(config: AuthConfig, store: Store): Promise<'skipped' | 'created' | 'verified'> {
  const secret = config.AUTH_LAB_CLIENT_SECRET;
  if (!secret) return 'skipped';

  const clientId = 'auth-lab';
  const redirectUri = `${config.origin}/lab/callback`;
  const logoutUri = `${config.origin}/lab`;
  const verify = async () => {
    const client = await store.getClient(clientId);
    if (!client?.enabled || !clientSecretMatches(client, secret)
      || !registeredRedirect(client, redirectUri) || !registeredLogout(client, logoutUri)) {
      throw new Error('auth-lab registration does not match AUTH_LAB_CLIENT_SECRET or AUTH_ORIGIN. Rotate or repair the existing client before deploying.');
    }
  };

  if (await store.getClient(clientId)) {
    await verify();
    return 'verified';
  }

  try {
    await store.createClient({
      clientId,
      displayName: 'PCSS Club Login Lab',
      redirectUris: [redirectUri],
      logoutUris: [logoutUri],
      enabled: true,
      clientSecretHash: hashToken(secret)
    }, 'deployment-bootstrap');
  } catch (error) {
    // Another concurrent build may have created the same client.
    if (!await store.getClient(clientId)) throw error;
  }
  await verify();
  return 'created';
}
