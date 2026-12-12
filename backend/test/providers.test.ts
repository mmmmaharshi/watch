import { assert, describe, it } from "@effect/vitest";
import { Clock, Deferred, Effect, Fiber, Layer, Option, Ref, Schema } from "effect";
import { Cache } from "../src/cache";
import { Http, HttpError } from "../src/http";
import type { HttpShape } from "../src/http";
import { ProviderList } from "../src/provider-list";
import {
  AUTOEMBED,
  DIRECTORY_URL,
  NONTONGO,
  NXSHA,
  PROVIDERS_FILE_URL,
  TWOEMBED,
  TWOEMBED_CC,
  VIDCORE,
  VIDFAST,
  VIDFAST_DIRECTORY_URL,
  VIDLINK,
  VIDZEE,
  YTHD,
  buildEmbedUrl,
  parseActiveDomains,
  parseMirrorOrigins,
} from "../../src/lib/providers";
import type { Provider, ProvidersFile } from "../../src/lib/providers";
import { Kind } from "../../src/lib/types";
import {
  PROVIDERS_STALE_MS,
  Providers,
  SELECT_TIMEOUT_MS,
  TIER_TIMEOUT_MS,
} from "../src/providers";
import type { ProvidersShape } from "../src/providers";
import type { ContentType } from "../../src/lib/types";
import { TestClock } from "effect/testing";

const embeds = (base: string, type: ContentType = "movie", id = "tt1") =>
  `${base}/embed/${type}/${id}`;
const VIDLINK_BODY = "<html>tmdb vidlink</html>";
const VIDZEE_BODY = "<html>tmdb vidzee</html>";
const YTHD_BODY = '<html><div data-api="/vs_src.php?type=movie"></div></html>';
const AUTOEMBED_BODY =
  '<iframe id="player_iframe" src="https://player.autoembed.me/embed/movie/tt1"></iframe>';
const probeUrl = (provider: Provider, type: ContentType = "movie", id = "tt1") =>
  buildEmbedUrl(provider, type, id);
const valueTag = (url: string) => `<button data-val="${url}">copy</button>`;
const directoryPage = (domains: ReadonlyArray<string>) =>
  `<section id="domains">${domains.map(valueTag).join("")}</section>`;
const storedFile = (domains: ReadonlyArray<string>, updatedAt: number): ProvidersFile => ({
  updatedAt: new Date(updatedAt).toISOString(),
  providers: domains.map((baseUrl) => ({ name: new URL(baseUrl).host, baseUrl })),
});

const providersLayer = (
  getText: HttpShape["getText"],
  stored: Option.Option<ProvidersFile> = Option.none(),
  getOk?: HttpShape["getOk"],
) =>
  Providers.layer.pipe(
    Layer.provide(Http.stubLayer(getText, getOk)),
    Layer.provide(Cache.layer(10)),
    Layer.provide(
      Layer.succeed(
        ProviderList,
        ProviderList.of({ load: Effect.succeed(stored), save: () => Effect.void }),
      ),
    ),
  );

const withProviders = <A>(
  getText: HttpShape["getText"],
  body: (providers: ProvidersShape) => Effect.Effect<A>,
  stored: Option.Option<ProvidersFile> = Option.none(),
  getOk?: HttpShape["getOk"],
) =>
  Effect.gen(function* () {
    const providers = yield* Providers;
    return yield* body(providers);
  }).pipe(Effect.provide(providersLayer(getText, stored, getOk)));

const makeHarness = Effect.gen(function* () {
  const requests = yield* Ref.make<Array<string>>([]);
  const routes = new Map<string, string>();
  const getText: HttpShape["getText"] = (url) =>
    Ref.update(requests, (list) => [...list, url]).pipe(
      Effect.flatMap(() => {
        const body = routes.get(url);
        return body !== undefined
          ? Effect.succeed(body)
          : Effect.fail(new HttpError({ url, status: 404 }));
      }),
    );
  return { routes, requests, getText };
});

const select = (providers: ProvidersShape) => providers.selectStream({ type: "movie", id: "tt1" });

