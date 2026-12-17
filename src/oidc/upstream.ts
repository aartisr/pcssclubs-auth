import * as oidc from 'openid-client';
import type { AuthConfig } from '../config.js';

export type UpstreamIdentity = {
  issuer: string;
  subject: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
};

export type UpstreamFlow = {
  state: string;
  verifier: string;
  nonce: string;
  authorizationUrl: string;
};

export interface UpstreamOidc {
  begin(state: string, prompt?: 'login'): Promise<UpstreamFlow>;
  complete(url: URL, flow: Pick<UpstreamFlow, 'state' | 'verifier' | 'nonce'>): Promise<UpstreamIdentity>;
}

export function createUpstreamOidc(
  config: AuthConfig,
  options: { customFetch?: oidc.CustomFetch } = {}
): UpstreamOidc {
  let discovered: Awaited<ReturnType<typeof oidc.discovery>> | undefined;
  let pendingDiscovery: ReturnType<typeof oidc.discovery> | undefined;

  async function getConfiguration() {
    if (discovered) return discovered;
    const discoveryOptions = {
      execute: [oidc.enableNonRepudiationChecks],
      ...(options.customFetch ? { [oidc.customFetch]: options.customFetch } : {})
    };
    pendingDiscovery ??= oidc.discovery(
      new URL(config.UPSTREAM_OIDC_ISSUER),
      config.UPSTREAM_OIDC_CLIENT_ID,
      config.UPSTREAM_OIDC_CLIENT_SECRET,
      oidc.ClientSecretPost(config.UPSTREAM_OIDC_CLIENT_SECRET),
      discoveryOptions
    );
    try {
      discovered = await pendingDiscovery;
      return discovered;
    } catch (error) {
      pendingDiscovery = undefined;
      throw error;
    }
  }

  return {
    async begin(state, prompt) {
      const verifier = oidc.randomPKCECodeVerifier();
      const nonce = oidc.randomNonce();
      const configuration = await getConfiguration();
      const parameters = {
        redirect_uri: `${config.origin}/callback`,
        scope: 'openid profile email',
        response_type: 'code',
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        ...(prompt ? { prompt } : {})
      };
      const authorizationUrl = oidc.buildAuthorizationUrl(configuration, parameters);
      return { state, verifier, nonce, authorizationUrl: authorizationUrl.href };
    },

    async complete(url, flow) {
      const configuration = await getConfiguration();
      const tokens = await oidc.authorizationCodeGrant(configuration, url, {
        pkceCodeVerifier: flow.verifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce
      });
      const claims = tokens.claims();
      if (!claims?.iss || !claims.sub) throw new Error('Upstream identity is missing issuer or subject.');
      return {
        issuer: claims.iss,
        subject: claims.sub,
        email: typeof claims.email === 'string' ? claims.email : undefined,
        emailVerified: claims.email_verified === true,
        name: typeof claims.name === 'string' ? claims.name : undefined
      };
    }
  };
}
