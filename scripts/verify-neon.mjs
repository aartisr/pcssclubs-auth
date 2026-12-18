import { Pool } from 'pg';
import { loadEnvironment, readConfig, readMigrationDatabaseUrl } from '../dist/config.js';
import { PostgresStore } from '../dist/storage/postgres/store.js';
import { postgresConnectionUrl } from '../dist/storage/postgres/connection-url.js';

async function probe(label, connectionString) {
  const pool = new Pool({ connectionString: postgresConnectionUrl(connectionString), max: 1, connectionTimeoutMillis: 10_000 });
  try {
    const result = await pool.query('SELECT current_database() AS database');
    const row = result.rows[0];
    if (!row?.database) throw new Error(`${label} did not return a database name.`);
    console.log(`${label}: connected to ${row.database} with verified TLS`);
    return row.database;
  } finally {
    await pool.end();
  }
}

async function main() {
  loadEnvironment();
  const config = readConfig();
  if (config.AUTH_STORAGE !== 'postgres') throw new Error('Set AUTH_STORAGE=postgres before verifying Neon.');

  const runtimeUrl = new URL(config.DATABASE_URL);
  const directUrl = new URL(readMigrationDatabaseUrl());
  if (!runtimeUrl.hostname.endsWith('.neon.tech') || !runtimeUrl.hostname.includes('-pooler.')) {
    throw new Error('DATABASE_URL must be the pooled URL of a Neon development branch.');
  }
  if (!directUrl.hostname.endsWith('.neon.tech') || directUrl.hostname.includes('-pooler.')) {
    throw new Error('DATABASE_DIRECT_URL must be the direct URL of that Neon branch.');
  }

  const directDatabase = await probe('Direct migration connection', directUrl.href);
  const runtimeDatabase = await probe('Pooled runtime connection', runtimeUrl.href);
  if (directDatabase !== runtimeDatabase) throw new Error('Direct and pooled URLs selected different databases.');
  if (process.argv.includes('--connection-only')) return;

  const pool = new Pool({ connectionString: postgresConnectionUrl(runtimeUrl.href), max: 1, connectionTimeoutMillis: 10_000 });
  const store = new PostgresStore(pool);
  try {
    await store.initialize();
    await store.checkHealth();
    const expectedTables = [
      'applications', 'users', 'authorization_codes', 'sessions',
      'authorization_flows', 'client_secrets', 'audit_events',
      'rate_limit_windows', 'schema_migrations', 'client_registration_requests'
    ];
    const tables = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [expectedTables]
    );
    const found = new Set(tables.rows.map(row => row.table_name));
    const missing = expectedTables.filter(name => !found.has(name));
    if (missing.length) throw new Error(`Broker schema is missing tables: ${missing.join(', ')}`);
    console.log('Broker schema: all required migrations and ten tables are present; readiness query passed.');
  } finally {
    await store.close();
  }
}

try {
  await main();
} catch (error) {
  const code = error && typeof error === 'object' && 'code' in error ? ` (${error.code})` : '';
  const timedOut = error instanceof Error && /timeout/i.test(error.message);
  console.error(timedOut
    ? `Neon verification failed${code}: connection timed out. Check outbound PostgreSQL traffic on port 5432 or try another network.`
    : `Neon verification failed${code}: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
