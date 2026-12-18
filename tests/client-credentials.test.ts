import assert from 'node:assert/strict';
import test from 'node:test';
import { clientSecretMatches } from '../src/clients/credentials.js';
import { hashToken } from '../src/storage/crypto.js';
import type { Client } from '../src/storage/store.js';

test('shared client secret verifier handles rotation overlap, expiry, and disabled clients', () => {
  const now = 1_000_000;
  const client: Client = {
    clientId: 'club', displayName: 'Club', enabled: true,
    redirectUris: ['https://club.example.test/api/auth/callback'], logoutUris: [],
    clientSecrets: [
      { hash: hashToken('old-secret'), expiresAt: now + 1 },
      { hash: hashToken('new-secret') }
    ]
  };
  assert.equal(clientSecretMatches(client, 'old-secret', now), true);
  assert.equal(clientSecretMatches(client, 'old-secret', now + 1), false);
  assert.equal(clientSecretMatches(client, 'new-secret', now + 1), true);
  assert.equal(clientSecretMatches(client, 'wrong-secret', now), false);
  assert.equal(clientSecretMatches({ ...client, enabled: false }, 'new-secret', now), false);
  assert.equal(clientSecretMatches(null, 'new-secret', now), false);
});
