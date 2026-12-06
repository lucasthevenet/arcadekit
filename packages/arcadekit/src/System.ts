/**
 * Systems are a game's logic. Each is one Effect that runs once per tick, or
 * once per frame, with plain synchronous loops inside.
 *
 *   const Movement = System.tick("Movement", function*() {
 *     const moving = yield* Query.View(Moving)
 *     const { delta } = yield* Time
 *     moving.each((pos, vel) => { pos.x += vel.x * delta })
 *   })
 *
 * Systems run stage by stage. Within a stage they run in the order they are
 * listed, those of a plugin's dependencies first, then the plugin's own, then
 * the app's.
 *
 * A system declares nothing of what it reads and writes. Each query it yields
 * puts what the query writes and watches in the system's requirements.
 * `App.define` and `Plugin.make` read them there, and a list in which one
 * system would react a tick late to another doesn't compile. See
 * `System.Misordered`.
 */
import { Context, Effect } from "effect";
import type { Layer, Scope } from "effect";
import { dual } from "effect/Function";
import type { Pipeable } from "effect/Pipeable";

import type { Actions } from "./Action.ts";
import type {
  Declared,
  Devices,
  Gamepads,
  Keyboard,
  Pointer,
} from "./Input.ts";
import type { Access, Adds, Watches, WatchesAdded, Writes } from "./Query.ts";
import type { Unprovided } from "./Resource.ts";
import type { Sim } from "./Services.ts";
import type {
  Commands,
  Entities,
  Events,
  Frame,
  Random,
  Time,
  World,
} from "./Services.ts";
import type { Player } from "./Sound.ts";
import { build, make, simulating } from "./SystemBuild.ts";
import { lookup, service } from "./Util/lookup.ts";
import type { Given } from "./Util/lookup.ts";
import type { Port } from "./View.ts";
import type { Intake } from "./ViewServices.ts";

/**
 * The stages of a tick, in the order they run.
 *
 * @category Constants
 */
export const stages = ["preUpdate", "update", "postUpdate"] as const;
/**
 * The stages of a frame, in the order they run. `"preFrame"` is for what a
 * frame's systems depend on, such as which assets are loaded. `"frame"` is
 * where the game is drawn and heard. `"postFrame"` is for what needs
 * everything drawn first, such as presenting the image on screen.
 *
 * @category Constants
 */
export const frameStages = ["preFrame", "frame", "postFrame"] as const;
/**
 * A stage that systems run in. The tick's stages are `"preUpdate"`,
 * `"update"` and `"postUpdate"`. The other stages run between ticks and must
 * not change the world. `"input"` reads the devices and turns their input into
 * actions just before a tick, when `app.input` is called. `"preFrame"`,
 * `"frame"` and `"postFrame"` draw the game when `app.frame` is called.
 *
 * @category Models
 */
export type Stage =
  | (typeof stages)[number]
  | "input"
  | (typeof frameStages)[number];

/**
 * Returns whether a stage is a frame stage.
 *
 * @category Guards
 */
export const isFrameStage = (
  stage: Stage
): stage is (typeof frameStages)[number] =>
  (frameStages as readonly string[]).includes(stage);

/** Every stage, in the order they run when several run together. */
type TickStage = (typeof stages)[number];
type FrameStage = (typeof frameStages)[number];

/**
 * What triggers a hook, the game entering or leaving one value of a state.
 * `State.onEnter` and `State.onExit` make one.
 *
 * @category Models
 */
export interface Trigger {
  /** The state, as `State.define` returned it. */
  readonly state: { readonly name: string };
  /** Whether the hook runs when the game enters the value or leaves it. */
  readonly on: "enter" | "exit";
  /** The value of the state that the hook is for. */
  readonly value: string;
  /**
   * For a hook of `State.onTransition`, the values the game comes from: it
   * runs on entering `value` from one of them, and from no other.
   */
  readonly from?: readonly string[];
}

/**
 * A system, one Effect that runs once per tick or once per frame, in its
 * stage. `System.tick`, `System.frame` and `System.input` make one.
 *
 * The compiler knows a system's name, stage and trigger from its type, and
 * `App.define` and `Plugin.make` check the order of a list of systems with
 * them. See `System.Misordered`.
 *
 * @typeParam E what its run can fail with
 * @typeParam R what its run requires
 * @typeParam N its name
 * @typeParam St its stage
 * @typeParam Tr what triggers it, for a hook, and `undefined` for any other
 *   system
 *
 * @category Models
 */
