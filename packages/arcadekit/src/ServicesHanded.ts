import { CommandBuffer } from "./Ecs/commands.ts";
import type {
  ComponentDef,
  ComponentInput,
  Entity,
  Schema,
  SingletonSpec,
  ValueOf,
} from "./Ecs/component.ts";
import type { PatchOf, RelationDef, Targeted } from "./Ecs/relation.ts";
import type { Spawned } from "./Ecs/Spawned.ts";
import type { World as EcsWorld } from "./Ecs/World.ts";
import type { Reader, ReadingEvents } from "./Event.ts";
import type { Definition, EventBus } from "./EventBus.ts";
import type {
  ChangingEntities,
  ReadingWorld,
  Spawning,
  WritingWorld,
} from "./Services.ts";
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
    return this.#world.placed(id);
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

/**
 * The same commands, to spawn and add the components named `N`, as
 * `Commands.spawns` gives them.
 *
 * @internal
 */
export const spawning = <N extends string>(commands: object): Spawning<N> => {
  if (!(commands instanceof CommandBuffer)) {
    throw new Error(
      "The Commands service was provided something that is not an app's commands. An app provides its own to the code of the tick: ask for them there, with yield* Commands.spawns(...)."
    );
  }
  return commands;
};

/** What `Entities` refuses, by the method called. */
type Change = "spawn" | "add" | "remove" | "despawn" | "flush";

/**
 * The entities as the tick is handed them, by `yield* Entities`: the tick's
 * handle on the world, which changes which entities exist, and on the app's
 * commands, which it applies on request. It owns neither.
 */
class Changing implements ChangingEntities<string> {
  readonly #world: EcsWorld;
  readonly #commands: CommandBuffer<Spawned>;
  readonly #tags: readonly ComponentDef[];

  constructor(
    world: EcsWorld,
    commands: CommandBuffer<Spawned>,
    tags: readonly ComponentDef[] = []
  ) {
    this.#world = world;
    this.#commands = commands;
    this.#tags = tags;
  }

  /** The same entities, which give what they spawn these tags too. */
  static tagging(entities: Changing, tags: readonly ComponentDef[]): Changing {
    return new Changing(entities.#world, entities.#commands, [
      ...entities.#tags,
      ...tags.filter((tag) => !entities.#tags.includes(tag)),
    ]);
  }

  spawn<const I extends readonly ComponentInput[]>(
    ...inputs: { readonly [K in keyof I]: I[K] & Targeted<I[K]> }
  ): Entity {
    this.#refuse("spawn");
    return this.#world.spawn(...inputs, ...this.#tags);
  }

  add<const I extends ComponentInput>(
    entity: Entity,
    input: I & Targeted<I>
  ): boolean {
    this.#refuse("add");
    return this.#world.add(entity, input);
  }

  remove(entity: Entity, def: ComponentDef): boolean {
    this.#refuse("remove");
    return this.#world.remove(entity, def);
  }

  despawn(entity: Entity): boolean {
    this.#refuse("despawn");
    return this.#world.despawn(entity);
  }

  flush(): void {
    this.#refuse("flush");
    this.#commands.apply();
  }

  /**
   * Refuses a change where the storage core would, in words for the game:
   * its own speak of `CommandBuffer`. A frozen world is left to it, since the
   * stages that freeze one aren't handed `Entities`.
   */
  #refuse(change: Change): void {
    const world = this.#world;
    if (world._recording) {
      throw new Error(
        `Entities.${change}() was called in an action's handler, which changes which entities exist through Commands alone: a refused action's commands are discarded, and a change made at once could not be taken back.`
      );
    }
    if (world._iterating > 0) {
      throw new Error(
        change === "flush"
          ? "Entities.flush() was called while a loop of a query is running, and what Commands has queued would move the rows it visits. Call it after the loop."
          : `Entities.${change}() was called while a loop of a query is running, and the change would move the rows it visits. Queue it on Commands, and to read it back in this system, call entities.flush() after the loop.`
      );
    }
  }
}

/**
 * The same entities, to spawn and add the components named `N`, as
 * `Entities.spawns` gives them.
 *
 * @internal
 */
export const changing = <N extends string>(
  entities: object
): ChangingEntities<N> => {
  if (!(entities instanceof Changing)) {
    throw new Error(
      "The Entities service was provided something that is not an app's entities. An app provides its own to the code of the tick: ask for them there, with yield* Entities.spawns(...)."
    );
  }
  return entities;
};

/**
 * The same entities, giving every entity they spawn these tags too, beside
 * those they already gave, as `State.scoping` makes them. It is undefined for
 * what is not an app's entities.
 *
 * @internal
 */
export const taggingEntities = (
  entities: object,
  tags: readonly ComponentDef[]
): ChangingEntities<string> | undefined =>
  entities instanceof Changing ? Changing.tagging(entities, tags) : undefined;

/**
 * Returns the world the tick is handed, for this world.
 *
 * @internal
 */
export const handed = (world: EcsWorld): WritingWorld<never> =>
  new Handed(world);

/**
 * Returns the entities the tick is handed, for this world and the app's
 * commands.
 *
 * @internal
 */
export const entitiesOf = (
  world: EcsWorld,
  commands: CommandBuffer<Spawned>
): ChangingEntities<never> => new Changing(world, commands);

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

  handle<P>(def: Definition<P>): Reader<P> {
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
