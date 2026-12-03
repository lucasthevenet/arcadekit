/**
 * Migrations bring a save that an older version of a game wrote up to the
 * game as it is: one step from each version to the next, each an edit of the
 * save that names what the game has now by its definition, and what it no
 * longer has by its old name.
 *
 * Whoever defines what a save holds migrates it. A plugin has a version and
 * migrations of its own, given to `Plugin.make`, for what it saves, and the
 * kit has its own for what arcadekit defines. A save records the version of
 * each. A load runs the kit's steps, then each plugin's, a plugin's
 * dependencies ahead of it, then the game's, each from the version the save
 * holds of it, and then fits what they leave to the game.
 *
 *   const Hangar = Plugin.make("hangar/Hangar", {
 *     version: 1,
 *     migrations: [
 *       Migrate.step(0, (save) => {               // from version 0 of the plugin
 *         save.renameComponent("hangar/Bay", Dock)
 *       }),
 *     ],
 *   })
 *
 *   const Duel = App.define({
 *     plugins: [Game],
 *     version: 2,
 *     migrations: [
 *       Migrate.step(1, (save) => {               // from version 1 to version 2
 *         save.renameComponent("game/Hp", Health)
 *         save.addField(Health, "max", 10)        // a field of Health's, its kind Health's
 *         save.renameEvent("game/Hit", Struck)
 *         save.mapPayloads(Move, (payload) => ({ ...(payload as Move0), run: false }))
 *         save.renameStateValue(Phase, "play", "playing")
 *       }),
 *     ],
 *   })
 *
 * A save holds the components, the singletons, the states with the entities
 * scoped to their values, the events waiting to be read and the actions
 * queued, each by name. A step is given all of it, whoever it belongs to,
 * changes it in place, and entities keep their ids. A change throws when what
 * it names isn't in the save, and the load fails with `"migration failed"`,
 * so a migration that doesn't match its save says so.
 */
import { Effect, Exit, Schema } from "effect";

import * as Action from "./Action.ts";
import type { ComponentDef, ValueOf } from "./Ecs/component.ts";
import type { SnapshotComponent, SnapshotContents } from "./Ecs/contents.ts";
import * as Event from "./Event.ts";
import {
  addField,
  mapField,
  removeComponent,
  removeField,
  renameComponent,
  renameField,
} from "./MigrateMoves.ts";
import type { LoadRefused, Save } from "./Save.ts";
import { migrated } from "./SaveWorld.ts";
import type * as State from "./State.ts";

/**
 * What a migration names a component of the game by: its definition, or a
 * singleton's, whose fields are a component's.
 *
 * @category Type-level
 */
export type Component<
  S extends ComponentDef["schema"] = ComponentDef["schema"],
> = ComponentDef<S> | { readonly component: ComponentDef<S> };

/** The fields of a component, by name. */
type FieldsOf<C> = C extends Component<infer S> ? S : never;

const defOf = (component: Component): ComponentDef =>
  "component" in component ? component.component : component;

/** A component as the save lists it, or a refusal that names what it holds. */
const listed = (world: SnapshotContents, name: string): SnapshotComponent => {
  const component = world.components.find((each) => each.name === name);
  if (component === undefined) {
    throw new Error(
      `The save holds no component named "${name}". It holds: ${world.components.map((each) => each.name).join(", ") || "none"}.`
    );
  }
  return component;
};

/** What a snapshot holds of the events waiting to be read. */
interface Waiting {
  name: string;
  waiting: unknown[];
  read: Record<string, number>;
}

/** What a snapshot holds of the actions queued for the next tick. */
interface Queued {
  queued: { name: string; payload: unknown; from?: string }[];
}

/**
 * A save as a migration edits it, in a plain form that describes itself:
 * what it holds, by name, whatever the game's definitions are now. A step of
 * `Migrate.step` is given one. A tool that edits a snapshot makes one of its
 * contents, `new Migrate.Contents(readSnapshot(bytes))`.
 *
 * Each change names what the game has now by its definition, so that a name
 * the game doesn't have, or a field its definition doesn't have, doesn't
 * compile, and names what the game no longer has by its old name. Each
 * throws, naming what it was asked for, when the save doesn't hold it.
 *
 * @category Models
 */
export class Contents {
  /**
   * The world, as the snapshot describes it: its components by name with
   * their fields, its tables, sparse sets and singletons with a column of
   * values per field, and its `stores`, what an app keeps of a game beside
   * its entities, each under its name. The changes below edit it, and it can
   * be edited by hand for what they don't do.
   */
  readonly world: SnapshotContents;

  constructor(world: SnapshotContents) {
    this.world = world;
  }

  /** The data a store of the world holds, by its name, or undefined. */
  private stored<A>(name: string): A | undefined {
    return this.world.stores.find((store) => store.name === name)?.data as
      | A
      | undefined;
  }

