import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createApp } from '../src/broker-app.js';
import { readConfig } from '../src/config.js';
import type { UpstreamOidc } from '../src/oidc/upstream.js';
import { MemoryStore } from '../src/storage/memory-store.js';
import { newToken, pkceS256Challenge } from '../src/storage/crypto.js';
import { createTokenService } from '../src/tokens/token-service.js';

function readPositiveInteger(name: string, fallback: number, maximum: number) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}.`);
  }
  return parsed;
}

function percentile(samples: number[], value: number) {
  const index = Math.max(0, Math.ceil(samples.length * value) - 1);
  return samples[index] ?? 0;
}

async function main() {
  const iterations = readPositiveInteger('AUTH_BENCHMARK_ITERATIONS', 100, 5_000);
  const concurrency = readPositiveInteger('AUTH_BENCHMARK_CONCURRENCY', 4, 64);
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const config = readConfig({
    AUTH_ORIGIN: 'https://auth.benchmark.example.test',
    UPSTREAM_OIDC_ISSUER: 'https://identity.benchmark.example.test',
    UPSTREAM_OIDC_CLIENT_ID: 'benchmark-broker',
    UPSTREAM_OIDC_CLIENT_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SESSION_SECRET: randomBytes(32).toString('base64url'),
    AUTH_SIGNING_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    AUTH_STORAGE: 'memory',
    AUTH_ALLOWED_EMAIL_DOMAINS: 'example.test'
  });
  const store = new MemoryStore();
  const upstream: UpstreamOidc = {
    async begin(state) {
      return {
        state,
        verifier: newToken(),
        nonce: newToken(),
        authorizationUrl: `https://identity.benchmark.example.test/authorize?state=${encodeURIComponent(state)}`
      };
    },
    async complete(url, flow) {
      if (url.searchParams.get('state') !== flow.state || !url.searchParams.get('code')) {
        throw new Error('Benchmark issuer received an invalid callback.');
      }
      return {
        issuer: config.UPSTREAM_OIDC_ISSUER,
        subject: flow.state,
        email: `member-${flow.state}@example.test`,
        emailVerified: true,
        name: 'Benchmark User'
      };
    }
  };
  const tokens = await createTokenService(config);
  const app = createApp(
    config,
    store,
    upstream,
    tokens,
    context => context.req.header('x-benchmark-client') ?? 'benchmark-default'
  );
  const verifier = newToken();

  async function runFlow(index: number, address: string) {
    const startedAt = performance.now();
    const state = newToken();
    const nonce = newToken();
    const authorize = new URLSearchParams({
      client_id: 'robotics',
      redirect_uri: 'http://localhost:3000/api/auth/callback',
      response_type: 'code',
      state,
      nonce,
      scope: 'openid profile email',
      code_challenge: pkceS256Challenge(verifier),
      code_challenge_method: 'S256'
    });
    const headers = { 'x-benchmark-client': address };
    const authorizationResponse = await app.request(`/authorize?${authorize}`, { headers });
    if (authorizationResponse.status !== 302) throw new Error(`Authorize returned ${authorizationResponse.status}.`);
    const providerUrl = authorizationResponse.headers.get('location');
    if (!providerUrl) throw new Error('Authorize response omitted the provider redirect.');
    const providerState = new URL(providerUrl).searchParams.get('state');
    if (!providerState) throw new Error('Provider redirect omitted state.');

    const callbackUrl = new URL('/callback', config.origin);
    callbackUrl.searchParams.set('state', providerState);
    callbackUrl.searchParams.set('code', `provider-code-${index}`);
    const callbackResponse = await app.request(callbackUrl, { headers });
    if (callbackResponse.status !== 302) throw new Error(`Callback returned ${callbackResponse.status}.`);
    const downstreamLocation = callbackResponse.headers.get('location');
    if (!downstreamLocation) throw new Error('Callback response omitted the client redirect.');
    const downstream = new URL(downstreamLocation);
    const code = downstream.searchParams.get('code');
    if (!code || downstream.searchParams.get('state') !== state) {
      throw new Error('Callback did not return a bound authorization code and state.');
    }

    const tokenBody = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: 'robotics',
      client_secret: 'local-client-secret',
      code,
      redirect_uri: 'http://localhost:3000/api/auth/callback',
      code_verifier: verifier
    });
    const tokenResponse = await app.request('/oauth/token', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString()
    });
    if (tokenResponse.status !== 200) throw new Error(`Token exchange returned ${tokenResponse.status}.`);
    const tokenPayload = await tokenResponse.json() as { access_token?: string; id_token?: string };
    if (!tokenPayload.access_token || !tokenPayload.id_token) throw new Error('Token response omitted a required token.');
    return performance.now() - startedAt;
  }

  const originalInfo = console.info;
  console.info = () => {};
  try {
    const warmups = Math.min(5, iterations);
    for (let index = 0; index < warmups; index += 1) {
      await runFlow(index, `benchmark-warmup-${index}`);
    }

    const addressCount = Math.ceil(iterations / 20);
    const latencies: number[] = [];
    const errorTypes = new Map<string, number>();
    let nextIndex = 0;
    const startedAt = performance.now();
    await Promise.all(Array.from({ length: Math.min(concurrency, iterations) }, async (_, worker) => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= iterations) return;
        const address = `benchmark-client-${index % addressCount}`;
        try {
          latencies.push(await runFlow(index + warmups, address));
        } catch (error) {
          const type = error instanceof Error ? error.name : 'UnknownError';
          errorTypes.set(type, (errorTypes.get(type) ?? 0) + 1);
        }
      }
    }));
    const durationMs = performance.now() - startedAt;
    latencies.sort((left, right) => left - right);
    const successes = latencies.length;
    const failures = iterations - successes;

    console.log(JSON.stringify({
      benchmark: 'authorization-callback-token-exchange',
      storage: 'MemoryStore',
      provider: 'in-process protocol stub; no network latency',
      node: process.version,
      iterations,
      concurrency: Math.min(concurrency, iterations),
      successes,
      failures,
      errorTypes: Object.fromEntries(errorTypes),
      durationMs: Math.round(durationMs * 100) / 100,
      throughputPerSecond: Math.round((successes / (durationMs / 1000)) * 100) / 100,
      latencyMs: {
        p50: Math.round(percentile(latencies, 0.50) * 100) / 100,
        p95: Math.round(percentile(latencies, 0.95) * 100) / 100,
        p99: Math.round(percentile(latencies, 0.99) * 100) / 100
      },
      databasePoolSaturation: 'not measured; MemoryStore has no database pool',
      note: 'Local diagnostic baseline only; use a disposable PostgreSQL instance and staging provider for production capacity claims.'
    }, null, 2));
    if (failures > 0) process.exitCode = 1;
  } finally {
    console.info = originalInfo;
    await store.close();
  }
}

await main();
