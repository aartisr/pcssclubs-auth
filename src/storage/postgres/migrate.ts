import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { loadEnvironment, readMigrationDatabaseUrl } from '../../config.js';
import { postgresConnectionUrl } from './connection-url.js';

const migrations = [
  { version: '001_initial', path: new URL('../../../migrations/001_initial.sql', import.meta.url) },
  { version: '002_authorization_flows', path: new URL('../../../migrations/002_authorization_flows.sql', import.meta.url) },
  { version: '003_client_secrets', path: new URL('../../../migrations/003_client_secrets.sql', import.meta.url) },
  { version: '004_audit_events', path: new URL('../../../migrations/004_audit_events.sql', import.meta.url) },
  { version: '005_operational_limits', path: new URL('../../../migrations/005_operational_limits.sql', import.meta.url) },
  { version: '006_client_requests', path: new URL('../../../migrations/006_client_requests.sql', import.meta.url) }
];

async function migrate() {
  const pool = new Pool({
    connectionString: postgresConnectionUrl(readMigrationDatabaseUrl()),
    max: 1,
    connectionTimeoutMillis: 5_000,
    application_name: 'pcssclubs-auth-migrations'
  });

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1::integer, $2::integer)', [711093, 1]);
      await client.query(
        `CREATE TABLE IF NOT EXISTS schema_migrations (
           version text PRIMARY KEY,
           applied_at timestamptz NOT NULL DEFAULT now()
         )`
      );

      for (const migration of migrations) {
        const applied = await client.query(
          'SELECT version FROM schema_migrations WHERE version = $1',
          [migration.version]
        );
        if (applied.rows.length) {
          console.info(`Database migration ${migration.version} is already applied.`);
          continue;
        }
        await client.query(await readFile(migration.path, 'utf8'));
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version]);
        console.info(`Applied database migration ${migration.version}.`);
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

try {
  loadEnvironment();
  await migrate();
} catch (error) {
  console.error('Database migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
