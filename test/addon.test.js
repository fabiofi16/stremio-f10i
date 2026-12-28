import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAddon } from '../src/addon.js';
import { createCinemeta, yearsOf } from '../src/cinemeta.js';
import { decodeConfig, encodeConfig } from '../src/config.js';
import { createRecommender } from '../src/recommend.js';

const INCEPTION = 'tt1375666';
const names = { tt1: 'Liked One', tt2: 'Liked Two', [INCEPTION]: 'Inception' };

const item = (n, extra = {}) => ({ type: 'movie', imdb: `tt${n}`, title: `Movie ${n}`, year: 2000, ...extra });

function setup(lists, { tmdb, saved, details = {} } = {}) {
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
    details: async ({ imdb }) => ({ name: names[imdb], ...details[imdb] }),
    find: async (type, query) => (type === 'movie' && query.toLowerCase() === 'inception' ? { type, imdb: INCEPTION } : undefined),
  };
  const recommender = createRecommender({ sources: [source], tmdb, cinemeta, log: () => {} });
  const handle = createAddon({ recommender, cinemeta, lists: saved });
  const get = async (path, origin, userAgent) => {
    const res = await handle({ path, baseUrl: 'https://addon.test', origin, userAgent });
    return { ...res, body: JSON.parse(res.body) };
  };
  return { get, handle, calls };
}

const withConfig = (config, rest) => `/${encodeConfig({ movie: [], series: [], detail: 'both', add: false, ...config })}/${rest}`;

test('manifest only has "For you" rows for types with liked titles', async () => {
  const { get } = setup({});
  const rows = async (path) => (await get(path)).body.catalogs.map((c) => `${c.type}/${c.id}`);
  assert.deepEqual(await rows('/manifest.json'), ['movie/Similar', 'series/Similar']);
  assert.deepEqual(await rows(withConfig({ series: ['tt1'] }, 'manifest.json')),
    ['series/for-you', 'movie/Similar', 'series/Similar']);
});

test('the detail page lists similar titles and links to the full grid', async () => {
  const details = { tt10: { imdbRating: '8.4', years: '2001' } };
  const { get } = setup({ [INCEPTION]: [item(10, { rating: 7 }), item(11)] }, { details });
  const path = withConfig({}, `stream/movie/${INCEPTION}.json`);
  const { body, headers } = await get(path);
  assert.deepEqual(body.streams.map((s) => [s.name, s.description]),
    [['Show similar movies', 'Opens the full list'], ['Movie 10 (2001)', 'Similar · IMDb 8.4'], ['Movie 11 (2000)', 'Similar']]);
  assert.equal(body.streams[1].externalUrl, 'stremio:///detail/movie/tt10');
  const manifest = encodeURIComponent(`https://addon.test${path.split('/stream')[0]}/manifest.json`);
  assert.equal(body.streams[0].externalUrl, `stremio:///discover/${manifest}/movie/Similar?search=${INCEPTION}`);
  assert.equal(headers.vary, 'Origin');
});

test('Stremio Web gets web links', async () => {
  const { get } = setup({ [INCEPTION]: [item(10)] });
  const { body } = await get(withConfig({}, `stream/movie/${INCEPTION}.json`), 'https://web.stremio.com');
  assert.equal(body.streams[1].externalUrl, 'https://web.stremio.com/#/detail/movie/tt10');
});

test('an episode shows titles similar to its series', async () => {
  const { get } = setup({ tt1: [item(20, { type: 'series' }), item(21)] });
  const { body } = await get(withConfig({}, 'stream/series/tt1%3A2%3A3.json'));
  assert.deepEqual(body.streams.map((s) => s.name), ['Show similar series', 'Movie 20 (2000)']);
});

test('the detail setting is respected', async () => {
  const { get } = setup({ [INCEPTION]: [item(10)] });
  const count = async (detail) => (await get(withConfig({ detail }, `stream/movie/${INCEPTION}.json`))).body.streams.length;
  assert.deepEqual([await count('both'), await count('list'), await count('link'), await count('off')], [2, 1, 1, 0]);
});

test('a list can be named, and "off" keeps it out of search', async () => {
  const { get } = setup({});
  const { body } = await get(withConfig({ name: '  Sci-Fi \n& Más 🚀 ', movie: ['tt1'], detail: 'off' }, 'manifest.json'));
  assert.equal(body.name, 'Sci-Fi & Más 🚀');
  assert.deepEqual(body.catalogs, [{ type: 'movie', id: 'for-you', name: 'Sci-Fi & Más 🚀' }]);
});