export interface System<
  out E = never,
  out R = never,
  out N extends string = string,
  out St extends Stage = Stage,
  out Tr extends Trigger | undefined = Trigger | undefined,
> extends Pipeable {
  /** Its name, which no other system of the app has. */
  readonly name: N;
  readonly stage: St;
  /** The Effect that runs on each of its turns. */
  readonly run: Effect.Effect<void, E, R>;
  /**
   * Whether the system runs, checked each time just before it would. It checks
   * every condition given to `System.runIf`, in order. It is undefined for a
   * system that always runs, which checks nothing.
   */
  readonly condition: Effect.Effect<boolean, E, R> | undefined;
  /**
   * What the system does in place of running, each time its condition doesn't
   * hold, as `System.otherwise` sets it. It is undefined for a system that does
   * nothing then, as most do.
   */
  readonly idle: Effect.Effect<void, E, R> | undefined;
  /**
   * What triggers the system, for a hook. A hook runs when that happens, at
   * the start of a tick, before the tick's other systems.
   */
  readonly trigger: Tr;
}

/**
 * What a generator's effects can fail with, as `Effect.gen` says it.
 *
 * @category Type-level
 */
export type GenError<Eff> = [Eff] extends [never]
  ? never
  : [Eff] extends [Effect.Effect<infer _A, infer E, infer _R>]
    ? E
    : never;

/**
 * What a generator's effects need, as `Effect.gen` says it.
 *
 * @category Type-level
 */
export type GenServices<Eff> = [Eff] extends [never]
  ? never
  : [Eff] extends [Effect.Effect<infer _A, infer _E, infer R>]
    ? R
    : never;

/** A gate that refuses everything but `A`. */
interface Only<out A> {
  readonly "~arcadekit/Only": A;
}

/**
 * What a gate refuses of `R`: what `Ban` names, or all but what `Only` names.
 * `unknown` is what is required before inference has found it, and is refused
 * by neither.
 */
type Refused<R, Ban> =
  Ban extends Only<infer A>
    ? unknown extends R
      ? never
      : Exclude<R, A>
    : Extract<R, Ban>;

/**
 * What the tick may require: the built-in services of the simulation, and
 * what yielding a query, a singleton, a state or an event puts there, the
 * state of the devices and of the controls that `Input.plugin` keeps in
 * the world, and a resource with no default, made with `Resource.required`,
 * which the app then requires until a layer provides it. A resource with a
 * default requires nothing. A service of the game's own would keep what no
 * save, rewind or refused action sees. A helper that takes an Effect to run
 * as the tick does bounds its requirements with it, and hands it on as a
 * plugin's `setup`:
 *
 *   const staged = <R extends System.TickServices>(
 *     stage: Effect.Effect<void, never, R>
 *   ) => Plugin.make("test/Staged", { setup: stage })
 *
 * @category Type-level
 */
export type TickServices =
  | World
  | Time
  | Commands
  | Entities
  | Events
  | Actions
  | Random
  | Access
  | Sim
  | Keyboard
  | Pointer
  | Gamepads
  | Declared<string>
  | Unprovided<string>;

type TickBan = Only<TickServices>;
type FrameBan =
  | Sim
  | Commands
  | Entities
  | Writes<string>
  | Adds<string>
  | Devices
  | Intake
  | Scope.Scope;
type InputBan =
  | Sim
  | Commands
  | Entities
  | Writes<string>
  | Adds<string>
  | Frame
  | Player
  | Port
  | Scope.Scope;
type LayerBan = Sim | Commands | Entities | Writes<string> | Adds<string>;

const TICK_MSG =
  "A tick reads and changes the simulation, and requires only its built-in services, queries, singletons, states, events and resources. Keep the game's state in the world (a cache that is rebuilt in a transient field of a singleton), make configuration a Resource, bring in what a Setting changes of the game with an action, draw and play with System.frame, and read the devices with System.input." as const;
const FRAME_MSG =
  "A frame system draws and plays. It cannot change the game: no commands, world.set, query writes, event emit or state set. Read Input.Devices from System.input. It has no scope to load into: hold a bundle with Assets.during." as const;
const INPUT_MSG =
  "An input system reads the devices and enqueues actions. It cannot change the game, and it cannot read Frame, play sound or publish a view. It has no scope to load into: hold a bundle with Assets.during." as const;
