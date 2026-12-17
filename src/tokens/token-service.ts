import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import {
  calculateJwkThumbprint,
  decodeProtectedHeader,
  errors,
  exportJWK,
  importPKCS8,
  importSPKI,
  jwtVerify,
  SignJWT,
  type JWK
} from 'jose';
import type { AuthConfig } from '../config.js';
import { newToken } from '../storage/crypto.js';
import type { User } from '../storage/store.js';

type SigningKey = {
  kid: string;
  privateKey: Awaited<ReturnType<typeof importPKCS8>>;
  publicKey: Awaited<ReturnType<typeof importSPKI>>;
  jwk: JWK;
};

export type TokenService = {
  getJwks(): { keys: JWK[] };
  issueIdToken(input: { clientId: string; user: User; nonce: string; scopes: string[] }): Promise<string>;
  issueAccessToken(input: { user: User; scopes: string[] }): Promise<string>;
  verifyAccessToken(token: string): Promise<{ subject: string; scopes: string[] } | null>;
};

async function loadSigningKey(pem: string): Promise<SigningKey> {
  const privateKeyObject = createPrivateKey(pem);
  if (privateKeyObject.asymmetricKeyType !== 'rsa'
    || (privateKeyObject.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('AUTH_SIGNING_PRIVATE_KEY must be an RSA key with at least 2048 bits.');
  }
  const privateKey = await importPKCS8(pem, 'RS256');
  const publicPem = createPublicKey(privateKeyObject)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  const publicKey = await importSPKI(publicPem, 'RS256');
  const publicJwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(publicJwk);
  return {
    kid,
    privateKey,
    publicKey,
    jwk: { ...publicJwk, kid, use: 'sig', alg: 'RS256' }
  };
}

function parsePreviousKeys(value: string | undefined) {
  if (!value) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS must be a JSON array of PKCS#8 PEM strings.');
  }
  if (!Array.isArray(parsed) || parsed.length > 4) {
    throw new Error('AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS must be a JSON array of PKCS#8 PEM strings.');
  }
  return parsed.map(key => {
    if (typeof key !== 'string' || !key.trim()) {
      throw new Error('AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS must be a JSON array of PKCS#8 PEM strings.');
    }
    return key;
  });
}

export async function createTokenService(config: AuthConfig): Promise<TokenService> {
  let activePem = config.AUTH_SIGNING_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!activePem) {
    if (config.AUTH_STORAGE === 'postgres' || process.env.NODE_ENV === 'production') {
      throw new Error('AUTH_SIGNING_PRIVATE_KEY is required for durable or production deployments.');
    }
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    activePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    console.warn('Using an ephemeral development signing key; configure AUTH_SIGNING_PRIVATE_KEY for durable deployments.');
  }

  const allPems = [activePem, ...parsePreviousKeys(config.AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS)]
    .map(pem => pem.replace(/\\n/g, '\n'));
  const loadedKeys = await Promise.all(allPems.map(loadSigningKey));
  const keysById = new Map(loadedKeys.map(key => [key.kid, key]));
  if (keysById.size !== loadedKeys.length) throw new Error('Signing key configuration contains duplicate keys.');
  const activeKey = loadedKeys[0];
  if (!activeKey) throw new Error('No active signing key is configured.');

  function sign(payload: Record<string, unknown>, audience: string, type: string, lifetime: string, subject?: string) {
    const jwt = new SignJWT(payload)
      .setProtectedHeader({ alg: 'RS256', kid: activeKey.kid, typ: type })
      .setIssuer(config.origin)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(lifetime)
      .setJti(newToken());
    if (subject) jwt.setSubject(subject);
    return jwt.sign(activeKey.privateKey);
  }

  return {
    getJwks: () => ({ keys: loadedKeys.map(key => key.jwk) }),

    issueIdToken({ clientId, user, nonce, scopes }) {
      const claims: Record<string, unknown> = { nonce };
      if (scopes.includes('email') && user.email) {
        claims.email = user.email;
        claims.email_verified = user.emailVerified;
      }
      if (scopes.includes('profile') && user.name) claims.name = user.name;
      return sign(claims, clientId, 'JWT', '5m', user.id);
    },

    issueAccessToken({ user, scopes }) {
      return sign({ scope: scopes.join(' ') }, config.origin, 'at+jwt', '5m', user.id);
    },

    async verifyAccessToken(token) {
      let header;
      try {
        header = decodeProtectedHeader(token);
      } catch (error) {
        if (error instanceof TypeError || error instanceof SyntaxError || error instanceof errors.JOSEError) return null;
        throw error;
      }
      try {
        if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
        const key = keysById.get(header.kid);
        if (!key) return null;
        const result = await jwtVerify(token, key.publicKey, {
          issuer: config.origin,
          audience: config.origin,
          algorithms: ['RS256']
        });
        if (result.protectedHeader.typ !== 'at+jwt'
          || typeof result.payload.sub !== 'string'
          || typeof result.payload.scope !== 'string') return null;
        return { subject: result.payload.sub, scopes: result.payload.scope.split(' ').filter(Boolean) };
      } catch (error) {
        if (error instanceof errors.JOSEError) return null;
        throw error;
      }
    }
  };
}
