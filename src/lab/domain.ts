import type { AuthConfig } from '../config.js';
import { clientSecretMatches } from '../clients/credentials.js';
import { registeredRedirect, registeredLogout } from '../clients/registration.js';
import type { Store } from '../storage/store.js';

export type LabCheck = { label: string; ok: boolean; detail: string };
export type LabView = { checks?: LabCheck[]; message?: string; success?: boolean; simulationSucceeded?: boolean; clubId?: string; redirectUri?: string; logoutUri?: string; issuedSecret?: string; issuedAction?: 'created' | 'rotated' };
export type LabFlow = { state: string; nonce: string; verifier: string; expiresAt: number };
export type RegistrationInput = { clientId: string; secret: string; redirectUri: string; logoutUri: string };

export const labClientId = 'auth-lab';
export const labLifetimeMs = 5 * 60_000;

export function labClientSecret(config: AuthConfig) {
  return config.AUTH_LAB_CLIENT_SECRET
    ?? (config.NODE_ENV !== 'production' && config.AUTH_STORAGE === 'memory' ? 'local-lab-client-secret' : undefined);
}

export async function labReady(config: AuthConfig, store: Store) {
  const secret = labClientSecret(config);
  const client = await store.getClient(labClientId);
  return Boolean(secret && clientSecretMatches(client, secret)
    && registeredRedirect(client, `${config.origin}/lab/callback`));
}

export function validRegistrationInput(input: RegistrationInput) {
  return /^[a-z0-9][a-z0-9_-]{1,63}$/.test(input.clientId)
    && input.secret.length > 0 && input.secret.length <= 512
    && input.redirectUri.length > 0 && input.redirectUri.length <= 512
    && input.logoutUri.length <= 512;
}

export function managedClientUri(value: string) {
  if (!value || value.length > 512) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash || url.hostname.includes('*')
      || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) return null;
    return url.href;
  } catch { return null; }
}

export function validManagedClientId(value: string) {
  return /^[a-z0-9][a-z0-9_-]{1,63}$/.test(value);
}

export async function checkRegistration(input: RegistrationInput, store: Store): Promise<LabView> {
  const client = await store.getClient(input.clientId);
  const validSecret = clientSecretMatches(client, input.secret);
  const callbackMatches = registeredRedirect(client, input.redirectUri);
  const logoutMatches = registeredLogout(client, input.logoutUri);
  const checks: LabCheck[] = [
    { label: 'Client ID', ok: Boolean(client), detail: client ? `Found ${client.displayName}.` : 'No registered client has this ID.' },
    { label: 'Client enabled', ok: Boolean(client?.enabled), detail: client?.enabled ? 'This client can start a sign-in.' : 'Enable the client before a club uses it.' },
    { label: 'Client secret', ok: validSecret, detail: validSecret ? 'The supplied secret matches an active credential.' : 'The secret is missing, expired, or does not match.' },
    { label: 'Callback URL', ok: callbackMatches, detail: callbackMatches ? 'Exact callback match.' : 'Register this exact callback URL on the broker client.' },
    ...(input.logoutUri ? [{ label: 'Post logout URL', ok: logoutMatches, detail: logoutMatches ? 'Exact logout match.' : 'Register this exact logout URL on the broker client.' }] : [])
  ];
  const success = checks.every(check => check.ok);
  return {
    checks,
    clubId: input.clientId,
    redirectUri: input.redirectUri,
    logoutUri: input.logoutUri,
    success,
    message: success
      ? 'All registration checks passed. This club is ready to test its own sign-in flow.'
      : 'The registration report is ready below. Review the flagged items before connecting this club.'
  };
}