const LAYER_MSG =
  "A plugin's layer is built again when a save is loaded, so it cannot change the game: no commands, world.set or query writes. Spawn what a game starts with in the plugin's setup, which a load does not run." as const;

type Body<Eff, Ban, Msg extends string, A = void> = [
  Refused<GenServices<Eff>, Ban>,
] extends [never]
  ? () => Generator<Eff, A, never>
  : { readonly [K in Msg]: Refused<GenServices<Eff>, Ban> };

/**
 * `Ok` when a tick may require `Eff`, and the refusal otherwise. `System.tick`,
 * `State.onEnter` and a plugin's `setup` use it, and `HandlerGated` for an
 * action's handler.
 *
 * @category Type-level
 */
export type TickGated<
  Eff extends Effect.Effect<unknown, unknown, unknown>,
  Ok,
> =
  Body<Eff, TickBan, typeof TICK_MSG> extends () => Generator<Eff, void, never>
    ? Ok
    : Body<Eff, TickBan, typeof TICK_MSG>;

const HANDLER_MSG =
  "An action's handler changes which entities exist through Commands, and cannot require Entities: a refused action's commands are discarded, and a change Entities made at once could not be taken back." as const;

/**
 * `Ok` when an action's handler may require `Eff`, and the refusal otherwise.
 * A handler may require what a tick may, but `Entities`. `Action.handler`
 * uses it.
 *
 * @category Type-level
 */
export type HandlerGated<
  Eff extends Effect.Effect<unknown, unknown, unknown>,
  Ok,
> = [Extract<GenServices<Eff>, Entities>] extends [never]
  ? TickGated<Eff, Ok>
  : {
      readonly [K in typeof HANDLER_MSG]: Extract<GenServices<Eff>, Entities>;
    };

/**
 * The body of a system of the tick.
 *
 * @category Type-level
 */
export type TickBody<Eff extends Effect.Effect<unknown, unknown, unknown>> =
  TickGated<Eff, () => Generator<Eff, void, never>>;

type Open<R> = Exclude<R, Sim>;

type Checked<R, Ban, Msg extends string> =
  Extract<R, Ban> extends never
    ? unknown
    : { readonly [K in Msg]: Extract<R, Ban> };

/**
 * An effect a frame system may yield. A requirement the frame refuses is an
 * error at the argument, which is how `Assets.during` checks its condition.
 *
 * @category Type-level
 */
export type FrameOk<A, E, R> = Effect.Effect<A, E, R> &
  Checked<R, FrameBan, typeof FRAME_MSG>;

/**
 * The body of a frame system, as `Sound.music` and `View.publish` take it.
 *
 * @category Type-level
 */
export type FrameBody<
  Eff extends Effect.Effect<unknown, unknown, unknown>,
  A = void,
> = Body<Eff, FrameBan, typeof FRAME_MSG, A>;

type EffectBody<Eff, Ban, Msg extends string> = [
  Refused<GenServices<Eff>, Ban>,
] extends [never]
  ? Eff
  : { readonly [K in Msg]: Refused<GenServices<Eff>, Ban> };

/**
 * A plugin's `setup`, or any other Effect that runs as the tick does.
 *
 * @category Type-level
 */
export type TickEffect<Eff extends Effect.Effect<unknown, unknown, unknown>> =
  EffectBody<Eff, TickBan, typeof TICK_MSG>;

/**
 * A plugin's `layer`, which reads the game and cannot change it.
 *
 * @category Type-level
 */
export type LayerGated<L extends Layer.Layer<never, unknown, unknown>> =
  L extends Layer.Layer<never, unknown, infer R>
    ? [Refused<R, LayerBan>] extends [never]
      ? L
      : { readonly [K in typeof LAYER_MSG]: Refused<R, LayerBan> }
    : never;

/**
 * Defines a system of the tick, in the `"update"` stage.
 *
 * The body can require what a tick provides: `World`, `Time`, `Commands`,
 * `Entities`, `Events`, `Actions` and `Random`, the queries, singletons,
 * states, events and resources it yields, the controls that `Input.controls`
 * declares, and `Input.Keyboard`, `Input.Pointer` and `Input.Gamepads`, which
 * `Input.plugin` provides. Anything else does not compile. `Frame`, `Sound`,
 * `View`, `Assets`, `Input.Devices` and `Input.rebind` are real time, and
 * belong to `System.frame` or `System.input`. So does `Me`, which differs from
 * peer to peer while every peer runs the same tick. A service of the game's
 * own would hold what no save, rewind or refused action sees. Keep the game's
 * state in the world, and a cache rebuilt from it in a `Field.transient` field
 * of a singleton.
 *
 * The body is wrapped with `Effect.gen` once, and the same Effect runs on
 * every tick.
 *
 * **Gotchas**
 *
 * - A system must finish within its tick. One that waits throws, and the error
 *   names it. Work that spans many ticks keeps its place in the world, in a
 *   component or a state, and a system moves it on each tick.
 *
 * @category Constructors
 */
