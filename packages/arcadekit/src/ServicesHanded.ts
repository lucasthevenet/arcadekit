import { CommandBuffer } from "./Ecs/commands.ts";
import type {
  ComponentDef,
  Entity,
  Schema,
  SingletonSpec,
  ValueOf,
} from "./Ecs/component.ts";
import type { PatchOf, RelationDef } from "./Ecs/relation.ts";
import { placed } from "./Ecs/Spawned.ts";
import type { Spawned } from "./Ecs/Spawned.ts";
import type { World as EcsWorld } from "./Ecs/World.ts";
import type { Event, Reader, ReadingEvents } from "./Event.ts";
import type { EventBus } from "./EventBus.ts";
import type { ReadingWorld, Spawning, WritingWorld } from "./Services.ts";
import type * as Singleton from "./Singleton.ts";

/**
 * The name of the singleton that holds a game's time, `Time`.
 *
 * @internal
 */
export const TIME = "arcadekit/Time";

/**
 * The world as the frame stage, the input stage and `app.read` are handed it:
 * an object of its own, which reads the world behind it and has nothing that
 * changes it. No entry exports this class, so no `instanceof` and no public
 * type reaches that world, which spawns, despawns and restores.
 */
class Read implements ReadingWorld {
  readonly #world: EcsWorld;

  constructor(world: EcsWorld) {
    this.#world = world;
  }

  static whole(world: object): EcsWorld | undefined {
    return #world in world ? (world as Read).#world : undefined;
  }

  get entityCount(): number {
    return this.#world.entityCount;
  }

  get<S extends Schema>(
    entity: Entity,
    def: ComponentDef<S>
  ): ValueOf<S> | undefined {
    return this.#world.get(entity, def);
  }

  has(entity: Entity, def: ComponentDef): boolean {
    return this.#world.has(entity, def);
  }

  hash(options?: { readonly time?: boolean }): number {
    const clock =
      options?.time === false ? this.#world.component(TIME) : undefined;
    return clock === undefined
      ? this.#world.hash()
      : this.#world._hashWithout(clock);
  }

  holds<S extends Schema>(spec: SingletonSpec<S>): boolean {
    return this.#world.holds(spec);
  }

  isAlive(entity: Entity.Ref): boolean {
    return this.#world.isAlive(entity);
  }

  live(ref: Entity.Ref): Entity | undefined {
    return this.#world.live(ref);
  }

  placed(id: Spawned): Entity | undefined {
    return placed(this.#world, id);
  }

  singleton<S extends Schema>(spec: SingletonSpec<S>): Singleton.Read<S> {
    return this.#world.singleton(spec) as Singleton.Read<S>;
  }

  sources(target: Entity, def: RelationDef): Entity[] {
    return this.#world.sources(target, def);
  }
}

/** The world as the tick is handed it, by `yield* World`: it reads, and sets. */
class Handed extends Read implements WritingWorld<string> {
  readonly #world: EcsWorld;

  constructor(world: EcsWorld) {
    super(world);
    this.#world = world;
  }

  set<S extends Schema>(
    entity: Entity,
    def: ComponentDef<S>,
    value: PatchOf<S>
  ): boolean {
    return this.#world.set(entity, def, value);
  }
}

/**
 * The same world, to set the components named `N`, as `World.writes` gives it.
 *
 * @internal
 */
export const writing = <N extends string>(world: object): WritingWorld<N> => {
  if (!(world instanceof Handed)) {
    throw new Error(
      "World.writes was asked for outside the tick. The frame stage, the input stage and app.read are handed a world that only reads."
    );
  }
  return world;
};

/** The app's buffer behind the `Commands` service. */
const buffer = (commands: object): CommandBuffer<Spawned> => {
  if (!(commands instanceof CommandBuffer)) {
    throw new Error(
      "The Commands service was provided something that is not an app's commands. An app provides its own to the code of the tick: ask for them there, with yield* Commands.spawns(...)."
    );
  }
  return commands;
};

/**
 * The same commands, to spawn and add the components named `N`, as
 * `Commands.spawns` gives them.
 *
 * @internal
 */
export const spawning = <N extends string>(commands: object): Spawning<N> =>
  buffer(commands);

/**
 * Applies the commands queued so far, as `Commands.flush` does.
 *
 * @internal
 */
export const flush = (commands: object): void => {
  const queued = buffer(commands);
  const { world } = queued;
  if (world._recording) {
    throw new Error(
      "Commands.flush ran in an action's handler. A refused action leaves the game as it was, which commands applied before the refusal would not. A handler's commands are applied when it finishes: read back what it spawns in a system."
    );
  }
  if (world._iterating > 0) {
    throw new Error(
      "Commands.flush ran inside a loop over a view, in the function each or eachChunk calls, where the entities can't change. Flush after the loop."
    );
  }
  queued.apply();
};

/**
 * Returns the world the tick is handed, for this world.
 *
 * @internal
 */
export const handed = (world: EcsWorld): WritingWorld<never> =>
  new Handed(world);

/**
 * Returns the world the frame stage, the input stage and `app.read` are
 * handed, for this world.
 *
 * @internal
 */
export const reading = (world: EcsWorld): ReadingWorld => new Read(world);

/**
 * Returns the world behind one that `handed` or `reading` made, which the
 * package's own code reads and writes through.
 *
 * @internal
 */
export const whole = (world: object): EcsWorld => {
  const behind = Read.whole(world);
  if (behind === undefined) {
    throw new Error(
      "The World service was provided something that is not a world. An app provides its own: to read a game from outside one, use app.read(World)."
    );
  }
  return behind;
};

/**
 * The events as the frame stage and the input stage are handed them: an
 * object of its own, which reads the bus behind it and has nothing that
 * emits.
 */
class Heard implements ReadingEvents {
  readonly #bus: EventBus;

  constructor(bus: EventBus) {
    this.#bus = bus;
  }

  handle<P>(def: Event<P>): Reader<P> {
    const handle = this.#bus.handle(def);
    return { read: () => handle.read() };
  }
}

/**
 * Returns the events the frame stage and the input stage are handed, for
 * this bus.
 *
 * @internal
 */
export const hearing = (bus: EventBus): ReadingEvents => new Heard(bus);
