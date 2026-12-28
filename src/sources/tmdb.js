// https://developer.themoviedb.org/reference/movie-recommendations
const API = 'https://api.themoviedb.org/3';
const KIND = { movie: 'movie', series: 'tv' };
const ENOUGH = 10;

export function createTmdb(key, getJson) {
  // The v4 "read access token" is a JWT and goes in a header; the short v3 key goes in the query.
  const isToken = key.includes('.');
  const get = (path, params = {}) => {
    const query = new URLSearchParams(isToken ? params : { ...params, api_key: key });
    return getJson(`${API}${path}?${query}`, isToken ? { authorization: `Bearer ${key}` } : {});
  };

  const toItem = (type) => (r) => ({
    type,
    tmdb: r.id,
    title: r.title ?? r.name,
    year: Number((r.release_date ?? r.first_air_date ?? '').slice(0, 4)) || undefined,
    poster: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : undefined,
    overview: r.overview || undefined,
    rating: r.vote_average || undefined,
    votes: r.vote_count ?? 0,
  });

  async function findId({ type, imdb }) {
    const found = await get(`/find/${imdb}`, { external_source: 'imdb_id' });
    return found?.[`${KIND[type]}_results`]?.[0]?.id;
  }

  return {
    name: 'TMDB',
    findId,

    /** Titles with this name, in any language. `language` is the one to answer in. */
    async search({ type, title }, language = 'en') {
      const found = await get(type ? `/search/${KIND[type]}` : '/search/multi', { query: title, language });
      return (found?.results ?? [])
        .map((r) => ({ kind: type ? KIND[type] : r.media_type, r }))
        .filter(({ kind }) => Object.values(KIND).includes(kind)) // leaves out people
        .map(({ kind, r }) => {
          const { tmdb, title: name, year, votes } = toItem()(r);
          return { type: kind === KIND.movie ? 'movie' : 'series', tmdb, title: name, original: r.original_title ?? r.original_name, year, votes };
        });
    },

    async imdbId({ type, tmdb }) {
      const ids = await get(`/${KIND[type]}/${tmdb}/external_ids`);
      return ids?.imdb_id || undefined;
    },

    async recommend(seed) {
      const id = await findId(seed);
      if (!id) return [];
      const path = `/${KIND[seed.type]}/${id}`;
      const pages = await Promise.all([1, 2].map((page) => get(`${path}/recommendations`, { page })));
      const results = pages.flatMap((p) => p?.results ?? []);
      // "similar" only compares genres and keywords, so it just fills in for little-known titles.
      if (results.length < ENOUGH) {
        const seen = new Set(results.map((r) => r.id));
        const similar = await get(`${path}/similar`);
        results.push(...(similar?.results ?? []).filter((r) => !seen.has(r.id)));
      }
      return results.map(toItem(seed.type));
    },
  };
}
