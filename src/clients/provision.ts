import { createStore } from '../storage/create-store.js';
import { hashToken, newToken } from '../storage/crypto.js';
import type { NewClient } from '../storage/store.js';
import { loadEnvironment, readConfig } from '../config.js';

type Options = Map<string, string[]>;

function parseOptions(args: string[]) {
  const options: Options = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || !value || value.startsWith('--')) throw new Error('Options require a value.');
    const values = options.get(key) ?? [];
    values.push(value);
    options.set(key, values);
  }
  return options;
}

function requiredOption(options: Options, name: string) {
  const values = options.get(name);
  if (!values || values.length !== 1 || !values[0]) throw new Error(`${name} must be provided exactly once.`);
  options.delete(name);
  return values[0];
}

function repeatedOption(options: Options, name: string) {
  const values = options.get(name) ?? [];
  options.delete(name);
  return values;
}

function ensureNoOptionsRemain(options: Options) {
  if (options.size) throw new Error(`Unknown option: ${options.keys().next().value}`);
}

function validateUri(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid registered URI: ${value}`);
  }
  if (url.username || url.password || url.hash || url.hostname.includes('*')
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error(`Registered URI must use HTTPS (or localhost HTTP) and cannot contain credentials or a fragment: ${value}`);
  }
  return url.href;
}

function parseClientOptions(options: Options): Omit<NewClient, 'clientSecretHash'> {
  const clientId = requiredOption(options, '--client-id');
  const displayName = requiredOption(options, '--display-name');
  const redirectUris = repeatedOption(options, '--redirect-uri').map(validateUri);
  const logoutUris = repeatedOption(options, '--logout-uri').map(validateUri);
  ensureNoOptionsRemain(options);

  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(clientId)) {
    throw new Error('--client-id must be 2-64 lowercase letters, digits, hyphens, or underscores.');
  }
  if (displayName.length > 120 || !displayName.trim()) throw new Error('--display-name must be 1-120 characters.');
  if (!redirectUris.length || redirectUris.length > 20) throw new Error('Provide between 1 and 20 --redirect-uri values.');
  if (new Set(redirectUris).size !== redirectUris.length) throw new Error('Redirect URIs must be unique.');
  if (new Set(logoutUris).size !== logoutUris.length) throw new Error('Logout URIs must be unique.');
  return { clientId, displayName: displayName.trim(), redirectUris, logoutUris, enabled: true };
}

async function run() {
  loadEnvironment();
  const [command, ...args] = process.argv.slice(2);
  const config = readConfig();
  if (config.AUTH_STORAGE !== 'postgres') {
    throw new Error('Client provisioning requires AUTH_STORAGE=postgres.');
  }
  const store = createStore(config);
  const actor = process.env.AUTH_ADMIN_ACTOR?.trim() || 'deployment-cli';
  if (actor.length > 120) throw new Error('AUTH_ADMIN_ACTOR must not exceed 120 characters.');

  try {
    await store.initialize();
    const options = parseOptions(args);
    if (command === 'provision') {
      const client = parseClientOptions(options);
      const secret = `pcss_${newToken()}`;
      await store.createClient({ ...client, clientSecretHash: hashToken(secret) }, actor);
      console.info(JSON.stringify({ clientId: client.clientId, clientSecret: secret }, null, 2));
      console.info('Save the client secret now; it cannot be retrieved from the database.');
      return;
    }

    if (command === 'rotate') {
      const clientId = requiredOption(options, '--client-id');
      const overlapSeconds = Number(options.get('--overlap-seconds')?.[0] ?? '3600');
      if (options.has('--overlap-seconds')) {
        const values = options.get('--overlap-seconds');
        if (values?.length !== 1) throw new Error('--overlap-seconds may be specified once.');
        options.delete('--overlap-seconds');
      }
      ensureNoOptionsRemain(options);
      if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(clientId)) throw new Error('Invalid --client-id.');
      if (!Number.isInteger(overlapSeconds) || overlapSeconds < 0 || overlapSeconds > 604_800) {
        throw new Error('--overlap-seconds must be an integer between 0 and 604800.');
      }
      const secret = `pcss_${newToken()}`;
      await store.rotateClientSecret(clientId, hashToken(secret), Date.now() + overlapSeconds * 1000, actor);
      console.info(JSON.stringify({ clientId, clientSecret: secret, previousSecretValidForSeconds: overlapSeconds }, null, 2));
      console.info('Save the new client secret now; it cannot be retrieved from the database.');
      return;
    }

    if (command === 'enable' || command === 'disable') {
      const clientId = requiredOption(options, '--client-id');
      ensureNoOptionsRemain(options);
      if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(clientId)) throw new Error('Invalid --client-id.');
      await store.setClientEnabled(clientId, command === 'enable', actor);
      console.info(`Client ${clientId} is now ${command}d.`);
      return;
    }

    throw new Error('Usage: client:provision --client-id ID --display-name NAME --redirect-uri URI [--logout-uri URI] | client:rotate --client-id ID [--overlap-seconds N] | client:enable|disable --client-id ID');
  } finally {
    await store.close();
  }
}

run().catch(error => {
  console.error('Client provisioning failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
