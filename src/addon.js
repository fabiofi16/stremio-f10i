import { TYPES, decodeConfig, placeOf } from './config.js';
import { isListId } from './lists.js';

const LIST_SIZE = 8;
const SIMILAR_SIZE = 40;
const FOR_YOU_SIZE = 60;
const WEB_ORIGIN = 'https://web.stremio.com';
// Stremio shows this id as the heading of the "Show similar" page.
const SIMILAR = 'Similar';
// Samsung's TV app has "Tizen" in its user agent, and the other TV brands have "SmartTV".
const TV = /Tizen|smart-?tv/i;
const LIKE_QUERY = /^(?:(?:movies?|shows?|series)\s+)?(?:like|similar(?:\s+to)?)\s+(.+)$/i;

const NO_CACHE = { 'cache-control': 'no-store' };
// Clients keep an answer for an hour. A CDN in front may keep it for 6 hours, and after that serves it once
// more while fetching a new one, so home rows load fast even when nobody used the addon for days.
const CACHE = { 'cache-control': 'max-age=3600, s-maxage=21600, stale-while-revalidate=604800' };
// The rows of a saved list, which can change at any time. Clients ask every time, and only the CDN may serve
// the previous row once. A change shows up the second time the home screen is opened.
const CACHE_SAVED_ROW = {
  'cache-control': 'max-age=0, must-revalidate',
  'cdn-cache-control': 'max-age=1, stale-while-revalidate=604800',
};

const json = (body, cache = NO_CACHE, status = 200) => ({
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...cache },
  body: JSON.stringify(body),
});

const toMeta = (item) => ({
  id: item.imdb,
  type: item.type,
  name: item.title,
  poster: item.poster ?? `https://images.metahub.space/poster/small/${item.imdb}/img`,
  releaseInfo: item.years,
  imdbRating: item.imdbRating,
  description: [
    [item.imdbRating && `IMDb ${item.imdbRating}`, item.years].filter(Boolean).join(' · '),
    item.because?.length && `Because you like ${item.because.join(', ')}.`,
    item.overview,
  ].filter(Boolean).join('\n\n') || undefined,
});

/** `saved` lists can change after installing, but Stremio keeps the manifest it installed. */
export function buildManifest(config, saved = false) {
  // Stremio hides rows that are empty, so a saved list can offer both rows from the start.
  const rows = TYPES.filter((type) => saved || config[type].length);
  return {
    id: 'io.f10i.recommendations',
    version: '0.4.0',
    name: config.name || 'Similar & For You',
    description:
      'Shows similar titles on every movie and series page, and recommends new ones from the titles you like. ' +
      'Search for "like Inception" to get similar titles on any device.',
    types: TYPES,
    resources: ['catalog', { name: 'stream', types: TYPES, idPrefixes: ['tt'] }],
    catalogs: [
      ...rows.map((type) => ({ type, id: 'for-you', name: config.name || 'For you' })),
      // `search` is required, so this one stays off the home screen. Someone with several lists turns it
      // off for all but one of them, or every search result would show up once per list.
      ...(config.detail === 'off' ? [] : TYPES).map((type) => ({
        type, id: SIMILAR, name: SIMILAR, extra: [{ name: 'search', isRequired: true }],
      })),
    ],
    behaviorHints: { configurable: true },
  };
}

