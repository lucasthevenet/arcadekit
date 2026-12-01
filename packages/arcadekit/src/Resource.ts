/**
 * Resources are configuration values with a default that a layer can override,
 * built on `Context.Reference`, or with no default, which a layer provides.
 *
 *   const Gravity = Resource.make("game/Gravity", 9.81)
 *   const g = yield* Gravity                      // 9.81 unless overridden
 *   App.make(App.define({ systems })).pipe(Effect.provide(Resource.layer(Gravity, 1.62)))
 *
 *   const Content = Resource.required<GameContent>()("game/Content")
 *   App.make(game).pipe(Effect.provide(Resource.layer(Content, loaded)))  // or it doesn't compile
 *
 * A resource lives outside the world, so no save holds it and the world's hash
 * leaves it out. For game state that exists once, use a singleton, made with
 * `Singleton.define`.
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
 * override. Nothing has to provide it.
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
 * What a system that reads a resource made with `Resource.required` requires,
 * by the resource's key. `App.make` requires it in turn, until a layer
 * provides the resource.
 *
 * @category Models
 */
export interface Required<out K extends string> {
  readonly "~arcadekit/Resource.Required": K;
}

/**
 * Makes a resource with no default, such as content loaded before the app
 * starts. A system that reads it requires it, and so does `App.make`, so an
 * app that no `Resource.layer` gives it doesn't compile.
 *
 *   const Content = Resource.required<GameContent>()("game/Content")
 *   const content = yield* Content
 *   App.make(game).pipe(Effect.provide(Resource.layer(Content, loaded)))
 *
 * **Details**
 *
 * The key is a literal the compiler reads, as a component's name is: it tells
 * two required resources apart in what `App.make` requires. The value is
 * read-only and frozen, as a default of `Resource.make` is.
 *
 * @category Constructors
 */
export const required =
  <A>() =>
  <const K extends string>(key: K): Context.Service<Required<K>, Frozen<A>> =>
    Context.Service<Required<K>, Frozen<A>>(key);

/**
 * Returns a layer that gives a resource its value: in place of the default of
 * one made with `Resource.make`, or the value one made with
 * `Resource.required` has none without. It freezes the value as
 * `Resource.make` freezes a default.
 *
 * @category Layers
 */
export const layer = <I, A>(
  resource: Context.Key<I, A>,
  value: A
): Layer.Layer<I> => Layer.succeed(resource, freeze(value) as A);