export function tick<
  const N extends string,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  name: N,
  body: TickBody<Eff>
): System<GenError<Eff>, Open<GenServices<Eff>>, N, "update", undefined>;
export function tick<
  const N extends string,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  name: N,
  body: () => Generator<Eff, void, never>
): System<GenError<Eff>, Open<GenServices<Eff>>, N, "update", undefined> {
  return make(name, "update", body);
}

/**
 * Defines a system of the frame, in the `"frame"` stage. It draws and plays
 * between ticks, and leaves the world as it found it.
 *
 * `System.inStage("preFrame")` or `System.inStage("postFrame")` moves it
 * within the frame. Requiring `Commands`, `Entities`, `World.writes`, a
 * writing query, `Event.Emitter`, `State.Setter`, `Singleton.Write`,
 * `Input.Devices` or a `Scope` does not compile. A system has no scope of its
 * own, so what it would open, such as with `Assets.load`, has nowhere to be
 * released.
 *
 * @category Constructors
 */
export function frame<
  const N extends string,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  name: N,
  body: Body<Eff, FrameBan, typeof FRAME_MSG>
): System<GenError<Eff>, Open<GenServices<Eff>>, N, "frame", undefined>;
export function frame<
  const N extends string,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  name: N,
  body: () => Generator<Eff, void, never>
): System<GenError<Eff>, Open<GenServices<Eff>>, N, "frame", undefined> {
  return make(name, "frame", body);
}

/**
 * Defines a system of the input stage. It reads `Input.Devices` and enqueues
 * actions just before a tick, and leaves the world as it found it.
 *
 * Requiring `Commands`, `Entities`, `World.writes`, a writing query,
 * `Event.Emitter`, `State.Setter`, `Singleton.Write`, `Frame`, `Sound`,
 * `View` or a `Scope` does not compile. Reading a bundle of `Assets` does, so
 * an input system can issue an action once the assets are there.
 *
 * @category Constructors
 */
export function input<
  const N extends string,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  name: N,
  body: Body<Eff, InputBan, typeof INPUT_MSG>
): System<GenError<Eff>, Open<GenServices<Eff>>, N, "input", undefined>;
export function input<
  const N extends string,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  name: N,
  body: () => Generator<Eff, void, never>
): System<GenError<Eff>, Open<GenServices<Eff>>, N, "input", undefined> {
  return make(name, "input", body);
}

/**
 * What an app keeps for the frame and the input stages, a value for each
 * `System.local`, made the first time one of its systems asks. The app
 * provides it to those two stages, and the tick has none.
 *
 * @category Services
 */
export class Locals extends Context.Service<
  Locals,
  {
    /** Returns this app's value of a local, making it the first time. */
    readonly get: <A>(local: Local<A>) => A;
  }
>()("arcadekit/System.Locals") {}

/**
 * What a frame or an input system keeps from one frame to the next, a value
 * for each app, as `System.local` defines it. `yield* System.Kept(local)`
 * returns this app's value, the same object on every frame until the app is
 * closed.
 *
 * @typeParam A its value
 *
 * @category Models
 */
export class Local<A> {
  constructor(
    /** Makes an app's value, the first time a system of the app asks for it. */
    readonly make: () => A,
    /** Lets go of an app's value when the app is closed. */
    readonly release: ((value: A) => void) | undefined
  ) {}
}

const keptOf = <A>(given: Given, local: Local<A>): A =>
  service(given, Locals).get(local);

/**
 * Asks for this app's value of a local, the same object on every frame until
 * the app is closed. A frame or an input system can ask.
 *
 *   const orbit = yield* System.Kept(Orbit)
 *
 * @category Capabilities
 */
export const Kept = <A>(local: Local<A>): Effect.Effect<A, never, Locals> =>
  lookup(keptOf, local);

