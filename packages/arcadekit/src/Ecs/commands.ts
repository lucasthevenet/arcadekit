/**
 * Structural changes queued for later: what a loop over a query can't do to
 * the world while it runs.
 *
 * No Effect dependency.
 */
import {
  frozenWrite,
  isComponentDef,
  placedOf,
  targetOf,
} from "./component.ts";
import type { ComponentDef, ComponentInput, Entity } from "./component.ts";
import type { Targeted } from "./relation.ts";
import type { Spawned } from "./Spawned.ts";
import type { World } from "./World.ts";

/**
 * The id a command applies to: one spawned by this buffer is placed by the
 * time a later command in it is applied, since they are applied in order.
 */
const applied = (entity: Entity | Spawned): Entity => placedOf(entity);

type Command =
  | {
      readonly op: "spawn";
      readonly entity: Entity;
      readonly inputs: readonly ComponentInput[];
      /** Whether the id's index had never been used, which `rollback` needs to know. */
      readonly fresh: boolean;
    }
  | { readonly op: "despawn"; readonly entity: Entity }
  | {
      readonly op: "add";
      readonly entity: Entity;
      readonly input: ComponentInput;
    }
  | {
      readonly op: "remove";
      readonly entity: Entity;
      readonly def: ComponentDef;
    };

/**
 * A queue of structural changes to a world: spawns, despawns, and components
 * added and removed. The world refuses those changes while a query iterates
 * and inside a transaction, so a loop queues them here. `apply` then makes
 * them in one pass, in order, at a point the caller chooses.
 *
 * **When to use**
 *
 * Use with the storage core alone. In a game, the `Commands` service queues
 * on the app's buffer, which the app applies when each system finishes, and
 * `entities.flush()` applies earlier.
 *
 * **Gotchas**
 *
 * - `spawn` reserves the id at once. `isAlive` and `entityCount` count the
 *   entity before `apply`, and it has no component until then.
 * - A spawn left unapplied makes `World.snapshot` and `World.restore` throw.
 * - `apply` throws while a query is iterating, inside a transaction, and in a
 *   frozen world, and keeps the queue whole for a later `apply`.
 *
 * @typeParam Id the type of the ids `spawn` returns, `Entity` by default, and
 *   `Spawned` in an app's buffer
 *
 * @category Models
 */
export class CommandBuffer<Id extends Entity | Spawned = Entity> {
  private ops: Command[] = [];
  /**
   * The entities that go when the buffer is applied, for `despawning`: those
   * queued to despawn, and once `walked`, those their despawns take.
   */
  private readonly despawns = new Set<Entity>();
  /**
   * Whether `despawns` holds what the queued despawns take. It is worked out
   * when first needed, so that commands nobody asks pay nothing for it.
   */
  private walked = false;
  /** The world's `_changes` when `despawns` was last walked. */
  private walkedAt = 0;

  /** Makes an empty buffer for `world`. */
  constructor(readonly world: World) {}

  /** How many commands are queued. */
  get size(): number {
    return this.ops.length;
  }

  /**
   * Queues a spawn and returns the new entity's id at once. The entity gets
   * its components when the buffer is applied. A component the world refuses,
   * such as a singleton, throws here and not at `apply`.
   */
  spawn<const I extends readonly ComponentInput[]>(
    ...inputs: { readonly [K in keyof I]: I[K] & Targeted<I[K]> }
  ): Id {
    // Checked here, where the mistake is, and not when the queue is applied.
    this.world._registerAll(inputs);
    const entity = this.world._reserve();
    this.ops.push({
      op: "spawn",
      entity,
      inputs,
      fresh: this.world._reservedFresh,
    });
    if (this.despawns.size > 0) {
      for (const input of inputs) {
        this.relate(entity, input);
      }
    }
    // The id the buffer is made to give: an app's is `Spawned`.
    return entity as Id;
  }

  /** Queues a despawn, which `apply` makes as `World.despawn` does. */
  despawn(entity: Entity | Id): void {
    this.refuseFrozen("despawn");
    const target = applied(entity);
    this.ops.push({ op: "despawn", entity: target });
    this.doom(target);
  }

  /**
   * Returns whether `entity` goes when the buffer is applied: a despawn of it
   * is queued, or a queued despawn takes it with it through a relation, at
   * any depth, as `World.despawn` does. It goes too when a command queued
   * after the despawn spawns it, or adds to it, a relation that despawns with
   * its target, to one that goes: the relation then finds its target gone.
   *
   * Who points at whom is read from the world, and not from the queue. A
   * relation that a command queued before the despawn adds, points elsewhere
   * or removes is made when the buffer is applied, and counts only from then:
   * after `add(turret, ChildOf.of({ target: truck }))` and `despawn(truck)`,
   * `despawning(turret)` is false, though the turret goes with the truck.
   *
   * The first call works out what the despawns queued so far take with them,
   * as `World.despawn` finds it, and a despawn queued after it is worked out
   * as it is queued: a call is a lookup. A change of the world's entities
   * made since has the next call work it out again.
   */
  despawning(entity: Entity | Id): boolean {
    if (this.walked && this.walkedAt !== this.world._changes) {
      this.renote();
    }
    if (!this.walked) {
      this.walk();
    }
    return this.despawns.has(applied(entity));
  }

