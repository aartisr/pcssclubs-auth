import { getConnInfo } from '@hono/vercel';
import { Hono } from 'hono';
import { loadEnvironment, readConfig } from './config.js';
import { createService, type AuthService } from './service.js';

loadEnvironment();
const app = new Hono();
let servicePromise: Promise<AuthService> | undefined;

app.all('*', async c => {
  servicePromise ??= createService({
    config: readConfig(),
    resolveClientAddress: context => {
      const address = getConnInfo(context).remote.address;
      if (!address) throw new Error('Unable to determine the connected client address.');
      return address;
    }
  }).catch(error => {
    servicePromise = undefined;
    throw error;
  });
  const service = await servicePromise;
  return service.app.fetch(c.req.raw);
});

app.onError((error, c) => {
  console.error(JSON.stringify({
    level: 'error',
    event: 'vercel_service_request_failed',
    error: error.name
  }));
  return c.json({ error: 'server_error' }, 500);
});

export default app;
