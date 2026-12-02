// @vitest-environment happy-dom
import { beforeEach, describe, expect, test } from "vitest";
import { Effect } from "effect";
import type { LookupInput } from "../../src/lib/types";
import { LAST_PROVIDER_KEY, makeLookupDeps } from "../src/deps";

const RESULT = {
  id: "tt0133093",
  name: "The Matrix",
  url: "https://vidsrc.in/embed/movie/tt0133093",
  provider: "vidsrc.in",
  type: "movie" as const,
  year: "1999",
};

const run = (deps: ReturnType<typeof makeLookupDeps>, input: LookupInput) =>
  Effect.runPromise(deps.lookup(input));

describe("the last working provider", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("a stored host is attached to a fresh lookup", async () => {
    localStorage.setItem(LAST_PROVIDER_KEY, "vidlink.pro");
    const calls: Array<LookupInput> = [];
    const deps = makeLookupDeps({
      watch: async (input) => {
        calls.push(input);
        return { data: { ok: true, result: RESULT } };
      },
    });

    await run(deps, { id: "tt0133093", kind: "movie" });

    expect(calls).toEqual([{ id: "tt0133093", kind: "movie", prefer: "vidlink.pro" }]);
  });

  test("a winning host is stored for the next title", async () => {
    const deps = makeLookupDeps({
      watch: async () => ({ data: { ok: true, result: RESULT } }),
    });

    await run(deps, { id: "tt0133093", kind: "movie" });

    expect(localStorage.getItem(LAST_PROVIDER_KEY)).toBe("vidsrc.in");
  });

  test("a retry keeps only its exclude list", async () => {
    localStorage.setItem(LAST_PROVIDER_KEY, "vidlink.pro");
    const calls: Array<LookupInput> = [];
    const deps = makeLookupDeps({
      watch: async (input) => {
        calls.push(input);
        return { data: { ok: true, result: RESULT } };
      },
    });

    await run(deps, { id: "tt0133093", kind: "movie", exclude: "vidlink.pro" });

    expect(calls).toEqual([{ id: "tt0133093", kind: "movie", exclude: "vidlink.pro" }]);
  });
});
