import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { CINEMETA_HOST, TVMAZE_HOST } from "../../src/consts";
import { isImdbId } from "../../src/lib/parse-input";
import type { ContentType, Mutable } from "../../src/lib/types";
import { Kind as MediaKind } from "../../src/lib/types";
import { yearOf } from "../../src/lib/year";
import { Cache } from "./cache";
import { Http } from "./http";
import { askWikidata } from "./wikidata";

// Metadata failures are one of the five tagged errors from decision #38.
export class MetadataMissing extends Schema.TaggedError<MetadataMissing>()("MetadataMissing", {
  id: Schema.String,
}) {}

const TitleMeta = Schema.Struct({
  type: MediaKind,
  name: Schema.String,
  year: Schema.optional(Schema.String),
  rating: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
});
export type TitleMeta = typeof TitleMeta.Type;

const CachedMeta = Schema.fromJsonString(TitleMeta);

// Stale-while-revalidate envelope: the entry outlives its freshness so a
// slow upstream never blocks a resolve.
const StoredMeta = Schema.Struct({ meta: TitleMeta, storedAt: Schema.Number });
const CachedStored = Schema.fromJsonString(StoredMeta);

// Upstream bodies are untrusted, so only the fields we read are declared.
const CinemetaBody = Schema.Struct({
  meta: Schema.optional(
    Schema.Struct({
      name: Schema.optional(Schema.Unknown),
      year: Schema.optional(Schema.Unknown),
      releaseInfo: Schema.optional(Schema.Unknown),
      imdbRating: Schema.optional(Schema.Unknown),
      description: Schema.optional(Schema.Unknown),
      videos: Schema.optional(Schema.Array(Schema.Unknown)),
    }),
  ),
});

const TVMazeShow = Schema.Struct({
  name: Schema.optional(Schema.Unknown),
  premiered: Schema.optional(Schema.Unknown),
  summary: Schema.optional(Schema.Unknown),
});

export interface MetadataShape {
  readonly resolve: (
    id: string,
    preferred?: ContentType,
    strict?: boolean,
  ) => Effect.Effect<TitleMeta, MetadataMissing>;
}

const REQUEST_TIMEOUT_MS = 5000;
const WIKIDATA_TYPE_MS = 2000;
const FRESH_TTL_MS = 60_000;
const STALE_TTL_MS = 3_600_000;
const MISS_TTL_MS = 180_000;

// P31 is the item class. Film (Q11424) and series (Q5398426) items often sit
// under a subclass — miniseries, anime series — so the P279* walk is required.
// The ORDER BY keeps a contradictory item on one answer instead of a coin flip.
const typeQuery = (id: string): string =>
  `SELECT ?root WHERE { ?item wdt:P345 "${id}" ; wdt:P31 ?type . ` +
  "?type wdt:P279* ?root . VALUES ?root { wd:Q11424 wd:Q5398426 } } " +
  "ORDER BY ?root LIMIT 1";

// Cinemeta's own two kinds, before the app's movie/tv vocabulary.
type CinemetaKind = "movie" | "series";

const toContentType = (kind: CinemetaKind): ContentType => (kind === "series" ? "tv" : "movie");

const toCinemeta = (type: ContentType): CinemetaKind => (type === "tv" ? "series" : "movie");

interface KindResult {
  readonly meta: TitleMeta | null;
  readonly transient: boolean;
  /** The series record lists episodes; always false for a movie. */
  readonly hasEpisodes: boolean;
  /** The record carried its own `year`; Cinemeta's stubs leave it empty. */
  readonly hasOwnYear: boolean;
}

const MISS: KindResult = {
  meta: null,
  transient: false,
  hasEpisodes: false,
  hasOwnYear: false,
};

// A record proves its kind when it says what it is: a series lists episodes, a
// movie carries its own year. Cinemeta's stubs do neither.
const proves = (kind: CinemetaKind, result: KindResult): boolean =>
  result.meta !== null && (kind === "series" ? result.hasEpisodes : result.hasOwnYear);

const miss = (transient: boolean): KindResult => ({ ...MISS, transient });

const otherKind = (kind: CinemetaKind): CinemetaKind => (kind === "series" ? "movie" : "series");

// Prefer the series record when there is one: that is the kind whose stub
// records Cinemeta gets wrong.
const withSeriesFirst = (series: KindResult, movie: KindResult): KindResult =>
  series.meta !== null ? series : movie;

