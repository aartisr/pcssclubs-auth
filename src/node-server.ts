import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { loadEnvironment, readConfig } from './config.js';
import { createService } from './service.js';

async function start() {
  loadEnvironment();
  const port = Number(process.env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  const service = await createService({
    config: readConfig(),
    resolveClientAddress: context => {
      const address = getConnInfo(context).remote.address;
      if (!address) throw new Error('Unable to determine the connected client address.');
      return address;
    }
  });
  const { app, store } = service;
  let server: ReturnType<typeof serve>;
  try {
    server = serve(
      { fetch: app.fetch, port, hostname: '0.0.0.0' },
      info => console.info(JSON.stringify({ level: 'info', event: 'service_listening', address: info.address, port: info.port }))
    );
  } catch (error) {
    try {
      await service.close();
    } catch (closeError) {
      throw new AggregateError([error, closeError], 'HTTP startup failed and storage cleanup also failed.');
    }
    throw error;
  }

  let cleanupInProgress: Promise<void> | undefined;
  const cleanupInterval = setInterval(() => {
    if (cleanupInProgress) return;
    cleanupInProgress = store.cleanupExpiredRecords(250)
      .then(deleted => {
        if (deleted > 0) console.info(JSON.stringify({ level: 'info', event: 'expired_records_cleaned', count: deleted }));
      })
      .catch(error => console.error(JSON.stringify({
        level: 'error',
        event: 'expired_record_cleanup_failed',
        error: error instanceof Error ? error.name : 'UnknownError'
      })))
      .finally(() => {
        cleanupInProgress = undefined;
      });
  }, 60_000);
  cleanupInterval.unref();

  let shuttingDown = false;
  function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(cleanupInterval);
    console.info(JSON.stringify({ level: 'info', event: 'shutdown_started', signal }));
    const shutdownTimeout = setTimeout(() => {
      console.error(JSON.stringify({ level: 'error', event: 'shutdown_timed_out' }));
      if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      } else if ('closeAllSessions' in server && typeof server.closeAllSessions === 'function') {
        server.closeAllSessions();
      }
    }, 10_000);
    shutdownTimeout.unref();
    server.close(async error => {
      clearTimeout(shutdownTimeout);
      if (error) {
        console.error(JSON.stringify({ level: 'error', event: 'http_shutdown_failed', error: error.name }));
        process.exitCode = 1;
      }
      try {
        await cleanupInProgress;
        await service.close();
      } catch (closeError) {
        console.error(JSON.stringify({
          level: 'error',
          event: 'storage_shutdown_failed',
          error: closeError instanceof Error ? closeError.name : 'UnknownError'
        }));
        process.exitCode = 1;
      }
    });
  }

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

await start();
