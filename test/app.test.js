import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { createApp, publicUrlOf } from '../src/app.js';
import { encodeConfig } from '../src/config.js';

const KEYS = { TMDB_API_KEY: 'test' };

async function request(env, url, { method = 'GET', headers = { host: 'addon.test' }, body, parsed } = {}) {
  const { onRequest } = await createApp({ ...KEYS, ...env });
  const answer = {};
  // Vercel offers a request that it has read already as `body`.
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), { method, url, headers }, parsed && { body: parsed });
  await onRequest(req, {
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
    if (command === 'DEL') data.delete(key);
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

test('playing a TV entry changes the list and answers with a video', async (t) => {
  const env = await fakeRedis(t);
  const id = `list-${'a'.repeat(22)}`;
  const save = (config) => request(env, `/${id}/config/${encodeConfig(config)}`, { method: 'PUT' });
  const read = async () => JSON.parse((await request(env, `/${id}/config.json`)).body);
  const play = (what, options) => request(env, `/${id}/tv/${what}.mp4`, options);
  assert.equal((await play('add/movie/tt5')).status, 404, 'a list that does not exist');

  await save({ name: 'Sci-Fi', movie: ['tt1'], series: ['tt5'], detail: 'off' });
  const video = await play('add/movie/tt5');
  assert.deepEqual([video.status, video.headers['content-type'], video.headers['cache-control']], [200, 'video/mp4', 'no-store']);
  assert.equal(video.body.toString('latin1', 4, 8), 'ftyp');
  await play('add/movie/tt5', { headers: { range: 'bytes=100-' } });
  const added = await read();
  assert.deepEqual([added.name, added.movie, added.series, added.detail], ['Sci-Fi', ['tt1', 'tt5'], ['tt5'], 'off']);

  await play('hide/movie/tt5');
  assert.deepEqual([(await read()).movie, (await read()).hide.movie], [['tt1'], ['tt5']]);
  await play('add/movie/tt5');
  assert.deepEqual([(await read()).movie, (await read()).hide.movie], [['tt1', 'tt5'], []]);
  await play('clear/movie/tt5', { method: 'HEAD' });
  assert.deepEqual((await read()).movie, ['tt1', 'tt5'], 'only looking at a video changes nothing');
  await play('clear/movie/tt5');
  assert.deepEqual((await read()).movie, ['tt1']);

  await save({ movie: Array.from({ length: 50 }, (_, i) => `tt${i + 100}`) });
  assert.equal((await play('add/movie/tt5')).status, 409, 'a full list');
  assert.equal((await play('add/movie/tt100')).status, 200, 'already there');
  assert.equal((await play('add/channel/tt5')).status, 404);
  assert.equal((await play('add/movie/tt5', { method: 'POST' })).status, 404);
  assert.equal((await request({ ...env, KV_REST_API_TOKEN: 'wrong' }, `/${id}/tv/add/movie/tt5.mp4`)).status, 502);
});

test('players can ask for a part of the video', async (t) => {
  const env = await fakeRedis(t);
  const id = `list-${'a'.repeat(22)}`;
  await request(env, `/${id}/config/${encodeConfig({})}`, { method: 'PUT' });
  const part = (range) => request(env, `/${id}/tv/clear/movie/tt5.mp4`, { headers: { range } });
  const { body: whole } = await part();
  const total = whole.length;
  const middle = await part('bytes=10-19');
  assert.deepEqual([middle.status, middle.headers['content-range'], middle.headers['content-length']], [206, `bytes 10-19/${total}`, 10]);
  assert.deepEqual(middle.body, whole.subarray(10, 20));
  assert.equal((await part('bytes=0-')).headers['content-range'], `bytes 0-${total - 1}/${total}`);
  assert.equal((await part(`bytes=10-${total + 50}`)).headers['content-range'], `bytes 10-${total - 1}/${total}`);
  assert.equal((await part(`bytes=${total}-`)).status, 416);
  assert.equal((await part('bytes=-5')).status, 200, 'other forms get the whole video');
});

test('watched titles are saved next to a list', async (t) => {
  const env = await fakeRedis(t);
  const url = `/list-${'a'.repeat(22)}/watched.json`;
  const read = async () => JSON.parse((await request(env, url)).body);
  const put = (body, more) => request(env, url, { method: 'PUT', body, ...more });
  assert.deepEqual(await read(), []);
  assert.equal((await put('["m27205","s1396"]')).status, 200);
  assert.deepEqual(await read(), ['m27205', 's1396']);
  assert.equal((await put(undefined, { parsed: ['m1'] })).status, 200);
  assert.deepEqual(await read(), ['m1']);
  for (const bad of ['', '{', '{}', '["x1"]', '[1]', `["${'m'.repeat(200_001)}"]`]) assert.equal((await put(bad)).status, 400);
  assert.deepEqual(await read(), ['m1'], 'a bad request changes nothing');
  await put('[]');
  assert.deepEqual(await read(), []);
  assert.equal((await request({}, url)).status, 404);
});

test('the Netflix import is only there with TMDB, and checks what it gets', async () => {
  assert.match((await request({}, '/configure')).body, /data-import="on"/);
  const withoutTmdb = { TMDB_API_KEY: '', SIMKL_CLIENT_ID: 'x' };
  assert.match((await request(withoutTmdb, '/configure')).body, /data-import=""/);
  const post = (env, path, body) => request(env, path, { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await post(withoutTmdb, '/import/match', { items: [] })).status, 404);
  assert.deepEqual(JSON.parse((await post({}, '/import/match', { items: [] })).body), []);
  const items = [{ title: '' }, { title: 'x'.repeat(301) }, { title: 'x', type: 'person' }, { title: 'x', show: 5 }, null];
  for (const item of items) assert.equal((await post({}, '/import/match', { items: [item] })).status, 400);
  assert.equal((await post({}, '/import/match', { items: Array(41).fill({ title: 'x' }) })).status, 400);
  assert.equal((await post({}, '/import/imdb', { items: [{ type: 'movie', tmdb: '1/../2' }] })).status, 400);
  assert.equal((await post({}, '/import/match', null)).status, 400);
  assert.match((await request({}, '/netflix.js')).headers['content-type'], /javascript/);
});

test('without a database, lists are not offered', async () => {
  const id = `list-${'a'.repeat(22)}`;
  assert.match((await request({}, '/configure')).body, /data-lists=""/);
  assert.equal((await request({}, `/${id}/config/${encodeConfig({})}`, { method: 'PUT' })).status, 404);
  assert.equal((await request({}, `/${id}/manifest.json`)).status, 404);
  assert.equal((await request({}, `/${id}/tv/add/movie/tt5.mp4`)).status, 404);
});
