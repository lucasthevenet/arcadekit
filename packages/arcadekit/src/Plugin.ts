/**
 * Plugins bundle everything a feature needs into a single value: its systems,
 * its action handlers, the services it provides, and what it spawns when a
 * game starts.
 *
 *   const Physics = Plugin.define("physics/Physics")
 *   const Velocity = Physics.component("physics/Velocity", { x: Field.f32 })
 *   const Movement = Physics.tick("physics/Movement", function* () { ... })
 *
 *   const PhysicsLive = Physics.make({
 *     systems: [Movement, Collision, Draw],
 *     layer: RendererLive,                // services its frame systems use
 *     setup: spawnWalls                    // runs when a game starts fresh
 *   })
 *
 *   const Combat = Plugin.make("combat/Combat", {
 *     plugins: [PhysicsLive],              // dependencies come first
 *     systems: [Damage],
 *     handlers: [strike]
 *   })
 *
 *   const app = yield* App.make(App.define({ plugins: [Combat, Audio] }))
 *
 * `Plugin.define` defines a plugin by its contract: its name and the plugins
 * it depends on. The plugin's pieces are written against the definition.
 * Its `component` defines a component that only the plugin acts on, so a
 * game that spawns a velocity and leaves `PhysicsLive` out doesn't compile.
 * Its `tick` defines a system that may spawn only what the plugin and those
 * it depends on keep. `make` finishes the plugin. `Plugin.make` makes a
 * plugin of its name and all of the rest at once, as `Combat` is made.
 *
 * A plugin that several others depend on is installed once. Its systems are
 * registered once, and its layer is built once.
 *
 * Components, events and actions are plain values, which a plugin's module
 * exports like anything else. A save finds its components and events by
 * their names, so a plugin doesn't list them. What a plugin spawns when a
 * game starts fresh is its `setup`. Loading a save doesn't run it, since the
 * save already holds what it spawned.
 */
import type { Effect, Layer } from "effect";

import * as Action from "./Action.ts";
import { Component } from "./Ecs/component.ts";
import type {
  Closed,
  ComponentDef,
  ComponentInput,
  ComponentOptions,
  Kept,
  LiteralName,
  Schema,
  Storage,
} from "./Ecs/component.ts";
import type { BuiltIn, Sim } from "./Services.ts";
import * as System from "./System.ts";

declare const Types: unique symbol;

/**
 * Any system, whatever its error and requirements.
 *
 * @category Type-level
 */
export type AnySystem = System.System<unknown, unknown>;
/**
 * Any action handler, whatever its action, result and requirements.
 *
 * @category Type-level
 */
export type AnyHandler = Action.AnyHandler;

/**
 * A plugin, as `Plugin.make` returns it and `App.make` installs it.
 *
 * @typeParam TickE    what the plugin's systems can fail with
 * @typeParam Han      the plugin's action handlers, from which `dispatch` is typed
 * @typeParam Provided services its layer provides to the whole app, and its
 *   `Plugin.Installed`
 * @typeParam E        what building its layer or running its setup can fail with
 * @typeParam RIn      what its layer requires that its dependencies don't provide
 * @typeParam Needs    what its systems, handlers and setup require
 * @typeParam Sys      its systems, dependencies first, in the order a tick runs them
 * @typeParam Id       its name
 * @typeParam Deps     the plugins it depends on
 * @typeParam Own      its own systems, not its dependencies'
 * @typeParam Hands    its own handlers
 *
 * @category Models
 */
export interface Plugin<
  out TickE = never,
  out Han = never,
  out Provided = never,
  out E = never,
  out RIn = never,
  out Needs = never,
  out Sys extends readonly AnySystem[] = readonly AnySystem[],
  out Id extends string = string,
  out Deps extends readonly Any[] = readonly Any[],
  out Own extends readonly AnySystem[] = readonly AnySystem[],
  out Hands extends readonly AnyHandler[] = readonly AnyHandler[],
> {
  readonly name: Id;
  readonly systems: readonly AnySystem[];
  readonly handlers: readonly AnyHandler[];
  readonly layer: Layer.Layer<never, unknown, unknown> | undefined;
  readonly setup: Effect.Effect<void, unknown, unknown> | undefined;
  /** The plugins this one depends on. */
  readonly plugins: readonly Any[];
  /** @internal Holds no value. It carries the plugin's types. */
  readonly [Types]?: {
    readonly TickE: TickE;
    readonly Han: Han;
    readonly Provided: Provided;
    readonly E: E;
    readonly RIn: RIn;
    readonly Needs: Needs;
    readonly Sys: Sys;
    readonly Id: Id;
    readonly Deps: Deps;
    readonly Own: Own;
    readonly Hands: Hands;
  };
}

