/**
 * The services that systems and handlers ask for with `yield*`.
 *
 *   const { delta } = yield* Time
 *   const commands = yield* Commands.spawns(Bullet)
 *
 * Which of them a system can require depends on its stage. See `System.tick`,
 * `System.frame` and `System.input`.
 */
import { Context, Effect } from "effect";

import type { Actions } from "./Action.ts";
import type {
  ComponentDef,
  ComponentInput,
  Entity,
  RequiredOf,
  Schema,
  SingletonSpec,
  Storage,
  ValueOf,
} from "./Ecs/component.ts";
import { Rng } from "./Ecs/random.ts";
import type { PatchOf, Targeted } from "./Ecs/relation.ts";
import type { Spawned } from "./Ecs/Spawned.ts";
import type { World as EcsWorld } from "./Ecs/World.ts";
import type { ReadingEvents } from "./Event.ts";
import type { Devices } from "./Input.ts";
import type { Access, AddsOf, NameOf, WritesOf } from "./Query.ts";
import { changing, spawning, writing } from "./ServicesHanded.ts";
import type * as Singleton from "./Singleton.ts";
import type { Locals } from "./System.ts";

/**
 * In a system's requirements, says that the system changes the game other than
 * through a component, by emitting an event, setting a state or writing a
 * singleton. A frame or input system can't require it. A system provides it
 * for itself, so an app never asks for it from outside.
 *
 * @category Type-level
 */
export class Sim extends Context.Service<
  Sim,
  { readonly "~arcadekit/Sim": true }
>()("arcadekit/Services.Sim") {}

/**
 * What `set` is told of a component its world was not asked for: nothing when
 * `C` is one of `N`, since a function that takes any of `N` takes `C`. `N` is
 * only in the type checked, never in the one it is checked against, so that
 * the compiler can compare two worlds that set different components: one
 * that sets more is a world that sets less.
 */
type Settable<C extends string, N extends string> = [
  (name: N) => void,
] extends [(name: C) => void]
  ? unknown
  : Unasked<C>;
type Unasked<C extends string> =
  `World.writes was not given "${C}". Add it where the world is asked for: yield* World.writes(...), with every component this system sets.`;

/**
 * The world as `yield* World` and `app.read` hand it, which reads and has no
 * `set`. To set a component, a system of the tick asks for
 * `yield* World.writes(...)`, naming each component it sets. The frame stage,
 * the input stage and `app.read` are handed this world alone.
 *
 * @category Models
 */
export interface ReadingWorld extends Pick<
  EcsWorld,
  "entityCount" | "has" | "holds" | "isAlive" | "live" | "sources"
> {
  /**
   * Returns a number for everything in the game that a simulation can tell
   * apart, as the storage core's `World.hash` does: the entities and their
   * components, every singleton written, the random generator, the actions
   * queued for the next tick and the events waiting to be read. The
   * singletons include those arcadekit keeps: a state's value, the time left
   * of each `Timer.every`, and what `Assets.onReady` has handed to the rules.
   * Two games that hash the same go on the same way. A replay, a session and
   * a lobby compare this one.
   *
   * It covers the game's time, `Time`, which every tick moves on. With
   * `{ time: false }`, it covers the rest: two games that differ only in how
   * many ticks they ran, such as one paused for a while and the same game
   * not paused, hash the same. The rest holds the buttons the world keeps,
   * with the ticks each last went down and up: they are what the player did,
   * which a system reads, so two games whose buttons went down at other
   * ticks hash differently either way.
   *
   * It leaves out where each reader is, how far a system has read the events
   * and what a change query hasn't visited, and what is outside the world: a
   * `Resource`, a setting such as a control's bindings, the assets loaded,
   * and the log.
   *
   *   const world = yield* app.read(World)
   *   world.hash()                  // the game, its time included
   *   world.hash({ time: false })   // the game, apart from its time
   */
  hash(options?: { readonly time?: boolean }): number;
  /**
   * Returns the entity of an id that `Commands.spawn` returned, once its spawn
   * is applied, and undefined before. It is applied when the system finishes,
   * or at `entities.flush()`. The world's reads take an `Entity`, not
   * a `Spawned` id.
   */
  placed(id: Spawned): Entity | undefined;
  /**
   * Returns a copy of an entity's component, or undefined if it doesn't have
   * it.
   */
  get<S extends Schema>(
    entity: Entity,
    def: ComponentDef<S>
  ): Readonly<ValueOf<S>> | undefined;
  /**
   * Returns a singleton, read-only, as a `Singleton.Read`: the world's own
   * object, the same on every call. A system writes one with
   * `yield* Singleton.Write(Score)`.
   */
  singleton<S extends Schema>(spec: SingletonSpec<S>): Singleton.Read<S>;
}

