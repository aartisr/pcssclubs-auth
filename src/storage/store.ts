export type ClientSecret = {
  hash: string;
  expiresAt?: number;
};

export type Client = {
  clientId: string;
  displayName: string;
  clientSecrets: ClientSecret[];
  redirectUris: string[];
  logoutUris: string[];
  enabled: boolean;
};

export type NewClient = Omit<Client, 'clientSecrets'> & { clientSecretHash: string };
export type ClientAuditAction = 'client.created' | 'client.secret.rotated' | 'client.enabled' | 'client.disabled';

export type ClientRequestStatus = 'pending' | 'approved' | 'denied' | 'claimed';
export type ClientRequest = {
  id: string;
  clientId: string;
  ownerUserId: string;
  clubName: string;
  campus: string;
  advisorEmail: string;
  redirectUri: string;
  logoutUri: string;
  status: ClientRequestStatus;
  createdAt: number;
  reviewedByUserId?: string;
  reviewedAt?: number;
  claimedAt?: number;
};
export type NewClientRequest = Pick<ClientRequest, 'id' | 'clientId' | 'ownerUserId' | 'clubName' | 'campus' | 'advisorEmail' | 'redirectUri' | 'logoutUri'>;

export type User = {
  id: string;
  issuer: string;
  subject: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  disabled: boolean;
};

export type AuthorizationCode = {
  hash: string;
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  nonce: string;
  scopes: string[];
  expiresAt: number;
  usedAt?: number;
};

export type AuthorizationFlow = {
  stateHash: string;
  clientState: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  verifierCiphertext: string;
  upstreamNonce: string;
  downstreamNonce: string;
  scopes: string[];
  expiresAt: number;
};

export type Session = {
  hash: string;
  userId: string;
  expiresAt: number;
  revokedAt?: number;
};

/** Record inputs and outputs are snapshots, never mutable references into stored state. */
export interface Store {
  initialize(): Promise<void>;
  close(): Promise<void>;
  checkHealth(): Promise<void>;
  incrementRateLimit(bucketHash: string, windowMs: number): Promise<{ count: number; retryAfterSeconds: number }>;
  cleanupExpiredRecords(batchSize: number): Promise<number>;
  getClient(clientId: string): Promise<Client | null>;
  createClient(client: NewClient, actor: string): Promise<void>;
  rotateClientSecret(clientId: string, secretHash: string, previousValidUntil: number, actor: string): Promise<void>;
  setClientEnabled(clientId: string, enabled: boolean, actor: string): Promise<void>;
  createClientRequest(request: NewClientRequest): Promise<void>;
  listClientRequests(ownerUserId?: string): Promise<ClientRequest[]>;
  decideClientRequest(id: string, approved: boolean, reviewerUserId: string): Promise<boolean>;
  claimClientRequest(id: string, ownerUserId: string, secretHash: string): Promise<ClientRequest | null>;
  rotateOwnedClientSecret(clientId: string, ownerUserId: string, secretHash: string, previousValidUntil: number): Promise<boolean>;
  getUser(issuer: string, subject: string): Promise<User | null>;
  getUserById(id: string): Promise<User | null>;
  /** Atomically preserve identity and disabled status for an existing issuer/subject pair. */
  upsertUser(user: Omit<User, 'id'>): Promise<User>;
  putFlow(flow: AuthorizationFlow): Promise<void>;
  /** Atomically consume an unexpired flow at most once. */
  consumeFlow(stateHash: string): Promise<AuthorizationFlow | null>;
  putCode(code: AuthorizationCode): Promise<void>;
  /** Atomically redeem an unexpired code once; binding mismatches must not consume it. */
  consumeCode(hash: string, clientId: string, redirectUri: string, codeChallenge: string): Promise<AuthorizationCode | null>;
  putSession(session: Session): Promise<void>;
  getSession(hash: string): Promise<Session | null>;
  revokeSession(hash: string): Promise<void>;
}