/**
 * Any plugin, whatever its types.
 *
 * @category Type-level
 */
export type Any = Plugin<unknown, unknown, unknown, unknown, unknown, unknown>;

/**
 * What a game requires where its code uses what only the plugin named `Id`
 * acts on: that the plugin is among the game's plugins. Every plugin
 * provides its own, by its name, so a game that leaves the plugin out
 * doesn't compile: `App.make` requires it from outside, as
 * `Installed<"arcadekit/Timer">`. It stands for nothing at run time.
 *
 * @category Type-level
 */
export interface Installed<out Id extends string> {
  readonly "~arcadekit/Plugin.Installed": Id;
}

/**
 * The component `D`, marked as one that only the plugin named `Id` acts on,
 * as `Timer.Lifetime` is one that only `Timer.plugin` counts down. Naming
 * the component in `Commands.spawns` requires `Plugin.Installed<Id>`, so a
 * game that spawns or adds it and leaves the plugin out doesn't compile.
 *
 * A plugin's definition marks the components it defines: see
 * `Plugin.define`. Mark with `KeptBy` what a definition's `component`
 * doesn't define: a tag, a relation, or a component defined elsewhere. A
 * definition checks what its systems, handlers and setup spawn against
 * either mark.
 *
 *   const Def = Component.tag("physics/Frozen")
 *   export const Frozen: Plugin.KeptBy<typeof Def, "physics/Physics"> = Def
 *
 * A value of a marked component is marked too, and so is a component that
 * `requires` it, bare or with a value, at any depth.
 *
 * @category Type-level
 */
export type KeptBy<D extends ComponentDef, Id extends string> =
  D extends ComponentDef<
    infer S extends Schema,
    infer St extends Storage,
    infer N extends string,
    infer R extends string,
    infer K extends string
  >
    ? ComponentDef<S, St, N, R, (string extends K ? never : K) | Id>
    : never;

// Distributive, so they work on a union of plugins and give `never` for none.
/**
 * The error a plugin's systems can fail with, or a union's.
 *
 * @category Type-level
 */
export type TickErrorOf<T> =
  T extends Plugin<infer X, unknown, unknown, unknown, unknown, unknown>
    ? X
    : never;
/**
 * A plugin's action handlers, or a union's.
 *
 * @category Type-level
 */
export type HandlerOf<T> =
  T extends Plugin<unknown, infer X, unknown, unknown, unknown, unknown>
    ? X
    : never;
/**
 * The services a plugin's layer provides and its `Plugin.Installed`, or a
 * union's.
 *
 * @category Type-level
 */
export type ProvidedOf<T> =
  T extends Plugin<unknown, unknown, infer X, unknown, unknown, unknown>
    ? X
    : never;
/**
 * The error that building a plugin's layer or running its setup can fail with.
 *
 * @category Type-level
 */
export type ErrorOf<T> =
  T extends Plugin<unknown, unknown, unknown, infer X, unknown, unknown>
    ? X
    : never;
/**
 * What a plugin's layer requires that its dependencies don't provide.
 *
 * @category Type-level
 */
export type LayerNeedsOf<T> =
  T extends Plugin<unknown, unknown, unknown, unknown, infer X, unknown>
    ? X
    : never;
/**
 * What a plugin's systems, handlers and setup require.
 *
 * @category Type-level
 */
export type NeedsOf<T> =
  T extends Plugin<unknown, unknown, unknown, unknown, unknown, infer X>
    ? X
    : never;

/**
 * The systems of a list of plugins, in the order an app runs them, with each
 * plugin's dependencies ahead of its own, as far as the compiler knows them.
 * `System.Misordered` checks this list.
 *
 * @category Type-level
 */
export type SystemsOf<
  P extends readonly Any[],
  Out extends readonly AnySystem[] = readonly [],
> = P extends readonly [
  infer H extends Any,
  ...infer Rest extends readonly Any[],
]
  ? SystemsOf<Rest, System.Listing<Out, Sys<H>>>
  : Out;

type Sys<T> =
  T extends Plugin<
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    infer X extends readonly AnySystem[]
  >
    ? X
    : never;

