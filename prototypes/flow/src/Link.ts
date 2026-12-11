import type { Closes, Paced } from "arcadekit/Driver";
/**
 * How a scene gets its run.
 *
 * `Link.alone` plays the scene's own world, with nothing joined. A scene
 * that needs a room returns an Effect of a session instead, the same shape
 * `Driver.start` runs. The scene's declaration stays a schema either way.
 */
import type { Effect, Scope } from "effect";

/** Plays the scene's world with no room. */
export const alone = { _tag: "Alone" as const };

/** `Link.alone`: the scene's own world. */
export type Alone = typeof alone;

/**
 * A session a scene plays in place of its own world, such as one joined
 * through a room. It fails with one of the scene's rejections.
 */
export type Session<E> = Effect.Effect<Paced<E> & Closes, E, Scope.Scope>;

/** What a scene's Layer returns for one set of arguments. */
export type Target<E> = Alone | Session<E>;

/** Whether `target` is `Link.alone`. */
export const isAlone = <E>(target: Target<E>): target is Alone =>
  target === alone;
