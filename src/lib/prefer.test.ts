import { expect, test } from "bun:test";
import { applyPreferRule } from "./prefer";

test("a fresh lookup keeps its prefer hint", () => {
  expect(applyPreferRule({ id: "tt1", prefer: "a.test" })).toEqual({
    id: "tt1",
    prefer: "a.test",
  });
});

test("a lookup with no prefer hint is untouched", () => {
  expect(applyPreferRule({ id: "tt1", kind: "movie" })).toEqual({ id: "tt1", kind: "movie" });
});

test("a retry drops its prefer hint entirely", () => {
  const ruled = applyPreferRule({ id: "tt1", exclude: "a.test", prefer: "a.test" });
  expect("prefer" in ruled).toBe(false);
  expect(ruled).toEqual({ id: "tt1", exclude: "a.test" });
});
