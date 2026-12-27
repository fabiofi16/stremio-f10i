// https://api.simkl.org - `users_recommendations` is part of the title details
const API = 'https://api.simkl.com';
const KIND = { movie: 'movies', series: 'tv' };
// Simkl suspends apps that keep going over 10 requests per second, so this stays at 8.
const SPACING_MS = 125;

export function createSimkl(clientId, getJson) {
  let nextStart = 0;
  const turn = () => {
    const now = Date.now();
    const start = Math.max(now, nextStart);
    nextStart = start + SPACING_MS;
    return new Promise((resolve) => setTimeout(resolve, start - now));
  };

  return {
    name: 'Simkl',
    async recommend({ type, imdb }) {
      await turn();
      const query = new URLSearchParams({
        extended: 'full',
        'app-name': 'stremio-f10i',
        'app-version': '0.1',
      });
      const details = await getJson(`${API}/${KIND[type]}/${imdb}?${query}`, { 'simkl-api-key': clientId });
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
