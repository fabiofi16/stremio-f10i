import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, publicUrlOf } from '../src/app.js';

const KEYS = { TMDB_API_KEY: 'test' };

async function request(env, url, headers = { host: 'addon.test' }) {
  const { onRequest } = await createApp({ ...KEYS, ...env });
  const answer = {};
  await onRequest({ url, headers }, {
    writeHead: (status, head) => Object.assign(answer, { status, headers: head }),
    end: (body) => { answer.body = body; },
  });
  return answer;
}

test('starting without any key is an error that says what to do', async () => {
  await assert.rejects(createApp({}), /TMDB_API_KEY/);
});

test('the start page leads to the settings page', async () => {
  assert.equal((await request({}, '/')).headers.location, '/configure');
  const page = await request({}, '/abc/configure');
  assert.equal(page.status, 200);
  assert.match(page.body, /data-base-url=""/);
});

test('install links use the public address when it is known', async () => {
  const vercel = { VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'my-addon.vercel.app' };
  assert.match((await request(vercel, '/configure')).body, /data-base-url="https:\/\/my-addon\.vercel\.app"/);
  assert.equal(publicUrlOf({ ...vercel, PUBLIC_URL: 'https://example.com/' }), 'https://example.com');
  assert.equal(publicUrlOf({ ...vercel, VERCEL_ENV: 'preview' }), undefined);
});

test('answers work from any origin and unknown pages are 404', async () => {
  const manifest = await request({}, '/manifest.json');
  assert.equal(manifest.headers['access-control-allow-origin'], '*');
  assert.match(manifest.headers['cache-control'], /^max-age=3600, s-maxage=/);
  assert.equal((await request({}, '/favicon.ico')).status, 404);
});