export function createAddon({ recommender, cinemeta, lists }) {
  async function similarCatalog(type, search, hidden) {
    const text = search.trim();
    if (/^tt\d+$/.test(text)) return recommender.similar({ type, imdb: text }, SIMILAR_SIZE, hidden);
    const wanted = text.match(LIKE_QUERY)?.[1];
    const seed = wanted && (await cinemeta.find(type, wanted));
    return seed ? recommender.similar(seed, SIMILAR_SIZE, hidden) : [];
  }

  /**
   * Entries that add this title to the list or hide it there. They open the settings page, except on TVs: those
   * cannot open links, so there an entry is a video that makes the change when it starts (see tvChange in app.js).
   */
  function editEntries({ config, type, imdb, addonUrl, onTv }) {
    const name = config.name || 'For you';
    const place = placeOf(config, type, imdb);
    if (onTv) {
      const entry = (to, title, description) =>
        ({ name: title, description, url: `${addonUrl}/tv/${to}/${type}/${imdb}.mp4` });
      if (place === 'add') return [entry('clear', `✓ In ${name}`, 'Select to remove it')];
      if (place === 'hide') return [entry('clear', `✕ Hidden from ${name}`, 'Select to stop hiding it')];
      return [
        entry('add', `Add to ${name}`, 'Shows “Saved” when it is done'),
        entry('hide', `Hide from ${name}`, 'Shows “Saved” when it is done'),
      ];
    }
    const link = (action, title, description = 'Opens in your browser') =>
      ({ name: title, description, externalUrl: `${addonUrl}/configure?${action}=${type}:${imdb}` });
    if (place === 'add') return [link('add', `✓ In ${name}`, 'Opens your list, to remove it')];
    if (place === 'hide') return [link('hide', `✕ Hidden from ${name}`, 'Opens your list, to undo it')];
    return [link('add', `Add to ${name}`), link('hide', `Hide from ${name}`)];
  }

  async function streams({ config, type, imdb, addonUrl, origin, onTv }) {
    const edit = config.add ? editEntries({ config, type, imdb, addonUrl, onTv }) : [];
    if (config.detail === 'off') return edit;
    // A browser tab cannot follow stremio:// links; every other client can.
    const link = (path) => (origin === WEB_ORIGIN ? `${WEB_ORIGIN}/#${path}` : `stremio://${path}`);
    const items = await recommender.similar({ type, imdb }, LIST_SIZE, config.hide[type]);
    if (!items.length) return edit;
    const result = [];
    if (config.detail !== 'list') {
      result.push({
        name: type === 'movie' ? 'Show similar movies' : 'Show similar series',
        description: 'Opens the full list',
        externalUrl: link(`/discover/${encodeURIComponent(`${addonUrl}/manifest.json`)}/${type}/${SIMILAR}?search=${imdb}`),
      });
    }
    result.push(...edit);
    if (config.detail !== 'link') {
      result.push(...items.map((item) => ({
        name: item.years ? `${item.title} (${item.years})` : item.title,
        description: item.imdbRating ? `Similar · IMDb ${item.imdbRating}` : 'Similar',
        externalUrl: link(`/detail/${type}/${item.imdb}`),
      })));
    }
    return result;
  }

  /** Answers one addon request, or returns null when the path is not an addon path. */
  return async function handle({ path, baseUrl, origin, userAgent }) {
    const route = path.match(/^\/(?:([\w-]+)\/)?(manifest\.json|(?:catalog|stream)\/.+\.json)$/);
    if (!route) return null;
    const [, key, rest] = route;
    const saved = isListId(key);
    const cache = saved ? NO_CACHE : CACHE;
    let config;
    let resource, type, id, extra;
    try {
      [resource, type, id, extra = ''] = rest.slice(0, -'.json'.length).split('/');
      id = decodeURIComponent(id ?? '');
      if (!saved) config = decodeConfig(key);
    } catch (error) {
      return json({ error: error.message }, NO_CACHE, 400);
    }
    if (saved) config = await lists?.get(key);
    if (!config) return json({ error: 'This list does not exist' }, NO_CACHE, 404);
    if (rest === 'manifest.json') return json(buildManifest(config, saved), cache);
    if (!TYPES.includes(type)) return json({ error: 'Unknown type' }, NO_CACHE, 404);

    if (resource === 'stream') {
      const [imdb] = id.split(':');
      if (!/^tt\d+$/.test(imdb)) return json({ streams: [] }, CACHE);
      const addonUrl = key ? `${baseUrl}/${key}` : baseUrl;
      // Only a saved list can change on the server. Its answers are not cached, so they may differ per device.
      const onTv = saved && TV.test(userAgent);
      const response = json({ streams: await streams({ config, type, imdb, addonUrl, origin, onTv }) }, cache);
      response.headers.vary = 'Origin';
      return response;
    }
    if (id === 'for-you') {
      const likes = TYPES.flatMap((t) => config[t].map((imdb) => ({ type: t, imdb })));
      const watched = saved && likes.length ? await lists.getWatched(key) : [];
      const items = likes.length ? await recommender.forLikes(likes, type, FOR_YOU_SIZE, config.hide[type], watched) : [];
      return json({ metas: items.map(toMeta) }, saved ? CACHE_SAVED_ROW : CACHE);
    }
    if (id === SIMILAR) {
      const search = new URLSearchParams(extra).get('search') ?? '';
      return json({ metas: (await similarCatalog(type, search, config.hide[type])).map(toMeta) }, cache);
    }
    return json({ error: 'Unknown catalog' }, NO_CACHE, 404);
  };
}