test('hidden titles stay out of rows, similar titles and search', async () => {
  const { get } = setup({ tt1: [item(10), item(11)], [INCEPTION]: [item(10), item(11), item(12)] });
  const ids = async (config, path) => (await get(withConfig(config, path))).body.metas.map((m) => m.id);
  const hide = { movie: ['tt10'] };
  assert.deepEqual(await ids({ movie: ['tt1'], hide }, 'catalog/movie/for-you.json'), ['tt11']);
  assert.deepEqual(await ids({ hide }, 'catalog/movie/Similar/search=like%20inception.json'), ['tt11', 'tt12']);
  const { body } = await get(withConfig({ hide, detail: 'list' }, `stream/movie/${INCEPTION}.json`));
  assert.deepEqual(body.streams.map((s) => s.name), ['Movie 11 (2000)', 'Movie 12 (2000)']);
});

test('hiding titles does not shorten the list, also when their ids come from TMDB', async () => {
  const tmdb = { findId: async () => undefined, imdbId: async ({ tmdb: id }) => `tt${id}` };
  const many = Array.from({ length: 60 }, (_, i) => ({ type: 'movie', tmdb: 100 + i, title: `T${i}` }));
  const { get } = setup({ [INCEPTION]: many }, { tmdb });
  const hide = { movie: many.slice(0, 20).map((m) => `tt${m.tmdb}`) };
  const { body } = await get(withConfig({ hide, detail: 'list' }, `stream/movie/${INCEPTION}.json`));
  assert.deepEqual(body.streams.map((s) => s.name), many.slice(20, 28).map((m) => m.title));
});

test('every page can offer to add its title to the list', async () => {
  const { get, calls } = setup({});
  const config = { name: 'Sci-Fi', movie: ['tt1'], hide: { movie: ['tt2'] }, detail: 'off', add: true };
  const streams = async (id) => (await get(withConfig(config, `stream/${id}.json`))).body.streams;
  const url = `https://addon.test${withConfig(config, 'configure')}`;
  assert.deepEqual((await streams('series/tt5%3A1%3A2')).map((s) => [s.name, s.externalUrl]),
    [['Add to Sci-Fi', `${url}?add=series:tt5`], ['Hide from Sci-Fi', `${url}?hide=series:tt5`]]);
  assert.deepEqual((await streams('movie/tt1')).map((s) => s.name), ['✓ In Sci-Fi']);
  assert.deepEqual((await streams('movie/tt2')).map((s) => s.name), ['✕ Hidden from Sci-Fi']);
  assert.deepEqual(calls, []);
});

test('on a TV, a saved list gets entries that play instead of links', async () => {
  const id = `list-${'a'.repeat(22)}`;
  const config = decodeConfig(encodeConfig({ name: 'Sci-Fi', movie: ['tt1'], hide: { movie: ['tt2'] }, detail: 'off' }));
  const { get } = setup({}, { saved: { get: async () => config } });
  const SAMSUNG = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';
  const LG = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.36';
  const PHONE = 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
  const streams = async (path, userAgent) => (await get(path, undefined, userAgent)).body.streams.map((s) => [s.name, s.url]);
  const url = `https://addon.test/${id}/tv`;
  for (const tv of [SAMSUNG, LG]) {
    assert.deepEqual(await streams(`/${id}/stream/series/tt5%3A1%3A2.json`, tv),
      [['Add to Sci-Fi', `${url}/add/series/tt5.mp4`], ['Hide from Sci-Fi', `${url}/hide/series/tt5.mp4`]]);
    assert.deepEqual(await streams(`/${id}/stream/movie/tt1.json`, tv), [['✓ In Sci-Fi', `${url}/clear/movie/tt1.mp4`]]);
    assert.deepEqual(await streams(`/${id}/stream/movie/tt2.json`, tv), [['✕ Hidden from Sci-Fi', `${url}/clear/movie/tt2.mp4`]]);
  }
  assert.deepEqual(await streams(`/${id}/stream/movie/tt5.json`, PHONE), [['Add to Sci-Fi', undefined], ['Hide from Sci-Fi', undefined]]);
  // Settings inside the link cannot be changed from a TV.
  assert.deepEqual(await streams(withConfig({ add: true, detail: 'off' }, 'stream/movie/tt5.json'), SAMSUNG),
    [['Add to For you', undefined], ['Hide from For you', undefined]]);
});

