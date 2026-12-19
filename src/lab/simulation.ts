import { createLocalJWKSet, jwtVerify } from 'jose';
import type { AuthConfig } from '../config.js';
import { newToken, pkceS256Challenge, hashToken, verifySecretHash } from '../storage/crypto.js';
import type { Store } from '../storage/store.js';
import type { TokenService } from '../tokens/token-service.js';
import { exchangeAuthorizationCode } from '../token-exchange.js';
import { labClientId, labClientSecret, labLifetimeMs, type LabFlow, type LabView } from './domain.js';

export function beginSimulation(config: AuthConfig): { flow: LabFlow; authorizationUrl: string } {
  const flow: LabFlow = { state: newToken(), nonce: newToken(), verifier: newToken(), expiresAt: Date.now() + labLifetimeMs };
  const params = new URLSearchParams({
    client_id: labClientId,
    redirect_uri: `${config.origin}/lab/callback`,
    response_type: 'code',
    scope: 'openid profile email',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: pkceS256Challenge(flow.verifier),
    code_challenge_method: 'S256'
  });
  return { flow, authorizationUrl: `${config.origin}/authorize?${params}` };
}

export async function completeSimulation(
  config: AuthConfig,
  flow: LabFlow | null,
  callbackUrl: URL,
  store: Store,
  tokens: TokenService
): Promise<LabView> {
  const params = callbackUrl.searchParams;
  const states = params.getAll('state');
  const codes = params.getAll('code');
  const state = states[0] ?? '';
  if (!flow || typeof flow.state !== 'string' || typeof flow.nonce !== 'string' || typeof flow.verifier !== 'string'
    || typeof flow.expiresAt !== 'number' || flow.expiresAt <= Date.now()
    || states.length !== 1 || !state || !verifySecretHash(state, hashToken(flow.state))) {
    return { message: 'The sign-in state expired or did not match. Start a new simulation.' };
  }
  if (params.has('error')) return { message: 'Sign-in was cancelled or denied by the identity provider.' };
  if (codes.length !== 1 || !codes[0]) return { message: 'The club did not receive a valid authorization code.' };

  const result = await exchangeAuthorizationCode({
    grantType: 'authorization_code',
    clientId: labClientId,
    clientSecret: labClientSecret(config) ?? null,
    code: codes[0],
    redirectUri: `${config.origin}/lab/callback`,
    verifier: flow.verifier
  }, store, tokens);
  if (result.status !== 200) return { message: `Code exchange failed: ${result.body.error}. Check the lab client registration.` };

  try {
    const { payload } = await jwtVerify(result.body.id_token, createLocalJWKSet(tokens.getJwks()), {
      issuer: config.origin, audience: labClientId, algorithms: ['RS256']
    });
    if (payload.nonce !== flow.nonce || !payload.sub) throw new Error('Token claims did not match the flow.');
    return {
      success: true,
      simulationSucceeded: true,
      message: 'Club sign-in succeeded. Google authenticated the account, the broker issued a one-time code, and the lab exchanged it for a signed ID token with the expected issuer, audience, nonce, and public key.',
      checks: [
        { label: 'Google → broker', ok: true, detail: 'Upstream identity completed.' },
        { label: 'Broker → club', ok: true, detail: 'One-time code and PKCE exchange completed.' },
        { label: 'Signed identity', ok: true, detail: 'ID token signature and claims verified against broker JWKS.' }
      ]
    };
  } catch {
    return { message: 'A token was returned, but the club could not validate its signature or claims.' };
  }
}