  // --- components and their fields -------------------------------------------------

  /**
   * Renames a component, or a singleton, to the name of its definition, with
   * what its change queries had yet to visit, so they go on from where they
   * were. Its data is unchanged. It throws when the save holds a component of
   * that name already.
   */
  renameComponent(from: string, to: Component): void {
    this.renamed(from, defOf(to).name);
  }

  private renamed(from: string, to: string): void {
    renameComponent(this.world, listed(this.world, from), to);
  }

  /**
   * Removes a component, and every entity's values of it, from the save. The
   * entities remain. Two tables that now hold the same components are merged,
   * with the later table's rows after the earlier one's.
   */
  removeComponent(name: string): void {
    removeComponent(this.world, listed(this.world, name));
  }

  /** Renames a field to one of its definition's. Its values are unchanged. */
  renameField<C extends Component>(
    component: C,
    from: string,
    to: keyof FieldsOf<C> & string
  ): void {
    renameField(
      this.world,
      listed(this.world, defOf(component).name),
      from,
      to
    );
  }

  /**
   * Adds a field of the component's definition, of the kind and at the place
   * the definition gives it, with the same value for every entity that has
   * the component. A field of a number type throws on a value it can't hold:
   * a fraction, or a number out of its range, for a whole-number type. A
   * `Field.array` takes an array of as many numbers as its length.
   */
  addField<C extends Component, F extends keyof FieldsOf<C> & string>(
    component: C,
    field: F,
    value: ValueOf<FieldsOf<C>>[F]
  ): void {
    const def = defOf(component);
    addField(this.world, listed(this.world, def.name), def, field, value);
  }

  /** Removes a field the component's definition no longer has, and its values. */
  removeField(component: Component, field: string): void {
    removeField(this.world, listed(this.world, defOf(component).name), field);
  }

  /**
   * Changes a field to the kind its definition gives it, and computes each
   * new value from the old one:
   *
   *   save.mapField(Health, "points", (hp: number) => hp / 2)
   *
   * The save doesn't record the old value's TypeScript type, so the parameter
   * of `map` declares it. A `ref` field gives `map` its encoded form, an
   * entity its id, or -1 where it points at no entity, a `Field.bool` its
   * number, 0 or 1, a `Field.array` a copy of its numbers, and a `transient`
   * field undefined. For a field of a number type, it throws on a value the
   * type can't hold, as `addField` does, and for a `Field.array`, on an
   * array of another length.
   */
  mapField<C extends Component, F extends keyof FieldsOf<C> & string, T>(
    component: C,
    field: F,
    map: (value: T) => ValueOf<FieldsOf<C>>[F]
  ): void {
    const def = defOf(component);
    mapField(
      this.world,
      listed(this.world, def.name),
      def,
      field,
      map as (value: unknown) => unknown
    );
  }

  // --- events and actions ----------------------------------------------------------

  /** The waiting events of a name, or a refusal that names those the save holds. */
  private waitingOf(name: string): Waiting {
    const waiting = this.stored<Waiting[]>(Event.STORE) ?? [];
    const found = waiting.find((each) => each.name === name);
    if (found === undefined) {
      throw new Error(
        `The save holds no event named "${name}" waiting to be read. It holds: ${waiting.map((each) => each.name).join(", ") || "none"}.`
      );
    }
    return found;
  }

  /** The queued actions of a name, or a refusal that names those the save holds. */
  private queuedOf(name: string): Queued["queued"] {
    const queued = this.stored<Queued>(Action.INTAKE)?.queued ?? [];
    const found = queued.filter((each) => each.name === name);
    if (found.length === 0) {
      throw new Error(
        `The save holds no action named "${name}" queued for the next tick. It holds: ${[...new Set(queued.map((each) => each.name))].join(", ") || "none"}.`
      );
    }
    return found;
  }

  /**
   * Renames the events of a name that are waiting to be read to the name of
   * their definition. Where each system had read to goes with them.
   */
  renameEvent(from: string, to: Event.Event<unknown>): void {
    this.waitingOf(from).name = to.name;
  }

  /** Removes the events of a name that are waiting to be read. */
  removeEvent(name: string): void {
    const waiting = this.waitingOf(name);
    const store = this.world.stores.find((each) => each.name === Event.STORE)!;
    store.data = (store.data as Waiting[]).filter((each) => each !== waiting);
  }

  /** Renames the actions of a name queued for the next tick to their definition's. */
  renameAction(from: string, to: Action.Any): void {
    for (const action of this.queuedOf(from)) {
      action.name = to.name;
    }
  }

  /** Removes the actions of a name queued for the next tick. */
  removeAction(name: string): void {
    const queued = this.queuedOf(name);
    const intake = this.stored<Queued>(Action.INTAKE)!;
    intake.queued = intake.queued.filter((each) => !queued.includes(each));
  }