/**
 * The world as a system or a handler is handed it. It reads, and it sets the
 * components named `N`, those that `World.writes` was given.
 *
 *   const world = yield* World                  // reads
 *   const world = yield* World.writes(Health)   // reads, and sets Health
 *
 * - `get`, `has`, `isAlive` and `sources` read an entity, `singleton` and
 *   `holds` a singleton, and `entityCount` and `hash` the world.
 *   `sources(target, ChildOf)` returns the entities that point at `target` with
 *   a relation, and takes no component that isn't a relation.
 * - `live` returns the entity a `Field.entity` value refers to while it is
 *   alive, and undefined once it is despawned. The world's reads take an
 *   `Entity`, not the `Entity.Ref` a field holds.
 * - `placed` returns the entity of an id that `Commands.spawn` returned, once
 *   its spawn is applied, and undefined before. The world's reads take an
 *   `Entity`, not a `Spawned` id.
 * - `set` writes the given fields of one entity's component, and returns false
 *   for an entity that doesn't have it. A component the world wasn't asked for
 *   doesn't compile, and the error says where to name it. A relation's
 *   `target` doesn't compile either. To change it, add the relation again with
 *   `Entities` or `Commands`.
 * - The set of entities changes through `Entities`, at once, and through
 *   `Commands`, queued.
 *
 * **When to use**
 *
 * Use as the parameter of a plain function that a system and a handler both
 * call, typed for what the function sets. A world that sets more is one
 * that sets less, so the function takes the world of any system that sets
 * those components, and others:
 *
 *   const heal = (world: WritingWorld<"game/Health">, target: Entity) => { ... }
 *   heal(yield* World.writes(Health, Position), target)
 *
 * @category Models
 */
export interface WritingWorld<in N extends string> extends ReadingWorld {
  set<S extends Schema, St extends Storage, C extends string>(
    entity: Entity,
    def: ComponentDef<S, St, C> & Settable<C, N>,
    value: PatchOf<S>
  ): boolean;
}

/**
 * The world, for reading. Most systems use queries and `Commands` instead.
 *
 *   const world = yield* World
 *   world.get(target, Health)?.hp
 *
 * `World.writes` gives the same world with a `set` for the components it is
 * given, for writing one entity whose id a system holds:
 *
 *   const world = yield* World.writes(Health)
 *   world.set(target, Health, { hp: 3 })
 *
 * Naming the components puts them in the system's requirements, as
 * `Query.writes` does, so that the order of a list of systems can be checked.
 * See `System.Misordered`.
 *
 * @category Services
 */
export class World extends Context.Service<World, ReadingWorld>()(
  "arcadekit/Services.World"
) {
  /** Returns the world with a `set` for these components. */
  static readonly writes = <const D extends readonly ComponentDef[]>(
    ..._defs: D
  ): Effect.Effect<
    WritingWorld<NameOf<D[number]>>,
    never,
    World | WritesOf<NameOf<D[number]>>
  > =>
    Effect.map(Effect.service(World), (world) =>
      writing<NameOf<D[number]>>(world)
    );
}

/**
 * The game's time, as `Time` provides it to a system.
 *
 * @category Models
 */
export interface TimeState {
  /** The seconds the current tick simulates. */
  delta: number;
  /** The total simulated seconds. */
  elapsed: number;
  /** The number of ticks run so far. */
  tick: number;
}

/**
 * The game's time. The tick moves it on, not the wall clock, so it is
 * deterministic. The world holds it as the singleton `arcadekit/Time`, so a
 * snapshot, a save and the world's hash cover it.
 *
 * @category Services
 */
export class Time extends Context.Service<Time, Readonly<TimeState>>()(
  "arcadekit/Services.Time"
) {}

/**
 * The frame being drawn, as `Frame` provides it to a frame-stage system.
 *
 * @category Models
 */
export interface FrameState {
  /**
   * How far this frame is between the last tick and the next: from 0, just
   * after a tick, up to 1, just before the next.
   */
  alpha: number;
  /** The real seconds since the previous frame. */
  delta: number;
  /** The number of frames run so far, including this one. */
  count: number;
  /**
   * The real seconds since the first frame: the sum of every frame's `delta`,
   * including this one's. An animation that runs on its own clock reads it.
   */
  time: number;
}

