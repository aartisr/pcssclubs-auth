import type { Pool } from 'pg';
import { newToken } from '../crypto.js';
import type { AuthorizationCode, AuthorizationFlow, Client, ClientRequest, NewClient, NewClientRequest, Session, Store, User } from '../store.js';

type ClientRow = {
  client_id: string;
  display_name: string;
  client_secret_hashes: string[];
  redirect_uris: string[];
  logout_uris: string[];
  enabled: boolean;
};

type UserRow = {
  id: string;
  issuer: string;
  subject: string;
  email: string | null;
  email_verified: boolean;
  name: string | null;
  disabled: boolean;
};

type CodeRow = {
  code_hash: string;
  client_id: string;
  user_id: string;
  redirect_uri: string;
  code_challenge: string;
  nonce: string;
  scopes: string[];
  expires_at: Date;
  used_at: Date | null;
};

type ClientRequestRow = {
  id: string; client_id: string; owner_user_id: string; club_name: string; campus: string;
  advisor_email: string; redirect_uri: string; logout_uri: string;
  status: ClientRequest['status']; created_at: Date; reviewed_by_user_id: string | null;
  reviewed_at: Date | null; claimed_at: Date | null;
};

function mapClientRequest(row: ClientRequestRow): ClientRequest {
  return {
    id: row.id, clientId: row.client_id, ownerUserId: row.owner_user_id,
    clubName: row.club_name, campus: row.campus, advisorEmail: row.advisor_email,
    redirectUri: row.redirect_uri, logoutUri: row.logout_uri, status: row.status,
    createdAt: row.created_at.getTime(),
    reviewedByUserId: row.reviewed_by_user_id ?? undefined,
    reviewedAt: row.reviewed_at?.getTime(), claimedAt: row.claimed_at?.getTime()
  };
}

function mapClient(row: ClientRow): Client {
  return {
    clientId: row.client_id,
    displayName: row.display_name,
    clientSecrets: row.client_secret_hashes.map(hash => ({ hash })),
    redirectUris: row.redirect_uris,
    logoutUris: row.logout_uris,
    enabled: row.enabled
  };
}

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    issuer: row.issuer,
    subject: row.subject,
    email: row.email ?? undefined,
    emailVerified: row.email_verified,
    name: row.name ?? undefined,
    disabled: row.disabled
  };
}

function mapCode(row: CodeRow): AuthorizationCode {
  return {
    hash: row.code_hash,
    clientId: row.client_id,
    userId: row.user_id,
    redirectUri: row.redirect_uri,
    codeChallenge: row.code_challenge,
    nonce: row.nonce,
    scopes: row.scopes,
    expiresAt: row.expires_at.getTime(),
    usedAt: row.used_at?.getTime()
  };
}

export class PostgresStore implements Store {
  constructor(private readonly pool: Pool) {}

