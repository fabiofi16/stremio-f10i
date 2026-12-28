import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, learn, parseCsv, profilesOf, readExport } from '../public/netflix.js';
import { bestMatch, createMatcher } from '../src/match.js';
import { createTmdb } from '../src/sources/tmdb.js';

const history = (...titles) => readExport(`Title,Date\n${titles.map((t) => `"${t.replaceAll('"', '""')}","1/2/26"`).join('\n')}\n`);
const summary = (files, profile) => collect(files, profile).entries.map((e) => [e.type, e.title, e.episodes]);

test('CSV files are read with quotes, commas, line breaks and odd endings', () => {
  assert.deepEqual(parseCsv('\uFEFFTitle,Date\r\n"A, ""B""\nC",1\r\n\r\nD,'), [['Title', 'Date'], ['A, "B"\nC', '1'], ['D', '']]);
  assert.deepEqual(parseCsv('"a"b,c\n"open,d\ne,f'), [['"a"b', 'c'], ['"open', 'd'], ['e', 'f']], 'broken quotes lose no rows');
});

test('episodes count for their series, in several languages', () => {
  const files = [history(
    'Dark: Staffel 1: Geheimnisse', 'Dark: Staffel 1: Lügen', 'Haus des Geldes: Teil 2: Folge 1', 'The Queen\'s Gambit: Limited Series: Openings',
    'Dark : Saison 2 : Un titre: en deux', 'La Reina: 2. sezon: X', 'Mindhunter: Season 1: Episode 1',
  )];
  assert.deepEqual(summary(files), [
    ['series', 'Dark', 3], ['series', 'Haus des Geldes', 1], ['series', 'The Queen\'s Gambit', 1], ['series', 'La Reina', 1], ['series', 'Mindhunter', 1],
  ]);
  assert.equal(collect(files).language, 'de');
});

test('movies with colons stay movies, and series with named seasons are still recognised', () => {
  const files = [history(
    'Avengers: Endgame', 'Avengers: Infinity War', 'Mission: Impossible - Fallout', 'Kill Bill: Vol. 1', 'Black Mirror: Bandersnatch',
    'Stranger Things: Stranger Things 2: Chapter One: MADMAX', 'Stranger Things: Season 1: Chapter One', 'Monster: The Jeffrey Dahmer Story: Episode 1',
    'Monster: The Jeffrey Dahmer Story: Episode 2', 'Glass Onion: A Knives Out Mystery', 'Inception', 'Inception',
  )];
  assert.deepEqual(summary(files), [
    ['movie', 'Avengers: Endgame', 1], ['movie', 'Avengers: Infinity War', 1], ['movie', 'Mission: Impossible - Fallout', 1],
    ['movie', 'Kill Bill: Vol. 1', 1], ['movie', 'Black Mirror: Bandersnatch', 1], ['series', 'Stranger Things', 2], ['series', 'Monster', 2],
    ['movie', 'Glass Onion: A Knives Out Mystery', 1], ['movie', 'Inception', 1],
  ]);
});

const ACTIVITY = `Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country
Ann,2026-01-02 20:00:00,00:50:00,,Dark: Season 1: Secrets,,TV,00:50:00,00:50:00,CH
Ann,2026-01-03 20:00:00,02:10:00,,Inception,,TV,02:10:00,02:10:00,CH
Ann,2026-01-04 20:00:00,00:12:00,,Stopped Early,,TV,00:12:00,00:12:00,CH
Ann,2026-01-04 21:00:00,00:00:30,,Dark: Season 1: Wrong click,,TV,00:00:30,00:00:30,CH
Ann,2026-01-05 20:00:00,00:09:00,,Dark_Trailer,TRAILER,TV,00:09:00,00:09:00,CH
Bob,2026-01-05 20:00:00,01:30:00,,Bob's Movie,,TV,01:30:00,01:30:00,CH
`;
const RATINGS = `Profile Name,Title Name,Rating Type,Star Value,Thumbs Value,Device Model,Event Utc Ts,Region View Date
Ann,Dark,thumb,,1,,2024-01-01 00:00:00,2024-01-01
Ann,Dark,thumb,,3,,2026-01-01 00:00:00,2026-01-01
Ann,Bad One,thumb,,1,,2026-01-01 00:00:00,2026-01-01
Ann,Old Favourite,star,5,0,,2016-01-01 00:00:00,2016-01-01
Ann,Undone,thumb,,0,,2026-01-01 00:00:00,2026-01-01
Bob,Inception,thumb,,1,,2026-01-01 00:00:00,2026-01-01
`;

test('the full copy of the data is read per profile, without trailers and titles that were hardly watched', () => {
  const files = [readExport(ACTIVITY), readExport(RATINGS)];
  assert.deepEqual(files.map((f) => f.kind), ['history', 'ratings']);
  assert.deepEqual(profilesOf(files), ['Ann', 'Bob']);
  const { entries } = collect(files, 'Ann');
  assert.deepEqual(entries.map((e) => [e.type, e.title, e.episodes, e.rating]), [
    ['movie', 'Inception', 1, undefined], ['series', 'Dark', 1, 2],
    [undefined, 'Bad One', 0, -1], [undefined, 'Undone', 0, 0], [undefined, 'Old Favourite', 0, 1],
  ]);
  assert.equal(readExport('name,email,phone\na,b,c'), null);
  assert.equal(readExport(''), null);
  assert.equal(readExport('import csv,random\nrandom.seed(4)\nprint(1, 2)'), null, 'two columns are not enough');
  assert.equal(readExport('Titel,Datum\nDark,25.12.2025').rows.length, 1);
});

test('likes come first, and watching fills up what is missing', () => {
  const found = (n, entry, type = 'movie') => [{ episodes: 1, order: n, ...entry }, { type, tmdb: n, title: `T${n}` }];
  const movies = Array.from({ length: 20 }, (_, i) => found(i + 1, {}));
  const taste = learn([
    ...movies, found(30, { rating: 1 }), found(31, { rating: 2 }), found(32, { rating: -1 }),
    found(1, { episodes: 2 }, 'series'), found(2, { episodes: 9, order: 50 }, 'series'), found(3, { episodes: 5 }, 'series'),
    [{ episodes: 1, order: 0 }, null], found(3, { episodes: 5 }, 'series'),
  ]);
  const ids = (list) => list.map((t) => t.id);
  assert.deepEqual(ids(taste.likes), ['m31', 'm30', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 's3', 's2'], 'two parts of series 3 count together');
  assert.deepEqual(ids(taste.hide), ['m32']);
  assert.equal(taste.ids.length, 26);

  const fans = learn(Array.from({ length: 20 }, (_, i) => found(i + 1, { rating: 1 })));
  assert.equal(fans.likes.length, 15);
});

test('a name finds the right title', () => {
  const result = (title, votes, extra) => ({ type: 'series', tmdb: votes, title, original: title, votes, ...extra });
  const name = (results, title) => bestMatch(results, title)?.title;
  assert.equal(name([result('Dark Shadows', 101), result('Dark', 8116), result('Dark', 3)], 'Dark'), 'Dark');
  assert.equal(bestMatch([result('Dark', 3), result('Dark', 8116)], 'Dark').votes, 8116);
  assert.equal(name([result('Money Heist', 9000, { original: 'La casa de papel' })], 'La Casa de Papel'), 'Money Heist');
  assert.equal(name([result('The Office', 5867)], 'The Office (U.S.)'), 'The Office');
  assert.equal(name([result('Money Heist', 9000)], 'Haus des Geldes'), 'Money Heist', 'a translation TMDB knows');
  assert.equal(name([result('Something Else', 9000)], 'Obscure'), undefined);
  assert.equal(name([result('Something Else', 12)], 'An Obscure Title'), undefined);
  assert.equal(name([], 'Anything'), undefined);
});

test('an unknown movie name can still be an episode of a series', async () => {
  const tmdb = createTmdb('short', async (url) => {
    const { pathname, searchParams } = new URL(url);
    const query = searchParams.get('query');
    if (pathname.endsWith('/search/multi')) {
      return { results: [{ media_type: 'person', id: 1, name: query }, { media_type: 'tv', id: 2, name: query, first_air_date: '2017-12-01', vote_count: 5 }] };
    }
    if (pathname.endsWith('/search/tv') && query === 'Our Planet') return { results: [{ id: 3, name: 'Our Planet', vote_count: 9 }] };
    return { results: [] };
  });
  assert.deepEqual(await createMatcher(tmdb).match([
    { title: 'Dark' }, { type: 'movie', title: 'Our Planet: One Planet', show: 'Our Planet' }, { type: 'movie', title: 'Nothing' },
  ]), [{ type: 'series', tmdb: 2, title: 'Dark', year: 2017 }, { type: 'series', tmdb: 3, title: 'Our Planet', year: undefined }, null]);
});
