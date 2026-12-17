import { getConnInfo } from '@hono/vercel';
import { Hono } from 'hono';
import { getService } from './service.js';

const app = new Hono();

app.all('*', async c => {
  const service = await getService(context => {
    const address = getConnInfo(context).remote.address;
    if (!address) throw new Error('Unable to determine the connected client address.');
    return address;
  });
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
