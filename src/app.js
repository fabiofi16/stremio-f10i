import { readFile } from 'node:fs/promises';
import { getJson } from './http.js';
import { createAddon } from './addon.js';
import { createCinemeta } from './cinemeta.js';
import { TYPES, decodeConfig, moveTitle, placeOf } from './config.js';
import { createLists, isListId } from './lists.js';
import { createMatcher } from './match.js';
import { createRecommender } from './recommend.js';
import { createTmdb } from './sources/tmdb.js';
import { createTrakt } from './sources/trakt.js';
import { createSimkl } from './sources/simkl.js';

const MAX_BODY = 200_000;
const MAX_LOOKUPS = 40; // titles in one request of the Netflix import
const MAX_WATCHED = 10_000;

/** The addon's public address, or undefined to use whatever address a request came in on. */
export function publicUrlOf(env) {
  if (env.PUBLIC_URL) return new URL(env.PUBLIC_URL).href.replace(/\/+$/, '');
  // Vercel also gives every deployment its own address, which needs a login that Stremio does not have.
  if (env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return undefined;
}

const jsonAnswer = (status, body) => ({
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

/** Something is wrong with the request itself, and not with this server or a service behind it. */
class BadRequest extends Error {}

/** Reads a JSON request. */
async function readJson(req) {
  // Vercel may have read the request already. It then offers the parsed body here.
  let { body } = req;
  if (body === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new BadRequest('The request is too long');
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  if (typeof body !== 'string' && !Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString());
  } catch {
    throw new BadRequest('The request is not JSON');
  }
}

/** Answers with a video, or the part of it that the player asks for. */
function videoAnswer(video, range) {
  const headers = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range ?? '') ?? [];
  if (!from) return { status: 200, headers: { ...headers, 'content-length': video.length }, body: video };
  const start = Number(from);
  const end = Math.min(to ? Number(to) : Infinity, video.length - 1);
  if (start > end) return { status: 416, headers: { ...headers, 'content-range': `bytes */${video.length}` }, body: '' };
  return {
    status: 206,
    headers: { ...headers, 'content-range': `bytes ${start}-${end}/${video.length}`, 'content-length': end - start + 1 },
    body: video.subarray(start, end + 1),
  };
}

/** Builds the (req, res) handler for the whole site. Throws when no recommendation source is set up. */
export async function createApp(env) {
  const { TMDB_API_KEY, TRAKT_CLIENT_ID, SIMKL_CLIENT_ID } = env;
  const tmdb = TMDB_API_KEY && createTmdb(TMDB_API_KEY.trim(), getJson);
  const sources = [
    tmdb,
    TRAKT_CLIENT_ID && createTrakt(TRAKT_CLIENT_ID.trim(), getJson),
    SIMKL_CLIENT_ID && createSimkl(SIMKL_CLIENT_ID.trim(), getJson),
  ].filter(Boolean);
  if (!sources.length) throw new Error('No recommendation source is set up. Set at least TMDB_API_KEY.');

  const publicUrl = publicUrlOf(env);
  const cinemeta = createCinemeta(getJson);
  const lists = createLists(env);
  const matcher = tmdb && createMatcher(tmdb);
  const netflixScript = await readFile(new URL('../public/netflix.js', import.meta.url), 'utf8');
  const handle = createAddon({ recommender: createRecommender({ sources, tmdb, cinemeta }), cinemeta, lists });
  const template = await readFile(new URL('../public/configure.html', import.meta.url), 'utf8');
  const readVideo = (name) => readFile(new URL(`../public/${name}`, import.meta.url));
  // Stremio treats these as watching the title. A movie gets a short video: one that was seen to the end does not
  // show up under "Continue watching". For an episode that would start the next one and mark this one as watched, so
  // series get the same picture for 3 hours. That is longer than an episode, which also keeps the place in it.
  const savedVideos = { movie: await readVideo('saved-movie.mp4'), series: await readVideo('saved-series.mp4') };
  const configurePage = template
    .replace('data-base-url=""', () => `data-base-url="${publicUrl ?? ''}"`)
    .replace('data-lists=""', () => `data-lists="${lists ? 'on' : ''}"`)
    .replace('data-import=""', () => `data-import="${matcher ? 'on' : ''}"`);

  function baseUrlOf(req) {
    if (publicUrl) return publicUrl;
    const protocol = req.headers['x-forwarded-proto']?.split(',')[0] ?? 'http';
    return `${protocol}://${req.headers.host}`;
  }

  /**
   * Reads and saves a list for the settings page: GET /{id}/config.json and PUT /{id}/config/{settings}.
   * The settings travel in the path, packed the same way as in an install URL.
   */
  async function listApi(method, path) {
    const [, id, encoded] = path.match(/^\/([\w-]+)\/config(?:\.json|\/([\w-]+))$/) ?? [];
    if (!lists || !isListId(id) || method !== (encoded ? 'PUT' : 'GET')) return null;
    if (!encoded) {
      const config = await lists.get(id);
      return config ? jsonAnswer(200, config) : jsonAnswer(404, { error: 'This list does not exist' });
    }
    let config;
    try {
      config = decodeConfig(encoded);
    } catch (error) {
      return jsonAnswer(400, { error: error.message });
    }
    await lists.set(id, config);
    return jsonAnswer(200, config);
  }

  /**
   * What the Netflix import on the settings page needs: POST /import/match and POST /import/imdb look titles up (see
   * match.js), and GET and PUT /{id}/watched.json read and save the watched titles of a list.
   */
  async function importApi(req, path) {
    const [, lookup] = path.match(/^\/import\/(match|imdb)$/) ?? [];
    const [, id] = path.match(/^\/([\w-]+)\/watched\.json$/) ?? [];
    if (lookup && matcher && req.method === 'POST') {
      const { items, language } = (await readJson(req)) ?? {};
      const isText = (value) => typeof value === 'string' && value.length > 0 && value.length <= 300;
      const isValid = lookup === 'match'
        ? (i) => isText(i?.title) && (i.type === undefined || TYPES.includes(i.type)) && (i.show === undefined || isText(i.show))
        : (i) => TYPES.includes(i?.type) && Number.isSafeInteger(i.tmdb);
      if (!Array.isArray(items) || items.length > MAX_LOOKUPS || !items.every(isValid)) throw new BadRequest('Unknown titles');
      if (lookup === 'imdb') return jsonAnswer(200, await matcher.imdbIds(items));
      return jsonAnswer(200, await matcher.match(items, /^[a-z]{2}$/.test(language) ? language : undefined));
    }
    if (!lists || !isListId(id)) return null;
    if (req.method === 'GET') return jsonAnswer(200, await lists.getWatched(id));
    if (req.method !== 'PUT') return null;
    const titles = await readJson(req);
    if (!Array.isArray(titles) || titles.length > MAX_WATCHED || !titles.every((t) => /^[ms]\d{1,9}$/.test(t))) {
      throw new BadRequest('Unknown titles');
    }
    await lists.setWatched(id, titles);
    return jsonAnswer(200, { saved: titles.length });
  }

  /**
   * Changes a list from a TV: GET /{id}/tv/{add|hide|clear}/{type}/{imdb}.mp4 answers with a video that says "Saved".
   * Players ask for a video several times, so each address says where the title should end up. When the change
   * fails there is no video, and the player shows an error.
   */
  async function tvChange(req, path) {
    const [, id, place, type, imdb] =
      path.match(/^\/([\w-]+)\/tv\/(add|hide|clear)\/(movie|series)\/(tt\d{1,12})\.mp4$/) ?? [];
    if (!lists || !isListId(id) || !['GET', 'HEAD'].includes(req.method)) return null;
    if (req.method === 'GET') {
      const failed = (status, body) =>
        ({ status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, body });
      const config = await lists.get(id);
      if (!config) return failed(404, 'This list does not exist');
      if (placeOf(config, type, imdb) !== place) {
        let changed;
        try {
          changed = moveTitle(config, place, type, imdb);
        } catch (error) {
          return failed(409, error.message);
        }
        await lists.set(id, changed);
      }
    }
    return videoAnswer(savedVideos[type], req.headers.range);
  }

  async function respond(req) {
    const path = req.url.split('?')[0];
    if (path === '/') return { status: 302, headers: { location: '/configure' } };
    if (/^\/(?:[\w-]+\/)?configure\/?$/.test(path)) {
      return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: configurePage };
    }
    if (path === '/netflix.js') {
      return { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8' }, body: netflixScript };
    }
    const { origin, 'user-agent': userAgent } = req.headers;
    const answer = (await listApi(req.method, path)) ?? (await tvChange(req, path)) ?? (await importApi(req, path))
      ?? await handle({ path, baseUrl: baseUrlOf(req), origin, userAgent });
    return answer ?? { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' };
  }

  async function onRequest(req, res) {
    let answer;
    try {
      answer = await respond(req);
    } catch (error) {
      if (error instanceof BadRequest) {
        answer = jsonAnswer(400, { error: error.message });
      } else {
        console.error(`${req.url}: ${error.message}`);
        answer = { status: 502, headers: { 'cache-control': 'no-store' }, body: '' };
      }
    }
    res.writeHead(answer.status, { 'access-control-allow-origin': '*', ...answer.headers });
    res.end(answer.body);
  }

  return { onRequest, publicUrl, savesLists: Boolean(lists), sourceNames: sources.map((s) => s.name) };
}
