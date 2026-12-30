import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { createOriginGuard, parseAllowedOrigins } from './originPolicy.ts';

test('serves JavaScript and CSS to the configured Render origin but rejects other origins', async (t) => {
  const publicDir = await mkdtemp(path.join(tmpdir(), 'nursery-static-assets-'));
  await mkdir(path.join(publicDir, 'assets'));
  await writeFile(path.join(publicDir, 'assets', 'index.js'), 'export const ready = true;');
  await writeFile(path.join(publicDir, 'assets', 'index.css'), 'body { color: green; }');

  const publicOrigin = 'https://mynursery-erp.onrender.com';
  const app = express();
  app.set('trust proxy', 1);
  app.use(createOriginGuard(parseAllowedOrigins(undefined, `${publicOrigin}/`)));
  app.use(express.static(publicDir));

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    await rm(publicDir, { recursive: true, force: true });
  });

  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const sameOriginHeaders = {
    Host: 'mynursery-erp.onrender.com',
    Origin: publicOrigin,
    'X-Forwarded-Proto': 'http',
  };

  const script = await fetch(`${baseUrl}/assets/index.js`, { headers: sameOriginHeaders });
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type') || '', /javascript/);

  const stylesheet = await fetch(`${baseUrl}/assets/index.css`, { headers: sameOriginHeaders });
  assert.equal(stylesheet.status, 200);
  assert.match(stylesheet.headers.get('content-type') || '', /text\/css/);

  const rejected = await fetch(`${baseUrl}/assets/index.js`, {
    headers: { ...sameOriginHeaders, Origin: 'https://untrusted.example' },
  });
  assert.equal(rejected.status, 403);
  assert.match(rejected.headers.get('content-type') || '', /application\/json/);
});