test('a saved list can change behind the same link', async () => {
  const id = `list-${'a'.repeat(22)}`;
  const store = new Map([[id, decodeConfig(encodeConfig({ name: 'Sci-Fi' }))]]);
  const watched = [];
  const saved = { get: async (key) => store.get(key) ?? null, getWatched: async () => watched };
  const { get } = setup({ tt1: [item(10, { tmdb: 5 }), item(11, { tmdb: 6 })] }, { saved });
  const { body, headers } = await get(`/${id}/manifest.json`);
  assert.deepEqual(body.catalogs.slice(0, 2).map((c) => `${c.type}/${c.name}`), ['movie/Sci-Fi', 'series/Sci-Fi']);
  assert.equal(headers['cache-control'], 'no-store');
  const row = async () => (await get(`/${id}/catalog/movie/for-you.json`)).body.metas.map((m) => m.id);
  assert.deepEqual(await row(), []);
  store.get(id).movie.push('tt1');
  assert.deepEqual(await row(), ['tt10', 'tt11']);
  watched.push('m5', 's6');
  assert.deepEqual(await row(), ['tt11'], 'watched titles stay out, and series 6 is not movie 6');
  assert.equal((await get(`/list-${'b'.repeat(22)}/manifest.json`)).status, 404);
  // A page must show "In Sci-Fi" right after adding, so only the slower rows may be cached, and only by a CDN.
  assert.equal((await get(`/${id}/stream/movie/tt1.json`)).headers['cache-control'], 'no-store');
  assert.match((await get(`/${id}/catalog/movie/for-you.json`)).headers['cache-control'], /^max-age=0/);
});

test('a database that is down is an error, not "bad request"', async () => {
  const { handle } = setup({}, { saved: { get: async () => { throw new TypeError('fetch failed'); } } });
  await assert.rejects(handle({ path: `/list-${'a'.repeat(22)}/manifest.json`, baseUrl: '' }), /fetch failed/);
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
  assert.equal(body.metas[0].description, '2000\n\nBecause you like Liked One, Liked Two.');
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
  assert.equal((await get(withConfig({ hide: { movie: Array.from({ length: 101 }, (_, i) => `tt${i}`) } }, 'manifest.json'))).status, 400);
  assert.deepEqual((await get('/stream/movie/kitsu%3A1.json')).body.streams, []);
  assert.equal(await handle({ path: '/other', baseUrl: '' }), null);
});

test('rows show the IMDb rating and the years, and do without when Cinemeta fails', async () => {
  const lists = { tt1: [item(10, { rating: 5, overview: 'A story.' }), item(11, { year: undefined })] };
  const details = { tt10: { imdbRating: '8.8', years: '2008–2013' } };
  const row = async (options) => (await setup(lists, options).get(withConfig({ movie: ['tt1'] }, 'catalog/movie/for-you.json'))).body.metas;
  const [first, second] = await row({ details });
  assert.deepEqual([first.imdbRating, first.releaseInfo], ['8.8', '2008–2013']);
  assert.equal(first.description, 'IMDb 8.8 · 2008–2013\n\nBecause you like Liked One.\n\nA story.');
  assert.equal(second.description, 'Because you like Liked One.');

  const recommender = createRecommender({
    sources: [{ name: 'Fake', recommend: async () => lists.tt1 }],
    cinemeta: { details: async () => { throw new Error('down'); } },
  });
  assert.deepEqual((await recommender.similar({ type: 'movie', imdb: 'tt1' }, 5)).map((i) => [i.years, i.imdbRating]),
    [['2000', undefined], [undefined, undefined]]);
});

test('a series shows the years of its first and last episode', () => {
  const now = Date.UTC(2026, 5, 1);
  const videos = (...dates) => dates.map((released) => ({ season: 1, released }));
  assert.equal(yearsOf({ releaseInfo: '2010' }, now), '2010');
  assert.equal(yearsOf({ releaseInfo: '2008–2013' }, now), '2008–2013');
  assert.equal(yearsOf({ releaseInfo: '1989–', videos: videos('1989-12-17', '2025-03-01', '2027-01-01') }, now), '1989–2025', 'not out yet');
  assert.equal(yearsOf({ releaseInfo: '2026-', videos: videos('2026-01-05') }, now), '2026');
  assert.equal(yearsOf({ releaseInfo: '2020–', videos: [...videos('2021-01-01'), { season: 0, released: '2024-01-01' }] }, now), '2020–2021', 'no specials');
  assert.equal(yearsOf({ releaseInfo: '2020–' }, now), '2020');
  assert.equal(yearsOf({}, now), undefined);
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