/**
 * The frame a frame-stage system is drawing. It is real time, so a system of
 * the tick or the input stage cannot require it. A system of the tick reads
 * `Time`.
 *
 * @category Services
 */
export class Frame extends Context.Service<Frame, Readonly<FrameState>>()(
  "arcadekit/Services.Frame"
) {}

/**
 * Who plays at this machine, by the name its actions are handled with as
 * their `from`. A frame or an input system reads it to draw the game from
 * that player's point of view.
 *
 *   const me = yield* Me
 *
 * - In an app made with `App.steer`, it is the `me` the app was given.
 * - In any other app, it is undefined, as the `from` of an action the app
 *   issued itself is. A game that marks what each player owns with the
 *   `from` of the action that made it finds this player's own by `Me`,
 *   whether the app is steered or not.
 * - Each peer has its own, and a tick runs the same on every peer, so a
 *   system of the tick, an action's handler, a state's hook and a plugin's
 *   setup cannot require it. A handler reads its action's `from`.
 *
 * @category Services
 */
export class Me extends Context.Service<Me, string | undefined>()(
  "arcadekit/Services.Me"
) {}

/**
 * What `spawn` and `add` are told of a component the service `S` was not asked
 * for, `Commands` or `Entities`. Nothing of a relation given bare: `Targeted`
 * tells that, and two messages would make one `never`. As with `Settable`,
 * `N` is only in the types checked, so that a service that spawns more is one
 * that spawns less.
 */
type Spawnable<I, N extends string, S extends string> =
  unknown extends Targeted<I>
    ? [N] extends [never]
      ? Bare<S>
      : [(name: N) => void] extends [(name: NameOf<I>) => void]
        ? unknown
        : Unspawned<NameOf<I>, S>
    : unknown;
type Bare<S extends string> =
  `yield* ${S} despawns and removes. To spawn or add, ask with yield* ${S}.spawns(...), naming each component this system spawns or adds.`;
type Unspawned<
  C extends string,
  S extends string,
> = `${S}.spawns was not given "${C}". Add it where ${S} is asked for: yield* ${S}.spawns(...), with every component this system spawns or adds.`;

// One component at a time, so that one whose requirements the compiler only
// knows as `string` doesn't make the union `string` and hide the others'.
/** What a spawn or an add of these components fills in. */
type Filled<D> = D extends unknown
  ? string extends RequiredOf<D>
    ? never
    : RequiredOf<D>
  : never;

/**
 * The commands of a system or a handler, which change the set of entities.
 * They are queued, and applied when the system or handler finishes, or at
 * `entities.flush()`. They despawn and remove, and they spawn and add
 * the components named `N`, those that `Commands.spawns` was given. Commands
 * that spawn more are commands that spawn less, so a plain function typed
 * `Spawning<"game/Spark">` takes the commands of any system that spawns
 * sparks, and others.
 *
 * @category Models
 */
export interface Spawning<in N extends string> {
  /**
   * Queues a new entity with these components, and returns its id at once.
   * The id is a `Spawned` id, since the entity is placed when the system
   * finishes, or at `entities.flush()`. The commands and a
   * component's value take it, and the world's reads don't.
   */
  spawn<const I extends readonly ComponentInput[]>(
    ...inputs: {
      readonly [K in keyof I]: I[K] &
        Targeted<I[K]> &
        Spawnable<I[K], N, "Commands">;
    }
  ): Spawned;
  /** Queues a component to add to an entity, or a relation to point elsewhere. */
  add<const I extends ComponentInput>(
    entity: Entity | Spawned,
    input: I & Targeted<I> & Spawnable<I, N, "Commands">
  ): void;
  /** Queues an entity to despawn. */
  despawn(entity: Entity | Spawned): void;
  /**
   * Returns whether an entity is queued to despawn, or goes with one that is
   * through a relation, at any depth. It stays alive until the commands are
   * applied. Who points at whom is read from the world, and not from the
   * queue: a relation that a command queued before the despawn adds, points
   * elsewhere or removes counts once the commands are applied.
   */
  despawning(entity: Entity | Spawned): boolean;
  /** Queues a component to remove from an entity. */
  remove(entity: Entity | Spawned, def: ComponentDef): void;
}

