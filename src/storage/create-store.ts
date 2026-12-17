import { Pool } from 'pg';
import type { AuthConfig } from '../config.js';
import { MemoryStore } from './memory-store.js';
import { PostgresStore } from './postgres/store.js';
import type { Store } from './store.js';

export function createStore(config: AuthConfig, environment = process.env.NODE_ENV): Store {
  if (config.AUTH_STORAGE === 'memory') {
    if (environment === 'production') {
      throw new Error('AUTH_STORAGE=memory is not permitted when NODE_ENV=production.');
    }
    return new MemoryStore();
  }

  if (!config.DATABASE_URL) {
    throw new Error('DATABASE_URL is required when AUTH_STORAGE=postgres.');
  }

  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 10_000,
    application_name: 'pcssclubs-auth'
  });
  return new PostgresStore(pool);
}
