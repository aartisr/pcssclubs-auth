import { verifySecretHash } from '../storage/crypto.js';
import type { Client } from '../storage/store.js';

/** Check every active hash without short-circuiting on the first match. */
export function clientSecretMatches(client: Client | null, supplied: string, now = Date.now()): boolean {
  if (!client?.enabled || !supplied) return false;
  let valid = false;
  for (const candidate of client.clientSecrets) {
    const matches = verifySecretHash(supplied, candidate.hash);
    valid = valid || (matches && (candidate.expiresAt === undefined || candidate.expiresAt > now));
  }
  return valid;
}
