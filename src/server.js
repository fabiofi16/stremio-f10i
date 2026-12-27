import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { getJson } from './http.js';
import { createAddon } from './addon.js';
import { createCinemeta } from './cinemeta.js';
import { createRecommender } from './recommend.js';
import { createTmdb } from './sources/tmdb.js';
import { createTrakt } from './sources/trakt.js';
import { createSimkl } from './sources/simkl.js';

const { TMDB_API_KEY, TRAKT_CLIENT_ID, SIMKL_CLIENT_ID, PUBLIC_URL, PORT = 7000 } = process.env;

const tmdb = TMDB_API_KEY && createTmdb(TMDB_API_KEY.trim(), getJson);
const sources = [
  tmdb,
  TRAKT_CLIENT_ID && createTrakt(TRAKT_CLIENT_ID.trim(), getJson),
  SIMKL_CLIENT_ID && createSimkl(SIMKL_CLIENT_ID.trim(), getJson),
].filter(Boolean);

if (!sources.length) {
  console.error('No recommendation source is set up. Copy .env.example to .env and add at least TMDB_API_KEY.');
  process.exit(1);
}

const cinemeta = createCinemeta(getJson);
const handle = createAddon({ recommender: createRecommender({ sources, tmdb, cinemeta }), cinemeta });
const configurePage = await readFile(new URL('../public/configure.html', import.meta.url));

function baseUrlOf(req) {
  if (PUBLIC_URL) return PUBLIC_URL.replace(/\/+$/, '');
  const protocol = req.headers['x-forwarded-proto']?.split(',')[0] ?? 'http';
  return `${protocol}://${req.headers.host}`;
}

async function respond(req) {
  const path = req.url.split('?')[0];
  if (path === '/') return { status: 302, headers: { location: '/configure' } };
  if (/^\/(?:[\w-]+\/)?configure\/?$/.test(path)) {
    return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: configurePage };
  }
  const answer = await handle({ path, baseUrl: baseUrlOf(req), origin: req.headers.origin });
  return answer ?? { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' };
}

createServer(async (req, res) => {
  let answer;
  try {
    answer = await respond(req);
  } catch (error) {
    console.error(`${req.url}: ${error.message}`);
    answer = { status: 502, headers: { 'cache-control': 'no-store' }, body: '' };
  }
  res.writeHead(answer.status, { 'access-control-allow-origin': '*', ...answer.headers });
  res.end(answer.body);
}).listen(PORT, () => {
  console.log(`Sources: ${sources.map((s) => s.name).join(', ')}`);
  console.log(`Configure and install: ${PUBLIC_URL || `http://127.0.0.1:${PORT}`}/configure`);
});
