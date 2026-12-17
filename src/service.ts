import type { Context, Hono } from 'hono';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { createUpstreamOidc } from './oidc/upstream.js';
import { createStore } from './storage/create-store.js';
import type { Store } from './storage/store.js';
import { createTokenService } from './tokens/token-service.js';

export type ClientAddressResolver = (context: Context) => string;

export type AuthService = {
  app: Hono;
  store: Store;
};

async function createService(resolveClientAddress: ClientAddressResolver): Promise<AuthService> {
  const config = readConfig();
  const store = createStore(config);

  try {
    await store.initialize();
    const tokens = await createTokenService(config);
    return {
      app: createApp(config, store, createUpstreamOidc(config), tokens, resolveClientAddress),
      store
    };
  } catch (error) {
    try {
      await store.close();
    } catch (closeError) {
      throw new AggregateError([error, closeError], 'Service initialization failed and storage cleanup also failed.');
    }
    throw error;
  }
}

let servicePromise: Promise<AuthService> | undefined;

export function getService(resolveClientAddress: ClientAddressResolver) {
  if (!servicePromise) {
    servicePromise = createService(resolveClientAddress).catch(error => {
      servicePromise = undefined;
      throw error;
    });
  }
  return servicePromise;
}