/**
 * Defines what a frame or an input system keeps from one frame to the next,
 * which is no part of the game: a camera's angle, an animation's clock, what
 * a system last showed.
 *
 *   const Orbit = System.local(() => ({ angle: 0 }))
 *
 *   const Camera = System.frame("game/Camera", function* () {
 *     const orbit = yield* System.Kept(Orbit)
 *     orbit.angle += (yield* Frame).delta
 *   })
 *
 * **When to use**
 *
 * Use where a frame or an input system would keep a variable of its module,
 * which every app of the game would share and none would let go of. Each app
 * has its own value, made by `make` the first time one of its systems yields
 * the local, and passed to `release` when the app is closed. Several systems
 * that yield one local share its value, so an input system can set what a
 * frame system, or the condition of `Assets.during`, reads.
 *
 * **Details**
 *
 * - The value is outside the world. A save, the hash, the log and a rewind
 *   don't hold it, and a rewind leaves it as it is.
 * - A system of the tick that asks for a local doesn't compile, nor does an
 *   action's handler, a state's hook or a plugin's setup. What the tick keeps
 *   from one tick to the next is the game's, and is kept in the world.
 *
 * @category Constructors
 */
export const local = <A>(
  make: () => A,
  release?: (value: A) => void
): Local<A> => new Local(make, release);

type Group<St> = St extends TickStage
  ? TickStage
  : St extends FrameStage
    ? FrameStage
    : never;

type StageArg<S extends string> = S extends TickStage | FrameStage
  ? S
  : `The input stage is System.input(name, body). System.inStage only moves a system within the tick or within the frame.`;

type SameGroup<St extends string, S extends string> =
  S extends Group<St>
    ? unknown
    : `System.inStage("${S}") cannot move a system of "${St}". System.inStage stays inside the tick or inside the frame. A frame system is System.frame, an input system is System.input.`;

/**
 * Moves a system to another stage of the group it was made in.
 *
 * A tick system moves among `"preUpdate"`, `"update"` and `"postUpdate"`. A
 * frame system moves among `"preFrame"`, `"frame"` and `"postFrame"`. A system
 * of the input stage is made with `System.input`, and doesn't move.
 *
 * `"preFrame"` runs before every `"frame"` system, for what they depend on.
 * `Assets.during` runs there, so all of a frame's systems see the same assets
 * loaded. `"postFrame"` runs after them all, for what needs everything drawn.
 *
 * **Gotchas**
 *
 * - Write the stage out. A system whose stage the compiler can't read is
 *   refused in a list where another system writes what it watches, or watches
 *   what it writes. See `System.Misordered`.
 *
 * @category Combinators
 */
export const inStage: {
  <const S extends string>(
    stage: StageArg<S>
  ): <E, R, N extends string, St extends Stage, Tr extends Trigger | undefined>(
    self: System<E, R, N, St, Tr> & SameGroup<St, S>
  ) => System<E, R, N, S extends Group<St> ? S : never, Tr>;
  <
    E,
    R,
    N extends string,
    St extends Stage,
    Tr extends Trigger | undefined,
    const S extends string,
  >(
    self: System<E, R, N, St, Tr> & SameGroup<St, S>,
    stage: StageArg<S>
  ): System<E, R, N, S extends Group<St> ? S : never, Tr>;
} = dual(
  2,
  <
    E,
    R,
    N extends string,
    St extends Stage,
    Tr extends Trigger | undefined,
    const S extends TickStage | FrameStage,
  >(
    self: System<E, R, N, St, Tr>,
    stage: S
  ): System<E, R, N, S, Tr> => build({ ...self, stage })
);

type Gate<R, Ban, Msg extends string> = [Refused<R, Ban>] extends [never]
  ? unknown
  : { readonly [K in Msg]: Refused<R, Ban> };

type StageGate<St, R2> = St extends TickStage
  ? [R2] extends [Gate<R2, TickBan, typeof TICK_MSG>]
    ? unknown
    : Gate<R2, TickBan, typeof TICK_MSG>
  : St extends FrameStage
    ? [R2] extends [Gate<R2, FrameBan, typeof FRAME_MSG>]
      ? unknown
      : Gate<R2, FrameBan, typeof FRAME_MSG>
    : [R2] extends [Gate<R2, InputBan, typeof INPUT_MSG>]
      ? unknown
      : Gate<R2, InputBan, typeof INPUT_MSG>;

