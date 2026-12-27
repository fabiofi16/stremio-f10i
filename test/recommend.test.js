import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecommender, quality, rank } from '../src/recommend.js';
import { createTmdb } from '../src/sources/tmdb.js';
import { createTrakt } from '../src/sources/trakt.js';
import { createSimkl } from '../src/sources/simkl.js';

const candidate = (title, reasons, item = {}) => ({ item: { title, ...item }, reasons: new Map(Object.entries(reasons)) });

test('one liked title cannot take over the row', () => {
  const action = [1, 2, 3, 4, 5, 6].map((n) => candidate(`action${n}`, { a: 1 - n * 0.01 }));
  const picked = rank([...action, candidate('comedy1', { b: 0.6 })], 6).map((c) => c.item.title);
  assert.ok(picked.includes('comedy1'), picked.join());
});

test('ratings count for more when many people voted', () => {
  assert.ok(quality({ rating: 8.5, votes: 20000 }) > quality({ rating: 10, votes: 3 }));
  assert.ok(quality({}) > quality({ votes: 0 }), 'no data at all is not held against a title');
});

test('a much better rated title overtakes one just above it', async () => {
  const list = [{ type: 'movie', imdb: 'tt1', rating: 6.2, votes: 2215 }, { type: 'movie', imdb: 'tt2', rating: 8.3, votes: 29642 }];
  const recommender = createRecommender({ sources: [{ name: 'A', recommend: async () => list }], cinemeta: {} });
  const items = await recommender.similar({ type: 'movie', imdb: 'tt100' }, 10);
  assert.deepEqual(items.map((i) => i.imdb), ['tt2', 'tt1']);
});

test('titles named by several sources come first', async () => {
  const source = (name, items) => ({ name, recommend: async () => items });
  const recommender = createRecommender({
    sources: [
      source('A', [{ type: 'movie', tmdb: 1, title: 'Only A' }, { type: 'movie', tmdb: 2, title: 'Both', rating: 7, votes: 900 }]),
      source('B', [{ type: 'movie', tmdb: 3, imdb: 'tt3', title: 'Only B' }, { type: 'movie', tmdb: 2, imdb: 'tt2', title: 'Both' }]),
    ],
    cinemeta: {},
  });
  const items = await recommender.similar({ type: 'movie', imdb: 'tt100' }, 10);
  // "Only A" has no IMDb id and there is no TMDB source to look it up, so it cannot be shown.
  assert.deepEqual(items.map((i) => i.title), ['Both', 'Only B']);
  assert.equal(items[0].rating, 7);
});

test('TMDB accepts both kinds of key and falls back to "similar"', async () => {
  const requests = [];
  const getJson = async (url, headers) => {
    requests.push({ url: new URL(url), headers });
    if (url.includes('/find/')) return { tv_results: [{ id: 1396 }] };
    if (url.includes('/similar')) return { results: [{ id: 1, name: 'Again' }, { id: 2, name: 'New', first_air_date: '2015-01-01' }] };
    return { results: url.includes('page=1') ? [{ id: 1, name: 'First', vote_average: 8, vote_count: 5 }] : [] };
  };
  const seed = { type: 'series', imdb: 'tt0903747' };
  const items = await createTmdb('short', getJson).recommend(seed);
  assert.deepEqual(items.map((i) => [i.tmdb, i.title, i.year]), [[1, 'First', undefined], [2, 'New', 2015]]);
  assert.ok(requests.every((r) => r.url.searchParams.get('api_key') === 'short'));

  requests.length = 0;
  await createTmdb('long.jwt.token', getJson).recommend(seed);
  assert.ok(requests.every((r) => r.headers.authorization === 'Bearer long.jwt.token' && !r.url.searchParams.has('api_key')));
});

test('Trakt and Simkl answers are read correctly', async () => {
  const trakt = createTrakt('id', async () => [{ title: 'X', year: 2010, ids: { imdb: 'tt5', tmdb: 5 }, rating: 7.5, votes: 10 }]);
  assert.deepEqual(await trakt.recommend({ type: 'movie', imdb: 'tt1' }),
    [{ type: 'movie', imdb: 'tt5', tmdb: 5, title: 'X', year: 2010, overview: undefined, rating: 7.5, votes: 10 }]);

  const simkl = createSimkl('id', async () => ({
    users_recommendations: [
      { type: 'tv', title: 'S', year: 2015, ids: { imdb: 'tt6', tmdb: '6' } },
      { type: 'movie', title: 'M', year: 2019, ids: { imdb: 'tt7', tmdb: '7' } },
    ],
  }));
  assert.deepEqual((await simkl.recommend({ type: 'series', imdb: 'tt1' })).map((i) => [i.type, i.tmdb]), [['series', 6], ['movie', 7]]);
});

test('Simkl requests are spaced out to respect its rate limit', async () => {
  const starts = [];
  const simkl = createSimkl('id', async (url, headers) => {
    starts.push(performance.now());
    assert.equal(headers['simkl-api-key'], 'id');
    return null;
  });
  await Promise.all([1, 2, 3, 4].map((n) => simkl.recommend({ type: 'movie', imdb: `tt${n}` })));
  assert.ok(starts.at(-1) - starts[0] >= 3 * 125 - 15, `took ${starts.at(-1) - starts[0]} ms`);
});

test('a source with more weight wins a tie', async () => {
  const source = (name, imdb, weight) => ({ name, weight, recommend: async () => [{ type: 'movie', imdb, title: name }] });
  const recommender = createRecommender({ sources: [source('Normal', 'tt1'), source('Double', 'tt2', 2)], cinemeta: {} });
  const items = await recommender.similar({ type: 'movie', imdb: 'tt100' }, 10);
  assert.deepEqual(items.map((i) => i.title), ['Double', 'Normal']);
});
