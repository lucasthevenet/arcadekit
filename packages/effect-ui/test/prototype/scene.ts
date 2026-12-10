/* oxlint-disable effecttsgo/any-unknown-in-error-context, effecttsgo/unsafe-effect-type-assertion -- a throwaway prototype: its runner erases what a scene needs and fails with, which the signatures say. */
/**
 * THROWAWAY PROTOTYPE of `arcadekit/Scene`: a run with a name, typed args
 * and a scope.
 *
 *   const Solo = Scene.make("Solo", {
 *     args: { hero: Schema.String },
 *     protocols: [Play],
 *     start: ({ hero }) => Driver.start(Game, { hz: 60 }),
 *   })
 *
 *   yield* Scene.run(Solo, { hero: "templar" })     // to its end
 *   const playing = yield* Scene.start(Solo, ...)   // in a scope
 *
 * A scene run or started from inside another covers that one until it ends.
 */
import type { Driver, View } from "arcadekit";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Fiber,
  Option,
  Schema,
} from "effect";
import type { Scope } from "effect";

import type * as Protocol from "./protocol.ts";

export type AnyRun = Driver.Running<unknown, unknown, unknown>;

type Fields = Schema.Struct.Fields;
type ArgsFrom<F extends Fields> = Schema.Struct<F>["Type"];

/** What a run fails with as it ends. */
type EndOf<Run> =
  Run extends Driver.Running<infer _A, infer End, infer _U> ? End : never;

/** What a run hands its UI. */
type UiOf<Run> =
  Run extends Driver.Running<infer _A, infer _End, infer U> ? U : never;

/** The actions the game of a run has a handler for. */
type HandledBy<Run> =
  UiOf<Run> extends infer U
    ? U extends View.Bridge<infer Has>
      ? Has
      : never
    : never;

/** What a scene's game lacks of the protocols it lists: a sentence for each. */
type Unspoken<Ps extends ReadonlyArray<Protocol.Any>, Run> = {
  readonly [I in keyof Ps]: [UiOf<Run>] extends [undefined]
    ? `The game of this scene lists no View.plugin, so nothing can read the protocol "${Protocol.KeyOf<Ps[I]>}" of it`
    : [Exclude<Protocol.SendsOf<Ps[I]>, HandledBy<Run>>] extends [never]
      ? never
      : `The game of this scene has no handler for the action "${Exclude<Protocol.SendsOf<Ps[I]>, HandledBy<Run>>["name"]}" of the protocol "${Protocol.KeyOf<Ps[I]>}"`;
}[number];

/**
 * What `Scene.make` asks of a scene's protocols: nothing, unless its game
 * does not speak one, and then the error says which action has no handler,
 * as `Plugin.Typed` says its own.
 */
export type Speaks<Ps extends ReadonlyArray<Protocol.Any>, Run> = [
  Unspoken<Ps, Run>,
] extends [never]
  ? unknown
  : { readonly [Message in Unspoken<Ps, Run>]: never };

/** A scene named in data: what a page's Model holds. */
export type Named<Name extends string, F extends Fields> = {
  readonly _tag: Name;
} & ArgsFrom<F>;

/**
 * @typeParam Name its name, and its tag in a Model
 * @typeParam F the fields of what it starts with
 * @typeParam Run the run its `start` hands back
 * @typeParam A what it ends with
 * @typeParam E what it fails with
 * @typeParam R what it needs
 * @typeParam Ps the protocols its game speaks
 */
export interface Scene<
  Name extends string,
  F extends Fields,
  Run extends AnyRun,
  A,
  E,
  R,
  Ps extends ReadonlyArray<Protocol.Any>,
> {
  readonly name: Name;
  readonly schema: Schema.TaggedStruct<Name, F>;
  /** Names the scene in data, for a Model. */
  readonly of: (
    ...args: {} extends ArgsFrom<F> ? [args?: ArgsFrom<F>] : [args: ArgsFrom<F>]
  ) => Named<Name, F>;
  readonly protocols: Ps;
  readonly start: (args: ArgsFrom<F>) => Effect.Effect<Run, E, R>;
  readonly during:
    | ((run: Run, args: ArgsFrom<F>) => Effect.Effect<A, E, R>)
    | undefined;
  readonly ended:
    | ((
        run: Run,
        error: EndOf<Run>,
        args: ArgsFrom<F>
      ) => Effect.Effect<A, E, R>)
    | undefined;
}

