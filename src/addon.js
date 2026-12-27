import { TYPES, decodeConfig } from './config.js';

const LIST_SIZE = 8;
const SIMILAR_SIZE = 40;
const FOR_YOU_SIZE = 60;
const HOUR = 3600;
const WEB_ORIGIN = 'https://web.stremio.com';
// Stremio shows this id as the heading of the "Show similar" page.
const SIMILAR = 'Similar';
const LIKE_QUERY = /^(?:(?:movies?|shows?|series)\s+)?(?:like|similar(?:\s+to)?)\s+(.+)$/i;

// Clients keep an answer for `maxAge`. A CDN in front may keep it for 6 hours, and after that still serve
// it while fetching a new one, so the home rows load fast even when the addon has not been used for days.
const CDN_CACHE = 's-maxage=21600, stale-while-revalidate=604800';

const json = (body, maxAge = 0, status = 200) => ({
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': maxAge ? `max-age=${maxAge}, ${CDN_CACHE}` : 'no-store',
  },
  body: JSON.stringify(body),
});

const toMeta = (item) => ({
  id: item.imdb,
  type: item.type,
  name: item.title,
  poster: item.poster ?? `https://images.metahub.space/poster/small/${item.imdb}/img`,
  releaseInfo: item.year ? String(item.year) : undefined,
  description: [
    item.because?.length && `Because you like ${item.because.join(', ')}.`,
    item.overview,
  ].filter(Boolean).join('\n\n') || undefined,
});

export function buildManifest(config) {
  return {
    id: 'io.f10i.recommendations',
    version: '0.1.0',
    name: 'Similar & For You',
    description:
      'Shows similar titles on every movie and series page, and recommends new ones from the titles you like. ' +
      'Search for "like Inception" to get similar titles on any device.',
    types: TYPES,
    resources: ['catalog', { name: 'stream', types: TYPES, idPrefixes: ['tt'] }],
    catalogs: [
      ...TYPES.filter((type) => config[type].length).map((type) => ({ type, id: 'for-you', name: 'For you' })),
      // `search` is required, so this one stays off the home screen.
      ...TYPES.map((type) => ({
        type, id: SIMILAR, name: SIMILAR, extra: [{ name: 'search', isRequired: true }],
      })),
    ],
    behaviorHints: { configurable: true },
  };
}

export function createAddon({ recommender, cinemeta }) {
  async function similarCatalog(type, search) {
    const text = search.trim();
    if (/^tt\d+$/.test(text)) return recommender.similar({ type, imdb: text }, SIMILAR_SIZE);
    const wanted = text.match(LIKE_QUERY)?.[1];
    const seed = wanted && (await cinemeta.find(type, wanted));
    return seed ? recommender.similar(seed, SIMILAR_SIZE) : [];
  }

  async function streams({ config, type, imdb, manifestUrl, origin }) {
    if (config.detail === 'off') return [];
    // A browser tab cannot follow stremio:// links; every other client can.
    const link = (path) => (origin === WEB_ORIGIN ? `${WEB_ORIGIN}/#${path}` : `stremio://${path}`);
    const items = await recommender.similar({ type, imdb }, LIST_SIZE);
    if (!items.length) return [];
    const result = [];
    if (config.detail !== 'list') {
      result.push({
        name: type === 'movie' ? 'Show similar movies' : 'Show similar series',
        description: 'Opens the full list',
        externalUrl: link(`/discover/${encodeURIComponent(manifestUrl)}/${type}/${SIMILAR}?search=${imdb}`),
      });
    }
    if (config.detail !== 'link') {
      result.push(...items.map((item) => ({
        name: item.year ? `${item.title} (${item.year})` : item.title,
        description: item.rating ? `Similar · ★ ${item.rating.toFixed(1)}` : 'Similar',
        externalUrl: link(`/detail/${type}/${item.imdb}`),
      })));
    }
    return result;
  }

  /** Answers one addon request, or returns null when the path is not an addon path. */
  return async function handle({ path, baseUrl, origin }) {
    const route = path.match(/^\/(?:([\w-]+)\/)?(manifest\.json|(?:catalog|stream)\/.+\.json)$/);
    if (!route) return null;
    const [, encoded, rest] = route;
    let config;
    let resource, type, id, extra;
    try {
      config = decodeConfig(encoded);
      if (rest === 'manifest.json') return json(buildManifest(config), HOUR);
      [resource, type, id, extra = ''] = rest.slice(0, -'.json'.length).split('/');
      id = decodeURIComponent(id ?? '');
    } catch (error) {
      return json({ error: error.message }, 0, 400);
    }
    if (!TYPES.includes(type)) return json({ error: 'Unknown type' }, 0, 404);

    if (resource === 'stream') {
      const [imdb] = id.split(':');
      if (!/^tt\d+$/.test(imdb)) return json({ streams: [] }, HOUR);
      const manifestUrl = `${baseUrl}/${encoded ? `${encoded}/` : ''}manifest.json`;
      const response = json({ streams: await streams({ config, type, imdb, manifestUrl, origin }) }, HOUR);
      response.headers.vary = 'Origin';
      return response;
    }
    if (id === 'for-you') {
      const likes = TYPES.flatMap((t) => config[t].map((imdb) => ({ type: t, imdb })));
      const items = likes.length ? await recommender.forLikes(likes, type, FOR_YOU_SIZE) : [];
      return json({ metas: items.map(toMeta) }, HOUR);
    }
    if (id === SIMILAR) {
      const search = new URLSearchParams(extra).get('search') ?? '';
      return json({ metas: (await similarCatalog(type, search)).map(toMeta) }, HOUR);
    }
    return json({ error: 'Unknown catalog' }, 0, 404);
  };
}
