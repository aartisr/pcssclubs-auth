import { hashToken } from './crypto.js';
import type { Client } from './store.js';

/** Non-production fixtures. Never provision these secrets into PostgreSQL. */
export function developmentClients(brokerOrigin: string): Client[] {
  return [
    {
      clientId: 'robotics',
      displayName: 'Robotics (local development)',
      clientSecrets: [{ hash: hashToken('local-client-secret') }],
      redirectUris: ['http://localhost:3000/api/auth/callback'],
      logoutUris: ['http://localhost:3000/'],
      enabled: true
    },
    {
      clientId: 'robotics-3010',
      displayName: 'Robotics on port 3010 (local development)',
      clientSecrets: [{ hash: hashToken('local-robotics-3010-secret') }],
      redirectUris: ['http://localhost:3010/api/auth/callback'],
      logoutUris: ['http://localhost:3010/'],
      enabled: true
    },
    {
      clientId: 'auth-lab',
      displayName: 'Club login lab (local development)',
      clientSecrets: [{ hash: hashToken('local-lab-client-secret') }],
      redirectUris: [`${brokerOrigin}/lab/callback`],
      logoutUris: [`${brokerOrigin}/lab`],
      enabled: true
    }
  ];
}
