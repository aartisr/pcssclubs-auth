import { newToken } from './crypto.js';
import type { AuthorizationCode, AuthorizationFlow, Client, ClientAuditAction, NewClient, Session, Store, User } from './store.js';
import { hashToken } from './crypto.js';

function deleteExpiredEntries<T extends { expiresAt: number }>(
  entries: Map<string, T>,
  shouldDelete: (entry: T) => boolean,
  scanLimit: number
) {
  let scanned = 0;
  let deleted = 0;
  for (const [key, entry] of entries) {
    if (scanned >= scanLimit) break;
    scanned += 1;
    if (shouldDelete(entry)) {
      entries.delete(key);
      deleted += 1;
    }
  }
  return { scanned, deleted };
}

export class MemoryStore implements Store {
  private clients = new Map<string, Client>();
  private users = new Map<string, User>();
  private userIdsByIdentity = new Map<string, string>();
  private flows = new Map<string, AuthorizationFlow>();
  private codes = new Map<string, AuthorizationCode>();
  private sessions = new Map<string, Session>();
  private rateLimitWindows = new Map<string, { requestCount: number; expiresAt: number }>();
  readonly auditEvents: Array<{ action: ClientAuditAction; actor: string; clientId: string }> = [];

  constructor() {
    this.clients.set('robotics', {
      clientId: 'robotics',
      displayName: 'Robotics (local development)',
      clientSecrets: [{ hash: hashToken('local-client-secret') }],
      redirectUris: ['http://localhost:3000/api/auth/callback'],
      logoutUris: ['http://localhost:3000/'],
      enabled: true
    });
  }

  async initialize() {}
  async close() {}
  async checkHealth() {}

  async incrementRateLimit(bucketHash: string, windowMs: number) {
    if (!Number.isInteger(windowMs) || windowMs < 1) throw new Error('Rate-limit window must be a positive integer.');
    const now = Date.now();
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const key = `${bucketHash}:${windowStart}`;
    const window = this.rateLimitWindows.get(key);
    if (window) {
      window.requestCount += 1;
      return {
        count: window.requestCount,
        retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000))
      };
    }
    this.rateLimitWindows.set(key, { requestCount: 1, expiresAt: windowStart + windowMs * 2 });
    return {
      count: 1,
      retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000))
    };
  }

  async cleanupExpiredRecords(batchSize: number) {
    if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('Cleanup batch size must be a positive integer.');
    const now = Date.now();
    let remainingScans = batchSize;
    let deleted = 0;
    const prune = <T extends { expiresAt: number }>(
      entries: Map<string, T>,
      shouldDelete: (entry: T) => boolean
    ) => {
      if (remainingScans === 0) return;
      const result = deleteExpiredEntries(entries, shouldDelete, remainingScans);
      deleted += result.deleted;
      remainingScans -= result.scanned;
    };

    prune(this.flows, flow => flow.expiresAt <= now);
    prune(this.codes, code => code.expiresAt <= now);
    prune(this.sessions, session => session.expiresAt <= now);
    prune(this.rateLimitWindows, window => window.expiresAt <= now);
    return deleted;
  }

  async getClient(id: string) {
    const client = this.clients.get(id);
    if (!client) return null;
    return structuredClone({
      ...client,
      clientSecrets: client.clientSecrets.filter(secret => secret.expiresAt === undefined || secret.expiresAt > Date.now())
    });
  }

  async createClient(client: NewClient, actor: string) {
    if (this.clients.has(client.clientId)) throw new Error('Client ID is already registered.');
    this.clients.set(client.clientId, {
      clientId: client.clientId,
      displayName: client.displayName,
      clientSecrets: [{ hash: client.clientSecretHash }],
      redirectUris: [...client.redirectUris],
      logoutUris: [...client.logoutUris],
      enabled: client.enabled
    });
    this.auditEvents.push({ action: 'client.created', actor, clientId: client.clientId });
  }

  async rotateClientSecret(clientId: string, secretHash: string, previousValidUntil: number, actor: string) {
    const client = this.clients.get(clientId);
    if (!client || !client.enabled) throw new Error('Enabled client was not found.');
    client.clientSecrets = [
      ...client.clientSecrets.map(secret => ({
        ...secret,
        expiresAt: secret.expiresAt === undefined
          ? previousValidUntil
          : Math.min(secret.expiresAt, previousValidUntil)
      })),
      { hash: secretHash }
    ];
    this.auditEvents.push({ action: 'client.secret.rotated', actor, clientId });
  }

  async setClientEnabled(clientId: string, enabled: boolean, actor: string) {
    const client = this.clients.get(clientId);
    if (!client) throw new Error('Client was not found.');
    client.enabled = enabled;
    this.auditEvents.push({ action: enabled ? 'client.enabled' : 'client.disabled', actor, clientId });
  }

  async getUser(issuer: string, subject: string) {
    const id = this.userIdsByIdentity.get(JSON.stringify([issuer, subject]));
    const user = id ? this.users.get(id) : undefined;
    return user ? { ...user } : null;
  }

  async getUserById(id: string) {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async putFlow(flow: AuthorizationFlow) {
    this.flows.set(flow.stateHash, structuredClone(flow));
  }

  async consumeFlow(stateHash: string) {
    const flow = this.flows.get(stateHash);
    if (!flow || flow.expiresAt <= Date.now()) return null;
    this.flows.delete(stateHash);
    return structuredClone(flow);
  }

  async upsertUser(input: Omit<User, 'id'>) {
    const identity = JSON.stringify([input.issuer, input.subject]);
    const currentId = this.userIdsByIdentity.get(identity);
    const current = currentId ? this.users.get(currentId) : undefined;
    const user = { id: current?.id ?? newToken(), ...input, disabled: current?.disabled ?? input.disabled };
    this.users.set(user.id, user);
    this.userIdsByIdentity.set(identity, user.id);
    return { ...user };
  }

  async putCode(code: AuthorizationCode) {
    this.codes.set(code.hash, structuredClone(code));
  }

  async consumeCode(hash: string, clientId: string, redirectUri: string, codeChallenge: string) {
    const code = this.codes.get(hash);
    if (!code || code.usedAt || code.expiresAt <= Date.now()
      || code.clientId !== clientId || code.redirectUri !== redirectUri || code.codeChallenge !== codeChallenge) return null;
    code.usedAt = Date.now();
    return structuredClone(code);
  }

  async putSession(session: Session) {
    this.sessions.set(session.hash, { ...session });
  }

  async getSession(hash: string) {
    const session = this.sessions.get(hash);
    return session && !session.revokedAt && session.expiresAt > Date.now() ? { ...session } : null;
  }

  async revokeSession(hash: string) {
    const session = this.sessions.get(hash);
    if (session) session.revokedAt = Date.now();
  }
}