/**
 * Runs a system only when a condition holds.
 *
 *   System.tick("Movement", ...).pipe(System.runIf(State.is(Phase, "playing")))
 *
 * The condition is an Effect that returns a boolean, checked each time just
 * before the system would run. `State.is` makes one from a state, and any
 * other condition can read whatever the system can. Given several, the system
 * runs when all of them hold, and they are checked in order until one fails.
 *
 * - A system without a condition checks nothing, and costs nothing extra.
 * - The condition's requirements and errors become the system's.
 *
 * **Gotchas**
 *
 * - A system that doesn't run reads nothing, and sees nothing of what happened
 *   while it was off. The events of the ticks it skipped are gone when it runs
 *   again. Its change queries and `Query.Removed` readers skip what changed in
 *   those ticks, and see only what changed after its last skipped turn. A
 *   change query it has never visited still visits everything that matches.
 *
 * @category Combinators
 */
export const runIf: {
  <E2, R2>(
    condition: Effect.Effect<boolean, E2, R2>
  ): <E, R, N extends string, St extends Stage, Tr extends Trigger | undefined>(
    self: System<E, R, N, St, Tr> & StageGate<St, R2>
  ) => System<E | E2, R | Open<R2>, N, St, Tr>;
  <
    E,
    R,
    N extends string,
    St extends Stage,
    Tr extends Trigger | undefined,
    E2,
    R2,
  >(
    self: System<E, R, N, St, Tr> & StageGate<St, R2>,
    condition: Effect.Effect<boolean, E2, R2>
  ): System<E | E2, R | Open<R2>, N, St, Tr>;
} = dual(
  2,
  <
    E,
    R,
    N extends string,
    St extends Stage,
    Tr extends Trigger | undefined,
    E2,
    R2,
  >(
    self: System<E, R, N, St, Tr>,
    condition: Effect.Effect<boolean, E2, R2>
  ): System<E | E2, R | Open<R2>, N, St, Tr> => {
    const earlier = self.condition;
    const opened = simulating(condition);
    return build<E | E2, R | Open<R2>, N, St, Tr>({
      ...self,
      condition:
        earlier === undefined
          ? opened
          : Effect.flatMap(earlier, (holds) =>
              holds ? opened : Effect.succeed(false)
            ),
    });
  }
);

/**
 * Gives a system something to do in place of running, each time its condition
 * doesn't hold.
 *
 *   const Hud = System.frame("Hud", drawHud).pipe(
 *     System.runIf(State.is(Phase, "playing")),
 *     System.otherwise(hideHud)
 *   )
 *
 * **When to use**
 *
 * Use when a system keeps something outside itself up to date, such as an
 * image on screen or a playing track. A system that doesn't run leaves that
 * thing as it last was, and `System.otherwise` sets what it should be instead.
 *
 * **Details**
 *
 * - It runs in the system's place, in its stage and as the system, with its
 *   positions in events and changes. In a tick its commands are applied, and in
 *   a frame it can't change anything.
 * - It doesn't run while the system has no condition, or while every condition
 *   holds. Given twice, both run, in order.
 * - Its requirements and errors become the system's.
 *
 * @category Combinators
 */
export const otherwise: {
  <E2, R2>(
    idle: Effect.Effect<void, E2, R2>
  ): <E, R, N extends string, St extends Stage, Tr extends Trigger | undefined>(
    self: System<E, R, N, St, Tr> & StageGate<St, R2>
  ) => System<E | E2, R | Open<R2>, N, St, Tr>;
  <
    E,
    R,
    N extends string,
    St extends Stage,
    Tr extends Trigger | undefined,
    E2,
    R2,
  >(
    self: System<E, R, N, St, Tr> & StageGate<St, R2>,
    idle: Effect.Effect<void, E2, R2>
  ): System<E | E2, R | Open<R2>, N, St, Tr>;
} = dual(
  2,
  <
    E,
    R,
    N extends string,
    St extends Stage,
    Tr extends Trigger | undefined,
    E2,
    R2,
  >(
    self: System<E, R, N, St, Tr>,
    idle: Effect.Effect<void, E2, R2>
  ): System<E | E2, R | Open<R2>, N, St, Tr> => {
    const opened = simulating(idle);
    return build<E | E2, R | Open<R2>, N, St, Tr>({
      ...self,
      idle:
        self.idle === undefined ? opened : Effect.andThen(self.idle, opened),
    });
  }
);

// --- the order of a list, as the compiler sees it ---------------------------

/** A system of any type. */
type Any = System<unknown, unknown>;

