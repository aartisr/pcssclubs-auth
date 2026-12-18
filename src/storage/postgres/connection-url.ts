/** Keep Neon TLS certificate and hostname verification explicit across pg upgrades. */
export function postgresConnectionUrl(raw: string): string {
  const url = new URL(raw);
  if (url.hostname.endsWith('.neon.tech')) url.searchParams.set('sslmode', 'verify-full');
  return url.href;
}
