import type { Hono } from 'hono';
import { createApp } from './broker-app.js';
import type { ClientAddressResolver } from './http/client-address.js';
import type { AuthConfig } from './config.js';
import { createUpstreamOidc, type UpstreamOidc } from './oidc/upstream.js';
import { createStore } from './storage/create-store.js';
import type { Store } from './storage/store.js';
import { createTokenService, type TokenService } from './tokens/token-service.js';

export type { ClientAddressResolver } from './http/client-address.js';

export type AuthService = {
  app: Hono;
  store: Store;
  close(): Promise<void>;
};

export type ServiceOptions = {
  config: AuthConfig;
  resolveClientAddress: ClientAddressResolver;
  store?: Store;
  upstream?: UpstreamOidc;
  tokens?: TokenService;
};

export async function createService(options: ServiceOptions): Promise<AuthService> {
  const { config, resolveClientAddress } = options;
  const store = options.store ?? createStore(config);
  let closePromise: Promise<void> | undefined;
  const close = () => closePromise ??= Promise.resolve().then(() => store.close());

  try {
    await store.initialize();
    const tokens = options.tokens ?? await createTokenService(config);
    const upstream = options.upstream ?? createUpstreamOidc(config);
    return {
      app: createApp(config, store, upstream, tokens, resolveClientAddress),
      store,
      close
    };
  } catch (error) {
    try {
      await close();
    } catch (closeError) {
      throw new AggregateError([error, closeError], 'Service initialization failed and storage cleanup also failed.');
    }
    throw error;
  }
}
