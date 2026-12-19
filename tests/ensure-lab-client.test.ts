import assert from 'node:assert/strict';
import test from 'node:test';
import { readConfig } from '../src/config.js';
import { ensureLabClient } from '../src/clients/ensure-lab-client.js';
import { hashToken } from '../src/storage/crypto.js';
import type { Client, NewClient, Store } from '../src/storage/store.js';

const config = readConfig({
  NODE_ENV: 'production',
  AUTH_ORIGIN: 'https://auth.pcssclubs.org',
  UPSTREAM_OIDC_ISSUER: 'https://accounts.google.com',
  UPSTREAM_OIDC_CLIENT_ID: 'example.apps.googleusercontent.com',
  UPSTREAM_OIDC_CLIENT_SECRET: 'example-secret',
  AUTH_SESSION_SECRET: Buffer.alloc(32, 5).toString('base64url'),
  AUTH_LAB_CLIENT_SECRET: 'pcss_example-lab-secret'
});

test('deployment bootstrap creates the Lab client once and verifies it on later builds', async () => {
  let client: Client | null = null;
  let writes = 0;
  const store = {
    getClient: async () => client,
    createClient: async (created: NewClient, actor: string) => {
      writes++;
      assert.equal(actor, 'deployment-bootstrap');
      client = { ...created, clientSecrets: [{ hash: created.clientSecretHash }] };
    }
  } as unknown as Store;

  assert.equal(await ensureLabClient(config, store), 'created');
  assert.equal(await ensureLabClient(config, store), 'verified');
  assert.equal(writes, 1);
  assert.deepEqual(client && (client as Client).redirectUris, ['https://auth.pcssclubs.org/lab/callback']);
  assert.deepEqual(client && (client as Client).logoutUris, ['https://auth.pcssclubs.org/lab']);
  assert.notEqual(client && (client as Client).clientSecrets[0]?.hash, config.AUTH_LAB_CLIENT_SECRET);

  const changedConfig = { ...config, AUTH_LAB_CLIENT_SECRET: 'pcss_different-lab-secret' };
  await assert.rejects(ensureLabClient(changedConfig, store), /does not match/);
  assert.equal(writes, 1);
});

test('deployment bootstrap leaves the Lab disabled when no secret is configured', async () => {
  const store = { getClient: async () => { throw new Error('should not query'); } } as unknown as Store;
  assert.equal(await ensureLabClient({ ...config, AUTH_LAB_CLIENT_SECRET: undefined }, store), 'skipped');
});

test('deployment bootstrap refuses an existing client with a wrong callback', async () => {
  const client: Client = {
    clientId: 'auth-lab', displayName: 'Lab', enabled: true,
    redirectUris: ['https://other.example/lab/callback'],
    logoutUris: ['https://auth.pcssclubs.org/lab'],
    clientSecrets: [{ hash: hashToken(config.AUTH_LAB_CLIENT_SECRET!) }]
  };
  const store = { getClient: async () => client } as unknown as Store;
  await assert.rejects(ensureLabClient(config, store), /does not match/);
});