type SystemError<T> = T extends System.System<infer E, unknown> ? E : never;
type SystemNeeds<T> = T extends System.System<unknown, infer R> ? R : never;
type HandlerNeeds<T> =
  T extends Action.Handler<string, infer _P, unknown, unknown, infer R>
    ? R
    : never;
type LayerProvides<L> =
  L extends Layer.Layer<infer ROut, unknown, unknown> ? ROut : never;
type LayerError<L> = L extends Layer.Layer<never, infer E, unknown> ? E : never;
type LayerNeeds<L> =
  L extends Layer.Layer<never, unknown, infer RIn> ? RIn : never;
type EffectError<T> =
  T extends Effect.Effect<unknown, infer E, unknown> ? E : never;
type EffectNeeds<T> =
  T extends Effect.Effect<unknown, unknown, infer R> ? R : never;

type NameOf<T> = T extends { readonly name: infer N extends string }
  ? N
  : string;
type InstalledIfLiteral<Id extends string> = string extends Id
  ? never
  : Installed<Id>;
type OwnOf<T> =
  T extends Plugin<
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    readonly AnySystem[],
    string,
    readonly Any[],
    infer Own extends readonly AnySystem[]
  >
    ? Own
    : readonly [];
type DepsOf<T> =
  T extends Plugin<
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    readonly AnySystem[],
    string,
    infer Deps extends readonly Any[]
  >
    ? Deps
    : readonly [];
type HandsOf<T> =
  T extends Plugin<
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    unknown,
    readonly AnySystem[],
    string,
    readonly Any[],
    readonly AnySystem[],
    infer Hands extends readonly AnyHandler[]
  >
    ? Hands
    : readonly [];

type Walk<
  P extends readonly Any[],
  Seen extends string,
  Out extends readonly AnySystem[],
> = P extends readonly [infer H, ...infer Rest extends readonly Any[]]
  ? string extends NameOf<H>
    ? Walk<Rest, Seen, readonly [...Out, ...OwnOf<H>]>
    : NameOf<H> extends Seen
      ? Walk<Rest, Seen, Out>
      : Walk<Rest, Seen | NameOf<H>, readonly [...Out, ...OwnOf<H>]>
  : readonly [Seen, Out];

type WalkHands<
  P extends readonly Any[],
  Seen extends string,
  Out extends readonly AnyHandler[],
> = P extends readonly [infer H, ...infer Rest extends readonly Any[]]
  ? string extends NameOf<H>
    ? WalkHands<Rest, Seen, readonly [...Out, ...HandsOf<H>]>
    : NameOf<H> extends Seen
      ? WalkHands<Rest, Seen, Out>
      : WalkHands<Rest, Seen | NameOf<H>, readonly [...Out, ...HandsOf<H>]>
  : readonly [Seen, Out];

type NamedOf<H extends readonly AnyHandler[]> = {
  readonly [K in keyof H]: {
    readonly name: H[K] extends {
      readonly action: { readonly name: infer N extends string };
    }
      ? N
      : string;
  };
};

type PluginNames<P extends readonly Any[]> = {
  readonly [K in keyof P]: { readonly name: NameOf<P[K]> };
};

/** Duplicate names of plugins in one list, and in each dependency list. */
type PluginClashes<P extends readonly Any[]> =
  | System.Duplicated<PluginNames<P>, "plugin">
  | (P extends readonly [infer H, ...infer Rest extends readonly Any[]]
      ? PluginClashes<DepsOf<H>> | PluginClashes<Rest>
      : never);

type Gathered<P extends readonly Any[]> = Walk<P, never, readonly []>[1];
type GatheredHands<P extends readonly Any[]> = WalkHands<
  P,
  never,
  readonly []
>[1];

/** Whether one of a list is typed `any`. */
type AnyIn<P extends readonly unknown[]> = true extends {
  [K in keyof P]: 0 extends 1 & P[K] ? true : false;
}[number]
  ? true
  : false;

/**
 * What `App.define` and `Plugin.make` ask of their list of plugins: nothing,
 * unless one of them is typed `any`, as a plugin whose import failed is. The
 * compiler can read nothing of such a plugin, its systems' order, its names
 * or what it needs, so the list doesn't compile, and the error says which.
 *
 * @category Type-level
 */
export type Typed<P extends readonly unknown[]> =
  AnyIn<P> extends true
    ? {
        readonly "A plugin of this list is typed any, as a plugin whose import failed is, so the compiler can check nothing of it: fix its import, or give it its type": P;
      }
    : unknown;

