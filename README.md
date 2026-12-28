# Similar & For You – a Stremio addon

Recommends movies and series in three places:

- **On every movie and series page** – a list of similar titles, plus "Show similar movies", which opens
  them all as a poster grid.
- **On the home screen** – "For you" rows, built from the titles you like. Each pick shows its IMDb rating, its
  year (for a series, those of its first and last episode) and why it is there.
- **In search** – type `like Inception` or `similar to Breaking Bad`.

You can make several lists, for example one per genre, each with its own name and rows. Titles you dislike can be
hidden from a list. To get going quickly, import your Netflix history and likes.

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

### Let lists change without installing again

Without a database, your picks live in the install link, so every change means installing again and removing the
old copy. With a free [Upstash Redis](https://vercel.com/marketplace/upstash) database, a list keeps its link and
changes arrive by themselves:

1. Open <https://vercel.com/marketplace/upstash>, install it, create a **Redis** database on the free plan and
   connect it to this project. Keep the suggested variable names.
2. Redeploy the project, then make your lists on `/configure`. The bar at the bottom says "Saved".

Upstash puts free databases to sleep after some weeks without use. Opening Stremio's home screen counts as use.

### Other hosts

Any other Node host works too: run `npm start` and set `PUBLIC_URL` to the address. Avoid hosts that put free
apps to sleep, because Stremio may give up before the addon has woken up.

Anyone who has the address can use a hosted addon, and that uses up your API key's limits. The key itself is
never sent to clients. Anyone who has the install link of a list can also change that list, so keep it to yourself.

## Several lists, and changing them

- **One list per genre or mood:** give each list a name on `/configure`, pick matching titles and install it. The
  titles you pick decide what a list recommends; there is no strict genre filter.
- **Second and later lists:** use "Make another list". It turns off similar titles and `like …` search for that list,
  so they do not show up once per list.
- **While browsing:** every movie and series page has "Add to <name>" and "Hide from <name>" for each list. They
  open the settings page in your browser, which makes the change and offers "Undo". On a TV they work without a
  browser, see below.
- **Hidden titles** stay out of that list's rows, similar titles and `like …` results. Stremio's own search and other
  addons still show them.
- With a database, a change shows up the second time you open the home screen. To change a list's *name* in
  Stremio, remove it there and install it again.

### Start with your Netflix history and likes

`/configure` can read these files from Netflix, in any combination and more than once:

| File | Where from | What it gives |
| --- | --- | --- |
| `NetflixViewingHistory.csv` | [Viewing activity](https://www.netflix.com/viewingactivity) of a profile, "Download all". Right away. | What you watched |
| `ViewingActivity.csv` | A [copy of your data](https://www.netflix.com/account/getmyinfo), which Netflix has to prepare first | The same with durations, so stopped movies do not count |
| `Ratings.csv` | The same copy | Your thumbs up and down |

- A thumbs up becomes a pick (at most 15 movies and 15 series), and a thumbs down hides the title. With fewer than 8
  of a type, the newest movies or the series with the most episodes fill up the picks.
- Everything you watched stays out of the "For you" rows. This needs the
  [database](#let-lists-change-without-installing-again), and counts for the list you import into.
- It is a one-time copy. What you watch on Netflix later is not added by itself.
- The import needs `TMDB_API_KEY`. Your browser reads the files and only sends the titles in them, to this addon and
  from there to TMDB. With a database, the TMDB numbers of the titles are saved next to the list.
- It was tested with sample files in English and German that follow Netflix's format, not with a real export.

### On a TV

TV apps cannot open links, so on Samsung, LG and other smart TVs "Add to" and "Hide from" are short videos instead.
Selecting one makes the change and shows "Saved". Go back, and the entry reads "✓ In <name>" or "✕ Hidden from <name>";
select that to undo it.

- This needs a list that is saved in the [database](#let-lists-change-without-installing-again). Its install link
  contains `/list-`. For other lists the TV still shows links that do nothing.
- An error instead of "Saved" means that nothing changed, for example because the list is full (50 liked or 100
  hidden titles).
- Stremio thinks you watched something. Going by its source code, a movie is marked as watched, or lands in
  "Continue watching" if you leave before the video ends. A series lands in "Continue watching", but no episode
  is marked as watched.
- If the settings page is still open somewhere, reload it before you change anything there. It would otherwise
  overwrite what you did on the TV.
- Android TV has a different app, which still gets the links. How it handles them is not tested.

## Good to know

- **Links on the detail page depend on the app.** Addons cannot add their own section there, so similar titles
  appear in the stream list as links:
  - Stremio Web opens them in a new tab (tested).
  - The Windows app (version 5) sends links to your browser, going by its source code.
  - Smart TV apps are reported not to support such links. The "For you" rows and `like …` search do not use them,
    and neither do "Add to" and "Hide from" on a saved list.
- The addon cannot see what you watch in Stremio. It leaves out the titles you picked, the ones you hid and those from
  a Netflix import.
- IMDb ratings and years come from Cinemeta, Stremio's own data. A title is shown without them if that takes too long.
- Stremio's title search can take about 15 seconds for a title nobody searched for lately. The next time it is fast.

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
| `src/config.js`, `src/lists.js` | A list's settings, and saving them in Redis |
| `src/sources/` | TMDB, Trakt, Simkl |
| `src/match.js` | Finds the titles from a Netflix import on TMDB |
| `public/netflix.js` | Reads Netflix's files in the browser and decides what they say about your taste |
| `public/configure.html` | Settings page |
| `public/saved-*.mp4` | What a TV shows after "Add to" or "Hide from" |

This product uses the TMDB API but is not endorsed or certified by TMDB. TMDB's free key is for
non-commercial use.
