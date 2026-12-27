import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAddon } from '../src/addon.js';
import { createCinemeta } from '../src/cinemeta.js';
import { encodeConfig } from '../src/config.js';
import { createRecommender } from '../src/recommend.js';

const INCEPTION = 'tt1375666';
const names = { tt1: 'Liked One', tt2: 'Liked Two', [INCEPTION]: 'Inception' };

const item = (n, extra = {}) => ({ type: 'movie', imdb: `tt${n}`, title: `Movie ${n}`, year: 2000, ...extra });

function setup(lists, { tmdb } = {}) {
  const calls = [];
  const source = {
    name: 'Fake',
    recommend: async ({ imdb }) => {
      calls.push(imdb);
      if (lists[imdb] instanceof Error) throw lists[imdb];
      return lists[imdb] ?? [];
    },
  };
  const cinemeta = {
    title: async ({ imdb }) => names[imdb],
    find: async (type, query) => (type === 'movie' && query.toLowerCase() === 'inception' ? { type, imdb: INCEPTION } : undefined),
  };
  const recommender = createRecommender({ sources: [source], tmdb, cinemeta, log: () => {} });
  const handle = createAddon({ recommender, cinemeta });
  const get = async (path, origin) => {
    const res = await handle({ path, baseUrl: 'https://addon.test', origin });
    return { ...res, body: JSON.parse(res.body) };
  };
  return { get, handle, calls };
}

const withConfig = (config, rest) => `/${encodeConfig({ movie: [], series: [], detail: 'both', ...config })}/${rest}`;

test('manifest only has "For you" rows for types with liked titles', async () => {
  const { get } = setup({});
  const rows = async (path) => (await get(path)).body.catalogs.map((c) => `${c.type}/${c.id}`);
  assert.deepEqual(await rows('/manifest.json'), ['movie/Similar', 'series/Similar']);
  assert.deepEqual(await rows(withConfig({ series: ['tt1'] }, 'manifest.json')),
    ['series/for-you', 'movie/Similar', 'series/Similar']);
});

test('the detail page lists similar titles and links to the full grid', async () => {
  const { get } = setup({ [INCEPTION]: [item(10, { rating: 8.44 }), item(11)] });
  const path = withConfig({}, `stream/movie/${INCEPTION}.json`);
  const { body, headers } = await get(path);
  assert.deepEqual(body.streams.map((s) => [s.name, s.description]),
    [['Show similar movies', 'Opens the full list'], ['Movie 10 (2000)', 'Similar · ★ 8.4'], ['Movie 11 (2000)', 'Similar']]);
  assert.equal(body.streams[1].externalUrl, 'stremio:///detail/movie/tt10');
  const manifest = encodeURIComponent(`https://addon.test${path.split('/stream')[0]}/manifest.json`);
  assert.equal(body.streams[0].externalUrl, `stremio:///discover/${manifest}/movie/Similar?search=${INCEPTION}`);
  assert.equal(headers.vary, 'Origin');
});

test('Stremio Web gets web links', async () => {
  const { get } = setup({ [INCEPTION]: [item(10)] });
  const { body } = await get(`/stream/movie/${INCEPTION}.json`, 'https://web.stremio.com');
  assert.equal(body.streams[1].externalUrl, 'https://web.stremio.com/#/detail/movie/tt10');
});

test('an episode shows titles similar to its series', async () => {
  const { get } = setup({ tt1: [item(20, { type: 'series' }), item(21)] });
  const { body } = await get('/stream/series/tt1%3A2%3A3.json');
  assert.deepEqual(body.streams.map((s) => s.name), ['Show similar series', 'Movie 20 (2000)']);
});

test('the detail setting is respected', async () => {
  const { get } = setup({ [INCEPTION]: [item(10)] });
  const count = async (detail) => (await get(withConfig({ detail }, `stream/movie/${INCEPTION}.json`))).body.streams.length;
  assert.deepEqual([await count('both'), await count('list'), await count('link'), await count('off')], [2, 1, 1, 0]);
});