const hangExceptMirrorList: HttpShape["getText"] = (url) =>
  url === VIDFAST_DIRECTORY_URL ? Effect.fail(new HttpError({ url, status: 404 })) : Effect.never;

// Status-only answers for the stored directory host under test.
const statusOkForA: HttpShape["getOk"] = (url) =>
  url === embeds("https://a.test") ? Effect.void : Effect.fail(new HttpError({ url }));
const statusFails: HttpShape["getOk"] = (url) => Effect.fail(new HttpError({ url }));

// VidSrc blocks Worker egress, so its embed answers 403 while VidLink works.
const blockedVidsrcText: HttpShape["getText"] = (url) => {
  if (url === embeds("https://vidsrc.sh")) {
    return Effect.fail(new HttpError({ url, status: 403 }));
  }
  if (url === probeUrl(VIDLINK)) {
    return Effect.succeed(VIDLINK_BODY);
  }
  return Effect.fail(new HttpError({ url, status: 404 }));
};

describe("Providers", () => {
  it.effect("no stored list uses the live directory", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(DIRECTORY_URL, directoryPage(["https://live.test"]));
      h.routes.set(embeds("https://live.test"), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "live.test");
    }),
  );

  it.effect("a stored provider list answers before the directory", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(embeds("https://stored.test"), "<html>");

      const stream = Option.getOrThrow(
        yield* withProviders(
          h.getText,
          select,
          Option.some(storedFile(["https://stored.test"], now)),
        ),
      );

      assert.strictEqual(stream.provider, "stored.test");
      assert.ok(!(yield* Ref.get(h.requests)).includes(DIRECTORY_URL));
    }),
  );

  it.effect("a stale stored list yields to the live directory", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(DIRECTORY_URL, directoryPage(["https://live.test"]));
      h.routes.set(embeds("https://live.test"), "<html>");
      h.routes.set(embeds("https://stored.test"), "<html>");

      const stream = Option.getOrThrow(
        yield* withProviders(
          h.getText,
          select,
          Option.some(storedFile(["https://stored.test"], now - PROVIDERS_STALE_MS - 1)),
        ),
      );

      assert.strictEqual(stream.provider, "live.test");
      assert.ok(!(yield* Ref.get(h.requests)).includes(embeds("https://stored.test")));
    }),
  );

  it.effect("a fresh provider file answers when the directory is down", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(PROVIDERS_FILE_URL, JSON.stringify(storedFile(["https://file.test"], now)));
      h.routes.set(embeds("https://file.test"), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "file.test");
    }),
  );

  it.effect("a directory host that blocks the Worker with 403 still wins", () =>
    Effect.gen(function* () {
      const stream = Option.getOrThrow(yield* withProviders(blockedVidsrcText, select));

      assert.strictEqual(stream.provider, "vidsrc.sh");
    }),
  );

  it.effect("a stale stored list is ignored when the directory is down", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(embeds("https://stored.test"), "<html>");
      h.routes.set(embeds("https://vidsrc.sh"), "<html>");

      const stream = Option.getOrThrow(
        yield* withProviders(
          h.getText,
          select,
          Option.some(storedFile(["https://stored.test"], now - PROVIDERS_STALE_MS - 1)),
        ),
      );

      assert.strictEqual(stream.provider, "vidsrc.sh");
      const requests = yield* Ref.get(h.requests);
      assert.ok(requests.includes(DIRECTORY_URL));
      assert.ok(!requests.includes(embeds("https://stored.test")));
    }),
  );

  it.effect("a directory domain wins before the static providers", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(DIRECTORY_URL, directoryPage(["https://dir.test"]));
      h.routes.set(embeds("https://dir.test"), "<html>");
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "dir.test");
      assert.ok(!(yield* Ref.get(h.requests)).includes(probeUrl(VIDLINK)));
    }),
  );

  it.effect("a directory host answers from its status without downloading the player page", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);
      const getText: HttpShape["getText"] = (url) =>
        url === embeds("https://a.test") ? Effect.never : h.getText(url);

      const fiber = yield* Effect.forkChild(
        withProviders(
          getText,
          select,
          Option.some(storedFile(["https://a.test"], now)),
          statusOkForA,
        ),
      );
      yield* TestClock.adjust(TIER_TIMEOUT_MS + 500);
      const stream = Option.getOrThrow(yield* Fiber.join(fiber));

      assert.strictEqual(stream.provider, "a.test");
    }),
  );

  it.effect("a dead directory host falls through to the static providers", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);

      const stream = Option.getOrThrow(
        yield* withProviders(
          h.getText,
          select,
          Option.some(storedFile(["https://a.test"], now)),
          statusFails,
        ),
      );

      assert.strictEqual(stream.provider, "vidlink.pro");
    }),
  );

  it.effect("the static providers answer when the directory has no live host", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);
      h.routes.set(probeUrl(VIDFAST), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "vidlink.pro");
      assert.ok(!(yield* Ref.get(h.requests)).includes(probeUrl(VIDFAST)));
    }),
  );

  it.effect("VidZee answers when VidLink fails", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDZEE), VIDZEE_BODY);
      h.routes.set(probeUrl(VIDFAST), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "player.vidzee.wtf");
      assert.ok(!(yield* Ref.get(h.requests)).includes(probeUrl(VIDFAST)));
    }),
  );

  it.effect("Nxsha answers when VidLink and VidZee fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(NXSHA), "<html>");
      h.routes.set(probeUrl(VIDFAST), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "nxsha.space");
      assert.ok(!(yield* Ref.get(h.requests)).includes(probeUrl(VIDFAST)));
    }),
  );

  it.effect("2Embed answers when the earlier providers fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(TWOEMBED), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "2embed.stream");
    }),
  );

  it.effect("Ythd answers when the earlier providers fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(YTHD), YTHD_BODY);

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "ythd.org");
    }),
  );

  it.effect("Nontongo answers when the earlier providers fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(NONTONGO), "<html><title>The Matrix</title></html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "nontongo.win");
    }),
  );

  it.effect("AutoEmbed answers when the earlier providers fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(AUTOEMBED), AUTOEMBED_BODY);

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "autoembed.me");
    }),
  );

  it.effect("AutoEmbed rejects a shell without its player", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(AUTOEMBED), "<html>generic shell</html>");
      h.routes.set(probeUrl(VIDFAST), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "vidfast.vc");
    }),
  );

  it.effect("2Embed.cc answers when the earlier providers fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(TWOEMBED_CC), "<html><title>The Matrix (1999)</title></html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "2embed.cc");
    }),
  );

  it.effect("VidFast follows its published mirror list", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(
        VIDFAST_DIRECTORY_URL,
        '<a href="https://vidfast2.test/">vidfast2.test</a><a href="https://discord.gg/x">chat</a>',
      );
      h.routes.set("https://vidfast2.test/movie/tt1", "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "vidfast2.test");
    }),
  );

  it.effect("an unreachable VidFast mirror list keeps the hardcoded host", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDFAST), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "vidfast.vc");
    }),
  );

  it.effect("VidCore answers when the earlier providers fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDCORE), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "vidcore.net");
    }),
  );

  it.effect("a mirror directory is fetched once", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(VIDFAST_DIRECTORY_URL, '<a href="https://vidfast2.test/">vidfast2.test</a>');
      h.routes.set("https://vidfast2.test/movie/tt1", "<html>");

      const program = Effect.gen(function* () {
        const providers = yield* Providers;
        yield* select(providers);
        return yield* select(providers);
      });

      yield* program.pipe(Effect.provide(providersLayer(h.getText)));

      const fetches = (yield* Ref.get(h.requests)).filter((url) => url === VIDFAST_DIRECTORY_URL);
      assert.strictEqual(fetches.length, 1);
    }),
  );

  it.effect("VidFast answers when VidLink and VidZee fail", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDFAST), "<html>");

      const stream = Option.getOrThrow(yield* withProviders(h.getText, select));

      assert.strictEqual(stream.provider, "vidfast.vc");
    }),
  );

  it.effect("a cached provider is probed before the directory on a repeat lookup", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);

      const program = Effect.gen(function* () {
        const providers = yield* Providers;
        const first = yield* select(providers);
        assert.strictEqual(Option.getOrThrow(first).provider, "vidlink.pro");

        h.routes.set(DIRECTORY_URL, directoryPage(["https://dir.test"]));
        h.routes.set(embeds("https://dir.test"), "<html>");
        return yield* select(providers);
      });

      const second = yield* program.pipe(Effect.provide(providersLayer(h.getText)));

      assert.strictEqual(Option.getOrThrow(second).provider, "vidlink.pro");
      assert.ok(!(yield* Ref.get(h.requests)).includes(embeds("https://dir.test")));
    }),
  );

  it.effect("a retry leaves the whole directory", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(embeds("https://a.test"), "<html>");
      h.routes.set(embeds("https://b.test"), "<html>");
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);

      const stream = Option.getOrThrow(
        yield* withProviders(
          h.getText,
          (providers) => providers.selectStream({ type: "movie", id: "tt1", exclude: "a.test" }),
          Option.some(storedFile(["https://a.test", "https://b.test"], now)),
        ),
      );

      assert.strictEqual(stream.provider, "vidlink.pro");
      assert.ok(!(yield* Ref.get(h.requests)).includes(embeds("https://a.test")));
      assert.ok(!(yield* Ref.get(h.requests)).includes(embeds("https://b.test")));
    }),
  );

  it.effect("a retry from VidLink still tries VidZee", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDZEE), VIDZEE_BODY);

      const stream = Option.getOrThrow(
        yield* withProviders(h.getText, (providers) =>
          providers.selectStream({ type: "movie", id: "tt1", exclude: "vidlink.pro" }),
        ),
      );

      assert.strictEqual(stream.provider, "player.vidzee.wtf");
    }),
  );

  it.effect("a preferred provider moves first within its tier", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);
      h.routes.set(probeUrl(VIDZEE), VIDZEE_BODY);

      const stream = Option.getOrThrow(
        yield* withProviders(h.getText, (providers) =>
          providers.selectStream({ type: "movie", id: "tt1", prefer: "player.vidzee.wtf" }),
        ),
      );

      assert.strictEqual(stream.provider, "player.vidzee.wtf");
    }),
  );

  it.effect("a preferred later-tier host is probed before the earlier tiers", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness;
      h.routes.set(probeUrl(VIDLINK), VIDLINK_BODY);
      h.routes.set(probeUrl(VIDFAST), "<html>");

      const stream = Option.getOrThrow(
        yield* withProviders(h.getText, (providers) =>
          providers.selectStream({ type: "movie", id: "tt1", prefer: "vidfast.vc" }),
        ),
      );

      assert.strictEqual(stream.provider, "vidfast.vc");
    }),
  );

  it.effect("a retry with no other tier yields no stream", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const h = yield* makeHarness;
      h.routes.set(embeds("https://a.test"), "<html>");

      const stream = yield* withProviders(
        h.getText,
        (providers) => providers.selectStream({ type: "movie", id: "tt1", exclude: "a.test" }),
        Option.some(storedFile(["https://a.test"], now)),
      );

      assert.ok(Option.isNone(stream));
      assert.ok(!(yield* Ref.get(h.requests)).includes(embeds("https://a.test")));
    }),
  );

  it.effect("a winner interrupts the losing probes", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const started = yield* Deferred.make<void>();
      const interrupted = yield* Ref.make<Array<string>>([]);
      const getText: HttpShape["getText"] = (url) => {
        if (url === embeds("https://b.test")) {
          return Deferred.succeed(started, undefined).pipe(
            Effect.andThen(
              Effect.onInterrupt(Effect.never, () =>
                Ref.update(interrupted, (list) => [...list, url]),
              ),
            ),
          );
        }
        if (url === embeds("https://a.test")) {
          // The winner waits until the loser runs, so the interruption is certain.
          return Deferred.await(started).pipe(Effect.andThen(Effect.succeed("<html>")));
        }
        return Effect.fail(new HttpError({ url, status: 404 }));
      };

      const stream = Option.getOrThrow(
        yield* withProviders(
          getText,
          select,
          Option.some(storedFile(["https://a.test", "https://b.test"], now)),
        ),
      );

      assert.strictEqual(stream.provider, "a.test");
      assert.deepStrictEqual(yield* Ref.get(interrupted), [embeds("https://b.test")]);
    }),
  );

  it.effect("a winner aborts the losing fetch on the wire", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const signals = new Map<string, AbortSignal | null>();
      const stubFetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = typeof input === "string" ? input : "href" in input ? input.href : input.url;
        signals.set(url, init?.signal ?? null);
        if (url === embeds("https://a.test")) {
          return Promise.resolve(new Response("<html>"));
        }
        if (url === VIDFAST_DIRECTORY_URL) {
          return Promise.resolve(new Response("not found", { status: 404 }));
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            {
              once: true,
            },
          );
        });
      };
      const originalFetch = globalThis.fetch;
      globalThis.fetch = stubFetch;
      try {
        const layer = Providers.layer.pipe(
          Layer.provide(Http.fetchLayer),
          Layer.provide(Cache.layer(10)),
          Layer.provide(
            Layer.succeed(
              ProviderList,
              ProviderList.of({
                load: Effect.succeed(
                  Option.some(storedFile(["https://a.test", "https://b.test"], now)),
                ),
                save: () => Effect.void,
              }),
            ),
          ),
        );
        const stream = yield* Effect.gen(function* () {
          const providers = yield* Providers;
          return yield* providers.selectStream({ type: "movie", id: "tt1" });
        }).pipe(Effect.provide(layer));

        assert.strictEqual(Option.getOrThrow(stream).provider, "a.test");
        assert.strictEqual(signals.get(embeds("https://b.test"))?.aborted, true);
        assert.strictEqual(signals.get(embeds("https://a.test"))?.aborted, false);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }),
  );

  it.effect("a hanging tier times out and the next tier answers", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const interrupted = yield* Ref.make<Array<string>>([]);
      const getText: HttpShape["getText"] = (url) => {
        if (url === probeUrl(VIDLINK)) {
          return Effect.succeed(VIDLINK_BODY);
        }
        if (url === probeUrl(VIDZEE) || url === VIDFAST_DIRECTORY_URL) {
          return Effect.fail(new HttpError({ url, status: 404 }));
        }
        return Effect.onInterrupt(Effect.never, () =>
          Ref.update(interrupted, (list) => [...list, url]),
        );
      };
      const fiber = yield* Effect.forkChild(
        withProviders(
          getText,
          select,
          Option.some(storedFile(["https://a.test", "https://b.test"], now)),
        ),
      );
      yield* TestClock.adjust(TIER_TIMEOUT_MS + 500);
      const stream = Option.getOrThrow(yield* Fiber.join(fiber));

      assert.strictEqual(stream.provider, "vidlink.pro");
      assert.deepStrictEqual((yield* Ref.get(interrupted)).sort(), [
        embeds("https://a.test"),
        embeds("https://b.test"),
      ]);
    }),
  );

  it.effect("an all-hanging lookup gives up at the overall deadline", () =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const getText = hangExceptMirrorList;
      const fiber = yield* Effect.forkChild(
        withProviders(getText, select, Option.some(storedFile(["https://a.test"], now))),
      );
      yield* TestClock.adjust(SELECT_TIMEOUT_MS + TIER_TIMEOUT_MS);
      const stream = yield* Fiber.join(fiber);

      assert.ok(Option.isNone(stream));
    }),
  );
});

