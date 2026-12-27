import { readFile } from 'node:fs/promises';
import { getJson } from './http.js';
import { createAddon } from './addon.js';
import { createCinemeta } from './cinemeta.js';
import { decodeConfig } from './config.js';
import { createLists, isListId } from './lists.js';
import { createRecommender } from './recommend.js';
import { createTmdb } from './sources/tmdb.js';
import { createTrakt } from './sources/trakt.js';
import { createSimkl } from './sources/simkl.js';

/** The addon's public address, or undefined to use whatever address a request came in on. */
export function publicUrlOf(env) {
  if (env.PUBLIC_URL) return new URL(env.PUBLIC_URL).href.replace(/\/+$/, '');
  // Vercel also gives every deployment its own address, which needs a login that Stremio does not have.
  if (env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return undefined;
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
  const handle = createAddon({ recommender: createRecommender({ sources, tmdb, cinemeta }), cinemeta, lists });
  const template = await readFile(new URL('../public/configure.html', import.meta.url), 'utf8');
  const configurePage = template
    .replace('data-base-url=""', () => `data-base-url="${publicUrl ?? ''}"`)
    .replace('data-lists=""', () => `data-lists="${lists ? 'on' : ''}"`);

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
    const answer = (status, body) => ({
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify(body),
    });
    if (!encoded) {
      const config = await lists.get(id);
      return config ? answer(200, config) : answer(404, { error: 'This list does not exist' });
    }
    let config;
    try {
      config = decodeConfig(encoded);
    } catch (error) {
      return answer(400, { error: error.message });
    }
    await lists.set(id, config);
    return answer(200, config);
  }

  async function respond(req) {
    const path = req.url.split('?')[0];
    if (path === '/') return { status: 302, headers: { location: '/configure' } };
    if (/^\/(?:[\w-]+\/)?configure\/?$/.test(path)) {
      return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: configurePage };
    }
    const answer = (await listApi(req.method, path)) ?? await handle({ path, baseUrl: baseUrlOf(req), origin: req.headers.origin });
    return answer ?? { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' };
  }

  async function onRequest(req, res) {
    let answer;
    try {
      answer = await respond(req);
    } catch (error) {
      console.error(`${req.url}: ${error.message}`);
      answer = { status: 502, headers: { 'cache-control': 'no-store' }, body: '' };
    }
    res.writeHead(answer.status, { 'access-control-allow-origin': '*', ...answer.headers });
    res.end(answer.body);
  }

  return { onRequest, publicUrl, savesLists: Boolean(lists), sourceNames: sources.map((s) => s.name) };
}
