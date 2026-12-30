import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const page = 'https://aartisr.github.io/pcssclubs-auth/';
const files = (await readdir('pages')).filter((name) => /^[a-f0-9]{32}\.txt$/.test(name));

if (files.length !== 1) {
  throw new Error(`Expected one IndexNow key file in pages/, found ${files.length}`);
}

const file = files[0];
const key = (await readFile(join('pages', file), 'utf8')).trim();
if (file !== `${key}.txt`) {
  throw new Error('IndexNow key file name and content do not match');
}

const keyLocation = new URL(file, page).href;
const endpoint = new URL('https://api.indexnow.org/indexnow');
endpoint.search = new URLSearchParams({ url: page, key, keyLocation }).toString();

if (process.argv.includes('--dry-run')) {
  console.log(`Page: ${page}\nKey location: ${keyLocation}`);
  process.exit(0);
}

let verified = false;
for (let attempt = 0; attempt < 5; attempt += 1) {
  const response = await fetch(keyLocation);
  if (response.ok && (await response.text()).trim() === key) {
    verified = true;
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 3000));
}

if (!verified) {
  throw new Error(`Published IndexNow key is not yet available at ${keyLocation}`);
}

const response = await fetch(endpoint);
if (![200, 202].includes(response.status)) {
  throw new Error(`IndexNow rejected the page notification (HTTP ${response.status})`);
}

console.log(`IndexNow accepted the updated page (HTTP ${response.status})`);
