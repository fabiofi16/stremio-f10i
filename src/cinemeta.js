// Stremio's own metadata addon. It needs no key and speaks IMDb ids.
const API = 'https://v3-cinemeta.strem.io';
// Its search needs about 15 seconds for a title nobody asked for lately.
const SEARCH_TIMEOUT_MS = 22000;

/** Makes two spellings of a title comparable: no accents, punctuation or capitals. */
export const normalize = (text) =>
  text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * "2010" for a movie, "2008–2013" for a series: the years of its first and last episode. Cinemeta leaves the
 * end open for a series that still runs ("1989–"), which becomes the year of the newest episode that is out.
 */
export function yearsOf(meta, now = Date.now()) {
  const info = String(meta.releaseInfo ?? meta.year ?? '').trim();
  const [, first] = /^(\d{4})\s*[-–]$/.exec(info) ?? [];
  if (!first) return info || undefined;
  const out = (meta.videos ?? [])
    .filter((v) => v.season > 0)
    .map((v) => new Date(v.released))
    .filter((date) => date <= now)
    .map((date) => date.getUTCFullYear());
  const last = out.reduce((a, b) => Math.max(a, b), Number(first));
  return last > first ? `${first}–${last}` : first;
}

export function createCinemeta(getJson) {
  return {
    /** A title's name, IMDb rating ("8.8") and years. Each can be missing. */
    async details({ type, imdb }) {
      const { meta } = (await getJson(`${API}/meta/${type}/${imdb}.json`)) ?? {};
      return meta ? { name: meta.name, imdbRating: meta.imdbRating || undefined, years: yearsOf(meta) } : {};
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
