// https://trakt.docs.apiary.io/#reference/movies/related
const API = 'https://api.trakt.tv';
const KIND = { movie: 'movies', series: 'shows' };

export function createTrakt(clientId, getJson) {
  return {
    name: 'Trakt',
    // Its lists are clearly closer to "people also watch" than TMDB's, so they count double.
    weight: 2,
    async recommend({ type, imdb }) {
      const related = await getJson(`${API}/${KIND[type]}/${imdb}/related?extended=full&limit=40`, {
        'trakt-api-version': '2',
        'trakt-api-key': clientId,
      });
      return (related ?? []).map((r) => ({
        type,
        imdb: r.ids.imdb || undefined,
        tmdb: r.ids.tmdb || undefined,
        title: r.title,
        year: r.year || undefined,
        overview: r.overview || undefined,
        rating: r.rating || undefined,
        votes: r.votes || undefined,
      }));
    },
  };
}
