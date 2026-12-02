/**
 * Resources are the configuration a game reads and never writes, each
 * declared by its key and the schema of its value, as a setting and an event
 * are. A layer gives a resource its value, and `Resource.withDefault` gives
 * it one to fall back on.
 *
 *   const Gravity = Resource.make("game/Gravity", Schema.Number).pipe(Resource.withDefault(-9.81))
 *   const g = yield* Gravity                      // -9.81 unless a layer overrides it
 *   App.make(App.define({ systems })).pipe(Effect.provide(Resource.layer(Gravity, -1.62)))
 *
 *   const Content = Resource.make("game/Content", GameContent)
 *   const content = yield* Content                // needs a layer, or it doesn't compile
 *   App.make(game).pipe(Effect.provide(Resource.decode(Content, JSON.parse(text))))
 *
 * A resource lives outside the world, so no save holds it and the world's hash
 * leaves it out. For game state that exists once, use a singleton, made with
 * `Singleton.define`.
 */
import { Context, Effect, Layer, Schema } from "effect";
import { dual } from "effect/Function";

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
 * What a system, a handler or a setup that reads a resource with no default
 * requires, by the resource's key. `App.make` requires it in turn, until a
 * layer provides the resource.
 *
 * @category Models
 */
export interface Required<out K extends string> {
  readonly "~arcadekit/Resource.Required": K;
}

/**
 * A resource, as `Resource.make` makes it. `yield*` on it reads its value,
 * and `Resource.layer` and `Resource.decode` read its key and its schema.
 *
 * `R` is what reading it requires: `Resource.Required<K>` for a resource a
 * layer must give, and `never` once `Resource.withDefault` has given it a
 * default.
 *
 * @category Models
 */
export interface Resource<
  K extends string,
  S extends Schema.Codec<unknown, unknown>,
  R = Required<K>,
> extends Context.Key<R, Frozen<S["Type"]>> {
  /** What identifies the resource, prefixed with its feature. */
  readonly key: K;
  /** The schema of its value, which `Resource.decode` decodes with. */
  readonly schema: S;
}

/** Gives the context key that holds a resource's value the resource's own fields. */
const declared = <
  K extends string,
  S extends Schema.Codec<unknown, unknown>,
  R,
>(
  holder: Context.Key<R, Frozen<S["Type"]>>,
  key: K,
  schema: S
): Resource<K, S, R> => Object.assign(holder, { key, schema });

/**
 * Makes a resource from its key and the schema of its value. It has no
 * default, so a system, a handler or a setup that reads it requires it, and
 * so does `App.make`: an app that no layer gives it doesn't compile.
 *
 *   const Content = Resource.make("game/Content", GameContent)
 *   const content = yield* Content
 *   App.make(game).pipe(Effect.provide(Resource.layer(Content, loaded)))
 *
 * `Resource.withDefault` gives it a value to fall back on, which leaves
 * nothing to provide.
 *
 * **Details**
 *
 * The key is a literal the compiler reads, as a component's name is: it tells
 * two resources apart in what `App.make` requires. The schema gives the value
 * its type, and `Resource.decode` decodes untyped input with it. A value a
 * layer gives is not decoded, since its type is checked where it is given.
 *
 * @category Constructors
 */
export const make = <
  const K extends string,
  S extends Schema.Codec<unknown, unknown>,
>(
  key: K,
  schema: S
): Resource<K, S> =>
  declared(Context.Service<Required<K>, Frozen<S["Type"]>>(key), key, schema);

/**
 * Gives a resource a default: the value it has wherever no layer gives it
 * one. It requires nothing, so neither does a system that reads it, and no
 * layer has to provide it.
 *
 *   const Gravity = Resource.make("game/Gravity", Schema.Number).pipe(Resource.withDefault(-9.81))
 *   const g = yield* Gravity                      // -9.81
 *
 * The default is a value of the resource's schema, which the compiler checks.
 * It is never decoded.
 *
 * **Gotchas**
 *
 * Every app in the process shares the default, so its value is read-only. Its
 * type says so all the way down, and a plain object or array in it is frozen
 * when the resource is first read, so a write to one throws. To give an app
 * another value, provide one with `Resource.layer`.
 *
 * @category Combinators
 */
export const withDefault: {
  // The piped form reads the default's type before the resource's, so the
  // resource is the one that carries the check: a schema whose type the
  // default is no value of leaves a type no resource is assignable to.
  <A>(
    value: A
  ): <const K extends string, S extends Schema.Codec<unknown, unknown>>(
    resource: Resource<K, S> &
      ([A] extends [Frozen<S["Type"]>]
        ? unknown
        : "this default is no value of the resource's schema")
  ) => Resource<K, S, never>;
  <const K extends string, S extends Schema.Codec<unknown, unknown>>(
    resource: Resource<K, S>,
    value: Frozen<S["Type"]>
  ): Resource<K, S, never>;
} = dual(
  2,
  <const K extends string, S extends Schema.Codec<unknown, unknown>>(
    resource: Resource<K, S>,
    value: Frozen<S["Type"]>
  ): Resource<K, S, never> =>
    declared(
      Context.Reference<Frozen<S["Type"]>>(resource.key, {
        defaultValue: () => freeze(value) as Frozen<S["Type"]>,
      }),
      resource.key,
      resource.schema
    )
);

/**
 * Returns a layer that gives a resource its value: the one a resource with no
 * default has none without, or another in place of a default. It freezes the
 * value, and decodes nothing, since the schema gives it its type here.
 *
 *   App.make(game).pipe(Effect.provide(Resource.layer(Content, loaded)))
 *
 * @category Layers
 */
export const layer = <
  K extends string,
  S extends Schema.Codec<unknown, unknown>,
  R,
>(
  resource: Resource<K, S, R>,
  value: Frozen<S["Type"]>
): Layer.Layer<R> =>
  Layer.succeed(resource, freeze(value) as Frozen<S["Type"]>);

/**
 * Returns a layer that gives a resource the value its schema decodes from
 * `input`, such as the JSON a game loaded before the app starts. The layer
 * fails with the schema's `Schema.SchemaError` when the schema rejects the
 * input, and freezes the value it decoded.
 *
 *   App.make(game).pipe(Effect.provide(Resource.decode(Content, JSON.parse(text))))
 *
 * @category Layers
 */
export const decode = <
  K extends string,
  S extends Schema.Codec<unknown, unknown>,
  R,
>(
  resource: Resource<K, S, R>,
  input: unknown
): Layer.Layer<R, Schema.SchemaError> =>
  Layer.effect(
    resource,
    Effect.map(
      Schema.decodeUnknownEffect(resource.schema)(input),
      (value) => freeze(value) as Frozen<S["Type"]>
    )
  );
