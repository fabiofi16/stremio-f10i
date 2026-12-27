// Stremio's own metadata addon. It needs no key and speaks IMDb ids.
const API = 'https://v3-cinemeta.strem.io';
// Its search needs about 15 seconds for a title nobody asked for lately.
const SEARCH_TIMEOUT_MS = 22000;

const normalize = (text) =>
  text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function createCinemeta(getJson) {
  return {
    async title({ type, imdb }) {
      const res = await getJson(`${API}/meta/${type}/${imdb}.json`);
      return res?.meta?.name;
    },

    /** The title someone most likely means, or undefined when nothing really matches. */
    async find(type, query) {
      const wanted = normalize(query);
      if (!wanted) return undefined;
      const res = await getJson(
        `${API}/catalog/${type}/top/search=${encodeURIComponent(query)}.json`, {}, SEARCH_TIMEOUT_MS);
      const metas = (res?.metas ?? []).filter((m) => /^tt\d+$/.test(m.id));
      const match =
        metas.find((m) => normalize(m.name) === wanted) ??
        metas.find((m) => normalize(m.name).startsWith(`${wanted} `));
      return match && { type, imdb: match.id };
    },
  };
}
