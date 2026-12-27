# Similar & For You – a Stremio addon

Recommends movies and series in three places:

- **On every movie and series page** – a list of similar titles, plus "Show similar movies", which opens
  them all as a poster grid.
- **On the home screen** – "For you" rows, built from the titles you like. Each pick says why it is there.
- **In search** – type `like Inception` or `similar to Breaking Bad`.

## Run it

Needs Node.js 22.9 or newer. There is nothing to install.

```bash
cp .env.example .env    # then add your TMDB_API_KEY
npm start
```

Open <http://127.0.0.1:7000/configure>, pick titles you like, and install.

A free TMDB key comes from <https://www.themoviedb.org/settings/api>. Two optional sources are closer to
"people also like":

- **Trakt** improves the picks a lot, so it counts double. Copy the Client ID of an app from
  <https://trakt.tv/oauth/applications> into `TRAKT_CLIENT_ID`. Trakt has reportedly limited new apps to VIP
  members since mid-2026.
- **Simkl** makes a small difference on top of Trakt: it adds well-known titles and some extra anime. It is
  free for personal use. Create an app at <https://simkl.com/settings/developer/> and copy its Client ID into
  `SIMKL_CLIENT_ID`. Nobody has to sign in to Simkl.

Any one of the three is enough to run.

## Host it, for your phone and TV

`127.0.0.1` only works for Stremio on the same computer. Other devices need the addon at a public **HTTPS**
address. The repo is ready for [Vercel](https://vercel.com), whose free Hobby plan is enough for personal use:

1. Sign in to Vercel with GitHub, open <https://vercel.com/new> and import this repository.
2. Pick a project name. It usually becomes the address: `https://<name>.vercel.app`.
3. Under "Environment Variables", add `TMDB_API_KEY`, plus `TRAKT_CLIENT_ID` and `SIMKL_CLIENT_ID` if you have
   them. Leave everything else as it is and deploy.
4. Open `https://<your address>/configure`, pick titles you like, and install.

Use the address under "Domains" in the project. The longer address of a single deployment asks for a Vercel
login, which Stremio cannot do. After changing a key, redeploy.

Any other Node host works too: run `npm start` and set `PUBLIC_URL` to the address. Avoid hosts that put free
apps to sleep, because Stremio may give up before the addon has woken up.

Anyone who has the address can use a hosted addon, and that uses up your API key's limits. The key itself is
never sent to clients.

## Good to know

- **Your picks live in the install link**, so the server stores nothing. To change them, use "Configure" in
  Stremio, install again, and remove the old copy.
- **Links on the detail page depend on the app.** Addons cannot add their own section there, so similar titles
  appear in the stream list as links:
  - Stremio Web opens them in a new tab (tested).
  - The Windows app (version 5) sends links to your browser, going by its source code.
  - Smart TV apps are reported not to support such links. The "For you" rows and `like …` search do not use them.
- The addon cannot see what you have already watched, so it only hides the titles you picked.

## How it picks

1. Each source is asked what goes with each title you like: TMDB recommendations, Trakt related titles and
   Simkl user recommendations.
2. A suggestion scores higher when it is near the top of a list, comes from several sources, belongs to
   several of your titles, and is well rated by many people.
3. The row is filled one title at a time. Each pick makes the next one *for the same reason* worth less, so a
   single favourite cannot take over.

The numbers behind this are at the top of `src/recommend.js`.

## Development

```bash
npm test
```

| File | What it does |
| --- | --- |
| `src/app.js` | Setup and request handling |
| `src/server.js` | Runs it as a normal server |
| `api/index.js`, `vercel.json` | Runs it on Vercel |
| `src/addon.js` | Stremio manifest, catalogs and streams |
| `src/recommend.js` | Merging and ranking |
| `src/sources/` | TMDB, Trakt, Simkl |
| `public/configure.html` | Settings page |

This product uses the TMDB API but is not endorsed or certified by TMDB. TMDB's free key is for
non-commercial use.
