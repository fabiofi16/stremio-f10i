// Finds the title that a name from another service stands for. The Netflix import uses it, see public/netflix.js.
import { normalize } from './cinemeta.js';
import { mapLimit } from './http.js';

// Votes that a title needs when only a translation we cannot see matched.
const WELL_KNOWN = 100;

const mostVoted = (results) => results.reduce((best, r) => (!best || r.votes > best.votes ? r : best), undefined);

/** The best of TMDB's search results for `title`, or undefined when none is convincing. */
export function bestMatch(results, title) {
  const wanted = normalize(title);
  const named = (test) => results.filter((r) => [r.title, r.original].some((name) => name && test(normalize(name))));
  const exact = mostVoted(named((name) => name === wanted));
  if (exact) return exact;
  // "The Office (U.S.)" is "The Office", and "Dahmer" is "Dahmer – Monster: The Jeffrey Dahmer Story".
  const longer = mostVoted(named((name) => name && (wanted.startsWith(`${name} `) || name.startsWith(`${wanted} `))));
  if (longer) return longer;
  // TMDB also searches translations, but only shows one. Single words match too much to rely on that.
  const [first] = results;
  return first?.votes >= WELL_KNOWN && wanted.includes(' ') ? first : undefined;
}

export function createMatcher(tmdb) {
  async function match({ type, title, show }, language) {
    const found = bestMatch(await tmdb.search({ type, title }, language), title);
    if (found || !show) return found;
    // Not a movie with a colon in its name, so maybe an episode: "Show: Episode".
    const series = await tmdb.search({ type: 'series', title: show }, language);
    return series.find((r) => normalize(r.title) === normalize(show));
  }

  return {
    /** For every { title, type?, show? }: the title it stands for as { type, tmdb, title, year }, or null. */
    match: (items, language) => mapLimit(items, 12, async (item) => {
      const found = await match(item, language);
      return found ? { type: found.type, tmdb: found.tmdb, title: found.title, year: found.year } : null;
    }),

    /** The IMDb id of every { type, tmdb }, or null. */
    imdbIds: (items) => mapLimit(items, 12, async (item) => (await tmdb.imdbId(item)) ?? null),
  };
}
