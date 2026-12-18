import type { Client } from '../storage/store.js';

/** URI comparison is deliberately byte-for-byte; no URL normalization. */
export function registeredRedirect(client: Client | null, uri: string): boolean {
  return Boolean(client?.redirectUris.includes(uri));
}

export function registeredLogout(client: Client | null, uri: string): boolean {
  return Boolean(client?.logoutUris.includes(uri));
}