/**
 * What `App.define` and `Plugin.make` check of a list of systems: their order
 * and their names, unless a plugin is typed `any`, which `Plugin.Typed` says
 * alone, since nothing else of the list can be read.
 *
 * @category Type-level
 */
export type Checked<
  P extends readonly Any[],
  S extends readonly AnySystem[],
  H extends readonly AnyHandler[],
> =
  AnyIn<P> extends true
    ? unknown
    : System.Ordered<System.Listing<SystemsOf<P>, S>, Clashes<P, H, S>>;

/**
 * Duplicate system, handler and plugin names reachable from `plugins`, plus
 * the caller's own systems and handlers. A shared dependency is counted once.
 *
 * @category Type-level
 */
export type Clashes<
  P extends readonly Any[],
  H extends readonly AnyHandler[],
  S extends readonly AnySystem[],
> =
  | PluginClashes<P>
  | System.Duplicated<readonly [...Gathered<P>, ...S]>
  | System.Duplicated<NamedOf<readonly [...GatheredHands<P>, ...H]>, "handler">;

/**
 * What `Plugin.define` takes after the plugin's name: the plugins it
 * depends on.
 *
 * @category Options
 */
export type DefineOptions<P extends readonly Any[]> = {
  /** The plugins this one depends on, installed first. */
  readonly plugins?: readonly [...P] & Typed<P>;
};

/**
 * What a definition's `make` takes: the plugin's systems and action
 * handlers, its layer and its setup.
 *
 * @category Options
 */
export type MakeOptions<
  S extends readonly AnySystem[],
  H extends readonly AnyHandler[],
  L extends Layer.Layer<never, unknown, unknown>,
  SU extends Effect.Effect<void, unknown, unknown>,
> = {
  readonly systems?: readonly [...S];
  readonly handlers?: readonly [...H];
  /**
   * Services for the whole app, which its frame and input systems require.
   * The code of the tick requires only the built-in services and
   * resources, since what a service keeps is no part of the world. While
   * the layer builds, it can read the built-in services and use whatever
   * the plugins in `plugins` provide. It is built again when a save is
   * loaded, so commands, `World.writes` and a query that writes don't
   * compile here: spawn in `setup`. What it acquires is released when the
   * app is closed.
   */
  readonly layer?: System.LayerGated<L>;
  /**
   * Runs once when a game starts fresh, after every plugin's layer is
   * built, to spawn the initial entities. It must not wait or leave a fiber
   * running when it ends, or `App.make` dies. It doesn't run when the app
   * is loaded from a save, which already holds those entities. It runs as a
   * system of the tick does, so real time, `Frame`, sound, a view and the
   * devices don't compile here.
   */
  readonly setup?: System.TickEffect<SU>;
};

/**
 * What `Plugin.make` takes after the plugin's name: what `Plugin.define`
 * takes and what a definition's `make` takes, in one object.
 *
 * @category Options
 */
export type Options<
  S extends readonly AnySystem[],
  H extends readonly AnyHandler[],
  L extends Layer.Layer<never, unknown, unknown>,
  SU extends Effect.Effect<void, unknown, unknown>,
  P extends readonly Any[],
> = DefineOptions<P> & MakeOptions<S, H, L, SU> & Checked<P, S, H>;

/**
 * The plugin that `Plugin.make` makes of a name and its options, and that a
 * definition's `make` makes of its options.
 *
 * @category Type-level
 */
export type Made<
  Id extends string,
  S extends readonly AnySystem[],
  H extends readonly AnyHandler[],
  L extends Layer.Layer<never, unknown, unknown>,
  SU extends Effect.Effect<void, unknown, unknown>,
  P extends readonly Any[],
> = Plugin<
  SystemError<S[number]> | TickErrorOf<P[number]>,
  H[number] | HandlerOf<P[number]>,
  LayerProvides<L> | ProvidedOf<P[number]> | InstalledIfLiteral<Id>,
  LayerError<L> | EffectError<SU> | ErrorOf<P[number]>,
  | Exclude<LayerNeeds<L>, ProvidedOf<P[number]> | BuiltIn>
  | LayerNeedsOf<P[number]>,
  | SystemNeeds<S[number]>
  | HandlerNeeds<H[number]>
  | Exclude<EffectNeeds<SU>, Sim>
  | NeedsOf<P[number]>,
  System.Listing<SystemsOf<P>, S>,
  Id,
  P,
  S,
  H