  async initialize() {
    let result;
    try {
      result = await this.pool.query<{ version: string }>('SELECT version FROM schema_migrations');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === '42P01') {
        throw new Error('PostgreSQL schema is not migrated; run npm run db:migrate before starting the service.', { cause: error });
      }
      throw error;
    }
    const applied = new Set(result.rows.map(row => row.version));
    const required = ['001_initial', '002_authorization_flows', '003_client_secrets', '004_audit_events', '005_operational_limits', '006_client_requests'];
    const missing = required.filter(version => !applied.has(version));
    if (missing.length) {
      throw new Error(`PostgreSQL schema is missing migrations: ${missing.join(', ')}. Run npm run db:migrate.`);
    }
  }

  async close() {
    await this.pool.end();
  }

  async checkHealth() {
    await this.pool.query('SELECT 1');
  }

  async incrementRateLimit(bucketHash: string, windowMs: number) {
    const result = await this.pool.query<{ request_count: number; retry_after_seconds: number }>(
      `WITH time_window AS (
         SELECT to_timestamp(
           floor(extract(epoch FROM clock_timestamp()) / ($2::double precision / 1000))
             * ($2::double precision / 1000)
         ) AS window_start
       ), changed AS (
         INSERT INTO rate_limit_windows (bucket_hash, window_start, request_count, expires_at)
         SELECT $1, window_start, 1, window_start + make_interval(secs => $2::double precision / 500)
         FROM time_window
         ON CONFLICT (bucket_hash, window_start)
         DO UPDATE SET request_count = rate_limit_windows.request_count + 1
         RETURNING request_count, window_start
       )
       SELECT request_count,
         GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
           window_start + make_interval(secs => $2::double precision / 1000) - clock_timestamp()
         )))::integer) AS retry_after_seconds
       FROM changed`,
      [bucketHash, windowMs]
    );
    const counter = result.rows[0];
    if (!counter) throw new Error('Rate-limit counter was not updated.');
    return { count: counter.request_count, retryAfterSeconds: counter.retry_after_seconds };
  }

  async cleanupExpiredRecords(batchSize: number) {
    if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('Cleanup batch size must be a positive integer.');
    const statements = [
      `WITH expired AS (
         SELECT state_hash FROM authorization_flows
         WHERE expires_at <= now() ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       DELETE FROM authorization_flows AS records USING expired
       WHERE records.state_hash = expired.state_hash`,
      `WITH expired AS (
         SELECT code_hash FROM authorization_codes
         WHERE expires_at <= now()
         ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       DELETE FROM authorization_codes AS records USING expired
       WHERE records.code_hash = expired.code_hash`,
      `WITH expired AS (
         SELECT session_hash FROM sessions
         WHERE expires_at <= now()
         ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       DELETE FROM sessions AS records USING expired
       WHERE records.session_hash = expired.session_hash`,
      `WITH expired AS (
         SELECT bucket_hash, window_start FROM rate_limit_windows
         WHERE expires_at <= now()
         ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       DELETE FROM rate_limit_windows AS records USING expired
       WHERE records.bucket_hash = expired.bucket_hash AND records.window_start = expired.window_start`
    ];
    let deleted = 0;
    for (const statement of statements) {
      const result = await this.pool.query(statement, [batchSize]);
      deleted += result.rowCount ?? 0;
    }
    return deleted;
  }

  async getClient(clientId: string) {
    const result = await this.pool.query<ClientRow>(
      `SELECT a.client_id, a.display_name, a.redirect_uris, a.logout_uris, a.enabled,
         COALESCE((
           SELECT array_agg(s.secret_hash)
           FROM client_secrets s
           WHERE s.client_id = a.client_id AND s.revoked_at IS NULL
             AND (s.expires_at IS NULL OR s.expires_at > now())
         ), ARRAY[]::text[]) AS client_secret_hashes
       FROM applications a WHERE a.client_id = $1`,
      [clientId]
    );
    return result.rows[0] ? mapClient(result.rows[0]) : null;
  }

  async createClient(client: NewClient, actor: string) {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      await connection.query(
        `INSERT INTO applications
           (client_id, client_secret_hash, display_name, redirect_uris, logout_uris, enabled)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [client.clientId, client.clientSecretHash, client.displayName, client.redirectUris, client.logoutUris, client.enabled]
      );
      await connection.query(
        'INSERT INTO client_secrets (client_id, secret_hash) VALUES ($1, $2)',
        [client.clientId, client.clientSecretHash]
      );
      await connection.query(
        'INSERT INTO audit_events (actor, action, client_id, metadata) VALUES ($1, $2, $3, $4)',
        [actor, 'client.created', client.clientId, JSON.stringify({
          redirectUriCount: client.redirectUris.length,
          logoutUriCount: client.logoutUris.length
        })]
      );
      await connection.query('COMMIT');
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
    }
  }

  async rotateClientSecret(clientId: string, secretHash: string, previousValidUntil: number, actor: string) {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      const client = await connection.query(
        'SELECT client_id FROM applications WHERE client_id = $1 AND enabled = true FOR UPDATE',
        [clientId]
      );
      if (!client.rows.length) throw new Error('Enabled client was not found.');
      await connection.query(
        'INSERT INTO client_secrets (client_id, secret_hash) VALUES ($1, $2)',
        [clientId, secretHash]
      );
      await connection.query(
        `UPDATE client_secrets SET expires_at = $3
         WHERE client_id = $1 AND secret_hash <> $2 AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > $3)`,
        [clientId, secretHash, new Date(previousValidUntil)]
      );
      await connection.query(
        'INSERT INTO audit_events (actor, action, client_id, metadata) VALUES ($1, $2, $3, $4)',
        [actor, 'client.secret.rotated', clientId, JSON.stringify({ previousValidUntil })]
      );
      await connection.query('COMMIT');
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
    }
  }

  async setClientEnabled(clientId: string, enabled: boolean, actor: string) {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      const result = await connection.query(
        'UPDATE applications SET enabled = $2, updated_at = now() WHERE client_id = $1 RETURNING client_id',
        [clientId, enabled]
      );
      if (!result.rows.length) throw new Error('Client was not found.');
      await connection.query(
        'INSERT INTO audit_events (actor, action, client_id, metadata) VALUES ($1, $2, $3, $4)',
        [actor, enabled ? 'client.enabled' : 'client.disabled', clientId, JSON.stringify({ enabled })]
      );
      await connection.query('COMMIT');
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
    }
  }

  async createClientRequest(request: NewClientRequest) {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      await connection.query(
        `INSERT INTO client_registration_requests
         (id, client_id, owner_user_id, club_name, campus, advisor_email, redirect_uri, logout_uri)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [request.id, request.clientId, request.ownerUserId, request.clubName, request.campus,
          request.advisorEmail, request.redirectUri, request.logoutUri]
      );
      await connection.query(
        'INSERT INTO audit_events (actor, action, client_id, metadata) VALUES ($1, $2, $3, $4)',
        [request.ownerUserId, 'client.requested', request.clientId, JSON.stringify({ requestId: request.id })]
      );
      await connection.query('COMMIT');
    } catch (error) { await connection.query('ROLLBACK'); throw error; }
    finally { connection.release(); }
  }

  async listClientRequests(ownerUserId?: string) {
    const result = await this.pool.query<ClientRequestRow>(
      `SELECT * FROM client_registration_requests
       WHERE ($1::text IS NOT NULL AND owner_user_id = $1)
          OR ($1::text IS NULL AND status = 'pending')
       ORDER BY created_at DESC LIMIT 100`,
      [ownerUserId ?? null]
    );
    return result.rows.map(mapClientRequest);
  }

  async decideClientRequest(id: string, approved: boolean, reviewerUserId: string) {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      const result = await connection.query<{ client_id: string }>(
        `UPDATE client_registration_requests SET status = $2, reviewed_by_user_id = $3, reviewed_at = now()
         WHERE id = $1 AND status = 'pending' AND owner_user_id <> $3
         RETURNING client_id`,
        [id, approved ? 'approved' : 'denied', reviewerUserId]
      );
      if (!result.rows[0]) { await connection.query('ROLLBACK'); return false; }
      await connection.query(
        'INSERT INTO audit_events (actor, action, client_id, metadata) VALUES ($1, $2, $3, $4)',
        [reviewerUserId, approved ? 'client.request.approved' : 'client.request.denied', result.rows[0].client_id, JSON.stringify({ requestId: id })]
      );
      await connection.query('COMMIT');
      return true;
    } catch (error) { await connection.query('ROLLBACK'); throw error; }
    finally { connection.release(); }
  }

  async claimClientRequest(id: string, ownerUserId: string, secretHash: string) {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      const found = await connection.query<ClientRequestRow>(
        `SELECT * FROM client_registration_requests
         WHERE id = $1 AND owner_user_id = $2 AND status = 'approved' FOR UPDATE`, [id, ownerUserId]
      );
      const request = found.rows[0];
      if (!request) { await connection.query('ROLLBACK'); return null; }
      await connection.query(
        `INSERT INTO applications (client_id, client_secret_hash, display_name, redirect_uris, logout_uris, enabled)
         VALUES ($1, $2, $3, $4, $5, true)`,
        [request.client_id, secretHash, request.club_name, [request.redirect_uri], [request.logout_uri]]
      );
      await connection.query('INSERT INTO client_secrets (client_id, secret_hash) VALUES ($1, $2)', [request.client_id, secretHash]);
      const claimed = await connection.query<ClientRequestRow>(
        `UPDATE client_registration_requests SET status = 'claimed', claimed_at = now()
         WHERE id = $1 RETURNING *`, [id]
      );
      await connection.query(
        'INSERT INTO audit_events (actor, action, client_id, metadata) VALUES ($1, $2, $3, $4)',
        [ownerUserId, 'client.created', request.client_id, JSON.stringify({ requestId: id })]
      );
      await connection.query('COMMIT');
      return mapClientRequest(claimed.rows[0]!);
    } catch (error) { await connection.query('ROLLBACK'); throw error; }
    finally { connection.release(); }
  }

  async rotateOwnedClientSecret(clientId: string, ownerUserId: string, secretHash: string, previousValidUntil: number) {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      const owned = await connection.query(
        `SELECT a.client_id FROM applications a
         JOIN client_registration_requests r ON r.client_id = a.client_id
         WHERE a.client_id = $1 AND r.owner_user_id = $2 AND r.status = 'claimed' AND a.enabled = true
         FOR UPDATE OF a`, [clientId, ownerUserId]
      );
      if (!owned.rows.length) { await connection.query('ROLLBACK'); return false; }
      await connection.query('INSERT INTO client_secrets (client_id, secret_hash) VALUES ($1, $2)', [clientId, secretHash]);
      await connection.query(
        `UPDATE client_secrets SET expires_at = $3
         WHERE client_id = $1 AND secret_hash <> $2 AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > $3)`,
        [clientId, secretHash, new Date(previousValidUntil)]
      );
      await connection.query(
        'INSERT INTO audit_events (actor, action, client_id, metadata) VALUES ($1, $2, $3, $4)',
        [ownerUserId, 'client.secret.rotated', clientId, JSON.stringify({ ownerInitiated: true, previousValidUntil })]
      );
      await connection.query('COMMIT');
      return true;
    } catch (error) { await connection.query('ROLLBACK'); throw error; }
    finally { connection.release(); }
  }

  async getUser(issuer: string, subject: string) {
    const result = await this.pool.query<UserRow>(
      `SELECT id, issuer, subject, email, email_verified, name, disabled
       FROM users WHERE issuer = $1 AND subject = $2`,
      [issuer, subject]
    );
    return result.rows[0] ? mapUser(result.rows[0]) : null;
  }

  async getUserById(id: string) {
    const result = await this.pool.query<UserRow>(
      `SELECT id, issuer, subject, email, email_verified, name, disabled
       FROM users WHERE id = $1`,
      [id]
    );
    return result.rows[0] ? mapUser(result.rows[0]) : null;
  }

  async upsertUser(input: Omit<User, 'id'>) {
    const result = await this.pool.query<UserRow>(
      `INSERT INTO users (id, issuer, subject, email, email_verified, name, disabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (issuer, subject) DO UPDATE SET
         email = EXCLUDED.email,
         email_verified = EXCLUDED.email_verified,
         name = EXCLUDED.name
       RETURNING id, issuer, subject, email, email_verified, name, disabled`,
      [newToken(), input.issuer, input.subject, input.email ?? null, input.emailVerified, input.name ?? null, input.disabled]
    );
    return mapUser(result.rows[0]);
  }

  async putFlow(flow: AuthorizationFlow) {
    await this.pool.query(
      `INSERT INTO authorization_flows
         (state_hash, client_state, client_id, redirect_uri, code_challenge,
          verifier_ciphertext, upstream_nonce, downstream_nonce, scopes, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        flow.stateHash, flow.clientState, flow.clientId, flow.redirectUri, flow.codeChallenge,
        flow.verifierCiphertext, flow.upstreamNonce, flow.downstreamNonce, flow.scopes, new Date(flow.expiresAt)
      ]
    );
  }

  async consumeFlow(stateHash: string) {
    const result = await this.pool.query<{
      state_hash: string;
      client_state: string;
      client_id: string;
      redirect_uri: string;
      code_challenge: string;
      verifier_ciphertext: string;
      upstream_nonce: string;
      downstream_nonce: string;
      scopes: string[];
      expires_at: Date;
    }>(
      `DELETE FROM authorization_flows
       WHERE state_hash = $1 AND expires_at > now()
       RETURNING state_hash, client_state, client_id, redirect_uri, code_challenge,
                 verifier_ciphertext, upstream_nonce, downstream_nonce, scopes, expires_at`,
      [stateHash]
    );
    const row = result.rows[0];
    return row ? {
      stateHash: row.state_hash,
      clientState: row.client_state,
      clientId: row.client_id,
      redirectUri: row.redirect_uri,
      codeChallenge: row.code_challenge,
      verifierCiphertext: row.verifier_ciphertext,
      upstreamNonce: row.upstream_nonce,
      downstreamNonce: row.downstream_nonce,
      scopes: row.scopes,
      expiresAt: row.expires_at.getTime()
    } : null;
  }

  async putCode(code: AuthorizationCode) {
    await this.pool.query(
      `INSERT INTO authorization_codes
         (code_hash, client_id, user_id, redirect_uri, code_challenge, nonce, scopes, expires_at, used_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        code.hash, code.clientId, code.userId, code.redirectUri, code.codeChallenge, code.nonce,
        code.scopes, new Date(code.expiresAt), code.usedAt ? new Date(code.usedAt) : null
      ]
    );
  }

  async consumeCode(hash: string, clientId: string, redirectUri: string, codeChallenge: string) {
    const result = await this.pool.query<CodeRow>(
      `UPDATE authorization_codes
       SET used_at = now()
       WHERE code_hash = $1 AND client_id = $2 AND redirect_uri = $3
         AND code_challenge = $4 AND used_at IS NULL AND expires_at > now()
       RETURNING code_hash, client_id, user_id, redirect_uri, code_challenge, nonce, scopes, expires_at, used_at`,
      [hash, clientId, redirectUri, codeChallenge]
    );
    return result.rows[0] ? mapCode(result.rows[0]) : null;
  }

  async putSession(session: Session) {
    await this.pool.query(
      `INSERT INTO sessions (session_hash, user_id, expires_at, revoked_at)
       VALUES ($1, $2, $3, $4)`,
      [session.hash, session.userId, new Date(session.expiresAt), session.revokedAt ? new Date(session.revokedAt) : null]
    );
  }

  async getSession(hash: string) {
    const result = await this.pool.query<{ session_hash: string; user_id: string; expires_at: Date; revoked_at: Date | null }>(
      `SELECT session_hash, user_id, expires_at, revoked_at
       FROM sessions
       WHERE session_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [hash]
    );
    const row = result.rows[0];
    return row ? {
      hash: row.session_hash,
      userId: row.user_id,
      expiresAt: row.expires_at.getTime(),
      revokedAt: row.revoked_at?.getTime()
    } : null;
  }

  async revokeSession(hash: string) {
    await this.pool.query(
      'UPDATE sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE session_hash = $1',
      [hash]
    );
  }
}