// A name the compiler only knows as `string` says nothing of which component
// it is, as in the requirements of a system typed as any system: left out.
type Named<C extends string> = string extends C ? never : C;
type WrittenBy<R> = R extends Writes<infer C> ? Named<C> : never;
type AddedBy<R> = R extends Adds<infer C> ? Named<C> : never;
/** What a system watches with `Query.changed`. */
type WatchedBy<R> = R extends Watches<infer C> ? Named<C> : never;
/** What a system watches with `Query.added`. */
type AwaitedBy<R> = R extends WatchesAdded<infer C> ? Named<C> : never;

// Distributive on purpose: one for each component of a union.
type Did<C, N extends string, How extends string> = C extends string
  ? readonly [C, N, How]
  : never;

/** Each component a system writes or adds, with its name and which it does. */
type Wrote<R, N extends string> =
  | Did<WrittenBy<R>, N, "writes">
  | Did<AddedBy<R>, N, "spawns or adds">;

/** What is said of a list that isn't written out as a tuple. */
type NotTuple =
  "List systems, handlers and plugins as a literal list, [a, b], so the compiler can read their names and order.";

/** The systems of a tuple, each name once: the first to be listed stays. */
type Once<
  T extends readonly Any[],
  Seen extends string = never,
  Out extends readonly Any[] = readonly [],
> = T extends readonly [
  infer H extends Any,
  ...infer Rest extends readonly Any[],
]
  ? string extends H["name"]
    ? Once<Rest, Seen, readonly [...Out, H]>
    : H["name"] extends Seen
      ? Once<Rest, Seen, Out>
      : Once<Rest, Seen | H["name"], readonly [...Out, H]>
  : Out;

/**
 * The systems of a tuple in the order a tick runs them: stage by stage, as
 * listed. A hook and a system of the frame or input stage run at another
 * moment and are left out, and `loose` holds those whose stage the compiler
 * doesn't know.
 */
type Staged<
  T extends readonly Any[],
  Pre extends readonly Any[] = readonly [],
  Upd extends readonly Any[] = readonly [],
  Post extends readonly Any[] = readonly [],
  Loose = never,
> = T extends readonly [
  infer H extends Any,
  ...infer Rest extends readonly Any[],
]
  ? [H["trigger"]] extends [Trigger]
    ? Staged<Rest, Pre, Upd, Post, Loose>
    : [H["stage"]] extends ["preUpdate"]
      ? Staged<Rest, readonly [...Pre, H], Upd, Post, Loose>
      : [H["stage"]] extends ["update"]
        ? Staged<Rest, Pre, readonly [...Upd, H], Post, Loose>
        : [H["stage"]] extends ["postUpdate"]
          ? Staged<Rest, Pre, Upd, readonly [...Post, H], Loose>
          : [H["stage"]] extends [FrameStage | "input"]
            ? Staged<Rest, Pre, Upd, Post, Loose>
            : Staged<Rest, Pre, Upd, Post, Loose | H>
  : {
      readonly order: readonly [...Pre, ...Upd, ...Post];
      readonly loose: Loose;
    };

/** What is said of a system that watches what a later one writes or adds. */
type Late<
  N extends string,
  C extends string,
  By extends string,
  With extends string,
  How extends string,
> = `"${N}" watches "${C}" with ${With}, and "${By}" ${How} it later in the tick, so "${N}" would react a tick late. List "${N}" after "${By}", or place it in a later stage.`;

// A component that is written or gained fires `Query.changed`, and one that is
// gained alone fires `Query.added`.
type Clash<N extends string, Watched, Awaited, Later> = Later extends readonly [
  infer C extends string,
  infer By extends string,
  infer How extends string,
]
  ? | (C extends Watched ? Late<N, C, By, "Query.changed", How> : never)
    | (How extends "spawns or adds"
        ? C extends Awaited
          ? Late<N, C, By, "Query.added", How>
          : never
        : never)
  : never;

/** From the last system to the first, with what those after it write and add. */
type Behind<
  T extends readonly Any[],
  Later = never,
  Found = never,
> = T extends readonly [
  ...infer Init extends readonly Any[],
  infer Last extends Any,
]
  ? Last extends System<unknown, infer R, infer N>
    ? Behind<
        Init,
        Later | Wrote<R, N>,
        Found | Clash<N, WatchedBy<R>, AwaitedBy<R>, Later>
      >
    : never
  : Found;

type SameName<A extends string, B extends string> = string extends A
  ? false
  : [A] extends [B]
    ? [B] extends [A]
      ? true
      : false
    : false;

