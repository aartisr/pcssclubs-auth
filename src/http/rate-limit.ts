import type { Context } from 'hono';
import type { AuthConfig } from '../config.js';
import { hashRateLimitKey } from '../storage/crypto.js';
import type { Store } from '../storage/store.js';
import type { ClientAddressResolver } from './client-address.js';

/** Return the retry delay only when a shared fixed-window limit is exceeded. */
export async function rateLimitRetryAfter(
  context: Context,
  store: Store,
  config: AuthConfig,
  resolveAddress: ClientAddressResolver,
  bucket: string,
  maximum: number
): Promise<number | null> {
  const address = resolveAddress(context);
  if (!address || address.length > 128) throw new Error('Client address resolver returned an invalid address.');
  const bucketHash = hashRateLimitKey(`${bucket}:${address}`, config.sessionKey);
  const result = await store.incrementRateLimit(bucketHash, 60_000);
  return result.count > maximum ? result.retryAfterSeconds : null;
}
