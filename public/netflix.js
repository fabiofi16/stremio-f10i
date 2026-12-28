// Turns Netflix's CSV exports into titles to look up, and the titles that were found into a list.
// The settings page runs this in the browser, so the files themselves are never uploaded.

const TYPES = ['movie', 'series'];
// Titles with a thumbs up always count, up to this many per type. If there are only a few, the series with the
// most episodes and the newest movies fill the list up to MIN_PICKS: watching something is a weaker sign.
const MAX_RATED = 15;
const MIN_PICKS = 8;
const FEW_EPISODES = 3; // fewer say little about a series
const MANY_EPISODES = 20; // more than this does not make it a stronger favourite
const SHORT_MINUTES = 5; // previews and wrong clicks
const MOVIE_MINUTES = 30; // a movie that was stopped before this does not count as watched

// The middle part of "Dark: Staffel 1: Geheimnisse". Netflix writes it in the language of the profile.
const SEASON = /^(?:\p{L}+\.? \d{1,2}|\d{1,2}\. ?\p{L}+|(?:시즌|シーズン|第) ?\d{1,2} ?\p{L}?|limited series|mini-?s?s[eé]ries?|serie limitada|série limitée)$/iu;
const LANGUAGES = {
  season: 'en', staffel: 'de', stagione: 'it', temporada: 'es', saison: 'fr', seizoen: 'nl', säsong: 'sv', sæson: 'da',
  sesong: 'no', kausi: 'fi', sezon: 'pl', сезон: 'ru',
};

export function parseCsv(text) {
  const rows = [[]];
  const cell = /("(?:[^"]|"")*"|[^,\r\n]*)(,|\r?\n|$)/gy;
  for (const [, value, end] of text.replace(/^\uFEFF/, '').matchAll(cell)) {
    rows.at(-1).push(/^".*"$/s.test(value) ? value.slice(1, -1).replaceAll('""', '"') : value);
    if (end === '') break;
    if (end !== ',') rows.push([]);
  }
  return rows.filter((row) => row.some(Boolean));
}

const minutesOf = (duration) => {
  const [h, m, s] = (duration ?? '').split(':').map(Number);
  return Number.isFinite(h + m + s) ? h * 60 + m + s / 60 : undefined;
};

/** 2 for two thumbs up, 1 for a thumbs up or 4 stars, -1 for a thumbs down or 2 stars, 0 for anything else. */
function ratingOf(thumbs, stars) {
  if (Number(thumbs) > 0) return { 1: -1, 2: 1, 3: 2 }[Number(thumbs)] ?? 0;
  if (Number(stars) >= 4) return 1;
  return Number(stars) >= 1 && Number(stars) <= 2 ? -1 : 0;
}

/**
 * Reads one export, or returns null when it is something else. Netflix has three that help: the watch history from
 * the website (title and date), and ViewingActivity.csv and Ratings.csv from the full copy of someone's data.
 */
export function readExport(text) {
  const [header, ...rows] = parseCsv(text);
  if (!header || !rows.length) return null;
  const at = Object.fromEntries(header.map((name, i) => [name.trim().toLowerCase(), i]));
  const get = (row, name) => row[at[name]] || undefined;
  if ('thumbs value' in at && 'title name' in at) {
    return {
      kind: 'ratings',
      rows: rows
        .map((row) => ({
          profile: get(row, 'profile name'),
          title: get(row, 'title name'),
          rating: ratingOf(get(row, 'thumbs value'), get(row, 'star value')),
          time: get(row, 'event utc ts') ?? '',
        }))
        .filter((r) => r.title)
        .sort((a, b) => b.time.localeCompare(a.time)),
    };
  }
  if ('start time' in at && 'title' in at) {
    return {
      kind: 'history',
      rows: rows
        // Trailers and other extras have a "Supplemental Video Type".
        .filter((row) => get(row, 'title') && !get(row, 'supplemental video type'))
        .map((row) => ({
          profile: get(row, 'profile name'), title: get(row, 'title'), minutes: minutesOf(get(row, 'duration')),
          time: get(row, 'start time') ?? '',
        }))
        .filter((r) => !(r.minutes < SHORT_MINUTES))
        .sort((a, b) => b.time.localeCompare(a.time)),
    };
  }
  // The website's file is already sorted, newest first. Its two column names may be translated.
  const dated = rows.filter((row) => row.length === 2 && row[0] && /^\d[\d\s./-]+$/.test(row[1]));
  if (header.length !== 2 || dated.length < rows.length / 2) return null;
  return { kind: 'history', rows: dated.map(([title]) => ({ title })) };
}

export const profilesOf = (files) => [...new Set(files.flatMap((f) => f.rows.map((r) => r.profile)).filter(Boolean))].sort();

