import { createCache, mapLimit } from './http.js';

const DAY_MS = 24 * 60 * 60 * 1000;
// How long a list waits for IMDb ratings and years. Titles that take longer are shown without them.
const DETAILS_WAIT_MS = 2500;
// How slowly a source's list loses value: position 30 counts half as much as the top. It is slow
// because TMDB's order is loose - for Inception it puts Paycheck (6.2) far above The Matrix (8.3).
const RANK_HALF = 30;
// How strongly a good audience rating lifts a title.
const QUALITY_POWER = 3;
// Each title picked because of one liked title makes the next pick for the same reason worth less.
const REPEAT_REASON = 0.85;
// Rating assumed for a title with few votes, and how many votes it takes to move away from it.
const PRIOR_RATING = 6.5;
const PRIOR_VOTES = 200;
// Rating assumed when a source sends no rating data at all, which says nothing against a title.
const UNKNOWN_RATING = 7.5;

const keyOf = (item) => `${item.type}:${item.tmdb ? `tmdb${item.tmdb}` : item.imdb}`;

export function quality({ rating = 0, votes }) {
  const settled = votes === undefined
    ? UNKNOWN_RATING
    : (rating * votes + PRIOR_RATING * PRIOR_VOTES) / (votes + PRIOR_VOTES);
  return (settled / 10) ** QUALITY_POWER;
}

/**
 * Orders candidates for someone's taste.
 *
 * Every candidate has `reasons`: a Map from liked title to how strongly that title suggests it.
 * Strengths add up, so something suggested by several liked titles wins. Picking one by one with
 * REPEAT_REASON keeps a single liked title from filling the whole row.
 */
export function rank(candidates, limit) {
  const pool = [...candidates];
  const uses = new Map();
  const picked = [];
  while (picked.length < limit && pool.length) {
    let best = 0;
    let bestScore = -1;
    pool.forEach((c, i) => {
      let score = 0;
      for (const [seed, strength] of c.reasons) score += strength * REPEAT_REASON ** (uses.get(seed) ?? 0);
      if (score > bestScore) [best, bestScore] = [i, score];
    });
    const [choice] = pool.splice(best, 1);
    const [mainReason] = [...choice.reasons].sort((a, b) => b[1] - a[1])[0];
    uses.set(mainReason, (uses.get(mainReason) ?? 0) + 1);
    picked.push(choice);
  }
  return picked;
}

