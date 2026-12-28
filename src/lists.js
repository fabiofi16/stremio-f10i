import { cleanConfig } from './config.js';

const TIMEOUT_MS = 5000;

/** The id is random and doubles as the password: whoever has it can read and change the list. */
export const isListId = (text) => /^list-[\w-]{22}$/.test(text ?? '');

/**
 * Saves lists in Redis over Upstash's HTTP API, so that a list can change while its install link stays
 * the same. Returns undefined when no database is set up.
 */
export function createLists(env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token) return undefined;

  async function command(...args) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token.trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const { result, error } = await res.json().catch(() => ({}));
    if (!res.ok || error) throw new Error(`The database answered ${res.status}: ${error ?? 'no details'}`);
    return result;
  }

  // Kept apart from the settings, which travel in URLs and would get too long.
  const watchedKey = (id) => `${id}:watched`;

  return {
    /** The saved settings, or null when there is no such list. */
    async get(id) {
      const saved = await command('GET', id);
      return saved ? cleanConfig(JSON.parse(saved)) : null;
    },
    async set(id, config) {
      await command('SET', id, JSON.stringify(config));
    },

    /** Titles someone has watched, as "m27205" (movie) or "s1396" (series) with the TMDB id. Kept out of the rows. */
    async getWatched(id) {
      return JSON.parse((await command('GET', watchedKey(id))) ?? '[]');
    },
    async setWatched(id, titles) {
      await (titles.length ? command('SET', watchedKey(id), JSON.stringify(titles)) : command('DEL', watchedKey(id)));
    },
  };
}