/** Splits "Show: Season 1: Episode". A movie can have colons as well, so then `show` is only a second guess. */
function splitTitle(title) {
  const parts = title.trim().split(/\s*:\s+/);
  // An episode title has to follow, because "Kill Bill: Vol. 1" is a movie.
  const season = parts.findIndex((part, i) => i > 0 && i < parts.length - 1 && SEASON.test(part));
  if (season > 0) {
    const language = LANGUAGES[parts[season].toLowerCase().match(/\p{L}+/u)?.[0]];
    return { type: 'series', title: parts.slice(0, season).join(': '), language };
  }
  return { type: 'movie', title: title.trim(), show: parts.length > 1 ? parts[0] : undefined, parts: parts.length };
}

/**
 * The titles in the exports, for one profile: { entries, language }. An entry has the `title` to look up, its `type`
 * when that is clear, `show` as a second guess, `episodes`, `order` (0 is the newest) and `rating`.
 */
export function collect(files, profile) {
  const mine = (kind) => files.filter((f) => f.kind === kind)
    .flatMap((f) => f.rows.filter((r) => !r.profile || !profile || r.profile === profile).map((row, order) => ({ ...row, order })));
  const history = mine('history').map((row) => ({ ...row, ...splitTitle(row.title), full: row.title }));

  // Some series have named seasons ("Stranger Things: Stranger Things 2: ..."). Several titles that start the same
  // are such a series. With only two parts it takes more of them, because of movie series like "Avengers: ...".
  const series = new Set(history.filter((h) => h.type === 'series').map((h) => h.title));
  const titlesPerShow = new Map();
  for (const { show, parts, full } of history) {
    if (!show) continue;
    const key = `${show}|${parts > 2}`;
    titlesPerShow.set(key, (titlesPerShow.get(key) ?? new Set()).add(full));
  }
  for (const h of history) {
    if (!h.show) continue;
    const alike = titlesPerShow.get(`${h.show}|${h.parts > 2}`).size;
    if (h.parts > 2 ? alike > 1 || series.has(h.show) : alike > 4) Object.assign(h, { type: 'series', title: h.show, show: undefined });
  }

  const entries = new Map();
  const languages = new Map();
  for (const h of history) {
    if (h.language) languages.set(h.language, (languages.get(h.language) ?? 0) + 1);
    const key = `${h.type}|${h.title.toLowerCase()}`;
    const entry = entries.get(key) ?? { type: h.type, title: h.title, show: h.show, order: h.order, seen: new Set(), minutes: 0 };
    entry.seen.add(h.full);
    entry.minutes += h.minutes ?? Infinity;
    entries.set(key, entry);
  }
  for (const [key, entry] of entries) if (entry.type === 'movie' && entry.minutes < MOVIE_MINUTES) entries.delete(key);

  // Ratings name the whole series, and do not say whether it is a movie or a series.
  for (const { title, order, rating } of mine('ratings')) {
    const known = ['series', 'movie', 'rated'].map((t) => entries.get(`${t}|${title.toLowerCase()}`)).find(Boolean);
    if (known) known.rating ??= rating; // rows are sorted, so the newest rating of a title comes first
    else entries.set(`rated|${title.toLowerCase()}`, { title, show: splitTitle(title).show, order, seen: new Set(), rating });
  }
  return {
    entries: [...entries.values()].map(({ seen, minutes, ...entry }) => ({ ...entry, episodes: seen.size })),
    language: [...languages].sort((a, b) => b[1] - a[1])[0]?.[0],
  };
}

/**
 * Decides what the titles say about someone's taste. `found` has pairs of an entry and the title it turned out to be:
 * { type, tmdb, title, year }, or null. Returns the titles to like, those to hide, and the ids of all of them.
 */
export function learn(found) {
  const titles = new Map();
  for (const [entry, match] of found) {
    if (!match) continue;
    const id = `${match.type[0]}${match.tmdb}`;
    const known = titles.get(id) ?? { ...match, id, episodes: 0, order: Infinity, rating: 0 };
    known.episodes += entry.episodes;
    known.order = Math.min(known.order, entry.order);
    known.rating ||= entry.rating ?? 0;
    titles.set(id, known);
  }
  const all = [...titles.values()];
  const newest = (a, b) => a.order - b.order;
  const episodes = (t) => Math.min(t.episodes, MANY_EPISODES);
  return {
    likes: TYPES.flatMap((type) => {
      const own = all.filter((t) => t.type === type);
      const rated = own.filter((t) => t.rating > 0).sort((a, b) => b.rating - a.rating || newest(a, b)).slice(0, MAX_RATED);
      const watched = type === 'movie'
        ? own.filter((t) => t.rating === 0 && t.episodes).sort(newest)
        : own.filter((t) => t.rating === 0 && t.episodes >= FEW_EPISODES).sort((a, b) => episodes(b) - episodes(a) || newest(a, b));
      return [...rated, ...watched.slice(0, Math.max(0, MIN_PICKS - rated.length))];
    }),
    hide: all.filter((t) => t.rating < 0).sort(newest),
    ids: all.sort(newest).map((t) => t.id),
  };
}
