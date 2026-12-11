import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Schedule } from "effect";
import type { ProvidersFile } from "../../src/lib/providers";
import {
  AUTOEMBED,
  DIRECTORY_URL,
  NONTONGO,
  NXSHA,
  TWOEMBED,
  TWOEMBED_CC,
  VIDCORE,
  VIDFAST,
  VIDLINK,
  VIDZEE,
  YTHD,
  buildEmbedUrl,
} from "../../src/lib/providers";
import { ROT_ALARM_MS } from "../../src/lib/provider-probes";
import { fetchProbe, runRefresh } from "../src/refresh";
import type { ProbeResponse, RefreshDeps } from "../src/refresh";

const PROBE_ID = "tt0133093";
const BOGUS_ID = "tt0000000";

const directoryPage = (domains: ReadonlyArray<string>) =>
  `<section id="domains">${domains
    .map((domain) => `<button data-val="${domain}">copy</button>`)
    .join("")}</section>`;

const wiredEmbed = '<iframe data-api="/vs_src.php?type=movie&id=tt0133093"></iframe>';
const signedSrc = '{"src":"https://cdn.test/embed?vs=token"}';
const vidLinkPlayer = "<html>tmdb vidlink player</html>";
const vidZeePlayer = "<html>tmdb vidzee player</html>";

const vidsrcRoutes = (origin: string): Array<[string, ProbeResponse]> => [
  [
    buildEmbedUrl({ name: new URL(origin).host, baseUrl: origin }, "movie", PROBE_ID),
    {
      status: 200,
      body: wiredEmbed,
    },
  ],
  [`${origin}/vs_src.php?type=movie&id=${PROBE_ID}`, { status: 200, body: signedSrc }],
];

const hiredRoutes = (): Array<[string, ProbeResponse]> => [
  [buildEmbedUrl(VIDLINK, "movie", PROBE_ID), { status: 200, body: vidLinkPlayer }],
  [buildEmbedUrl(VIDLINK, "movie", BOGUS_ID), { status: 500, body: "Internal Server Error" }],
  [buildEmbedUrl(VIDZEE, "movie", PROBE_ID), { status: 200, body: vidZeePlayer }],
  [buildEmbedUrl(VIDFAST, "movie", PROBE_ID), { status: 200, body: "<html>vidfast</html>" }],
  [buildEmbedUrl(NXSHA, "movie", PROBE_ID), { status: 200, body: "<html>nxsha</html>" }],
  [buildEmbedUrl(TWOEMBED, "movie", PROBE_ID), { status: 200, body: "<html>2embed</html>" }],
  [buildEmbedUrl(VIDCORE, "movie", PROBE_ID), { status: 200, body: "<html>vidcore</html>" }],
  [buildEmbedUrl(YTHD, "movie", PROBE_ID), { status: 200, body: wiredEmbed }],
  [buildEmbedUrl(NONTONGO, "movie", PROBE_ID), { status: 200, body: "<html>nontongo</html>" }],
  [
    buildEmbedUrl(AUTOEMBED, "movie", PROBE_ID),
    { status: 200, body: '<iframe id="player_iframe"></iframe>' },
  ],
  [
    buildEmbedUrl(TWOEMBED_CC, "movie", PROBE_ID),
    { status: 200, body: "<title>The Matrix (1999)</title>" },
  ],
];

interface Harness {
  readonly saved: Array<ProvidersFile>;
  readonly probed: Array<string>;
  readonly deps: RefreshDeps;
}

const harness = (
  routes: ReadonlyArray<[string, ProbeResponse]>,
  current: Option.Option<ProvidersFile>,
  saveIsBroken = false,
): Harness => {
  const table = new Map(routes);
  const saved: Array<ProvidersFile> = [];
  const probed: Array<string> = [];
  return {
    saved,
    probed,
    deps: {
      probe: (url) => {
        probed.push(url);
        const route = table.get(url);
        return route === undefined
          ? Effect.fail(new Error(`no route for ${url}`))
          : Effect.succeed(route);
      },
      current: Effect.succeed(current),
      save: (file) => {
        if (saveIsBroken) {
          return Effect.fail(new Error("binding down"));
        }
        saved.push(file);
        return Effect.void;
      },
    },
  };
};

const stored = (updatedAt: number): ProvidersFile => ({
  updatedAt: new Date(updatedAt).toISOString(),
  providers: [{ name: "kept.test", baseUrl: "https://kept.test" }],
});

