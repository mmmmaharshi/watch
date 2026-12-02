import { Effect } from "effect";
import { COPY } from "../../src/lib/copy";
import type { LookupTransport } from "../../src/lib/transport";
import { applyPreferRule } from "../../src/lib/prefer";
import type { LookupInput, LookupOutcome } from "../../src/lib/types";
import type { LookupDeps } from "./lookup-machine";

// The last host that answered, kept across titles.
// Guarded for the server build, where no browser store exists.
export const LAST_PROVIDER_KEY = "watch:lastProvider";

const readLastProvider = (): string | undefined => {
  try {
    const value =
      typeof localStorage === "undefined" ? null : localStorage.getItem(LAST_PROVIDER_KEY);
    return value === null || value === "" ? undefined : value;
  } catch {
    return undefined;
  }
};

const writeLastProvider = (provider: string): void => {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LAST_PROVIDER_KEY, provider);
    }
  } catch {
    // A full or blocked store must never break the lookup.
  }
};

const withPrefer = (input: LookupInput): LookupInput => {
  if (input.prefer === undefined) {
    const stored = readLastProvider();
    if (stored !== undefined) {
      return applyPreferRule({ ...input, prefer: stored });
    }
  }
  return applyPreferRule(input);
};

const resolve = async <A>(task: () => Promise<A>, fallback: A): Promise<A> => {
  try {
    return await task();
  } catch {
    return fallback;
  }
};

// The machine takes outcomes, never transport errors. A call that fails at the
// edge reads as a product failure with the same copy the machine shows.
const LOOKUP_TRANSPORT_FAILURE: LookupOutcome = {
  ok: false,
  reason: "invalid_input",
  error: COPY.machine.failed,
};

export const makeLookupDeps = (transport: LookupTransport): LookupDeps => ({
  lookup: (input) =>
    Effect.promise(() =>
      resolve(async () => {
        const response = await transport.watch(withPrefer(input));
        const outcome = response.data;
        if (outcome === undefined) {
          return LOOKUP_TRANSPORT_FAILURE;
        }
        if (outcome.ok) {
          writeLastProvider(outcome.result.provider);
          return { ok: true as const, result: outcome.result };
        }
        return { ok: false as const, reason: outcome.reason, error: outcome.error };
      }, LOOKUP_TRANSPORT_FAILURE),
    ),
});
