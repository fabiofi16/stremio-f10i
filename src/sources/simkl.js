// https://api.simkl.org - `users_recommendations` is part of the title details
const API = 'https://api.simkl.com';
const KIND = { movie: 'movies', series: 'tv' };

export function createSimkl(clientId, getJson) {
  return {
    name: 'Simkl',
    async recommend({ type, imdb }) {
      const query = new URLSearchParams({
        extended: 'full',
        client_id: clientId,
        'app-name': 'stremio-f10i',
        'app-version': '0.1',
      });
      const details = await getJson(`${API}/${KIND[type]}/${imdb}?${query}`);
      // Unlike the other sources, this list can mix movies and series.
      return (details?.users_recommendations ?? []).map((r) => ({
        type: r.type === 'movie' || r.anime_type === 'movie' ? 'movie' : 'series',
        imdb: r.ids.imdb || undefined,
        tmdb: Number(r.ids.tmdb) || undefined,
        title: r.title,
        year: r.year || undefined,
      }));
    },
  };
}
