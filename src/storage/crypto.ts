import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const hashToken = (value: string) => createHash('sha256').update(value).digest('base64url');
export const hashRateLimitKey = (value: string, key: Buffer) => createHmac('sha256', key).update(value).digest('base64url');
export const newToken = () => randomBytes(32).toString('base64url');

export function isValidPkceVerifier(verifier: string) {
  return verifier.length >= 43 && verifier.length <= 128 && /^[A-Za-z0-9._~-]+$/.test(verifier);
}

export function pkceS256Challenge(verifier: string) {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function isValidPkceChallenge(challenge: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) return false;
  const decoded = Buffer.from(challenge, 'base64url');
  return decoded.length === 32 && decoded.toString('base64url') === challenge;
}

export function verifySecretHash(secret: string, expectedHash: string) {
  const actual = Buffer.from(hashToken(secret));
  const expected = Buffer.from(expectedHash);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function encryptSecret(value: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function decryptSecret(value: string, key: Buffer) {
  const [version, encodedIv, encodedTag, encodedCiphertext, ...extra] = value.split('.');
  if (version !== 'v1' || !encodedIv || !encodedTag || !encodedCiphertext || extra.length) {
    throw new Error('Invalid encrypted value format.');
  }
  const iv = Buffer.from(encodedIv, 'base64url');
  const tag = Buffer.from(encodedTag, 'base64url');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid encrypted value parameters.');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(encodedCiphertext, 'base64url')),
    decipher.final()
  ]).toString('utf8');
}