  /**
   * Computes anew the payload of each waiting event, or each queued action,
   * of a definition, from the one the save holds: the old payload in its JSON
   * form, and the new one as its schema gives its type. The new one is
   * encoded with the definition's schema, and throws when the schema doesn't
   * take it.
   *
   *   save.mapPayloads(Move, (old) => ({ ...(old as { dx: number }), run: false }))
   */
  mapPayloads<P>(
    of: Event.Event<P> | Action.Action<string, P>,
    map: (payload: unknown) => P
  ): void {
    const encode = (payload: P): unknown => {
      const json = Schema.encodeUnknownExit(of.codec)(payload);
      if (Exit.isFailure(json)) {
        throw new Error(
          `A payload of "${of.name}" is not one its schema takes: ${String(json.cause)}`
        );
      }
      return json.value;
    };
    if (of instanceof Event.Event) {
      const waiting = this.waitingOf(of.name);
      waiting.waiting = waiting.waiting.map((payload) => encode(map(payload)));
      return;
    }
    for (const action of this.queuedOf(of.name)) {
      action.payload = encode(map(action.payload));
    }
  }

  // --- states ----------------------------------------------------------------------

  /**
   * Renames a state to the name of its definition, with the tags of the
   * entities scoped to its values.
   */
  renameState(from: string, to: State.State<string>): void {
    this.renamed(from, to.name);
    for (const value of to.values) {
      if (
        this.world.components.some(
          (each) => each.name === `${from}.Scoped.${value}`
        )
      ) {
        this.renamed(`${from}.Scoped.${value}`, `${to.name}.Scoped.${value}`);
      }
    }
  }

  /**
   * Renames a value of a state to one its definition has: where the state is,
   * where it is going, and the tag of the entities scoped to the value, which
   * a value the state no longer has would leave unknown to the game.
   */
  renameStateValue<V extends string>(
    state: State.State<V>,
    from: string,
    to: NoInfer<V>
  ): void {
    const single = this.world.singletons.find(
      (each) => each.component === state.name
    );
    if (single === undefined) {
      throw new Error(
        `The save holds no state named "${state.name}": the game never entered it.`
      );
    }
    let found = false;
    for (const field of ["value", "next"] as const) {
      const column = single.columns[field] as unknown[] | undefined;
      if (column?.[0] === from) {
        column[0] = to;
        found = true;
      }
    }
    const tag = `${state.name}.Scoped.${from}`;
    if (this.world.components.some((each) => each.name === tag)) {
      this.renamed(tag, `${state.name}.Scoped.${to}`);
      found = true;
    }
    if (!found) {
      throw new Error(
        `The state "${state.name}" is not at "${from}", is not going there, and no entity of the save is scoped to it.`
      );
    }
  }
}

/**
 * Turns a save written by version `from` of a game, or of a plugin, into one
 * of version `from + 1`, by editing in place the contents it receives.
 *
 * **Gotchas**
 *
 * - A migration turns an old save into a new game, and the log recorded
 *   before it no longer replays against it.
 * - A migration that comes with a schema change of an event or an action
 *   keeps the payloads the save holds by changing them too, with
 *   `mapPayloads`. A load drops a waiting event that its schema no longer
 *   takes, and the app warns of it. A queued action that its schema no
 *   longer takes is refused when it is applied, as an `Action.Rejected`
 *   event.
 *
 * @category Models
 */
export interface Migration {
  readonly from: number;
  readonly migrate: (save: Contents) => void;
}

/**
 * Makes the step of a game's or a plugin's migrations from version `from` of
 * its saves to version `from + 1`, which edits the save it is given.
 *
 *   Migrate.step(1, (save) => {
 *     save.renameComponent("game/Hp", Health)
 *   })
 *
 * @category Constructors
 */
export const step = (
  from: number,
  migrate: (save: Contents) => void
): Migration => ({ from, migrate });

/**
 * Migrates a save to a version of the game, one step at a time, as a game's
 * `migrations` do when it loads the save. It runs these steps alone, and
 * leaves the versions the save holds of the kit and of the plugins as they
 * are. A save already at that version is returned unchanged. `Save.fit` runs
 * the kit's, each plugin's and the game's.
 *
 * Fails with `Save.LoadRefused`: `"newer version"` for a save from a later
 * version, `"no migration"` when a step is missing, `"migration failed"` when
 * a step throws or leaves a value that can't be saved, and a snapshot's own
 * problems when the save's world can't be read or written back.
 *
 * @category Migrations
 */
export const migrate = (
  save: Save,
  version: number,
  migrations: readonly Migration[]
): Effect.Effect<Save, LoadRefused> =>
  Effect.suspend(() => migrated(save, version, migrations));
