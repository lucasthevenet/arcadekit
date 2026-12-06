/**
 * The seed a new game starts from.
 *
 *   yield* App.make(Duel).pipe(Seed.withSeed(42))
 *   yield* App.make(Duel).pipe(Seed.withSeed("dungeon"))
 *
 * `Seed.withSeed` is how a program fixes the seed. `App.make` and `Driver`
 * draw a fresh one when none was given. `Test.make` dies instead, unless it
 * is given a save, and so can any maker that reads `Seed`. A save holds where
 * the random sequence had got to, and the seed is ignored.
 *
 * A recording stores the number the game began with. `Replay.verify` and
 * `Replay.play` give that number back with `Seed.withSeed`.
 */
import { Context, Effect, Option } from "effect";

import { addString, finish } from "./Ecs/hash.ts";

/**
 * The seed given to the effect that makes an app, a test, a driver or
 * whatever else makes one, or none when none was given. `Seed.withSeed` sets
 * it. A number it holds is a whole number from 0 to `Number.MAX_SAFE_INTEGER`.
 *
 * A maker that must not start a new game from a seed drawn at random, as
 * `Test.make` must not, reads it before it makes its app, and dies when it
 * holds none and the maker was given no save.
 *
 * @category Services
 */
export const Seed: Context.Reference<Option.Option<number>> = Context.Reference<
  Option.Option<number>
>("arcadekit/Seed.Seed", {
  defaultValue: () => Option.none(),
});

/**
 * Resolves `seed` to a whole number from 0 to `Number.MAX_SAFE_INTEGER`.
 * A number must already be one, and any other throws, as `Random.make` does.
 * A string is hashed to one, the same number on every machine.
 */
const numberOf = (seed: string | number): number => {
  if (typeof seed === "number") {
    if (!Number.isSafeInteger(seed) || seed < 0) {
      throw new Error(
        `A random seed must be a whole number from 0 to ${Number.MAX_SAFE_INTEGER}, and this one is ${seed}.`
      );
    }
    return seed;
  }
  return finish(addString(0, seed));
};

/**
 * Gives `seed` to an effect that makes an app, a test, a driver or whatever
 * else makes one. A number must be a whole number from 0 to
 * `Number.MAX_SAFE_INTEGER`, and any other dies when the effect runs, as
 * `Random.make` throws. A string is hashed to such a number, the same one on
 * every machine, and a recording stores that number.
 *
 *   yield* App.make(Duel).pipe(Seed.withSeed(42))
 *   yield* Test.make(Duel).pipe(Seed.withSeed(7))
 *
 * @category Providing
 */
export const withSeed =
  (seed: string | number) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() =>
      Effect.provideService(effect, Seed, Option.some(numberOf(seed)))
    );