export class Metadata extends Context.Service<Metadata, MetadataShape>()("watch/backend/Metadata") {
  static readonly layer: Layer.Layer<Metadata, never, Cache | Http> = Layer.effect(
    Metadata,
    Effect.gen(function* () {
      const http = yield* Http;
      const cache = yield* Cache;

      const fetchKind = (kind: CinemetaKind, id: string) =>
        http.getJson(`${CINEMETA_HOST}/meta/${kind}/${id}.json`, CinemetaBody).pipe(
          Effect.map((body): KindResult => {
            const m = body.meta;
            if (m === undefined || typeof m.name !== "string" || m.name === "") {
              return MISS;
            }
            const year = yearOf(m.year) ?? yearOf(m.releaseInfo);
            const meta: Mutable<TitleMeta> = {
              type: toContentType(kind),
              name: m.name,
            };
            if (year !== undefined) {
              meta.year = year;
            }
            if (typeof m.imdbRating === "string") {
              meta.rating = m.imdbRating;
            }
            if (typeof m.description === "string") {
              meta.description = m.description;
            }
            return {
              meta,
              transient: false,
              hasEpisodes: kind === "series" && (m.videos?.length ?? 0) > 0,
              hasOwnYear: yearOf(m.year) !== undefined,
            };
          }),
          // A non-ok status is a verified miss; a network or parse failure is not.
          Effect.catchTag("HttpError", (error) => Effect.succeed(miss(error.status === undefined))),
          Effect.timeoutOption(Duration.millis(REQUEST_TIMEOUT_MS)),
          Effect.map(Option.getOrElse((): KindResult => miss(true))),
        );

      // The deciding vote when Cinemeta cannot prove a kind. A miss, a slow
      // answer or an error leaves the heuristic in charge, so the lookup never
      // fails here.
      const wikidataKind = (id: string) =>
        Effect.gen(function* () {
          if (!isImdbId(id)) {
            return null;
          }
          const answer = yield* askWikidata(http, typeQuery(id), "root").pipe(
            Effect.timeoutOption(Duration.millis(WIKIDATA_TYPE_MS)),
            Effect.catchTag("HttpError", () => Effect.succeed(Option.none())),
          );
          const root = Option.isSome(answer) ? answer.value : undefined;
          if (root === "http://www.wikidata.org/entity/Q11424") {
            return "movie";
          }
          return root === "http://www.wikidata.org/entity/Q5398426" ? "tv" : null;
        });

      // A declared type is the caller's strongest signal, so the preferred
      // record wins as soon as it proves itself. A record that lists episodes
      // outranks a stub even against the hint; with neither proof, Wikidata
      // decides before a stub can name the result. Two waves at most: the
      // hinted catalog, then the other catalog beside Wikidata.
      const preferKind = (id: string, preferred: ContentType) =>
        Effect.gen(function* () {
          const kind = toCinemeta(preferred);
          const first = yield* fetchKind(kind, id);
          if (first.meta === null) {
            const second = yield* fetchKind(otherKind(kind), id);
            if (second.meta !== null) {
              return { meta: second.meta, transient: first.transient || second.transient };
            }
            return { meta: yield* fetchTVMaze(id), transient: first.transient || second.transient };
          }
          if (proves(kind, first)) {
            return { meta: first.meta, transient: first.transient };
          }
          const [other, knownKind] = yield* Effect.all(
            [fetchKind(otherKind(kind), id), wikidataKind(id)],
            { concurrency: "unbounded" },
          );
          const transient = first.transient || other.transient;
          if (proves(otherKind(kind), other)) {
            return { meta: other.meta, transient };
          }
          if (knownKind !== null && knownKind !== preferred && other.meta !== null) {
            return { meta: other.meta, transient };
          }
          return { meta: first.meta, transient };
        });

      // Cinemeta keeps a stub movie record for some series ids: tt2661044
      // answers "Yellowknife" (2002) as a movie while the series record holds
      // The 100's episodes. Wave 1 asks both kinds in parallel. A record that
      // proves itself wins outright, and a miss on one side leaves nothing to
      // disambiguate, so Wikidata is skipped in both cases. Only records that
      // disagree need wave 2: Wikidata picks the kind while TVMaze answers
      // beside it, naming the result when neither record proves itself and
      // Wikidata stays silent.
      const bothKinds = (id: string) =>
        Effect.gen(function* () {
          const [series, movie] = yield* Effect.all(
            [fetchKind("series", id), fetchKind("movie", id)],
            { concurrency: "unbounded" },
          );
          const transient = series.transient || movie.transient;
          const seriesProves = proves("series", series);
          const movieProves = proves("movie", movie);
          if (seriesProves !== movieProves) {
            return { meta: seriesProves ? series.meta : movie.meta, transient };
          }
          if (series.meta === null && movie.meta === null) {
            return { meta: yield* fetchTVMaze(id), transient };
          }
          if (series.meta === null || movie.meta === null) {
            return { meta: series.meta ?? movie.meta, transient };
          }
          const [knownKind, fallback] = yield* Effect.all([wikidataKind(id), fetchTVMaze(id)], {
            concurrency: "unbounded",
          });
          if (knownKind === "tv") {
            return { meta: series.meta, transient };
          }
          if (knownKind === "movie") {
            return { meta: movie.meta, transient };
          }
          if (!seriesProves && !movieProves && fallback !== null) {
            return { meta: fallback, transient };
          }
          // No answer, or an answer for the kind that missed: keep the series
          // record when there is one, because the movie side is the stub.
          return { meta: withSeriesFirst(series, movie).meta, transient };
        });

      const fetchTVMaze = (id: string) =>
        Effect.gen(function* () {
          const show = yield* http
            .getJson(`${TVMAZE_HOST}/lookup/shows?imdb=${id}`, TVMazeShow)
            .pipe(
              Effect.timeoutOption(Duration.millis(REQUEST_TIMEOUT_MS)),
              Effect.catchTag("HttpError", () =>
                Effect.succeed(Option.none<typeof TVMazeShow.Type>()),
              ),
            );
          if (Option.isNone(show)) {
            return null;
          }
          const m = show.value;
          if (typeof m.name !== "string") {
            return null;
          }
          const year = yearOf(m.premiered);
          const summary =
            typeof m.summary === "string" ? m.summary.replaceAll(/<[^>]*>/g, "").trim() : undefined;
          const meta: Mutable<TitleMeta> = { type: "tv", name: m.name };
          if (year !== undefined) {
            meta.year = year;
          }
          if (summary !== undefined) {
            meta.description = summary;
          }
          return meta;
        });

      // Positive answers stay fresh for a minute and serve stale for an hour:
      // a stale hit answers at once while a daemon refreshes behind it. A
      // verified miss is cached separately for three minutes; a transient
      // failure is never cached. KV expiry floors at 60 s, so every TTL here
      // survives the floor. Still 2 cache reads per resolve (meta, miss).
      const remember = (cacheKind: ContentType | "any", id: string, meta: TitleMeta) =>
        Effect.gen(function* () {
          const storedAt = yield* Clock.currentTimeMillis;
          return yield* cache.set(
            `meta:${cacheKind}:${id}`,
            Schema.encodeSync(CachedStored)({ meta, storedAt }),
            STALE_TTL_MS,
          );
        });

      // A cache entry is our own JSON; a decode failure reads as a miss.
      // Entries written before the envelope carry no timestamp and count as
      // stale, so one background refresh replaces them.
      const recall = (
        cacheKind: ContentType | "any",
        id: string,
      ): Effect.Effect<Option.Option<{ readonly meta: TitleMeta; readonly stale: boolean }>> =>
        Effect.gen(function* () {
          const value = yield* cache.get(`meta:${cacheKind}:${id}`);
          if (Option.isNone(value)) {
            return Option.none();
          }
          const stored = Schema.decodeUnknownOption(CachedStored)(value.value);
          if (Option.isSome(stored)) {
            const stale = (yield* Clock.currentTimeMillis) - stored.value.storedAt > FRESH_TTL_MS;
            return Option.some({ meta: stored.value.meta, stale });
          }
          const legacy = Schema.decodeUnknownOption(CachedMeta)(value.value);
          return Option.isNone(legacy)
            ? Option.none()
            : Option.some({ meta: legacy.value, stale: true });
        });

      // A strict pick trusts the hint: the requested catalog, then TVMaze for
      // a series (a TVMaze answer is always a series), then the other catalog
      // relabeled. TVMaze never names a strict movie.
      const strictKind = (id: string, preferred: ContentType) =>
        Effect.gen(function* () {
          const kind = toCinemeta(preferred);
          const first = yield* fetchKind(kind, id);
          if (first.meta !== null) {
            return { meta: first.meta, transient: first.transient };
          }
          const fallback = preferred === "movie" ? null : yield* fetchTVMaze(id);
          if (fallback !== null) {
            return { meta: fallback, transient: first.transient };
          }
          const other = yield* fetchKind(otherKind(kind), id);
          if (other.meta !== null) {
            const meta = { ...other.meta, type: preferred };
            return { meta, transient: first.transient || other.transient };
          }
          return { meta: null, transient: first.transient || other.transient };
        });

      // One fresh lookup with no cache reads: every path above attempts
      // TVMaze at most once, so the caller never retries it.
      const refresh = (
        id: string,
        preferred: ContentType | undefined,
        strict: boolean,
        cacheKind: ContentType | "any",
      ) =>
        Effect.gen(function* () {
          const fetched =
            preferred === undefined
              ? yield* bothKinds(id)
              : strict
                ? yield* strictKind(id, preferred)
                : yield* preferKind(id, preferred);
          if (fetched.meta !== null) {
            yield* remember(cacheKind, id, fetched.meta);
            return fetched.meta;
          }
          if (!fetched.transient) {
            yield* cache.set(`miss:${cacheKind}:${id}`, "1", MISS_TTL_MS);
          }
          return yield* new MetadataMissing({ id });
        });

      const resolve = Effect.fnUntraced(function* (
        id: string,
        preferred?: ContentType,
        strict: boolean = false,
      ) {
        const cacheKind = preferred ?? "any";
        const cached = yield* recall(cacheKind, id);
        if (Option.isSome(cached)) {
          if (cached.value.stale) {
            // No waitUntil here: answer from cache now, refresh behind it.
            // shortcut: concurrent resolves of one hot stale key refresh
            // together; add a single-flight gate when that shows up.
            yield* Effect.forkDetach(refresh(id, preferred, strict, cacheKind).pipe(Effect.ignore));
          }
          return cached.value.meta;
        }
        if (Option.isSome(yield* cache.get(`miss:${cacheKind}:${id}`))) {
          return yield* new MetadataMissing({ id });
        }
        return yield* refresh(id, preferred, strict, cacheKind);
      });

      return Metadata.of({ resolve });
    }),
  );
}