export function createRecommender({ sources, tmdb, cinemeta, log = console.error }) {
  const cachedNeighbours = createCache(DAY_MS);
  const cachedIds = createCache(30 * DAY_MS);
  const cachedDetails = createCache(DAY_MS);
  const details = (title) => cachedDetails(`${title.type}:${title.imdb}`, () => cinemeta.details(title));

  /** Titles that go with one title, from all sources together: [{ item, strength }], best first. */
  const neighbours = (seed) =>
    cachedNeighbours(`${seed.type}:${seed.imdb}`, async () => {
      const lists = await Promise.allSettled(sources.map((s) => s.recommend(seed)));
      lists.forEach((l, i) => {
        if (l.status === 'rejected') log(`${sources[i].name} failed for ${seed.imdb}: ${l.reason.message}`);
      });
      if (lists.every((l) => l.status === 'rejected')) throw new Error('All recommendation sources failed');

      const merged = new Map();
      for (const [i, list] of lists.entries()) {
        const weight = sources[i].weight ?? 1;
        (list.value ?? []).forEach((item, position) => {
          const known = merged.get(keyOf(item)) ?? { item: {}, strength: 0 };
          for (const [field, value] of Object.entries(item)) known.item[field] ??= value;
          known.strength += (weight * RANK_HALF) / (RANK_HALF + position);
          merged.set(keyOf(item), known);
        });
      }
      return [...merged.values()]
        .map(({ item, strength }) => ({ item, strength: strength * quality(item) }))
        .sort((a, b) => b.strength - a.strength);
    });

  async function withImdbId(entry) {
    const { item } = entry;
    if (item.imdb) return entry;
    if (!tmdb) return null;
    const imdb = await cachedIds(keyOf(item), () => tmdb.imdbId(item)).catch(() => undefined);
    return imdb ? { ...entry, item: { ...item, imdb } } : null;
  }

  /**
   * The first `limit` entries with an IMDb id, which Stremio needs, leaving out the ids in `exclude`.
   * TMDB only gives these ids one title at a time, so this asks for no more than it takes.
   */
  async function withImdbIds(entries, exclude, limit) {
    const seen = new Set(exclude);
    const found = [];
    let next = 0;
    while (found.length < limit && next < entries.length) {
      const batch = entries.slice(next, next + limit - found.length + 5);
      next += batch.length;
      for (const entry of await mapLimit(batch, 15, withImdbId)) {
        if (!entry || seen.has(entry.item.imdb)) continue;
        seen.add(entry.item.imdb);
        found.push(entry);
      }
    }
    return found.slice(0, limit);
  }

  /** Adds `imdbRating` and `years` to the titles that are going to be shown. */
  async function withDetails(items) {
    const late = new Promise((resolve) => { setTimeout(resolve, DETAILS_WAIT_MS).unref(); });
    return mapLimit(items, 20, async (item) => {
      const found = await Promise.race([details(item).catch(() => undefined), late]);
      return { ...item, imdbRating: found?.imdbRating, years: found?.years ?? (item.year && String(item.year)) };
    });
  }

  return {
    /** Titles like one title. Ids in `hidden` are left out. */
    async similar(seed, limit, hidden = []) {
      const entries = (await neighbours(seed)).filter((n) => n.item.type === seed.type);
      const found = await withImdbIds(entries, [seed.imdb, ...hidden], limit);
      return withDetails(found.map(({ item }) => item));
    },

    /**
     * Recommendations of one type, from everything liked. Each comes with `because`: title names. Leaves out the
     * IMDb ids in `hidden`, and `watched` titles, which look like "m27205" (see lists.js).
     */
    async forLikes(likes, type, limit, hidden = [], watched = []) {
      const perSeed = await mapLimit(likes, 5, async (seed) => {
        const [list, tmdbId] = await Promise.all([
          neighbours(seed).catch(() => null),
          tmdb && cachedIds(`find:${seed.type}:${seed.imdb}`, () => tmdb.findId(seed)).catch(() => undefined),
        ]);
        return { seed, list, tmdbId };
      });
      if (perSeed.every((s) => s.list === null)) throw new Error('No recommendations could be loaded');

      const liked = new Set(perSeed.flatMap(({ seed, tmdbId }) => [
        keyOf(seed), ...(tmdbId ? [keyOf({ type: seed.type, tmdb: tmdbId })] : []),
      ]));
      const seen = new Set(watched);
      const candidates = new Map();
      for (const { seed, list } of perSeed) {
        for (const { item, strength } of list ?? []) {
          const key = keyOf(item);
          if (item.type !== type || liked.has(key) || seen.has(`${type[0]}${item.tmdb}`)) continue;
          const candidate = candidates.get(key) ?? { item, reasons: new Map() };
          candidate.reasons.set(seed, strength);
          candidates.set(key, candidate);
        }
      }

      const ranked = rank([...candidates.values()], limit + 10 + hidden.length);
      const found = await withImdbIds(ranked, [...likes.map((l) => l.imdb), ...hidden], limit);
      const titles = new Map(await mapLimit(likes, 5, async (seed) => [
        seed, (await details(seed).catch(() => undefined))?.name,
      ]));
      return withDetails(found.map(({ item, reasons }) => ({
        ...item,
        because: [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([seed]) => titles.get(seed)).filter(Boolean),
      })));
    },
  };
}