/**
 * Deferred changes to the set of entities, applied when the current system
 * finishes, or earlier at `entities.flush()`. A loop over a query
 * queues its changes here, since the world can't change under it. Outside a
 * loop, `Entities` makes the same changes at once.
 *
 *   const commands = yield* Commands
 *   commands.despawn(entity)
 *
 * `Commands.spawns` gives the same commands with a `spawn` and an `add` for the
 * components it is given:
 *
 *   const commands = yield* Commands.spawns(Bullet, Position)
 *   commands.spawn(Bullet, Position.of({ x: 0, y: 0 }))
 *
 * Naming the components puts them in the system's requirements, so that the
 * order of a list of systems can be checked. A system that watches a component
 * with `Query.added` or `Query.changed` is listed after the systems that spawn
 * it. See `System.Misordered`.
 *
 * @category Services
 */
export class Commands extends Context.Service<Commands, Spawning<never>>()(
  "arcadekit/Services.Commands"
) {
  /**
   * Returns the commands with a `spawn` and an `add` for these components.
   * What the components require is in the system's requirements too, since a
   * spawn or an add fills it in, and a system that watches it is listed after.
   */
  static readonly spawns = <const D extends readonly ComponentDef[]>(
    ..._defs: D
  ): Effect.Effect<
    Spawning<NameOf<D[number]>>,
    never,
    Commands | AddsOf<NameOf<D[number]> | Filled<D[number]>>
  > =>
    Effect.map(Effect.service(Commands), (commands) =>
      spawning<NameOf<D[number]>>(commands)
    );
}

/**
 * The entities of a system, a hook or a plugin's setup, which change which
 * entities exist at once. They despawn and remove, they apply what `Commands`
 * has queued, and they spawn and add the components named `N`, those that
 * `Entities.spawns` was given. As with `Spawning`, entities that spawn more
 * are entities that spawn less, so a plain function typed
 * `ChangingEntities<"game/Rock">` takes the entities of any system that
 * spawns rocks, and others:
 *
 *   const placeRocks = (entities: ChangingEntities<"game/Rock" | "game/Position">, ...) => { ... }
 *   placeRocks(yield* Entities.spawns(Rock, Position, Shrine), ...)
 *
 * @category Models
 */
export interface ChangingEntities<in N extends string> {
  /**
   * Spawns an entity with these components, and returns it. It is in the
   * world when `spawn` returns: the world's reads take it, and a query finds
   * it.
   */
  spawn<const I extends readonly ComponentInput[]>(
    ...inputs: {
      readonly [K in keyof I]: I[K] &
        Targeted<I[K]> &
        Spawnable<I[K], N, "Entities">;
    }
  ): Entity;
  /**
   * Adds a component to an entity, or points a relation elsewhere. Returns
   * false when the entity is gone, or when a relation's target is. In that
   * second case the entity gets what the target's despawn would have done to
   * it, as the relation's `onTargetDespawn` says.
   */
  add<const I extends ComponentInput>(
    entity: Entity,
    input: I & Targeted<I> & Spawnable<I, N, "Entities">
  ): boolean;
  /**
   * Removes a component from an entity. Returns false when the entity is
   * gone or didn't have the component.
   */
  remove(entity: Entity, def: ComponentDef): boolean;
  /**
   * Despawns an entity, and returns false when it was gone already. What
   * points at it goes with it, or loses the relation, as each relation's
   * `onTargetDespawn` says.
   */
  despawn(entity: Entity): boolean;
  /**
   * Applies what `Commands` has queued so far, in the order it was queued.
   * Then `world.placed` gives the entity of each `Spawned` id it placed.
   */
  flush(): void;
}

/**
 * Changes which entities exist, at once. An entity is in the world when
 * `spawn` returns, so the code that spawned it reads it back with
 * `world.get` and finds it with a query.
 *
 *   const entities = yield* Entities.spawns(Rock, Position)
 *   const world = yield* World
 *   const rock = entities.spawn(Rock, Position.of({ x: 1, z: 0 }))
 *   world.get(rock, Position)?.x   // 1
 *
 * `yield* Entities` gives the same entities with no `spawn` and no `add`.
 * They despawn, remove, and apply what `Commands` has queued:
 *
 *   const entities = yield* Entities
 *   entities.despawn(rock)
 *
 * Naming the components puts them in the system's requirements, as
 * `Commands.spawns` does, so a system that watches one with `Query.added` or
 * `Query.changed` is listed after the systems that spawn it. See
 * `System.Misordered`.
 *
 * **When to use**
 *
 * Use where the code goes on to read what it changed: a setup or a hook that
 * places heroes, then rocks beside the heroes, then shrines clear of the
 * rocks. A loop over a query can't change the world under itself, so it
 * queues its changes on `Commands`. Those are applied when the system
 * finishes, or at `entities.flush()` after the loop, for the same
 * system to read them back.
 *
 * **Gotchas**
 *
 * - Each method throws inside a loop of a query, `each` or `eachChunk`,
 *   whose rows a change would move. Queue the change on `Commands` there.
 * - An action's handler can't require it, and queues on `Commands`: a refused
 *   action's commands are discarded, and a change made at once could not be
 *   taken back.
 * - A change retracts the accessors that `single()` and `at()` handed out, and
 *   using one throws. Ask the view again.
 * - A change through `Entities` is made before anything still queued on
 *   `Commands`.
 *
 * @category Services
 */