/** Any scene: its functions take what no caller can name. */
export interface Any {
  readonly name: string;
  readonly schema: Schema.Top;
  readonly of: (...args: never) => { readonly _tag: string };
  readonly protocols: ReadonlyArray<Protocol.Any>;
  readonly start: (args: never) => Effect.Effect<AnyRun, unknown, unknown>;
  readonly during:
    | ((run: never, args: never) => Effect.Effect<unknown, unknown, unknown>)
    | undefined;
  readonly ended:
    | ((
        run: never,
        error: never,
        args: never
      ) => Effect.Effect<unknown, unknown, unknown>)
    | undefined;
}

/** A scene as the runner calls it. */
interface Loose {
  readonly start: (args: unknown) => Effect.Effect<AnyRun, unknown, unknown>;
  readonly during:
    | ((run: AnyRun, args: unknown) => Effect.Effect<unknown, unknown, unknown>)
    | undefined;
  readonly ended:
    | ((
        run: AnyRun,
        error: unknown,
        args: unknown
      ) => Effect.Effect<unknown, unknown, unknown>)
    | undefined;
}

export type NameOf<S> =
  S extends Scene<
    infer N,
    infer _F,
    infer _Run,
    infer _A,
    infer _E,
    infer _R,
    infer _Ps
  >
    ? N
    : never;
export type ArgsOf<S> =
  S extends Scene<
    infer _N,
    infer F,
    infer _Run,
    infer _A,
    infer _E,
    infer _R,
    infer _Ps
  >
    ? ArgsFrom<F>
    : never;
export type NamedOf<S> =
  S extends Scene<
    infer N,
    infer F,
    infer _Run,
    infer _A,
    infer _E,
    infer _R,
    infer _Ps
  >
    ? Named<N, F>
    : never;
export type RunOf<S> =
  S extends Scene<
    infer _N,
    infer _F,
    infer Run,
    infer _A,
    infer _E,
    infer _R,
    infer _Ps
  >
    ? Run
    : never;
export type ResultOf<S> =
  S extends Scene<
    infer _N,
    infer _F,
    infer _Run,
    infer A,
    infer _E,
    infer _R,
    infer _Ps
  >
    ? A
    : never;
export type ErrorOf<S> =
  S extends Scene<
    infer _N,
    infer _F,
    infer _Run,
    infer _A,
    infer E,
    infer _R,
    infer _Ps
  >
    ? E
    : never;
export type ServicesOf<S> =
  S extends Scene<
    infer _N,
    infer _F,
    infer _Run,
    infer _A,
    infer _E,
    infer R,
    infer _Ps
  >
    ? R
    : never;
export type ProtocolsOf<S> =
  S extends Scene<
    infer _N,
    infer _F,
    infer _Run,
    infer _A,
    infer _E,
    infer _R,
    infer Ps
  >
    ? Ps extends ReadonlyArray<infer P>
      ? P
      : never
    : never;

/**
 * Defines a scene.
 *
 * - `args`: what it starts with. A page names it as `Scene.of(args)`.
 * - `protocols`: what a UI may read of it and ask of it. A game with no
 *   handler for one of their actions does not compile.
 * - `start`: makes its run, in the scene's scope: what it acquires, such as
 *   a room, lasts as long as the scene.
 * - `during`: work beside the run. The scene ends when it does, with its
 *   result. It is interrupted when the run ends.
 * - `ended`: what the end of the run means. It maps what the run failed
 *   with to the scene's result. Without it, the scene fails with that.
 */
export const make = <
  const Name extends string,
  Run extends AnyRun,
  E = never,
  R = never,
  const F extends Fields = {},
  const Ps extends ReadonlyArray<Protocol.Any> = readonly [],
  A1 = never,
  E1 = never,
  R1 = never,
  A2 = never,
  E2 = EndOf<Run>,
  R2 = never,
>(
  name: Name,
  definition: {
    readonly args?: F;
    readonly protocols?: Ps;
    // The check is on what `start` hands back, where the compiler reads it
    // once it knows the run. In the definition's own type, it would settle
    // the run's type before `start` is read, and a `start` that takes its
    // args would no longer compile.
    readonly start: (
      args: ArgsFrom<F>
    ) => Effect.Effect<Run & Speaks<Ps, Run>, E, R>;
    readonly during?: (
      run: Run,
      args: ArgsFrom<F>
    ) => Effect.Effect<A1, E1, R1>;
    readonly ended?: (
      run: Run,
      error: EndOf<Run>,
      args: ArgsFrom<F>
    ) => Effect.Effect<A2, E2, R2>;
  }
): Scene<Name, F, Run, A1 | A2, E | E1 | E2, R | R1 | R2, Ps> => ({
  name,
  schema: Schema.TaggedStruct(name, (definition.args ?? {}) as F),
  of: (...args) => ({ _tag: name, ...args[0] }) as Named<Name, F>,
  protocols: (definition.protocols ?? []) as unknown as Ps,
  start: definition.start,
  during: definition.during as never,
  ended: definition.ended as never,
});

