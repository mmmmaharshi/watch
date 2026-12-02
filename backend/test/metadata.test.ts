import { assert, describe, it } from "@effect/vitest";
import { assertInstanceOf } from "@effect/vitest/utils";
import { Duration, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Cache } from "../src/cache";
import { Http, HttpError } from "../src/http";
import type { HttpShape } from "../src/http";
import { Metadata, MetadataMissing } from "../src/metadata";

const CINEMETA = "https://v3-cinemeta.strem.io";

const MATRIX = {
  meta: { name: "The Matrix", year: "1999", imdbRating: "8.7", description: "Neo." },
};

const withStub = (getText: HttpShape["getText"]) =>
  Metadata.layer.pipe(Layer.provide(Cache.layer(10)), Layer.provide(Http.stubLayer(getText)));

const json = (body: unknown) => Effect.succeed(JSON.stringify(body));
const notFound = (url: string) => Effect.fail(new HttpError({ url, status: 404 }));
const transient = (url: string) => Effect.fail(new HttpError({ url }));

// Cinemeta misses on both kinds; TVMaze answers with the given show.
const cinemetaMisses =
  (show: unknown): HttpShape["getText"] =>
  (url) =>
    url.includes("cinemeta") ? notFound(url) : json(show);

const strictCacheText: HttpShape["getText"] = (url) => {
  if (url.includes("/meta/movie/")) {
    return json(MATRIX);
  }
  if (url.includes("/meta/series/")) {
    return notFound(url);
  }
  return json({ name: "The Approval Matrix", premiered: "2014-01-01" });
};

// Cinemeta answers tt2661044 twice: a "Yellowknife" movie stub with no year,
// and the series record holding The 100's episodes.
const stubMovieText: HttpShape["getText"] = (url) =>
  url.includes("/meta/series/")
    ? json({
        meta: {
          name: "The 100",
          year: "2014–2020",
          imdbRating: "7.5",
          videos: [{ id: "tt2473624" }, { id: "tt2473626" }],
        },
      })
    : json({ meta: { name: "Yellowknife", year: "", releaseInfo: "2002", imdbRating: "7.5" } });

// tt13968252: a "Manners of Dying" movie stub with no own year beside the
// "Eyes of Wakanda" series record with 4 episodes.
const eyesStubText: HttpShape["getText"] = (url) =>
  url.includes("/meta/series/")
    ? json({
        meta: {
          name: "Eyes of Wakanda",
          year: "2025",
          releaseInfo: "2025",
          imdbRating: "6.2",
          description: "Wakandan warriors.",
          videos: [{ id: "tt1" }, { id: "tt2" }, { id: "tt3" }, { id: "tt4" }],
        },
      })
    : json({
        meta: { name: "Manners of Dying", year: "", releaseInfo: "2004", imdbRating: "6.2" },
      });

const namedSeriesText: HttpShape["getText"] = (url) =>
  url.includes("/meta/series/")
    ? json({ meta: { name: "Some Show", year: "2020" } })
    : json(MATRIX);

// Both kinds prove themselves: a series with episodes and a movie with a year.
const bothLookReal =
  (root: string): HttpShape["getText"] =>
  (url) => {
    if (url.includes("wikidata")) {
      return json({
        results: { bindings: [{ root: { value: `http://www.wikidata.org/entity/${root}` } }] },
      });
    }
    return url.includes("/meta/series/")
      ? json({ meta: { name: "The 100", year: "2014–2020", videos: [{ id: "tt1" }] } })
      : json({ meta: { name: "Yellowknife", year: "2002", imdbRating: "7.5" } });
  };

// A hinted movie whose own record is a stub, beside a real series record.
const hintedStubText: HttpShape["getText"] = (url) =>
  url.includes("/meta/series/")
    ? json({ meta: { name: "The 100", year: "2014–2020", videos: [{ id: "tt1" }] } })
    : json({ meta: { name: "Yellowknife", year: "", releaseInfo: "2002" } });

const brokenWikiText: HttpShape["getText"] = (url) =>
  url.includes("wikidata") ? notFound(url) : bothLookReal("Q5398426")(url);