describe("fetchProbe", () => {
  it.effect("retries a transient network failure instead of failing", () =>
    Effect.gen(function* () {
      let calls = 0;
      const original = globalThis.fetch;
      globalThis.fetch = async () => {
        calls++;
        if (calls === 1) {
          throw new Error("blip");
        }
        return new Response("ok", { status: 200 });
      };
      try {
        const res = yield* fetchProbe(8000, Schedule.recurs(1))("https://x.test");
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body, "ok");
        assert.strictEqual(calls, 2);
      } finally {
        globalThis.fetch = original;
      }
    }),
  );

  it.effect("never retries a 4xx answer: it is data, not a failure", () =>
    Effect.gen(function* () {
      let calls = 0;
      const original = globalThis.fetch;
      globalThis.fetch = async () => {
        calls++;
        return new Response("nope", { status: 404 });
      };
      try {
        const res = yield* fetchProbe(8000)("https://x.test");
        assert.strictEqual(res.status, 404);
        assert.strictEqual(calls, 1);
      } finally {
        globalThis.fetch = original;
      }
    }),
  );

  it.effect("gives up after the retry budget and fails", () =>
    Effect.gen(function* () {
      let calls = 0;
      const original = globalThis.fetch;
      globalThis.fetch = async () => {
        calls++;
        throw new Error("down");
      };
      try {
        const failure = yield* fetchProbe(
          8000,
          Schedule.recurs(2),
        )("https://x.test").pipe(Effect.flip);
        assert.strictEqual(calls, 3);
        assert.match(String(failure), /down/);
      } finally {
        globalThis.fetch = original;
      }
    }),
  );
});

describe("provider refresh", () => {
  it.effect("probes the directory and stores the hosts that answer", () =>
    Effect.gen(function* () {
      const h = harness(
        [
          [DIRECTORY_URL, { status: 200, body: directoryPage(["https://a.test"]) }],
          ...vidsrcRoutes("https://a.test"),
          ...hiredRoutes(),
        ],
        Option.none(),
      );

      const outcome = yield* runRefresh(h.deps);

      assert.strictEqual(outcome.written, true);
      assert.strictEqual(outcome.providers, 1);
      assert.deepStrictEqual(outcome.skipped, []);
      assert.deepStrictEqual(h.saved, [
        {
          updatedAt: "1970-01-01T00:00:00.000Z",
          providers: [{ name: "a.test", baseUrl: "https://a.test" }],
        },
      ]);
    }),
  );

  it.effect("treats a 304 embed answer as a healthy host with no body to parse", () =>
    Effect.gen(function* () {
      const h = harness(
        [
          [DIRECTORY_URL, { status: 200, body: directoryPage(["https://a.test"]) }],
          [
            buildEmbedUrl({ name: "a.test", baseUrl: "https://a.test" }, "movie", PROBE_ID),
            { status: 304, body: "" },
          ],
          ...hiredRoutes(),
        ],
        Option.none(),
      );

      const outcome = yield* runRefresh(h.deps);

      assert.strictEqual(outcome.written, true);
      assert.strictEqual(outcome.providers, 1);
      assert.deepStrictEqual(outcome.skipped, []);
    }),
  );

  it.effect("skips a dead directory host and stores the live one", () =>
    Effect.gen(function* () {
      const h = harness(
        [
          [
            DIRECTORY_URL,
            { status: 200, body: directoryPage(["https://dead.test", "https://a.test"]) },
          ],
          [
            buildEmbedUrl({ name: "dead.test", baseUrl: "https://dead.test" }, "movie", PROBE_ID),
            { status: 200, body: "<html>no player</html>" },
          ],
          ...vidsrcRoutes("https://a.test"),
          ...hiredRoutes(),
        ],
        Option.none(),
      );

      const outcome = yield* runRefresh(h.deps);

      assert.deepStrictEqual(outcome.skipped, ["https://dead.test"]);
      assert.deepStrictEqual(
        h.saved[0]?.providers.map((entry) => entry.baseUrl),
        ["https://a.test"],
      );
    }),
  );

  it.effect("keeps the stored list when the directory is unreachable and the list is fresh", () =>
    Effect.gen(function* () {
      const h = harness([], Option.some(stored(-1000)));

      const outcome = yield* runRefresh(h.deps);

      assert.strictEqual(outcome.written, false);
      assert.strictEqual(outcome.providers, 1);
      assert.deepStrictEqual(h.saved, []);
    }),
  );

  it.effect("fails when the directory is unreachable and the stored list has rotted", () =>
    Effect.gen(function* () {
      const h = harness([], Option.some(stored(-ROT_ALARM_MS - 1)));

      const failure = yield* runRefresh(h.deps).pipe(Effect.flip);

      assert.strictEqual(failure.reason, "directory_unreachable_and_stale");
      assert.deepStrictEqual(h.saved, []);
    }),
  );

  it.effect("fails when no candidate passes, and stores nothing", () =>
    Effect.gen(function* () {
      const h = harness(
        [[DIRECTORY_URL, { status: 200, body: directoryPage(["https://a.test"]) }]],
        Option.none(),
      );

      const failure = yield* runRefresh(h.deps).pipe(Effect.flip);

      assert.strictEqual(failure.reason, "no_providers");
      assert.deepStrictEqual(h.saved, []);
    }),
  );

  it.effect("a failed write fails the run instead of reporting success", () =>
    Effect.gen(function* () {
      const h = harness(
        [
          [DIRECTORY_URL, { status: 200, body: directoryPage(["https://a.test"]) }],
          ...vidsrcRoutes("https://a.test"),
          ...hiredRoutes(),
        ],
        Option.none(),
        true,
      );

      const failure = yield* runRefresh(h.deps).pipe(Effect.flip);

      assert.strictEqual(failure.reason, "write_failed");
    }),
  );
});
