import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp, publicUrlOf } from '../src/app.js';
import { encodeConfig } from '../src/config.js';

const KEYS = { TMDB_API_KEY: 'test' };

async function request(env, url, { method = 'GET', headers = { host: 'addon.test' } } = {}) {
  const { onRequest } = await createApp({ ...KEYS, ...env });
  const answer = {};
  await onRequest({ method, url, headers }, {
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

/** Stands in for Upstash: takes ["GET", key] or ["SET", key, value] as JSON and answers { result }. */
async function fakeRedis(t) {
  const data = new Map();
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const [command, key, value] = JSON.parse(text);
    if (req.headers.authorization !== 'Bearer secret') {
      return res.writeHead(401).end(JSON.stringify({ error: 'WRONGPASS' }));
    }
    if (command === 'SET') data.set(key, value);
    return res.end(JSON.stringify({ result: command === 'SET' ? 'OK' : data.get(key) ?? null }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { KV_REST_API_URL: `http://127.0.0.1:${server.address().port}`, KV_REST_API_TOKEN: 'secret' };
}

test('the settings page can save and read lists', async (t) => {
  const env = await fakeRedis(t);
  const id = `list-${'a'.repeat(22)}`;
  const config = { name: 'Más 🚀', movie: ['tt1'], series: [], hide: { movie: ['tt2'], series: [] }, detail: 'off', add: true };
  assert.match((await request(env, '/configure')).body, /data-lists="on"/);
  assert.equal((await request(env, `/${id}/config.json`)).status, 404);
  assert.equal((await request(env, `/${id}/config/${encodeConfig(config)}`, { method: 'PUT' })).status, 200);
  assert.deepEqual(JSON.parse((await request(env, `/${id}/config.json`)).body), config);
  assert.equal(JSON.parse((await request(env, `/${id}/manifest.json`)).body).name, 'Más 🚀');

  assert.equal((await request(env, `/${id}/config/broken`, { method: 'PUT' })).status, 400);
  assert.equal((await request(env, `/${id}/config/${encodeConfig({})}`)).status, 404, 'only PUT changes a list');
  assert.equal((await request(env, `/short/config/${encodeConfig({})}`, { method: 'PUT' })).status, 404);
  assert.equal((await request({ ...env, KV_REST_API_TOKEN: 'wrong' }, `/${id}/manifest.json`)).status, 502);
});

test('without a database, lists are not offered', async () => {
  const id = `list-${'a'.repeat(22)}`;
  assert.match((await request({}, '/configure')).body, /data-lists=""/);
  assert.equal((await request({}, `/${id}/config/${encodeConfig({})}`, { method: 'PUT' })).status, 404);
  assert.equal((await request({}, `/${id}/manifest.json`)).status, 404);
});
