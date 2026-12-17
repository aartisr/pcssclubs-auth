import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { decodeProtectedHeader, importJWK, jwtVerify } from 'jose';
import { readConfig } from '../src/config.js';
import { createTokenService } from '../src/tokens/token-service.js';
import type { User } from '../src/storage/store.js';

function configFor(activeKey: string, previousKeys?: string) {
  return readConfig({
    AUTH_ORIGIN: 'https://auth.example.test',
    UPSTREAM_OIDC_ISSUER: 'https://identity.example.test',
    UPSTREAM_OIDC_CLIENT_ID: 'broker-client',
    UPSTREAM_OIDC_CLIENT_SECRET: 'upstream-secret',
    AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SIGNING_PRIVATE_KEY: activeKey,
    AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS: previousKeys,
    AUTH_STORAGE: 'memory'
  });
}

function newPrivateKey() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();
}

test('JWKS key overlap verifies prior tokens while new tokens use the active key', async () => {
  const previousPrivateKey = newPrivateKey();
  const originalService = await createTokenService(configFor(previousPrivateKey));
  const user: User = {
    id: 'stable-user-id',
    issuer: 'https://identity.example.test',
    subject: 'provider-subject',
    emailVerified: true,
    disabled: false
  };
  const priorAccessToken = await originalService.issueAccessToken({ user, scopes: ['openid'] });
  const activePrivateKey = newPrivateKey();
  const rotatedService = await createTokenService(configFor(activePrivateKey, JSON.stringify([previousPrivateKey])));

  assert.equal((await rotatedService.verifyAccessToken(priorAccessToken))?.subject, user.id);
  assert.equal(rotatedService.getJwks().keys.length, 2);

  const newAccessToken = await rotatedService.issueAccessToken({ user, scopes: ['openid'] });
  const activeKid = rotatedService.getJwks().keys[0]?.kid;
  assert.equal(decodeProtectedHeader(newAccessToken).kid, activeKid);

  const retiredService = await createTokenService(configFor(activePrivateKey));
  assert.equal(await retiredService.verifyAccessToken(priorAccessToken), null);
});

test('ID and access tokens have distinct audiences, types, and scope-limited claims', async () => {
  const service = await createTokenService(configFor(newPrivateKey()));
  const user: User = {
    id: 'stable-user-id',
    issuer: 'https://identity.example.test',
    subject: 'provider-subject',
    email: 'member@example.test',
    emailVerified: true,
    name: 'Member',
    disabled: false
  };
  const accessToken = await service.issueAccessToken({ user, scopes: ['openid'] });
  const accessHeader = decodeProtectedHeader(accessToken);
  assert.equal(accessHeader.typ, 'at+jwt');
  assert.equal((await service.verifyAccessToken(accessToken))?.subject, user.id);
  assert.deepEqual((await service.verifyAccessToken(accessToken))?.scopes, ['openid']);

  const idToken = await service.issueIdToken({
    clientId: 'robotics',
    user,
    nonce: 'client-nonce',
    scopes: ['openid']
  });
  assert.equal(await service.verifyAccessToken(idToken), null);
  const idTokenHeader = decodeProtectedHeader(idToken);
  const jwk = service.getJwks().keys.find(key => key.kid === idTokenHeader.kid);
  assert.ok(jwk);
  assert.equal('d' in jwk, false);
  const publicKey = await importJWK(jwk, 'RS256');
  const claims = await jwtVerify(idToken, publicKey, {
    issuer: 'https://auth.example.test',
    audience: 'robotics'
  });
  assert.equal(claims.payload.sub, user.id);
  assert.equal(claims.payload.nonce, 'client-nonce');
  assert.equal('email' in claims.payload, false);
  assert.equal('name' in claims.payload, false);
});

test('access-token verification rejects tampering and malformed JWTs', async () => {
  const service = await createTokenService(configFor(newPrivateKey()));
  const token = await service.issueAccessToken({
    user: {
      id: 'stable-user-id',
      issuer: 'https://identity.example.test',
      subject: 'provider-subject',
      emailVerified: true,
      disabled: false
    },
    scopes: ['openid']
  });
  const parts = token.split('.');
  assert.equal(parts.length, 3);
  const signature = parts[2]!;
  parts[2] = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;

  assert.equal(await service.verifyAccessToken(parts.join('.')), null);
  assert.equal(await service.verifyAccessToken('not-a-jwt'), null);
});

test('signing-key configuration rejects malformed and duplicate previous keys', async () => {
  const activeKey = newPrivateKey();
  await assert.rejects(
    () => createTokenService(configFor(activeKey, 'not-json')),
    /JSON array/
  );
  await assert.rejects(
    () => createTokenService(configFor(activeKey, JSON.stringify([activeKey]))),
    /duplicate keys/
  );
});