>;

/**
 * Makes a plugin: a feature of a game, with the plugins it depends on, its
 * systems and action handlers, the services its layer provides, and what it
 * does at startup.
 *
 *   const Combat = Plugin.make("game/Combat", {
 *     plugins: [Physics],
 *     systems: [ApplyDamage, Die],
 *     handlers: [Attack],
 *   })
 *
 * **Details**
 *
 * - `Plugin.define(name, { plugins }).make(options)` makes the same plugin
 *   from a definition, which its components, systems and handlers are
 *   written against. `Plugin.make` is enough for a plugin that keeps no
 *   component and whose systems need no check where they are written: a
 *   game that leaves out a plugin it needs still doesn't compile, where it
 *   is run.
 * - A plugin that two others depend on is installed once. Two different
 *   plugins with the same name are refused when the app is made.
 * - If a layer or a setup fails, `App.make` fails with that error.
 * - Its systems run in the order they are listed, after those of the plugins
 *   it depends on. A list in which a system watches a component ahead of one
 *   that writes it doesn't compile. See `System.Misordered`.
 *
 * @category Constructors
 */
export const make = <
  const Id extends string,
  S extends readonly AnySystem[] = readonly [],
  H extends readonly AnyHandler[] = readonly [],
  L extends Layer.Layer<never, unknown, unknown> = Layer.Layer<never>,
  SU extends Effect.Effect<void, unknown, unknown> = Effect.Effect<void>,
  P extends readonly Any[] = readonly [],
>(
  name: Id,
  options: Options<S, H, L, SU, P>
): Made<Id, S, H, L, SU, P> => ({
  name,
  systems: options.systems ?? [],
  handlers: options.handlers ?? [],
  layer: options.layer,
  setup: options.setup as Effect.Effect<void, unknown, unknown> | undefined,
  plugins: options.plugins ?? [],
});

const UNLISTED_MSG =
  "This system, handler or setup spawns or adds a component that a plugin outside its definition keeps. Add the plugin named here to the plugins that Plugin.define is given." as const;

type Unlisted<Eff, Id extends string, P extends readonly Any[]> = Exclude<
  Extract<System.GenServices<Eff>, Installed<string>>,
  Installed<Id> | ProvidedOf<P[number]>
>;

type Listed<Eff, Id extends string, P extends readonly Any[], Ok> = [
  Unlisted<Eff, Id, P>,
] extends [never]
  ? Ok
  : {
      readonly [K in typeof UNLISTED_MSG]: Unlisted<
        Eff,
        Id,
        P
      >["~arcadekit/Plugin.Installed"];
    };

/**
 * A plugin's contract, as `Plugin.define` returns it: its name and the
 * plugins it depends on. The plugin's pieces are written against it, each in
 * its own file if need be: the components that only the plugin acts on, its
 * systems of the tick and its action handlers. `make` finishes the plugin
 * with them.
 *
 * A system that `tick` makes, a handler that `handler` makes and the
 * `setup` that `make` is given spawn and add only what this plugin keeps
 * and what the plugins in `plugins` keep, at any depth. One that spawns or
 * adds a component that another plugin keeps doesn't compile. The error is
 * at its body, and names the plugin to list in `plugins`.
 *
 * @category Models
 */
export interface Definition<
  out Id extends string,
  P extends readonly Any[] = readonly [],
