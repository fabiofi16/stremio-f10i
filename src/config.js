// A list's settings: its name, the liked titles, the hidden (disliked) ones and what to show
// on detail pages. They are either packed into the install URL, or saved on the server under a list id
// (see lists.js).
export const TYPES = ['movie', 'series'];
export const DETAIL_MODES = ['both', 'list', 'link', 'off'];
export const MAX_LIKES = 50;
export const MAX_HIDDEN = 100;
export const MAX_NAME = 40;

/** Turns anything into valid settings. Throws when there are too many titles. */
export function cleanConfig(raw) {
  const ids = (list) =>
    [...new Set(Array.isArray(list) ? list : [])].filter((id) => /^tt\d{1,12}$/.test(id));
  const name = typeof raw?.name === 'string' ? raw.name.replace(/[\s\p{C}]+/gu, ' ').trim() : '';
  const [movie, series] = [ids(raw?.movie), ids(raw?.series)];
  const config = {
    name: [...name].slice(0, MAX_NAME).join(''),
    movie,
    series,
    hide: {
      movie: ids(raw?.hide?.movie).filter((id) => !movie.includes(id)),
      series: ids(raw?.hide?.series).filter((id) => !series.includes(id)),
    },
    detail: DETAIL_MODES.includes(raw?.detail) ? raw.detail : 'both',
    add: raw?.add !== false,
  };
  if (config.movie.length + config.series.length > MAX_LIKES) {
    throw new TypeError(`At most ${MAX_LIKES} liked titles are supported`);
  }
  if (config.hide.movie.length + config.hide.series.length > MAX_HIDDEN) {
    throw new TypeError(`At most ${MAX_HIDDEN} hidden titles are supported`);
  }
  return config;
}

export function decodeConfig(encoded) {
  if (!encoded) return cleanConfig({});
  let raw;
  try {
    raw = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new TypeError('The settings in this URL are not readable');
  }
  return cleanConfig(raw);
}

export const encodeConfig = (config) => Buffer.from(JSON.stringify(config)).toString('base64url');
