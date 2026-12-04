import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { Seed, withSeed } from "../src/Seed.ts";
import { thrown } from "./checks.ts";

describe("Seed.withSeed", () => {
  it.effect(
    "gives a number as that seed, and none when it was not called",
    () =>
      Effect.gen(function* () {
        expect(yield* Seed).toEqual(Option.none());
        expect(yield* Seed.pipe(withSeed(42))).toEqual(Option.some(42));
        expect(yield* Seed.pipe(withSeed(0))).toEqual(Option.some(0));
        expect(yield* Seed.pipe(withSeed(Number.MAX_SAFE_INTEGER))).toEqual(
          Option.some(Number.MAX_SAFE_INTEGER)
        );
      })
  );

  it.effect(
    "hashes a string to one safe number, and the same string to the same number",
    () =>
      Effect.gen(function* () {
        const hashed = yield* Seed.pipe(withSeed("kit"));
        if (Option.isNone(hashed)) {
          throw new Error("Seed.withSeed gave no seed");
        }
        expect(Number.isSafeInteger(hashed.value)).toBe(true);
        expect(hashed.value).toBeGreaterThanOrEqual(0);
        expect(yield* Seed.pipe(withSeed("kit"))).toEqual(hashed);
        expect(yield* Seed.pipe(withSeed(hashed.value))).toEqual(hashed);
        expect(yield* Seed.pipe(withSeed("other"))).not.toEqual(hashed);
        expect(yield* Seed.pipe(withSeed(""))).not.toEqual(Option.none());
      })
  );

  it.effect("dies on a number that is not a whole seed", () =>
    Effect.gen(function* () {
      const dies = (seed: number) => thrown(Effect.void.pipe(withSeed(seed)));
      const message = /random seed must be a whole number/;
      expect(yield* dies(-1)).toThrow(message);
      expect(yield* dies(1.5)).toThrow(message);
      expect(yield* dies(Number.NaN)).toThrow(message);
      expect(yield* dies(Number.POSITIVE_INFINITY)).toThrow(message);
      expect(yield* dies(Number.MAX_SAFE_INTEGER + 1)).toThrow(message);
    })
  );
});