const Label = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(999));

describe("Providers rules", () => {
  it.prop(
    "the domains section keeps https origins, dedupes, and drops the old and insecure rows",
    [Schema.Array(Label), Schema.Array(Label), Schema.Array(Label)],
    ([active, old, insecure]) => {
      const activeDomains = active.map((n) => `https://active${n}.test`);
      const oldDomains = old.map((n) => `https://old${n}.test`);
      const insecureDomains = insecure.map((n) => `http://insecure${n}.test`);
      const html =
        directoryPage([...activeDomains, ...insecureDomains, "not a url"]) +
        `<section id="old">${oldDomains.map(valueTag).join("")}</section>`;

      assert.deepStrictEqual(parseActiveDomains(html), [...new Set(activeDomains)]);
    },
  );

  it.prop("every parsed domain is an https origin", [Schema.String], ([raw]) => {
    const html = directoryPage([raw]);

    for (const domain of parseActiveDomains(html)) {
      assert.strictEqual(new URL(domain).protocol, "https:");
      assert.strictEqual(new URL(domain).origin, domain);
    }
  });

  it.prop("a provider without a path uses the embed shape", [Kind, Schema.String], ([type, id]) => {
    assert.strictEqual(
      buildEmbedUrl({ name: "x", baseUrl: "https://x.test" }, type, id),
      `https://x.test/embed/${type}/${id}`,
    );
  });

  it.prop("a provider with a path keeps its base and path", [Kind, Schema.String], ([type, id]) => {
    const provider = {
      name: "x",
      baseUrl: "https://x.test",
      path: (t: ContentType, i: string) => `/custom/${t}/${i}`,
    };

    assert.strictEqual(buildEmbedUrl(provider, type, id), `https://x.test/custom/${type}/${id}`);
  });

  it("the mirror list keeps bare origins and drops links with a path", () => {
    assert.deepStrictEqual(
      parseMirrorOrigins(
        '<a href="https://a.test/">a</a><a href="https://b.test">b</a><a href="https://discord.gg/x">c</a>',
      ),
      ["https://a.test", "https://b.test"],
    );
  });

  it("VidZee uses the season path for TV", () => {
    assert.strictEqual(
      buildEmbedUrl(VIDZEE, "tv", "tt0903747"),
      "https://player.vidzee.wtf/embed/tv/tt0903747/1/1",
    );
    assert.strictEqual(
      buildEmbedUrl(VIDZEE, "movie", "tt0133093"),
      "https://player.vidzee.wtf/embed/movie/tt0133093",
    );
  });

  it("Nxsha and 2Embed use the same season path", () => {
    assert.strictEqual(
      buildEmbedUrl(NXSHA, "tv", "tt0903747"),
      "https://nxsha.space/embed/tv/tt0903747/1/1",
    );
    assert.strictEqual(
      buildEmbedUrl(NXSHA, "movie", "tt0133093"),
      "https://nxsha.space/embed/movie/tt0133093",
    );
    assert.strictEqual(
      buildEmbedUrl(TWOEMBED, "tv", "tt0903747"),
      "https://2embed.stream/embed/tv/tt0903747/1/1",
    );
    assert.strictEqual(
      buildEmbedUrl(TWOEMBED, "movie", "tt0133093"),
      "https://2embed.stream/embed/movie/tt0133093",
    );
  });

  it("Ythd and Nontongo use the first episode for TV", () => {
    for (const provider of [YTHD, NONTONGO]) {
      assert.strictEqual(
        buildEmbedUrl(provider, "tv", "tt0903747"),
        `${provider.baseUrl}/embed/tv/tt0903747/1/1`,
      );
      assert.strictEqual(
        buildEmbedUrl(provider, "movie", "tt0133093"),
        `${provider.baseUrl}/embed/movie/tt0133093`,
      );
    }
  });

  it("2Embed.cc uses the embedtv query path for TV", () => {
    assert.strictEqual(
      buildEmbedUrl(TWOEMBED_CC, "movie", "tt0133093"),
      "https://www.2embed.cc/embed/tt0133093",
    );
    assert.strictEqual(
      buildEmbedUrl(TWOEMBED_CC, "tv", "tt0903747"),
      "https://www.2embed.cc/embedtv/tt0903747&s=1&e=1",
    );
  });

  it("AutoEmbed joins the TV season and episode", () => {
    assert.strictEqual(
      buildEmbedUrl(AUTOEMBED, "movie", "tt0133093"),
      "https://autoembed.me/movie/imdb/tt0133093",
    );
    assert.strictEqual(
      buildEmbedUrl(AUTOEMBED, "tv", "tt0903747"),
      "https://autoembed.me/tv/imdb/tt0903747-1-1",
    );
  });

  it("VidCore uses the plain season path", () => {
    assert.strictEqual(
      buildEmbedUrl(VIDCORE, "tv", "tt0903747"),
      "https://vidcore.net/tv/tt0903747/1/1",
    );
    assert.strictEqual(
      buildEmbedUrl(VIDCORE, "movie", "tt0133093"),
      "https://vidcore.net/movie/tt0133093",
    );
  });
});