// Neither record proves itself: no episodes on the series, no year on the movie.
const neitherProvesText =
  (root: string): HttpShape["getText"] =>
  (url) =>
    url.includes("wikidata")
      ? json({
          results: { bindings: [{ root: { value: `http://www.wikidata.org/entity/${root}` } }] },
        })
      : url.includes("/meta/series/")
        ? json({ meta: { name: "The 100", year: "2014–2020" } })
        : json({ meta: { name: "Yellowknife", year: "", releaseInfo: "2002" } });

// The series missed, so the stub movie is all Cinemeta has.
const missedSeriesText: HttpShape["getText"] = (url) =>
  url.includes("wikidata")
    ? json({
        results: { bindings: [{ root: { value: "http://www.wikidata.org/entity/Q5398426" } }] },
      })
    : url.includes("/meta/series/")
      ? notFound(url)
      : json({ meta: { name: "Yellowknife", year: "", releaseInfo: "2002" } });

const slowWikiText: HttpShape["getText"] = (url) =>
  url.includes("wikidata") ? Effect.never : bothLookReal("Q5398426")(url);

describe("Metadata", () => {
  it.effect("a preferred kind answers without asking the other kind", () => {
    const asked: Array<string> = [];
    const getText: HttpShape["getText"] = (url) => {
      asked.push(url);
      return json({ meta: { name: "Breaking Bad", year: "2008", videos: [{ id: "tt1" }] } });
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt0903747", "tv");
      assert.deepStrictEqual(meta, { type: "tv", name: "Breaking Bad", year: "2008" });
      assert.deepStrictEqual(asked, [`${CINEMETA}/meta/series/tt0903747.json`]);
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a preferred kind asks the other kind when the first misses", () => {
    const asked: Array<string> = [];
    const getText: HttpShape["getText"] = (url) => {
      asked.push(url);
      return url.includes("/meta/series/") ? notFound(url) : json(MATRIX);
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt0133093", "tv");
      assert.strictEqual(meta.type, "movie");
      assert.strictEqual(meta.name, "The Matrix");
      assert.strictEqual(meta.rating, "8.7");
      assert.strictEqual(asked.length, 2);
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a strict TV pick asks TVMaze before the movie catalog", () => {
    const asked: Array<string> = [];
    const getText: HttpShape["getText"] = (url) => {
      asked.push(url);
      if (url.includes("/meta/series/")) {
        return notFound(url);
      }
      if (url.includes("/meta/movie/")) {
        return json({ meta: { name: "After Work", year: "2015" } });
      }
      return json({ name: "The Approval Matrix", premiered: "2014-01-01" });
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt3959436", "tv", true);
      assert.deepStrictEqual(meta, { type: "tv", name: "The Approval Matrix", year: "2014" });
      assert.isFalse(asked.some((url) => url.includes("/meta/movie/")));
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a strict kind keeps the requested type when the other catalog has the name", () => {
    const asked: Array<string> = [];
    const getText: HttpShape["getText"] = (url) => {
      asked.push(url);
      return url.includes("/meta/movie/") ? json(MATRIX) : notFound(url);
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt0133093", "tv", true);
      assert.strictEqual(meta.type, "tv");
      assert.strictEqual(meta.name, "The Matrix");
      assert.strictEqual(meta.rating, "8.7");
      assert.isTrue(asked.some((url) => url.includes("/meta/movie/")));
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a strict kind does not read the auto cache", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const auto = yield* metadata.resolve("tt0133093");
      assert.strictEqual(auto.type, "movie");
      const strict = yield* metadata.resolve("tt0133093", "tv", true);
      assert.strictEqual(strict.type, "tv");
      assert.strictEqual(strict.name, "The Approval Matrix");
    }).pipe(Effect.provide(withStub(strictCacheText)));
  });

  it.effect("a series that lists episodes wins over a stub movie record", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044");
      assert.deepStrictEqual(meta, { type: "tv", name: "The 100", year: "2014", rating: "7.5" });
    }).pipe(Effect.provide(withStub(stubMovieText)));
  });

  // Cinemeta answers tt13968252 twice: a "Manners of Dying" movie stub with
  // no own year, and the "Eyes of Wakanda" series record with 4 episodes.
  it.effect("an untyped lookup picks Eyes of Wakanda over its movie stub", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt13968252", undefined, false);
      assert.deepStrictEqual(meta, {
        type: "tv",
        name: "Eyes of Wakanda",
        year: "2025",
        rating: "6.2",
        description: "Wakandan warriors.",
      });
    }).pipe(Effect.provide(withStub(eyesStubText)));
  });

  it.effect("a movie with its own year beats a series record that lists no episodes", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt0133093");
      assert.strictEqual(meta.type, "movie");
      assert.strictEqual(meta.name, "The Matrix");
    }).pipe(Effect.provide(withStub(namedSeriesText)));
  });

  it.effect("when both kinds look real, Wikidata picks the movie", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044");
      assert.strictEqual(meta.type, "movie");
      assert.strictEqual(meta.name, "Yellowknife");
    }).pipe(Effect.provide(withStub(bothLookReal("Q11424"))));
  });

  it.effect("when both kinds look real, Wikidata picks the series", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044");
      assert.strictEqual(meta.type, "tv");
      assert.strictEqual(meta.name, "The 100");
    }).pipe(Effect.provide(withStub(bothLookReal("Q5398426"))));
  });

  it.effect("a Wikidata failure keeps the Cinemeta answer", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044");
      assert.strictEqual(meta.type, "tv");
      assert.strictEqual(meta.name, "The 100");
    }).pipe(Effect.provide(withStub(brokenWikiText)));
  });

  it.effect("a hinted movie gives way to a series record that lists episodes", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044", "movie");
      assert.strictEqual(meta.type, "tv");
      assert.strictEqual(meta.name, "The 100");
    }).pipe(Effect.provide(withStub(hintedStubText)));
  });

  it.effect("a hinted kind with no proof asks Wikidata before the stub names it", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044", "movie");
      assert.strictEqual(meta.type, "tv");
      assert.strictEqual(meta.name, "The 100");
    }).pipe(Effect.provide(withStub(neitherProvesText("Q5398426"))));
  });

  it.effect("when neither kind proves itself, Wikidata decides", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044");
      assert.strictEqual(meta.type, "movie");
      assert.strictEqual(meta.name, "Yellowknife");
    }).pipe(Effect.provide(withStub(neitherProvesText("Q11424"))));
  });

  it.effect("a Wikidata answer for a kind that missed keeps the record we hold", () => {
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044");
      assert.strictEqual(meta.type, "movie");
      assert.strictEqual(meta.name, "Yellowknife");
    }).pipe(Effect.provide(withStub(missedSeriesText)));
  });

  it.effect("a Wikidata answer slower than 2 s falls back to Cinemeta", () =>
    Effect.gen(function* () {
      const metadata = yield* Metadata;
      const fiber = yield* metadata.resolve("tt2661044").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust(Duration.millis(2001));
      const meta = yield* Fiber.join(fiber);
      assert.strictEqual(meta.type, "tv");
    }).pipe(Effect.provide(withStub(slowWikiText))),
  );

  it.effect("an answer that proves itself asks no third party", () => {
    const asked: Array<string> = [];
    const getText: HttpShape["getText"] = (url) => {
      asked.push(url);
      return stubMovieText(url);
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt2661044");
      assert.strictEqual(meta.name, "The 100");
      assert.isFalse(asked.some((url) => url.includes("wikidata")));
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("TVMaze answers when both Cinemeta kinds miss", () => {
    const getText = cinemetaMisses({ name: "X", premiered: "2020-05-01", summary: "Y" });
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt0000001");
      assert.deepStrictEqual(meta, { type: "tv", name: "X", year: "2020", description: "Y" });
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("HTML is stripped from a TVMaze summary", () => {
    const getText = cinemetaMisses({
      name: "X",
      premiered: "2020-05-01",
      summary: "<p>Neo <b>lives</b>.</p>",
    });
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const meta = yield* metadata.resolve("tt0000001");
      assert.strictEqual(meta.description, "Neo lives.");
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a resolved title is cached", () => {
    let cinemetaCalls = 0;
    const getText: HttpShape["getText"] = (url) => {
      if (url.startsWith(CINEMETA)) {
        cinemetaCalls++;
      }
      return json(MATRIX);
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const first = yield* metadata.resolve("tt0133093");
      const second = yield* metadata.resolve("tt0133093");
      assert.deepStrictEqual(second, first);
      // One call per kind on the first resolve, none on the cached one.
      assert.strictEqual(cinemetaCalls, 2);
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a verified miss is cached", () => {
    let cinemetaCalls = 0;
    const getText: HttpShape["getText"] = (url) => {
      if (url.includes("cinemeta")) {
        cinemetaCalls++;
      }
      return notFound(url);
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const first = yield* metadata.resolve("tt9999999").pipe(Effect.flip);
      const second = yield* metadata.resolve("tt9999999").pipe(Effect.flip);
      assertInstanceOf(first, MetadataMissing);
      assertInstanceOf(second, MetadataMissing);
      // One call per kind on the first resolve, none on the cached one.
      assert.strictEqual(cinemetaCalls, 2);
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a transient failure is not cached", () => {
    let cinemetaCalls = 0;
    const getText: HttpShape["getText"] = (url) => {
      if (url.startsWith(CINEMETA)) {
        cinemetaCalls++;
        return transient(url);
      }
      return notFound(url);
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const first = yield* metadata.resolve("tt9999999").pipe(Effect.flip);
      const second = yield* metadata.resolve("tt9999999").pipe(Effect.flip);
      assertInstanceOf(first, MetadataMissing);
      assertInstanceOf(second, MetadataMissing);
      // Both resolves hit Cinemeta because the miss was not cached.
      assert.strictEqual(cinemetaCalls, 4);
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a stale answer returns while upstream fails, then expires", () => {
    let failUpstream = false;
    const getText: HttpShape["getText"] = (url) => (failUpstream ? transient(url) : json(MATRIX));
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const first = yield* metadata.resolve("tt0133093");
      failUpstream = true;
      yield* TestClock.adjust(Duration.millis(61_000));
      // Past the fresh minute but inside the stale hour: the cached answer
      // returns even though every upstream call now fails. The daemon refresh
      // fails transiently behind it without clobbering the entry.
      const second = yield* metadata.resolve("tt0133093");
      assert.deepStrictEqual(second, first);
      yield* TestClock.adjust(Duration.hours(1));
      // Past the stale hour the entry is gone, so the lookup retries upstream.
      const third = yield* metadata.resolve("tt0133093").pipe(Effect.flip);
      assertInstanceOf(third, MetadataMissing);
    }).pipe(Effect.provide(withStub(getText)));
  });

  it.effect("a verified miss is cached for three minutes", () => {
    let cinemetaCalls = 0;
    const getText: HttpShape["getText"] = (url) => {
      if (url.includes("cinemeta")) {
        cinemetaCalls++;
      }
      return notFound(url);
    };
    return Effect.gen(function* () {
      const metadata = yield* Metadata;
      const first = yield* metadata.resolve("tt9999999").pipe(Effect.flip);
      assertInstanceOf(first, MetadataMissing);
      yield* TestClock.adjust(Duration.millis(179_000));
      const second = yield* metadata.resolve("tt9999999").pipe(Effect.flip);
      assertInstanceOf(second, MetadataMissing);
      // Still inside the miss window: one call per kind on the first resolve.
      assert.strictEqual(cinemetaCalls, 2);
      yield* TestClock.adjust(Duration.millis(2000));
      const third = yield* metadata.resolve("tt9999999").pipe(Effect.flip);
      assertInstanceOf(third, MetadataMissing);
      // Past 180 s the miss is forgotten and the lookup retries.
      assert.strictEqual(cinemetaCalls, 4);
    }).pipe(Effect.provide(withStub(getText)));
  });
});