test('search understands "like <title>" and ids, and stays quiet otherwise', async () => {
  const { get } = setup({ [INCEPTION]: [item(10)] });
  const search = async (q) => (await get(`/catalog/movie/Similar/search=${encodeURIComponent(q)}.json`)).body.metas.map((m) => m.id);
  assert.deepEqual(await search('like Inception'), ['tt10']);
  assert.deepEqual(await search('movies similar to inception'), ['tt10']);
  assert.deepEqual(await search(INCEPTION), ['tt10']);
  assert.deepEqual(await search('inception'), []);
  assert.deepEqual(await search('like something unknown'), []);
});

test('"For you" prefers shared suggestions, hides liked titles and says why', async () => {
  const { get } = setup({ tt1: [item(2), item(10), item(12)], tt2: [item(1), item(11), item(12)] });
  const { body } = await get(withConfig({ movie: ['tt1', 'tt2'] }, 'catalog/movie/for-you.json'));
  assert.equal(body.metas[0].id, 'tt12');
  assert.equal(body.metas[0].description, 'Because you like Liked One, Liked Two.');
  assert.deepEqual(body.metas.map((m) => m.id).sort(), ['tt10', 'tt11', 'tt12']);
});

test('one failing title does not break the row, and failures are retried', async () => {
  const lists = { tt1: new Error('down'), tt2: [item(11)] };
  const { get, calls } = setup(lists);
  const path = withConfig({ movie: ['tt1', 'tt2'] }, 'catalog/movie/for-you.json');
  assert.deepEqual((await get(path)).body.metas.map((m) => m.id), ['tt11']);
  lists.tt1 = [item(10)];
  assert.deepEqual((await get(path)).body.metas.map((m) => m.id).sort(), ['tt10', 'tt11']);
  assert.deepEqual(calls, ['tt1', 'tt2', 'tt1']);
});

test('a total failure is an error, not an empty answer that clients would cache', async () => {
  const { handle } = setup({ tt1: new Error('down') });
  await assert.rejects(handle({ path: '/stream/movie/tt1.json', baseUrl: 'https://addon.test' }));
});

test('TMDB-only titles get their IMDb id, and liked ones are still recognised', async () => {
  const tmdb = { findId: async () => 501, imdbId: async ({ tmdb: id }) => (id === 502 ? 'tt502' : undefined) };
  const tmdbItem = (id) => ({ type: 'movie', tmdb: id, title: `T${id}` });
  const { get } = setup({ tt1: [tmdbItem(501), tmdbItem(502), tmdbItem(503)] }, { tmdb });
  const { body } = await get(withConfig({ movie: ['tt1'] }, 'catalog/movie/for-you.json'));
  assert.deepEqual(body.metas.map((m) => m.id), ['tt502']);
});

test('bad requests are rejected', async () => {
  const { get, handle } = setup({});
  assert.equal((await get('/not-json/manifest.json')).status, 400);
  assert.equal((await get('/stream/channel/tt1.json')).status, 404);
  assert.equal((await get('/stream/movie/%E0%A4%A.json')).status, 400);
  assert.equal((await get(withConfig({ movie: Array.from({ length: 51 }, (_, i) => `tt${i}`) }, 'manifest.json'))).status, 400);
  assert.deepEqual((await get('/stream/movie/kitsu%3A1.json')).body.streams, []);
  assert.equal(await handle({ path: '/other', baseUrl: '' }), null);
});

test('Cinemeta lookup needs a real title match', async () => {
  const metas = [
    { id: 'tt9', name: 'El Camino: A Breaking Bad Movie' },
    { id: 'tt8', name: 'Amélie: Behind the Scenes' },
    { id: 'tt7', name: 'Amélie' },
  ];
  const cinemeta = createCinemeta(async () => ({ metas }));
  assert.equal(await cinemeta.find('movie', 'breaking bad'), undefined);
  assert.equal((await cinemeta.find('movie', 'amélie')).imdb, 'tt7');
});