export class Entities extends Context.Service<
  Entities,
  ChangingEntities<never>
>()("arcadekit/Services.Entities") {
  /**
   * Returns the entities with a `spawn` and an `add` for these components.
   * What the components require is in the system's requirements too, since a
   * spawn or an add fills it in, and a system that watches it is listed after.
   */
  static readonly spawns = <const D extends readonly ComponentDef[]>(
    ..._defs: D
  ): Effect.Effect<
    ChangingEntities<NameOf<D[number]>>,
    never,
    Entities | AddsOf<NameOf<D[number]> | Filled<D[number]>>
  > =>
    Effect.map(Effect.service(Entities), (entities) =>
      changing<NameOf<D[number]>>(entities)
    );
}

/**
 * The app's event channels, to read. A system usually reaches them through an
 * event's definition, with `yield* Event.Reader(SomeEvent)` to read and
 * `yield* Event.Emitter(SomeEvent)` to emit, which only the tick may.
 *
 * @category Services
 */
export class Events extends Context.Service<Events, ReadingEvents>()(
  "arcadekit/Services.Events"
) {}

/**
 * Seeded randomness from the world's generator, `world.random`.
 *
 *   const random = yield* Random
 *   random.next()          // from 0 up to, but not including, 1
 *   random.range(2, 5)     // from 2 up to, but not including, 5
 *   random.chance(0.1)     // true one time in ten
 *   random.int(1, 6)       // an integer, both ends inclusive
 *   random.pick(items)
 *   random.shuffle(items)  // in place
 *
 * Its methods are plain calls, cheap enough for a loop. Seed the app with
 * `App.make(game).pipe(Seed.withSeed(seed))`. The same seed produces the same
 * numbers on every machine. The generator's state is part of the world, so
 * the world's hash covers it and a replay draws the same numbers.
 *
 * - It is the only source of randomness in a simulation. With no seed, an
 *   app or a driver draws a fresh one, so two runs differ until you seed
 *   them. A session or a test dies instead.
 * - Inside an app, Effect's own `Random` module is seeded from the same
 *   generator, so `Random.next` from `"effect"`, and anything built on it,
 *   replays too. It costs an Effect per draw, so don't use it in loops.
 * - In the frame and input stages it is the app's own generator, separate from
 *   the world, so drawing can be random without changing the game.
 * - `Random.make(seed)` makes a generator of the game's own, apart from the
 *   world's, for something made again from a seed the world stores.
 * - It isn't suitable for secrets, since a few outputs reveal the rest.
 *
 * @category Services
 */
export class Random extends Context.Service<Random, Rng>()(
  "arcadekit/Services.Random"
) {
  /**
   * Makes a generator of the game's own that starts from `seed`, an integer
   * from 0 to `Number.MAX_SAFE_INTEGER`. Any other seed throws. One seed gives
   * one sequence, so terrain made from a seed the world stores comes out the
   * same each time, and drawing from it leaves the world's generator where it
   * was. Its state is not part of the world: a save keeps the seed, or a copy
   * of its `state`.
   *
   *   const ground = Random.make(level.seed)
   *   const height = ground.range(0, 8)
   */
  static readonly make = (seed: number): Rng => new Rng(seed);
}

/**
 * The services the app provides itself, and what a query's `yield*` says of
 * what it writes and watches, which stands for nothing at run time.
 *
 * @category Type-level
 */
export type BuiltIn =
  | World
  | Time
  | Frame
  | Me
  | Commands
  | Entities
  | Events
  | Actions
  | Random
  | Devices
  | Access
  | Locals
  | Sim;
