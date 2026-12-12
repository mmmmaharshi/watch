# Streaming Embed Providers and Metadata Sources

Context: [`src/lib/providers.ts`](../src/lib/providers.ts) builds a provider URL as
`baseUrl + (path ? path(type, id) : /embed/${type}/${id})`, then sends one HTTP GET. An `ok` status
means the provider is alive. The ID is canonical IMDb `tt...`; TMDB IDs and links are mapped to
IMDb first by [`src/lib/tmdb.ts`](../src/lib/tmdb.ts) using Wikidata. TV titles need a
season and episode; the current VidFast fallback uses `1/1`. Metadata comes from Cinemeta, with
TVMaze as a series-only fallback. Only `type` (`movie`|`tv`) is load-bearing for `/api/watch`.

This file lists providers and metadata APIs found on their **own** sites or docs. No blog posts or
aggregator lists were used as evidence.

## Providers

| Provider (official site)                                                                                                                              | Embed URL shape                                                                                                                                                                                                                                                                                                  | IMDb ID?                                                                                                                        | TV season/episode?                                                                                                                            | Key / account?                                                                                                                                                                                                                           | What the provider says about terms                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **VidSrc** — [vidsrc.to API docs](https://vidsrc.to/embed/movie)                                                                                      | `https://vidsrc.to/embed/movie/{id}`; `https://vidsrc.to/embed/tv/{id}`; `https://vidsrc.to/embed/tv/{id}/{season}`; `https://vidsrc.to/embed/tv/{id}/{season}/{episode}` ([docs](https://vidsrc.to/embed/movie))                                                                                                | Yes. "imdb id must have **tt** prefix"; numeric TMDB IDs also work ([docs](https://vidsrc.to/embed/movie))                      | Optional. The docs publish a TV URL with no season/episode, plus season-only and season/episode forms ([docs](https://vidsrc.to/embed/movie)) | None stated; the site calls the links "free streaming links" ([docs](https://vidsrc.to/embed/movie))                                                                                                                                     | FAQ claims links are "secure and protected, ensuring that they are not subject to removal due to DMCA notices" ([FAQ](https://vidsrc.to/embed/movie)). No licence grant published.                                                                                                           |
| **VidFast** — [vidfast.vc](https://vidfast.vc/)                                                                                                       | `https://vidfast.vc/movie/{id}?autoPlay=true`; `https://vidfast.vc/tv/{id}/{season}/{episode}?autoPlay=true` ([official docs](https://vidfast.vc/))                                                                                                                                                              | Yes. `{id}` is "Movie identifier from IMDB or TMDB"; example `https://vidfast.vc/movie/tt6263850` ([docs](https://vidfast.vc/)) | Required in the URL ([docs](https://vidfast.vc/))                                                                                             | None stated in the docs ([docs](https://vidfast.vc/))                                                                                                                                                                                    | The official mirror page warns: "There are unofficial sites pretending to be VidFast... Only use the official VidFast sources listed above" ([vidfast.domains](https://vidfast.domains/)). No licence statement found.                                                                       |
| **VidLink** — [vidlink.pro](https://vidlink.pro/)                                                                                                     | `https://vidlink.pro/movie/{tmdbId}`; `https://vidlink.pro/tv/{tmdbId}/{season}/{episode}` ([API docs](https://vidlink.pro/))                                                                                                                                                                                    | Not documented. Docs say "TmdbId is required from The Movie Database API" ([docs](https://vidlink.pro/))                        | Required: "season and episode number should not be empty" ([docs](https://vidlink.pro/))                                                      | None stated ([docs](https://vidlink.pro/))                                                                                                                                                                                               | Site describes content as "movies and shows scraped from multiple websites"; no licence statement ([vidlink.pro](https://vidlink.pro/))                                                                                                                                                      |
| **Videasy** — [videasy.to/docs](https://www.videasy.to/docs), [videasy.xyz player](https://videasy.xyz/videasy-player)                                | `https://player.videasy.net/movie/{movie_id}`; `https://player.videasy.net/tv/{show_id}/{season}/{episode}` ([docs](https://www.videasy.to/docs)); also `https://videasy.xyz/embed/movie/{TMDB_ID}` and `/embed/tv/{TMDB_ID}/{SEASON}/{EPISODE}` ([player page](https://videasy.xyz/videasy-player))             | Not documented. Docs say IDs come from the TMDB API ([docs](https://www.videasy.to/docs))                                       | Required for TV ([docs](https://www.videasy.to/docs))                                                                                         | No key. "no key, an account, or a per-title setup step" ([player page](https://videasy.xyz/videasy-player))                                                                                                                              | No licence or copyright statement on the official docs or player page ([docs](https://www.videasy.to/docs), [player page](https://videasy.xyz/videasy-player))                                                                                                                               |
| **AutoEmbed** — [autoembed.me](https://autoembed.me)                                                                                                  | `https://autoembed.me/movie/imdb/{IMDB_ID}`; `https://autoembed.me/tv/imdb/{IMDB_ID}-{SEASON}-{EPISODE}`; TMDB variants `/movie/tmdb/{id}` and `/tv/tmdb/{id}-{S}-{E}` ([site and FAQ](https://autoembed.me))                                                                                                    | Yes. IMDb patterns are the first example ([site](https://autoembed.me))                                                         | Required, hyphen-joined: `/tv/imdb/tt9208876-1-1` plays S1E1 ([FAQ](https://autoembed.me))                                                    | No. "no API key, no signup, no rate limits for reasonable use" ([FAQ](https://autoembed.me))                                                                                                                                             | "This site does not store any files on its server. All contents are provided by non-affiliated third parties" ([FAQ and footer](https://autoembed.me))                                                                                                                                       |
| **SuperEmbed / MultiEmbed** — [superembed.stream](https://www.superembed.stream/), [API page](https://www.superembed.stream/movie-streaming-api.html) | Iframe: `https://multiembed.mov/?video_id=tt8385148`; episode: `...?video_id=tt13157618&s=1&e=2` (`season=`/`episode=` also work) ([site](https://www.superembed.stream/)). JSON: `https://seapi.link/?type=imdb&id=10872600&max_results=1` ([API page](https://www.superembed.stream/movie-streaming-api.html)) | Yes. "For IMDB id you can use tt0000000 or just number 0000000" ([site](https://www.superembed.stream/))                        | Required for episodes (`s=1&e=2`) ([site](https://www.superembed.stream/))                                                                    | None for the iframe: "No registration needed, no API key needed" ([site](https://www.superembed.stream/)). JSON API rate limit is 10 requests per 10 seconds per IP ([API page](https://www.superembed.stream/movie-streaming-api.html)) | One popup ad "to cover servers costs and keep the service free" ([API page](https://www.superembed.stream/movie-streaming-api.html)). Links come from a database of "millions of links collected across popular streaming sites" ([site](https://www.superembed.stream/)); no licence grant. |

## Metadata sources

| Source (official docs)                                                                                                                                    | IMDb-ID lookup                                                                                                                                                              | Fields this repo uses                                                                                                                                                            | Key / account?                                                                                                                                            | Terms from the source                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cinemeta** — [addon page](https://v3-cinemeta.strem.io/), [Stremio SDK docs](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/advanced.md) | Yes. `https://v3-cinemeta.strem.io/meta/{movie                                                                                                                              | series}/{tt...}.json`; Cinemeta "uses IMDB IDs for their metadata" ([SDK docs](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/advanced.md))                       | `name`, `year`/`releaseInfo`, `imdbRating`, `description`, `type` ([SDK docs](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/advanced.md)) | None documented ([SDK docs](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/advanced.md))                                                                                                                                                                         | Stremio calls it "The official addon for movie and series catalogs"; sources named are IMDB, TheTVDB, TheMovieDB and Fanart.tv ([addon page](https://v3-cinemeta.strem.io/), [addon listing](http://cinemeta.strem.io/stremio/v1)) |
| **TVMaze** — [api docs](https://tvmaze.com/api)                                                                                                           | Yes. `/lookup/shows?imdb=tt0944947`; match gives HTTP 301 to the show URL, else 404 ([docs](https://tvmaze.com/api))                                                        | `name`, `premiered` (year), `summary` (HTML to strip); TV only ([docs](https://tvmaze.com/api))                                                                                  | No key for the public API ([docs](https://tvmaze.com/api))                                                                                                | Free REST API, CC BY-SA with attribution and ShareAlike; "at least 20 calls every 10 seconds" per IP, 429 on excess; output cached 60 minutes; CORS enabled ([docs](https://tvmaze.com/api))                                                                                    |
| **TMDB** — [find-by-id](https://developer.themoviedb.org/reference/find-by-id)                                                                            | Yes. `GET /3/find/{external_id}?external_source=imdb_id`; IMDb is supported for movies, TV shows and people ([docs](https://developer.themoviedb.org/reference/find-by-id)) | `title`/`release_date`, `overview`, `vote_average` in `movie_results`/`tv_results`; rating is TMDB's, not IMDb's ([docs](https://developer.themoviedb.org/reference/find-by-id)) | API key required; the OpenAPI spec defines an `Authorization` bearer header ([docs](https://developer.themoviedb.org/reference/find-by-id))               | Free for non-commercial use with attribution; commercial use needs a licence; logo plus notice required ([FAQ](https://developer.themoviedb.org/docs/faq)). ~40 requests/second upper limit; respect 429 ([rate limiting](https://developer.themoviedb.org/docs/rate-limiting)) |
| **OMDb** — [omdbapi.com](https://www.omdbapi.com/)                                                                                                        | Yes. `i` = "A valid IMDb ID (e.g. tt1285016)" ([docs](https://www.omdbapi.com/))                                                                                            | `Title`, `Year`, `imdbRating`, `Plot`, plus `type=movie                                                                                                                          | series                                                                                                                                                    | episode` ([docs](https://www.omdbapi.com/))                                                                                                                                                                                                                                     | API key required in every request ([docs](https://www.omdbapi.com/))                                                                                                                                                               | Content "contributed and maintained by our users"; CC BY-NC 4.0; "not endorsed by or affiliated with IMDb.com" ([site footer](https://www.omdbapi.com/)) |
| **IMDb datasets** — [developer.imdb.com](https://developer.imdb.com/non-commercial-datasets)                                                              | Yes. `tconst` is the IMDb ID ([docs](https://developer.imdb.com/non-commercial-datasets))                                                                                   | `titleType`, `primaryTitle`, `startYear`, `averageRating`; no description column ([docs](https://developer.imdb.com/non-commercial-datasets))                                    | No key; gzipped TSV download from datasets.imdbws.com, refreshed daily ([docs](https://developer.imdb.com/non-commercial-datasets))                       | "personal and non-commercial use" only under IMDb terms ([docs](https://developer.imdb.com/non-commercial-datasets))                                                                                                                                                            |

## What fits this repo

- **Drop-in today:** another VidSrc domain. `buildEmbedUrl` already produces `/embed/movie/tt...` and
  `/embed/tv/tt...`, which match the [vidsrc.to docs](https://vidsrc.to/embed/movie) exactly. The app
  reads active domains from the vidsrc.domains directory at runtime ([providers.ts](../src/lib/providers.ts)),
  with no name-based gate: listing plus a live probe decides.
- **Already wired:** VidFast uses a custom path `/movie/{id}` for movies and `/tv/{id}/1/1` for TV
  ([providers.ts](../src/lib/providers.ts)), matching the [official endpoints](https://vidfast.vc/).
- **Small change:** SuperEmbed accepts IMDb IDs, so it needs only a custom `path` plus
  a host entry; it uses a query string, not path segments
  ([SuperEmbed](https://www.superembed.stream/)).
- **Needs an IMDb→TMDB mapping first:** VidLink and Videasy document TMDB IDs only
  ([VidLink](https://vidlink.pro/), [Videasy](https://www.videasy.to/docs)). TMDB find-by-id can
  supply that mapping, but it needs a key ([TMDB docs](https://developer.themoviedb.org/reference/find-by-id)),
  so these are not drop-ins for the current keyless server.
- **Host gate:** none by name. Trust comes from provenance (our cron-written
  provider list in KV or the curator's directory section, both TLS) plus a live
  per-request probe before redirect. Any other provider needs a `Provider` entry
  with the right path shape, not an allowlist edit.
- **TV default:** for providers with required season/episode, the existing `1/1` convention from the
  VidFast fallback can be reused ([providers.ts](../src/lib/providers.ts)).

## Added to the fallback tier (2026-12-11)

Four hosts answer an IMDb id and carry a usable liveness check. They need no
TMDB mapping and no path guesswork.

| Provider  | Movie URL                               | TV URL                     | Signal                                      |
| --------- | --------------------------------------- | -------------------------- | ------------------------------------------- |
| Ythd      | `https://ythd.org/embed/movie/{id}`     | `.../embed/tv/{id}/1/1`    | embed names `data-api="/vs_src.php?`        |
| Nontongo  | `https://nontongo.win/embed/movie/{id}` | `.../embed/tv/{id}/1/1`    | title renders; bogus id answers 404         |
| AutoEmbed | `https://autoembed.me/movie/imdb/{id}`  | `.../tv/imdb/{id}-1-1`     | player iframe; bogus id answers 404         |
| 2Embed.cc | `https://www.2embed.cc/embed/{id}`      | `.../embedtv/{id}&s=1&e=1` | title names the show; bogus id gets a shell |

All four answered 200 for `tt0133093` and `tt0903747`. Nontongo and AutoEmbed
answer 404 for a bogus id. They sit in the second fallback tier beside Nxsha,
2Embed and VidCore.

TMDB-only hosts checked on the same date were not usable. VidMario returns the
same generic page for a valid and a bogus ID. Videasy's player domain redirects
to a host that does not resolve, and its `.xyz` shell answers "error" for both
IDs. VidPlus answers 523. So this change adds no IMDb-to-TMDB lookup.

## VidSrc blocks the Worker (checked 2026-12-12)

`https://vidsrc.domains/` answers **403** to a Cloudflare Worker. So do the
active mirrors `vidsrc.sh`, `vidsrc2.ru` and `vidsrc.ir`. The block is Worker
egress, not a dead link: the same URLs answer 200 to a normal client.

The directory refresh therefore runs on a GitHub runner
([`refresh-providers.yml`](../.github/workflows/refresh-providers.yml)).
Twice a week it reads the directory, probes the hosts, writes
[`public/providers.json`](../public/providers.json), and commits it. The app
reads the file from raw GitHub, because a push made with the Actions token
does not always trigger the deploy.

Provider order in `loadProviders`:

1. a fresh stored list in KV;
2. a fresh `providers.json` on raw GitHub;
3. the live directory;
4. the last `providers.json` on raw GitHub;
5. `FALLBACK_DOMAINS` (seed only).

A stale stored list is ignored. An older writer put VidLink and VidZee in that
list, which demoted VidSrc from its own primary tier. A directory host accepts
403 (`Provider.allowForbidden`) because the user's browser is not on Worker
egress. The Cloudflare cron cannot refresh while the 403 holds; the GitHub
Action is the refresh path.

## AutoEmbed's player servers (checked 2026-11-27)

Source: the player config in `watch-v2.autoembed.app`'s JS bundle
(`common-48faf7daf3126862.js`). The site stores four arrays (movie, TV, anime,
and one more). About 50 distinct hosts, with language and "server" variants
reusing the same host.

| Host                                        | Server names on the site                             | ID AutoEmbed sends                          |
| ------------------------------------------- | ---------------------------------------------------- | ------------------------------------------- |
| `player.vidplus.pro`, `player2.vidplus.pro` | Premium, V2                                          | TMDB                                        |
| `player.videasy.to`                         | 4K, Max (anime)                                      | TMDB / AniList                              |
| `vidlink.pro`                               | Echo                                                 | TMDB / AniList                              |
| `vidfast.vc`                                | Vidfast                                              | TMDB                                        |
| `nxsha.space`                               | Nxsha, Prime, Netflix, Hotstar, and 10 language rows | TMDB                                        |
| `vixsrc.to`                                 | Vidpro, Italy                                        | TMDB                                        |
| `ythd.org`                                  | Max                                                  | TMDB                                        |
| `vidsuper.net`                              | Super                                                | TMDB                                        |
| `vidcore.net`                               | Vidcore                                              | TMDB                                        |
| `vidrock.net`                               | Rock                                                 | TMDB                                        |
| `vidnest.fun`                               | Vidnest, VN DUB, VN SUB                              | TMDB / AniList                              |
| `cinemaos.tech`                             | Cinemaos                                             | TMDB                                        |
| `2embed.stream`                             | 2Embed                                               | TMDB                                        |
| `moviesapi.to`                              | Bravo                                                | TMDB                                        |
| `111movies.net`                             | 111                                                  | TMDB                                        |
| `flicky.host`                               | Flicky                                               | TMDB                                        |
| `frembed.hair`                              | French                                               | TMDB                                        |
| `superflixapi.lifestyle`                    | Jade                                                 | TMDB                                        |
| `rozgarlelo.modiplay.xyz`                   | Mplay                                                | TMDB                                        |
| `nhdapi.com`                                | NHD                                                  | TMDB                                        |
| `peachify.top`                              | Peachify                                             | TMDB                                        |
| `www.nontongo.win`                          | Tongo                                                | TMDB                                        |
| `www.vidking.net`                           | Vidking                                              | TMDB                                        |
| `www.rivestream.app`                        | Rive                                                 | TMDB                                        |
| `primesrc.me`                               | Primesrc                                             | IMDb (movie), TMDB (TV)                     |
| `play.xpass.top`                            | Xpass                                                | IMDb                                        |
| `autoembed.cc`                              | Asia                                                 | MAL                                         |
| `/api/hdmovies/embed`                       | Hdmovies                                             | IMDb, but a proxy on AutoEmbed's own origin |

The ID column is what AutoEmbed sends, not what this app sends. This app sends
the IMDb id. The hosts marked TMDB also answered an IMDb id in the tests below.

### What this means for this repo

- **Two kinds of provider.** A _directory_ publishes live mirror domains, so a
  domain move needs no code edit (VidSrc, VidFast). A _multi-source host_ keeps
  several sources inside its own player, so one dead CDN link is its problem,
  not ours (VidSrc, Nxsha, 2Embed). Only these two kinds survive link expiry
  and blocks without a code change.
- **VidFast mirrors are read at runtime.** `parseMirrorOrigins` reads the bare
  origin links from `vidfast.domains`; an unreachable page keeps the hardcoded
  `vidfast.vc`. The list holds one domain today.
- **AutoEmbed's watch site is not wired.** It cannot be linked. `Play Now` posts
  to `/api/watch/start`, which sets a signed `watch_session` cookie, then opens
  the client route `/watch/movie`. The id never appears in the URL, and a
  direct GET of that route answers 404. The video itself comes from the
  third-party hosts in the table above. The `/movie/imdb/{id}` embed wrapper is
  a separate path and is now a static fallback.
- **Almost all of them take a TMDB id.** This repo resolves to IMDb, and the
  reverse map needs the TMDB key that the repo does not use. Those hosts are
  not drop-ins.
- **Verified with an IMDb id:** `nxsha.space`, `2embed.stream`, and
  `vidcore.net`, for both movie and TV. A valid title appears in the body; a
  bogus id does not. All three are static fallbacks after VidLink and VidZee.
- **Not added:** `cinemaos.tech` answers IMDb for movies but showed no per-title
  signal for TV. `play.xpass.top` and `primesrc.me` return the same shell for a
  bogus id.
- **Checked and unreachable on this date:** `vidsuper.net`, `player.videasy.to`,
  and `www.vidking.net` failed DNS; `peachify.top` returned 523;
  `player.vidplus.pro` timed out; `vixsrc.to` and `moviesapi.to` returned a
  Cloudflare challenge; `nhdapi.com` timed out.

## Gaps / needs validation

- The rendered `vidfast.vc` docs page returned only the site title when fetched directly (404 at
  `/docs`). Endpoint shapes above come from the provider's indexed official documentation page;
  re-check them in a browser before relying on them.
- `vidsrc.domains` and `vidsrc.me` returned transport errors. The current live domain list and the
  health of individual mirrors were **not** verified. Only vidsrc.to's docs were read.
- No provider above publishes a clear licence to embed its catalogue. The vidsrc.to DMCA statement
  is the provider's own claim, not a legal opinion. Legal status is unconfirmed for all six.
- IMDb-ID support for VidLink and Videasy is **unvalidated**; their docs mention TMDB IDs only.
- SuperEmbed's JSON example uses a numeric IMDb ID (`id=10872600`); `tt`-prefixed IDs are shown only
  for the iframe. JSON-API ID format is unvalidated.
- None of the embed docs state the HTTP status returned for an unknown or expired ID. The repo's
  GET-probe success check ([providers.ts](../src/lib/providers.ts)) may select a provider that returns 200
  for a missing title.
- No live provider API was called during this research; only public documentation pages were fetched.
