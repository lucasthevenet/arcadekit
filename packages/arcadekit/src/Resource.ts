/**
 * Resources are configuration values that the tick reads, built on
 * `Context.Reference` and `Context.Service`.
 *
 *   const Gravity = Resource.make("game/Gravity", 9.81)
 *   const g = yield* Gravity                      // 9.81 unless overridden
 *   App.make(App.define({ systems })).pipe(Effect.provide(Resource.layer(Gravity, 1.62)))
 *
 * A resource made with `Resource.make` has a default that a layer can
 * override. One made with `Resource.required` has none, such as content a
 * game loads before a run, and every maker requires it until a layer
 * provides it.
 *
 * A resource lives outside the world, so no save holds it and the world's hash
 * leaves it out. For game state that exists once, use a singleton, made with
 * `Singleton.define`. No recording holds it either, so what differs from one
 * run of a game to the next, such as the heroes picked, goes in as an action.
 */
import { Context, Layer } from "effect";

import type { Frozen as Deep } from "./Ecs/Frozen.ts";

/**
 * A resource's value, read-only all the way down, since every app that reads
 * the resource shares one value. A function, and a value that is not an
 * object, keep their own type.
 *
 * @category Type-level
 */
export type Frozen<A> = Deep<A>;

/** Freezes plain objects and arrays, and what they hold, in place. */
const freeze = <A>(value: A): Frozen<A> => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    const proto: unknown = Object.getPrototypeOf(value);
    if (Array.isArray(value) || proto === Object.prototype || proto === null) {
      Object.freeze(value);
      for (const held of Object.values(value)) {
        freeze(held);
      }
    }
  }
  return value as Frozen<A>;
};

/**
 * Makes a resource from its key and its default value, which a layer can
 * override. Nothing has to provide it. For a value with no default, use
 * `Resource.required`.
 *
 *   const Gravity = Resource.make("game/Gravity", 9.81)
 *
 * **Gotchas**
 *
 * Every app in the process shares the default, so the value is read-only. Its
 * type says so all the way down. A plain object or array in it is frozen when
 * the resource is first read, so a write to one throws. To change the value,
 * provide another with `Resource.layer`.
 *
 * @category Constructors
 */
export const make = <A>(
  key: string,
  defaultValue: A
): Context.Reference<Frozen<A>> =>
  Context.Reference<Frozen<A>>(key, {
    defaultValue: () => freeze(defaultValue),
  });

/**
 * What a resource with no default puts among an app's requirements, by its
 * key. `App.make` and every other maker require it until a layer provides it.
 *
 * @category Type-level
 */
export interface Unprovided<out K extends string> {
  readonly "~arcadekit/Resource.Unprovided": K;
}

/**
 * Makes a resource with no default, from the type of its value and its key.
 * The tick reads it as it reads any resource, and `App.make` doesn't compile
 * to run until a layer provides it, made with `Resource.layer`.
 *
 *   const Content = Resource.required<GameContent>()("game/Content")
 *   const { heroes } = yield* Content
 *   App.make(game).pipe(Effect.provide(Resource.layer(Content, loaded)))
 *
 * A plugin's `layer` may provide it instead, and then the app no longer
 * requires it from outside.
 *
 * **Gotchas**
 *
 * It is called twice, once with the type and once with the key, so that the
 * key stays in its type. A layer of one required resource then doesn't
 * provide another. The value is read-only and frozen, as a default is.
 *
 * @category Constructors
 */
export const required =
  <A>() =>
  <const K extends string>(key: K): Context.Service<Unprovided<K>, Frozen<A>> =>
    Context.Service<Unprovided<K>, Frozen<A>>(key);

/**
 * Returns a layer that provides a resource's value: it overrides the default
 * of one made with `Resource.make`, and provides one made with
 * `Resource.required`. It freezes the value as `Resource.make` freezes a
 * default.
 *
 * @category Layers
 */
export function layer<K extends string, A>(
  resource: Context.Service<Unprovided<K>, A>,
  value: A
): Layer.Layer<Unprovided<K>>;
export function layer<A>(
  resource: Context.Reference<A>,
  value: A
): Layer.Layer<never>;
export function layer<I, A>(
  resource: Context.Key<I, A>,
  value: A
): Layer.Layer<I> {
  return Layer.succeed(resource, freeze(value) as A);
}
