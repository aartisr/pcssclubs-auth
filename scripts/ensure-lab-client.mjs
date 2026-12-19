import { readConfig } from '../dist/config.js';
import { ensureLabClient } from '../dist/clients/ensure-lab-client.js';
import { createStore } from '../dist/storage/create-store.js';

try {
  const config = readConfig();
  if (config.AUTH_STORAGE !== 'postgres') throw new Error('Lab provisioning requires AUTH_STORAGE=postgres.');
  if (!config.AUTH_LAB_CLIENT_SECRET) {
    console.log('Lab client setup skipped: AUTH_LAB_CLIENT_SECRET is not configured.');
  } else {
    const store = createStore(config);
    try {
      await store.initialize();
      const result = await ensureLabClient(config, store);
      console.log(`Lab client setup ${result}: auth-lab registration matches this environment.`);
    } finally {
      await store.close();
    }
  }
} catch (error) {
  console.error(`Lab client setup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
