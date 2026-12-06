/**
 * Checks that a loop takes on some of its turns, held until the loop is done.
 * An expect in a branch passes on every turn the branch is not taken, so a
 * test whose branch is never taken checks nothing.
 *
 * And what an effect fails or dies with, as a call that throws it, and what a
 * save holds of its game.
 */
import { expect } from "@effect/vitest";
import { Cause, Effect, Exit, Option } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Save } from "../src/index.ts";

export interface Checks {
  /** Holds what was seen and what was wanted, for `expectChecked`. */
  readonly check: (what: string, seen: unknown, wanted: unknown) => void;
  readonly seen: readonly (readonly [string, unknown])[];
  readonly wanted: readonly (readonly [string, unknown])[];
}

export const makeChecks = (): Checks => {
  const seen: [string, unknown][] = [];
  const wanted: [string, unknown][] = [];
  return {
    check: (what, value, expected) => {
      seen.push([what, value]);
      wanted.push([what, expected]);
    },
    seen,
    wanted,
  };
};

/**
 * Fails unless at least `least` checks were taken, and then if any saw what
 * it was not to see.
 */
export const expectChecked = (checks: Checks, least: number): void => {
  expect(checks.seen.length).toBeGreaterThanOrEqual(least);
  expect(checks.seen).toEqual(checks.wanted);
};

/**
 * Runs `effect`, and returns a call that throws what it failed or died with,
 * as one error, or does nothing when it succeeded: for `toThrow`, which then
 * says what the effect was to fail with.
 *
 *   expect(yield* thrown(app.tick(1))).toThrow(/between ticks/)
 */
export const thrown = <A, E, R>(
  effect: Effect.Effect<A, E, R>
): Effect.Effect<() => void, never, R> =>
  Effect.map(Effect.exit(effect), (exit) => () => {
    if (Exit.isFailure(exit)) {
      throw Cause.squash(exit.cause);
    }
  });

/**
 * A `SecureRandom` that repeats `bytes`, so the token of an app's save ids
 * stays the same on every run.
 */
export const repeatingRandom = (
  bytes: Uint8Array
): SecureRandom.SecureRandom["Service"] =>
  SecureRandom.make((size) => {
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      out[i] = bytes[i % bytes.length]!;
    }
    return out;
  });

/** Provides `repeatingRandom` of the bytes of `text` to `effect`. */
export const withRepeatingRandom = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  text: string
): Effect.Effect<A, E, R> =>
  Effect.provideService(
    effect,
    SecureRandom.SecureRandom,
    repeatingRandom(new TextEncoder().encode(text))
  );

/** The value of an `Exit` that succeeded, or what it failed or died with, thrown. */
export const unwrap = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isFailure(exit)) {
    throw Cause.squash(exit.cause);
  }
  return exit.value;
};

/**
 * What a save holds of its game: all of it but its id, by which the app that
 * took it finds where it took it. Two saves of one game at one tick, taken by
 * one app or by two apps that drew two tokens, differ by their ids alone.
 */
export const gameIn = ({ id: _, ...game }: Save.Save): Save.Save => game;

/** What an exit failed with: its first error. It throws for an exit that succeeded. */
export const failure = <E>(exit: Exit.Exit<unknown, E>): E => {
  if (!Exit.isFailure(exit)) {
    throw new Error("expected a failure");
  }
  return Option.getOrThrow(Cause.findErrorOption(exit.cause));
};
