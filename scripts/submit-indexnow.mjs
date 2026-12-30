#!/usr/bin/env node

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_SITE = 'https://aartisr.github.io/pcssclubs-auth/';
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
const MAX_BATCH = 10_000;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export function siteUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !url.pathname.endsWith('/') || url.search || url.hash || url.username || url.password) {
    throw new Error('The site URL must be an HTTPS directory URL ending in /, without a query or fragment');
  }
  return url;
}

export async function discoverPageUrls(directory, site) {
  const urls = [];
  async function walk(folder, prefix = '') {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(resolve(folder, entry.name), name);
      } else if (entry.isFile() && entry.name.endsWith('.html') && entry.name !== '404.html') {
        const path = name === 'index.html' ? '' : name.endsWith('/index.html') ? name.slice(0, -'index.html'.length) : name;
        urls.push(new URL(path.split('/').map(encodeURIComponent).join('/'), site).href);
      }
    }
  }
  await walk(directory);
  return [...new Set(urls)].sort();
}

export function sitemapXml(urls) {
  const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url>\n    <loc>${escape(url)}</loc>\n  </url>\n`).join('')}</urlset>\n`;
}

function assertInScope(url, site, keyLocation) {
  const parsed = new URL(url);
  const keyDirectory = new URL('./', keyLocation);
  if (parsed.protocol !== 'https:' || parsed.host !== site.host || !parsed.href.startsWith(keyDirectory.href) || parsed.search || parsed.hash) {
    throw new Error(`URL is outside the IndexNow key's host or directory: ${url}`);
  }
}

async function findKeyFile(directory, option) {
  if (option) return resolve(option);
  const files = (await readdir(directory)).filter((name) => /^[A-Za-z0-9-]{8,128}\.txt$/.test(name));
  if (files.length !== 1) throw new Error(`Expected one IndexNow key file in ${directory}; found ${files.length}`);
  return resolve(directory, files[0]);
}

async function verifyKey(keyLocation, key) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(keyLocation, { cache: 'no-store' });
      if (response.ok && (await response.text()).trim() === key) return;
    } catch { /* The deployment may still be propagating. */ }
    if (attempt < 4) await pause(3000);
  }
  throw new Error(`The published IndexNow key is unavailable or mismatched: ${keyLocation}`);
}

async function verifyPages(urls) {
  const failures = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, urls.length) }, async () => {
    while (next < urls.length) {
      const url = urls[next++];
      let last = 'no response';
      let available = false;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          let response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
          if (response.status === 405) response = await fetch(url, { cache: 'no-store' });
          last = `HTTP ${response.status}`;
          await response.body?.cancel();
          if (response.ok) {
            available = true;
            break;
          }
        } catch (error) {
          last = error.message;
        }
        if (attempt < 4) await pause(3000);
      }
      if (!available) failures.push(`${url}: ${last}`);
    }
  }));
  if (failures.length) throw new Error(`Published pages are unavailable:\n${failures.join('\n')}`);
}

async function submitBatch(site, key, keyLocation, urls) {
  const payload = { host: site.host, key, keyLocation, urlList: urls };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
    });
    await response.body?.cancel();
    if (response.status === 200 || response.status === 202) return response.status;
    if (attempt === 2 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`IndexNow rejected ${urls.length} URLs (HTTP ${response.status})`);
    }
    await pause(2000 * (attempt + 1));
  }
}

export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      site: { type: 'string', default: DEFAULT_SITE },
      dir: { type: 'string', default: 'pages' },
      'key-file': { type: 'string' },
      'write-sitemap': { type: 'boolean', default: false },
      'check-sitemap': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (values['write-sitemap'] && values['check-sitemap']) throw new Error('Choose one sitemap mode');

  const site = siteUrl(values.site);
  const directory = resolve(values.dir);
  const keyFile = await findKeyFile(directory, values['key-file']);
  const relativeKey = relative(directory, keyFile).split(sep).join('/');
  if (relativeKey.startsWith('../') || relativeKey === '..') throw new Error('Key file must be inside the published directory');
  const key = (await readFile(keyFile, 'utf8')).trim();
  if (!/^[A-Za-z0-9-]{8,128}$/.test(key) || relativeKey.split('/').at(-1) !== `${key}.txt`) {
    throw new Error('IndexNow key file name and content must match');
  }
  const keyLocation = new URL(relativeKey.split('/').map(encodeURIComponent).join('/'), site).href;
  const urls = await discoverPageUrls(directory, site);
  if (!urls.length) throw new Error('No HTML pages found');
  urls.forEach((url) => assertInScope(url, site, keyLocation));

  const sitemap = resolve(directory, 'sitemap.xml');
  const expectedSitemap = sitemapXml(urls);
  if (values['write-sitemap']) {
    await writeFile(sitemap, expectedSitemap);
    console.log(`Wrote ${sitemap} with ${urls.length} page URL(s)`);
    return;
  }
  if ((await readFile(sitemap, 'utf8')) !== expectedSitemap) {
    throw new Error('Sitemap is stale; run this script with --write-sitemap and deploy it first');
  }
  if (values['check-sitemap']) {
    console.log(`Sitemap lists all ${urls.length} HTML page(s)`);
    return;
  }
  if (values['dry-run']) {
    console.log(`Would submit ${urls.length} page URL(s) with key location ${keyLocation}:\n${urls.join('\n')}`);
    return;
  }

  await verifyKey(keyLocation, key);
  await verifyPages(urls);
  for (let offset = 0; offset < urls.length; offset += MAX_BATCH) {
    const batch = urls.slice(offset, offset + MAX_BATCH);
    const status = await submitBatch(site, key, keyLocation, batch);
    console.log(`IndexNow accepted ${batch.length} URL(s), HTTP ${status}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