/** A scene that plays, whichever it is. */
export interface AnyPlaying {
  readonly scene: Any;
  readonly args: unknown;
  readonly run: AnyRun;
  /** The scene's scope: what is acquired in it lasts as long as the scene. */
  readonly scope: Scope.Scope;
  /** @internal What a scene started from this one's work covers. */
  readonly seat: Seat;
}

/** A scene that plays. */
export interface Playing<S extends Any> extends AnyPlaying {
  readonly scene: S;
  readonly args: ArgsOf<S>;
  readonly run: RunOf<S>;
}

/** What `Scene.start` hands back. */
export interface Started<S extends Any> extends Playing<S> {
  /** Waits for the scene to end, with what it ends or fails with. */
  readonly result: Effect.Effect<ResultOf<S>, ErrorOf<S>>;
}

/** The scene around a piece of code, once its run is made. */
interface Seat {
  readonly playing: Deferred.Deferred<AnyPlaying>;
}

/** The scene that a scene started here covers: none, at the top. */
export const Around: Context.Reference<Seat | undefined> = Context.Reference<
  Seat | undefined
>("proto/Scene.Around", { defaultValue: () => undefined });

/** Who hears of each scene that begins and ends: a canvas does. */
export interface Watcher {
  readonly began: (playing: AnyPlaying) => Effect.Effect<void>;
  readonly ended: (playing: AnyPlaying) => Effect.Effect<void>;
}
export const Watching: Context.Reference<Watcher | undefined> =
  Context.Reference<Watcher | undefined>("proto/Scene.Watching", {
    defaultValue: () => undefined,
  });

/** The args a scene is started with: none to give for a scene that takes none. */
export type ArgsGiven<S extends Any> =
  {} extends ArgsOf<S> ? [args?: ArgsOf<S>] : [args: ArgsOf<S>];

/**
 * Starts a scene in the scope it is started in, and hands it back once its
 * run is made. Started from inside another scene, it covers that one until
 * its scope closes.
 */
export const start = <S extends Any>(
  scene: S,
  ...given: ArgsGiven<S>
): Effect.Effect<Started<S>, ErrorOf<S>, ServicesOf<S> | Scope.Scope> =>
  Effect.gen(function* () {
    const args: unknown = given[0] ?? {};
    const scope = yield* Effect.scope;
    const around = yield* Around;
    const watcher = yield* Watching;
    const seat: Seat = { playing: yield* Deferred.make<AnyPlaying>() };
    // Registered before the run is made, so it runs after the run stopped:
    // the scene around draws again once this one is gone.
    let covering: AnyRun | undefined;
    yield* Effect.addFinalizer(() => covering?.bringBack ?? Effect.void);

    const { start: starting, during, ended } = scene as unknown as Loose;
    const run = yield* starting(args).pipe(Effect.provideService(Around, seat));
    const playing: AnyPlaying = { scene, args, run, scope, seat };
    yield* Deferred.succeed(seat.playing, playing);

    if (around !== undefined) {
      const outer = (yield* Deferred.await(around.playing)).run;
      covering = outer;
      yield* outer.setAside;
    }
    if (watcher !== undefined) {
      yield* watcher.began(playing);
      yield* Effect.addFinalizer(() => watcher.ended(playing));
    }

    const side: Effect.Effect<unknown, unknown, unknown> =
      during === undefined ? Effect.never : during(run, args);
    const outcome = Effect.gen(function* () {
      const first = yield* Effect.raceFirst(
        Effect.map(side, (value) => ({ _tag: "During", value }) as const),
        Effect.map(
          Effect.exit(run.join),
          (exit) => ({ _tag: "Run", exit }) as const
        )
      );
      if (first._tag === "During") {
        return first.value;
      }
      // The run ended, and `during` was interrupted with it.
      const cause = (first.exit as { readonly cause: Cause.Cause<unknown> })
        .cause;
      const error = Cause.findErrorOption(cause);
      return yield* Option.isSome(error) && ended !== undefined
        ? ended(run, error.value, args)
        : Effect.failCause(cause);
    }).pipe(Effect.provideService(Around, seat));
    const fiber = yield* Effect.forkScoped(
      outcome as Effect.Effect<unknown, unknown>
    );
    return { ...playing, result: Fiber.join(fiber) };
  }) as never;

/** Plays a scene to its end, and hands back what it ended with. */
export const run = <S extends Any>(
  scene: S,
  ...given: ArgsGiven<S>
): Effect.Effect<
  ResultOf<S>,
  ErrorOf<S>,
  Exclude<ServicesOf<S>, Scope.Scope>
> =>
  Effect.scoped(
    Effect.flatMap(start(scene, ...given), (started) => started.result)
  ) as never;