  /**
   * Queues adding a component, or overwriting one the entity has, which
   * `apply` makes as `World.add` does. Adding a relation again gives it a new
   * target.
   */
  add<const I extends ComponentInput>(
    entity: Entity | Id,
    input: I & Targeted<I>
  ): void {
    this.refuseFrozen("add");
    this.world._registerAll([input]);
    const target = applied(entity);
    this.ops.push({ op: "add", entity: target, input });
    if (this.despawns.size > 0) {
      this.relate(target, input);
    }
  }

  /** Queues removing a component, which `apply` makes as `World.remove` does. */
  remove(entity: Entity | Id, def: ComponentDef): void {
    this.refuseFrozen("remove");
    this.ops.push({ op: "remove", entity: applied(entity), def });
  }

  /** Refuses a command in a frozen world, since it would still change the world later. */
  private refuseFrozen(op: string): void {
    if (this.world._frozen) {
      throw new Error(frozenWrite(`Commands.${op}()`));
    }
  }

  /** Adds to `despawns` what a queued command makes go, as it was queued. */
  private note(cmd: Command): void {
    if (cmd.op === "despawn") {
      this.doom(cmd.entity);
    } else if (cmd.op === "spawn" && this.despawns.size > 0) {
      for (const input of cmd.inputs) {
        this.relate(cmd.entity, input);
      }
    } else if (cmd.op === "add" && this.despawns.size > 0) {
      this.relate(cmd.entity, cmd.input);
    }
  }

  /** Adds `entity` to `despawns`, and once walked, what its despawn takes. */
  private doom(entity: Entity): void {
    this.despawns.add(entity);
    if (this.walked) {
      this.world._taken(entity, this.despawns);
    }
  }

  /** Works `despawns` out again from the queue, as the world is now. */
  private renote(): void {
    this.despawns.clear();
    this.walked = false;
    for (const cmd of this.ops) {
      this.note(cmd);
    }
  }

  /** Adds to `despawns` what the despawns queued so far take. */
  private walk(): void {
    this.walked = true;
    this.walkedAt = this.world._changes;
    // A copy: what a walk adds to the set is walked already.
    for (const queued of Array.from(this.despawns)) {
      this.world._taken(queued, this.despawns);
    }
  }

  /**
   * Dooms a live `entity` when `input` is a relation that despawns with its
   * target, and its target goes: applied after the target's despawn, the
   * relation does what the despawn would have done, as `World.add` says.
   */
  private relate(entity: Entity, input: ComponentInput): void {
    if (isComponentDef(input) || input.def.relation !== "despawn") {
      return;
    }
    if (!this.walked) {
      this.walk();
    }
    if (
      this.despawns.has(targetOf(input.value)) &&
      this.world.isAlive(entity)
    ) {
      this.doom(entity);
    }
  }

  /** Returns a position in the queue, for `rollback`. */
  mark(): number {
    return this.ops.length;
  }

  /**
   * Discards every command queued since `mark`. It gives back the ids of the
   * discarded spawns, newest first. When nothing else was spawned or despawned
   * in the meantime, the next entities get the same ids as if those spawns had
   * never been queued.
   */
  rollback(mark: number): void {
    for (let i = this.ops.length - 1; i >= mark; i--) {
      const cmd = this.ops[i]!;
      if (cmd.op === "spawn") {
        this.world._release(cmd.entity, cmd.fresh);
      }
    }
    const discarded = this.ops.length > mark;
    this.ops.length = Math.min(this.ops.length, mark);
    // Worked out again from the commands that are left, after what the
    // released spawns took with them.
    if (discarded && this.despawns.size > 0) {
      this.renote();
    }
  }

  /**
   * Makes the queued commands in order, empties the queue, and returns how
   * many commands it ran. A command whose entity is gone by then does nothing,
   * and still counts. It throws, and keeps every command queued, while a query
   * is iterating, inside a transaction, and in a frozen world.
   */
  apply(): number {
    const { world } = this;
    if (world._frozen) {
      throw new Error(frozenWrite("CommandBuffer.apply()"));
    }
    if (world._recording) {
      throw new Error(
        "CommandBuffer.apply() was called inside a transaction, where a rollback could not undo what it makes. Commit or roll back first."
      );
    }
    if (world._iterating > 0) {
      throw new Error(
        "CommandBuffer.apply() was called while a query is iterating. Apply it after the loop."
      );
    }
    // What the next despawns take is worked out when it is next asked.
    this.walked = false;
    if (this.ops.length === 0) {
      return 0;
    }
    const { ops } = this;
    this.ops = [];
    this.despawns.clear();
    for (let i = 0; i < ops.length; i++) {
      const cmd = ops[i]!;
      switch (cmd.op) {
        case "spawn": {
          if (world.isAlive(cmd.entity)) world._place(cmd.entity, cmd.inputs);
          break;
        }
        case "despawn": {
          world.despawn(cmd.entity);
          break;
        }
        case "add": {
          world.add(cmd.entity, cmd.input);
          break;
        }
        case "remove": {
          world.remove(cmd.entity, cmd.def);
          break;
        }
      }
    }
    return ops.length;
  }
}
