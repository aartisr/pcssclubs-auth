import { isValidPkceVerifier, pkceS256Challenge, hashToken } from './storage/crypto.js';
import { clientSecretMatches } from './clients/credentials.js';
import type { Store } from './storage/store.js';
import type { TokenService } from './tokens/token-service.js';

export type ExchangeInput = {
  grantType: string | null;
  clientId: string | null;
  clientSecret: string | null;
  code: string | null;
  redirectUri: string | null;
  verifier: string | null;
};

export type ExchangeResult =
  | { status: 400; body: { error: 'invalid_request' | 'invalid_grant' } }
  | { status: 401; body: { error: 'invalid_client' } }
  | { status: 200; body: { access_token: string; token_type: 'Bearer'; expires_in: 300; id_token: string } };

export async function exchangeAuthorizationCode(input: ExchangeInput, store: Store, tokens: TokenService): Promise<ExchangeResult> {
  const { grantType, clientId, clientSecret, code, redirectUri, verifier } = input;
  if (grantType !== 'authorization_code' || !clientId || !clientSecret || !code || !redirectUri
    || !verifier || !isValidPkceVerifier(verifier)) {
    return { status: 400, body: { error: 'invalid_request' } };
  }

  const client = await store.getClient(clientId);
  if (!clientSecretMatches(client, clientSecret)) return { status: 401, body: { error: 'invalid_client' } };

  const authorizationCode = await store.consumeCode(hashToken(code), clientId, redirectUri, pkceS256Challenge(verifier));
  if (!authorizationCode) return { status: 400, body: { error: 'invalid_grant' } };
  const user = await store.getUserById(authorizationCode.userId);
  if (!user || user.disabled) return { status: 400, body: { error: 'invalid_grant' } };

  const [accessToken, idToken] = await Promise.all([
    tokens.issueAccessToken({ user, scopes: authorizationCode.scopes }),
    tokens.issueIdToken({ clientId, user, nonce: authorizationCode.nonce, scopes: authorizationCode.scopes })
  ]);
  return { status: 200, body: { access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: idToken } };
}