/** What is said of two systems whose order the compiler doesn't know. */
type Unknown<
  N extends string,
  C extends string,
  By extends string,
> = `One of "${N}" and "${By}" watches "${C}" and the other writes, spawns or adds it, and the compiler cannot tell which runs first. Give System.inStage a stage it can read.`;

/** What one system watches that the other writes or adds. */
type Between<R, R2> =
  | Extract<WatchedBy<R>, WrittenBy<R2> | AddedBy<R2>>
  | Extract<AwaitedBy<R>, AddedBy<R2>>;

/** A system whose place isn't known, against every other. */
type Unplaced<U, All> =
  U extends System<unknown, infer R, infer N>
    ? All extends System<unknown, infer R2, infer N2>
      ? SameName<N, N2> extends true
        ? never
        : Between<R, R2> | Between<R2, R> extends infer C
          ? C extends string
            ? Unknown<N, C, N2>
            : never
          : never
      : never
    : never;

/**
 * What is wrong with the order of a list of systems, as a union of messages, or
 * `never` when nothing is. `App.define` and `Plugin.make` refuse a list with
 * these messages, so the mistake doesn't compile.
 *
 * A system that watches a component reacts a tick late when it is listed ahead
 * of a system that changes the component in the same tick. With
 * `Query.changed` it watches for writes, spawns and adds, and with
 * `Query.added` for spawns and adds.
 *
 * What a system writes, adds and watches is in its requirements, from what it
 * yields: a query, `World.writes`, `Commands.spawns` and `Entities.spawns`.
 * Nothing is declared beside them. Hooks and systems of the frame and input
 * stages run at another moment, and are not checked against the tick's.
 *
 * **Gotchas**
 *
 * - A list that isn't written out as a tuple is refused, whatever it holds,
 *   since the compiler can't read its order.
 * - The compiler can't read the place of a system whose type allows more than
 *   one stage. Such a system is refused when another system of the list
 *   writes what it watches, or watches what it writes.
 *
 * @category Type-level
 */
export type Misordered<S extends readonly Any[]> = number extends S["length"]
  ? NotTuple
  : Staged<Once<S>> extends {
        readonly order: infer O extends readonly Any[];
        readonly loose: infer Loose;
      }
    ? Behind<O> | Unplaced<Loose, O[number] | Loose>
    : never;

/**
 * Two lists of systems, one after the other, as `Misordered` takes them.
 *
 * @category Type-level
 */
export type Listing<
  A extends readonly Any[],
  B extends readonly Any[],
> = readonly [...A, ...B];

type Dup<
  T extends readonly { readonly name: string }[],
  What extends string,
  Seen extends string = never,
  Found = never,
> = T extends readonly [
  infer H extends { readonly name: string },
  ...infer Rest extends readonly { readonly name: string }[],
]
  ? string extends H["name"]
    ? Dup<Rest, What, Seen, Found>
    : H["name"] extends Seen
      ? Dup<
          Rest,
          What,
          Seen,
          | Found
          | (What extends "system"
              ? `Duplicate system name "${H["name"]}". A system's name is its place in events and in what changed, so two cannot share one.`
              : What extends "handler"
                ? `Duplicate handler for "${H["name"]}". Two handlers cannot apply one action.`
                : `Two different plugins are both named "${H["name"]}".`)
        >
      : Dup<Rest, What, Seen | H["name"], Found>
  : Found;

/**
 * The duplicate names in a list, as a union of messages, or `never` when every
 * name is its own. `App.define` and `Plugin.make` refuse a list of systems, of
 * handlers or of plugins with a duplicate name, so the mistake doesn't
 * compile. A name the compiler only knows as `string` is left out, and a list
 * that isn't a tuple is refused, since the compiler can't read its names.
 *
 * @typeParam What what the list holds, `"system"`, `"handler"` or
 *   `"plugin"`, which picks the message
 *
 * @category Type-level
 */
export type Duplicated<
  T extends readonly { readonly name: string }[],
  What extends string = "system",
> = number extends T["length"] ? NotTuple : Dup<T, What>;

/**
 * What `App.define` and `Plugin.make` add to their options: nothing for a list
 * whose order works and whose names are each their own, and otherwise a
 * property nobody can give, whose type is the message.
 *
 * @category Type-level
 */
export type Ordered<S extends readonly Any[], Extra = never> = [
  Misordered<S> | Extra,
] extends [never]
  ? unknown
  : { readonly order: Misordered<S> | Extra };
