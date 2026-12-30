import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { discoverPageUrls, main, siteUrl } from './submit-indexnow.mjs';

test('discovers every public HTML page and submits the sitemap URLs in one authorized batch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pcss-indexnow-'));
  const key = 'test-indexnow-key-12345';
  const site = 'https://example.org/project/';
  const originalFetch = globalThis.fetch;
  try {
    await mkdir(join(directory, 'guide'));
    await writeFile(join(directory, 'index.html'), '<h1>Home</h1>');
    await writeFile(join(directory, 'guide', 'index.html'), '<h1>Guide</h1>');
    await writeFile(join(directory, 'faq.html'), '<h1>FAQ</h1>');
    await writeFile(join(directory, '404.html'), '<h1>Missing</h1>');
    await writeFile(join(directory, `${key}.txt`), `${key}\n`);

    const urls = await discoverPageUrls(directory, siteUrl(site));
    assert.deepEqual(urls, [site, `${site}faq.html`, `${site}guide/`]);
    await main(['--site', site, '--dir', directory, '--write-sitemap']);
    const sitemap = await readFile(join(directory, 'sitemap.xml'), 'utf8');
    assert.equal((sitemap.match(/<loc>/g) || []).length, 3);
    assert.doesNotMatch(sitemap, /404\.html/);

    let payload;
    globalThis.fetch = async (url, options = {}) => {
      if (url === `${site}${key}.txt`) return new Response(key, { status: 200 });
      if (options.method === 'HEAD' && urls.includes(url)) return new Response(null, { status: 200 });
      if (url === 'https://api.indexnow.org/indexnow') {
        payload = JSON.parse(options.body);
        return new Response(null, { status: 202 });
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    await main(['--site', site, '--dir', directory]);
    assert.deepEqual(payload, {
      host: 'example.org',
      key,
      keyLocation: `${site}${key}.txt`,
      urlList: urls,
    });
  } finally {
    globalThis.fetch = originalFetch;
    await rm(directory, { recursive: true, force: true });
  }
});

test('requires a scoped HTTPS site URL', () => {
  assert.throws(() => siteUrl('http://example.org/project/'), /HTTPS directory URL/);
  assert.throws(() => siteUrl('https://example.org/project'), /HTTPS directory URL/);
});
