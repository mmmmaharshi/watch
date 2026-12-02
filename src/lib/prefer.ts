import type { LookupInput, Mutable } from "./types";

// One owner for the retry rule: a retry carries exclude, so its prefer hint
// stays out. The browser deps and the Worker handler both obey it.
export const applyPreferRule = (input: LookupInput): LookupInput => {
  if (input.exclude === undefined || input.prefer === undefined) {
    return input;
  }
  const kept: Mutable<LookupInput> = { ...input };
  delete kept.prefer;
  return kept;
};
