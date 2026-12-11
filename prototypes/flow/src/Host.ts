/**
 * The host plays a game and wears the looks. It provides platform layers,
 * the display and the looks, and none of a scene's behaviour.
 *
 *   export const Battlefield = Host.canvas(Grimbonk, {
 *     looks: [RunLook, PartyLook, MatchLook],
 *     layer: GrimbonkLive,
 *   })
 *   const game = yield* Battlefield.play
 */
import * as Driver from "arcadekit/Driver";
import { Effect, Layer, Scope } from "effect";

import * as Look from "./Look.ts";

/**
 * A canvas: one game, the looks it wears, and the Effect that plays it.
 * The Effect's requirements are whatever the game's layers still need,
 * such as a rooms contract.
 */
export interface Canvas<A, E, R> {
  readonly looks: readonly Look.Look[];
  readonly play: Effect.Effect<A, E, R>;
}

/**
 * Plays `game` with `looks` worn by the worlds they name. `layer` is the
 * game's layer, `Grimbonk.layer(...)`.
 */
export const canvas = <A, E, R, E2, R2>(
  game: { run(): Effect.Effect<A, E, R> },
  options: {
    readonly looks: readonly Look.Look[];
    readonly layer: Layer.Layer<unknown, E2, R2>;
  }
): Canvas<A, E | E2, R2 | Scope.Scope> => ({
  looks: options.looks,
  play: Effect.gen(function* () {
    // The caller's scope outlives this effect. The runs fork into it, so
    // they keep playing after the handle is returned.
    const scope = yield* Effect.scope;
    const display = yield* Driver.Display;
    return yield* game
      .run()
      .pipe(
        Effect.provideService(Look.Looks, options.looks),
        Effect.provideService(Driver.Display, display),
        Scope.provide(scope),
        Effect.provide(options.layer)
      );
  }),
});
