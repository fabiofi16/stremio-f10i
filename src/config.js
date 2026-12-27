// A configured addon keeps its settings in the install URL, so the server stores nothing.
export const TYPES = ['movie', 'series'];
export const DETAIL_MODES = ['both', 'list', 'link', 'off'];
export const MAX_LIKES = 50;

const DEFAULTS = { movie: [], series: [], detail: 'both' };

export function decodeConfig(encoded) {
  if (!encoded) return { ...DEFAULTS };
  let raw;
  try {
    raw = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new TypeError('The settings in this URL are not readable');
  }
  const ids = (list) =>
    [...new Set(Array.isArray(list) ? list : [])].filter((id) => /^tt\d{1,12}$/.test(id));
  const config = {
    movie: ids(raw?.movie),
    series: ids(raw?.series),
    detail: DETAIL_MODES.includes(raw?.detail) ? raw.detail : DEFAULTS.detail,
  };
  if (config.movie.length + config.series.length > MAX_LIKES) {
    throw new TypeError(`At most ${MAX_LIKES} liked titles are supported`);
  }
  return config;
}

export const encodeConfig = (config) => Buffer.from(JSON.stringify(config)).toString('base64url');