> {
  /** The plugin's name, as `Plugin.define` was given it. */
  readonly name: Id;
  /** The plugins this one depends on, as `Plugin.define` was given them. */
  readonly plugins: readonly [...P];
  /**
   * Defines a component with data, as `Component.define` does, marked as one
   * that only this plugin acts on. Naming it in `Commands.spawns` requires
   * `Plugin.Installed` of the plugin's name, and so does naming a component
   * that requires it.
   */
  readonly component: <
    const N extends string,
    S extends Schema,
    St extends Storage = "table",
    const Req extends readonly ComponentInput[] = readonly [],
  >(
    name: LiteralName<N>,
    schema: S,
    options?: ComponentOptions<S, St, Req>
  ) => ComponentDef<S, St, N, Closed<Req[number]>, Kept<Req[number]> | Id>;
  /**
   * Defines a system of the tick, as `System.tick` does, and returns the
   * same system. A body that spawns or adds a component that a plugin
   * outside the definition keeps doesn't compile: the error is at the body,
   * and names that plugin. A body that `System.tick` refuses is refused too.
   *
   * There is no `frame` or `input`. A system of the frame or of input can't
   * require `Commands`, so it never spawns a kept component: make it with
   * `System.frame` or `System.input`.
   */
  readonly tick: <
    const N extends string,
    Eff extends Effect.Effect<unknown, unknown, unknown>,
  >(
    name: N,
    body: Listed<Eff, Id, P, System.TickBody<Eff>>
  ) => ReturnType<typeof System.tick<N, Eff>>;
  /**
   * Defines an action's handler, as `Action.handler` does, and returns the
   * same handler. Its body is checked as the body of `tick` is. A body that
   * fails with an error its action doesn't declare is refused, as
   * `Action.handler` refuses it.
   */
  readonly handler: <
    N extends string,
    Payload,
    E,
    Eff extends Effect.Effect<unknown, E, unknown>,
    A,
  >(
    action: Action.Action<N, Payload, E>,
    body: Listed<Eff, Id, P, Action.HandlerBody<Payload, Eff, A>>
  ) => ReturnType<typeof Action.handler<N, Payload, E, Eff, A>>;
  /**
   * Finishes the plugin, as `Plugin.make` makes it of the definition's name
   * and `plugins` and of `options`. It takes no `plugins`: the definition
   * has them. Its `setup` is checked as the body of `tick` is.
   *
   * A system in `systems` or a handler in `handlers` that the definition
   * didn't make isn't checked: what it requires of another plugin is
   * required of the game, as it is of a plugin that `Plugin.make` makes.
   */
  readonly make: <
    S extends readonly AnySystem[] = readonly [],
    H extends readonly AnyHandler[] = readonly [],
    L extends Layer.Layer<never, unknown, unknown> = Layer.Layer<never>,
    SU extends Effect.Effect<void, unknown, unknown> = Effect.Effect<void>,
  >(
    options: MakeOptions<S, H, L, SU> & {
      readonly setup?: Listed<SU, Id, P, unknown>;
    } & Checked<P, S, H>
  ) => Made<Id, S, H, L, SU, P>;
}

/**
 * Defines a plugin by its contract, before it is made: its name and the
 * plugins it depends on. The plugin's components, systems and handlers are
 * written against the definition, and its `make` finishes the plugin.
 *
 *   export const Physics = Plugin.define("physics/Physics", { plugins: [Timer.plugin] })
 *   export const Velocity = Physics.component("physics/Velocity", { x: Field.f32 })
 *   export const Movement = Physics.tick("physics/Movement", function* () { ... })
 *
 *   export const PhysicsLive = Physics.make({ systems: [Movement] })
 *
 * **Details**
 *
 * - A game that spawns or adds a `Velocity`, or a component that requires
 *   one, and leaves `PhysicsLive` out doesn't compile: `App.make` requires
 *   `Plugin.Installed<"physics/Physics">`. Reading it in a query requires
 *   nothing.
 * - A system of `Physics.tick`, a handler of `Physics.handler` or the
 *   `setup` of `Physics.make` may spawn a velocity, or a `Timer.Lifetime`,
 *   which `Timer.plugin` keeps. One that spawns or adds a component that
 *   another plugin keeps doesn't compile, and the error is at its body.
 * - `name` is a literal the compiler reads. A name typed `string` doesn't
 *   compile, since the components defined from it would require no plugin.
 * - `Plugin.define(name, { plugins }).make(options)` is the plugin that
 *   `Plugin.make(name, { plugins, ...options })` makes. `component` is
 *   `Component.define`, `tick` is `System.tick` and `handler` is
 *   `Action.handler`: what they check is in the types alone.
 * - Mark a tag, a relation, or a component defined elsewhere with
 *   `Plugin.KeptBy`.
 *
 * @category Constructors
 */
export const define = <
  const Id extends string,
  P extends readonly Any[] = readonly [],
>(
  name: Id &
    (string extends Id
      ? 'A plugin\'s name is a literal, "physics/Physics"'
      : unknown),
  options: DefineOptions<P> = {}
): Definition<Id, P> => ({
  name,
  plugins: options.plugins ?? ([] as unknown as readonly [...P]),
  component: Component.define,
  tick: System.tick as Definition<Id, P>["tick"],
  handler: Action.handler as Definition<Id, P>["handler"],
  make: (rest) => make(name as Id, { ...options, ...rest }),
});
