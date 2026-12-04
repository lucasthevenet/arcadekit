/**
 * Migrations bring a save that an older version of a game wrote up to the
 * game as it is: one step from each version to the next, each a list of
 * moves that name what the game has now by its definition, and what it no
 * longer has by the name it had.
 *
 * Whoever defines what a save holds migrates it. A plugin has a version and
 * migrations of its own, given to `Plugin.make`, for what it saves, and the
 * kit has its own for what arcadekit defines. A save records the version of
 * each, a plugin's by its name. A load runs the kit's steps, then each
 * plugin's, a plugin's dependencies ahead of it, then the game's, each from
 * the version the save holds of it, and then fits what they leave to the
 * game. A step of the game renames a plugin, since the game's version says
 * which name a save lists the plugin under.
 *
 *   const Hangar = Plugin.make("hangar/Hangar", {
 *     version: 1,
 *     migrations: [
 *       Migrate.step(0, [                         // from version 0 of the plugin
 *         Migrate.rename(Dock, "hangar/Bay"),
 *       ]),
 *     ],
 *   })
 *
 *   const Duel = App.define({
 *     plugins: [Game, Hangar],
 *     version: 2,
 *     migrations: [
 *       Migrate.step(1, [                         // from version 1 to version 2
 *         Migrate.rename(Hangar, "hangar/Shed"),  // a plugin, in a step of the game's
 *         Migrate.rename(Health, "game/Hp"),
 *         Migrate.rename(Health, { points: "hp" }), // a field's name now, and the name it had
 *         Migrate.to(Health, { insert: { max: 10 } }), // a field of Health's, its kind Health's
 *         Migrate.rename(Struck, "game/Hit"),
 *         Migrate.to(Walk, { payload: (old) => ({ ...(old as Walk0), run: false }) }),
 *         Migrate.rename(Phase, { playing: "play" }),
 *         Migrate.drop("game/Crane"),
 *       ]),
 *     ],
 *   })
 *
 * A save holds the components, the singletons, the states with the entities
 * scoped to their values, the events waiting to be read and the actions
 * queued, each by name. A step's moves reach all of it, whoever it belongs
 * to, and entities keep their ids.
 *
 * Name everything by today's definitions, in every step. For each move but a
 * drop, a load works out what the definition, field or state's value was
 * called in the version the step migrates to, by undoing the renames of the
 * steps that run after it, a plugin's and the game's alike. So a rename
 * renames to that version's name, and a `to` in an early step finds a
 * definition that a later step renames.
 *
 * `Migrate.drop` takes a name as the save holds it when the step starts.
 * Drops run before the step's renames, so a step can drop a name and rename
 * something else onto it. The renames of definitions happen together, and so
 * do the renames of plugins, and those of fields and of states' values, so
 * two can swap names. The step's `to` and `edit` moves come last, in the
 * order it lists them.
 *
 * A step renames each definition, field, value or plugin from one name, and
 * each old name to one of them. A step that does otherwise refuses every
 * save it runs on. Two steps that give two plugins one name in one version
 * refuse every save they both run on.
 *
 * A move that throws fails the load with `"migration failed"`, and the
 * message says what in the save stopped it. A message about the save's
 * shape, such as a name it holds already, names each definition and field as
 * the save holds it just after the step, which may be a name that only a
 * later step's rename writes. A message about a value names them by their
 * names now.
 */
import { Effect } from "effect";

import type * as Action from "./Action.ts";
import type {
  ComponentDef,
  Schema as Fields,
  ValueOf,
} from "./Ecs/component.ts";
import type { SnapshotContents } from "./Ecs/contents.ts";
import type * as Event from "./Event.ts";
import type * as Plugin from "./Plugin.ts";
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

/**
 * What a move names by its definition: a component, a relation, a tag, a
 * singleton, an event, an action or a state of the game.
 *
 * @category Type-level
 */
export type Definition =
  | Component
  | Event.Event<unknown>
  | Action.Any
  | State.State<string>;

/**
 * Computes a value anew from the one the save holds. The save records the
 * kind of the old field and no TypeScript type: the parameter declares the
 * type, unchecked, and is `unknown` when it declares none.
 *
 * @category Type-level
 */
export type Mapper<V> = {
  // A method, so that a parameter of any type is taken.
  map(old: unknown): V;
}["map"];

/**
 * A change a step makes to a save, as `rename`, `to`, `drop` and `edit`
 * make it.
 *
 * @category Models
 */
export type Move =
  | {
      /** `rename(definition, old)`. */
      readonly _tag: "Rename";
      readonly definition: Definition;
      readonly old: string;
    }
  | {
      /** `rename(plugin, old)`, which a step of the game's alone makes. */
      readonly _tag: "RenamePlugin";
      readonly plugin: Plugin.Any;
      readonly old: string;
    }
  | {
      /** `rename(definition, { now: "old" })`, of fields or of a state's values. */
      readonly _tag: "RenameKeys";
      readonly definition: Component | State.State<string>;
      readonly old: Readonly<Record<string, string>>;
    }
  | {
      /** `to(definition, { insert, map })`. */
      readonly _tag: "ChangeFields";
      readonly definition: Component;
      readonly insert: Readonly<Record<string, unknown>>;
      readonly map: Readonly<Record<string, Mapper<unknown>>>;
    }
  | {
      /** `to(definition, { payload })`. */
      readonly _tag: "ChangePayloads";
      readonly definition: Event.Event<unknown> | Action.Any;
      readonly payload: Mapper<unknown>;
    }
  | {
      /** `drop(name)`. */
      readonly _tag: "Drop";
      readonly name: string;
    }
  | {
      /** `drop(definition, field)`. */
      readonly _tag: "DropField";
      readonly definition: Component;
      readonly field: string;
    }
  | {
      /** `edit(edit)`. */
      readonly _tag: "Edit";
      readonly edit: (world: SnapshotContents) => void;
    };

/**
 * A move of what the save's world holds: any move but the rename of a
 * plugin. A step of the kit's or of a plugin's makes these alone, since only
 * the game's version says which name a save lists a plugin under.
 *
 * @category Models
 */
export type WorldMove = Exclude<Move, { readonly _tag: "RenamePlugin" }>;

/** What `rename` takes an object of: a state's values, or a component's fields. */
type KeysOf<D> =
  D extends State.State<infer V>
    ? V
    : D extends Component<infer S>
      ? keyof S & string
      : never;

/** The fields `to` takes of a component, a relation or a singleton: none of a tag's or a state's. */
type ChangedFieldsOf<C> =
  C extends State.State<string>
    ? never
    : C extends Component<infer S>
      ? [keyof S] extends [never]
        ? never
        : S
      : never;

/** What `to` takes for a component, a relation or a singleton. */
interface FieldChanges<S extends Fields> {
  readonly insert?: { readonly [F in keyof S]?: ValueOf<S>[F] };
  readonly map?: { readonly [F in keyof S]?: Mapper<ValueOf<S>[F]> };
}

/**
 * Renames what the save holds under the name `old` to the definition's name
 * in the version the step migrates to. A component, a relation, a tag or a
 * singleton keeps its data and what its change queries had yet to visit, so
 * they go on from where they were. A state keeps where it is and where it is
 * going, and the tag of the entities scoped to each of its values. The events
 * of an event waiting to be read keep where each system had read to, in the
 * order of names a world saves them in, and the actions of an action queued
 * keep their places in the queue.
 *
 *   Migrate.rename(Health, "game/Hp")
 *
 * Given an object, it renames fields of a component, a relation or a
 * singleton. Each key names a field now, and its value is the name the field
 * had. The field is renamed to its name in the version the step migrates to.
 * It renames values of a state the same way: where the state is, where it is
 * going, and the tag of the entities scoped to the value.
 *
 *   Migrate.rename(Health, { points: "hp" })
 *   Migrate.rename(Phase, { playing: "play" })
 *
 * Given a plugin, in a step of the game's, it lists under the plugin's name
 * in the version the step migrates to the version the save lists under the
 * name `old`, or nothing when the save lists none there. In that version no
 * other plugin has the name, so the step replaces or removes what the save
 * lists under it that no rename of the step moves away. A load reads the
 * plugin's version under the name it had in the save's version of the game,
 * and runs its steps from there.
 *
 *   Migrate.rename(Shipyard, "mp/Hangar")
 *
 * A step of the kit's or of a plugin's renames no plugin: only the game's
 * version says which name a save lists a plugin under. Such a step doesn't
 * compile in a plugin's `migrations`, and `Plugin.make` throws on one. Two
 * steps of the game's that give two plugins one name in one version refuse
 * every save they both run on.
 *
 * A save that holds nothing under the name it had is left as it is, and so
 * is a component with no field of the name it had, and a state the save
 * holds nowhere at the value it had. A rename onto a name the save holds
 * that no drop or rename of the same step frees, of a definition, a field or
 * a state's value, throws.
 *
 * @category Moves
 */
export function rename(plugin: Plugin.Any, old: string): Move;
export function rename<D extends Definition>(
  definition: D,
  old: [KeysOf<D>] extends [never]
    ? string
    : string | { readonly [K in KeysOf<D>]?: string }
): WorldMove;
export function rename(
  definition: Definition | Plugin.Any,
  old: string | Readonly<Record<string, string | undefined>>
): Move {
  // The signatures above take a name alone for a plugin, and an object for
  // a component or a state alone, which gives each of its keys a name.
  if ("migrations" in definition) {
    return { _tag: "RenamePlugin", plugin: definition, old: old as string };
  }
  return typeof old === "string"
    ? { _tag: "Rename", definition, old }
    : {
        _tag: "RenameKeys",
        definition: definition as Component | State.State<string>,
        old: old as Readonly<Record<string, string>>,
      };
}

/**
 * Changes fields of a component, a relation or a singleton to its
 * definition's: `insert` adds each field the save's component doesn't have,
 * of its kind and at its place, with the one value given for every entity.
 * `map` then computes each value of a field anew from the one the save
 * holds, in the field's kind now. Each key names a field by its name now,
 * which gives its kind and its place.
 *
 *   Migrate.to(Health, { insert: { max: 10 }, map: { points: (hp: number) => hp / 2 } })
 *
 * `map` is given the value as the save holds it, by the kind the field had
 * in the save: an entity's id, or -1 where it points at no entity, a
 * `Field.bool`'s 0 or 1, a `ref` field's encoded form, a copy of a
 * `Field.array`'s numbers, and undefined for a `transient` field. It returns
 * the value as the game holds it: an entity, `true` or `false`, a `ref`
 * field's value before its codec encodes it.
 *
 * Given an event or an action, it computes anew the payload of each of its
 * events waiting to be read or actions queued, from the one the save holds
 * in its JSON form, and encodes it with the definition's schema.
 *
 *   Migrate.to(Struck, { payload: (old) => ({ ...(old as Hit0), crit: false }) })
 *
 * A save that holds none of the component, the events or the actions is
 * left as it is, and so is a field of `map` that the save's component
 * doesn't have. It throws on a field of `insert` that the save's component
 * has already, on a value a number field can't hold, such as a fraction or a
 * number out of range for a whole-number type, or an array of another length
 * for a `Field.array`, and on a payload the schema doesn't take.
 *
 * @category Moves
 */
export function to<C extends Component>(
  component: C,
  change: [ChangedFieldsOf<C>] extends [never]
    ? never
    : FieldChanges<ChangedFieldsOf<C>>
): WorldMove;
export function to<P>(
  definition: Event.Event<P> | Action.Action<string, P>,
  change: { readonly payload: Mapper<P> }
): WorldMove;
export function to(
  definition: Definition,
  change: FieldChanges<Fields> | { readonly payload: Mapper<unknown> }
): WorldMove {
  // The signatures above take a payload for an event or an action alone, and
  // fields for a component.
  return "payload" in change
    ? {
        _tag: "ChangePayloads",
        definition: definition as Event.Event<unknown> | Action.Any,
        payload: change.payload,
      }
    : {
        _tag: "ChangeFields",
        definition: definition as Component,
        insert: change.insert ?? {},
        map: (change.map ?? {}) as Readonly<Record<string, Mapper<unknown>>>,
      };
}

/**
 * Removes what the save holds under a name the game no longer has: a
 * component, a relation, a tag or a singleton, and every entity's values of
 * it, a state with the tags of the entities scoped to its values, the events
 * of the name waiting to be read, and the actions of the name queued. The
 * entities remain, and two tables that only a removed component kept apart
 * are merged.
 *
 *   Migrate.drop("hangar/Crane")
 *
 * Given a definition and a field, it removes the field from the save's
 * component, with its values, for a field the definition no longer has.
 *
 *   Migrate.drop(Pos, "z")
 *
 * A save that holds none of it is left as it is.
 *
 * @category Moves
 */
export function drop(name: string): WorldMove;
export function drop(component: Component, field: string): WorldMove;
export function drop(
  ...args: readonly [name: string] | readonly [Component, string]
): WorldMove {
  return args.length === 1
    ? { _tag: "Drop", name: args[0] }
    : { _tag: "DropField", definition: args[0], field: args[1] };
}

/**
 * Edits the save by hand, for what no move does: `world` is the save in a
 * plain form that describes itself, as `SnapshotContents` says, and the edit
 * changes it in place.
 *
 *   Migrate.edit((world) => {
 *     world.freed.reverse()
 *   })
 *
 * An edit finds what the save holds under the names of the version the step
 * migrates to.
 *
 * @category Moves
 */
export const edit = (edit: (world: SnapshotContents) => void): WorldMove => ({
  _tag: "Edit",
  edit,
});

/**
 * Turns a save written by version `from` of a game, or of a plugin, into one
 * of version `from + 1`, by its moves.
 *
 * **Gotchas**
 *
 * - A migration turns an old save into a new game, and the log recorded
 *   before it no longer replays against it.
 * - A migration that comes with a schema change of an event or an action
 *   keeps the payloads the save holds by changing them too, with the
 *   `payload` of `to`. A load drops a waiting event that its schema no
 *   longer takes, and the app warns of it. A queued action that its schema
 *   no longer takes is refused when it is applied, as an `Action.Rejected`
 *   event.
 *
 * @category Models
 */
export interface Migration<M extends Move = Move> {
  readonly from: number;
  readonly moves: readonly M[];
}

/**
 * Makes the step of a game's or a plugin's migrations from version `from` of
 * its saves to version `from + 1`, which makes its moves on the save. A step
 * that renames a plugin is a step of the game's alone, and a plugin's
 * `migrations` don't take it.
 *
 *   Migrate.step(1, [Migrate.rename(Health, "game/Hp")])
 *
 * @category Constructors
 */
export const step = <M extends Move>(
  from: number,
  moves: readonly M[]
): Migration<M> => ({
  from,
  moves,
});

/**
 * Migrates a save to a version of the game, one step at a time, as a game's
 * `migrations` do when it loads the save. It runs these steps alone, and
 * leaves the versions the save holds of the kit and of the plugins as they
 * are. A step that renames a plugin lists under the plugin's name the
 * version the save lists under its old name, or nothing when the save lists
 * none there. A save already at that version is returned unchanged.
 * `Save.fit` runs the kit's, each plugin's and the game's.
 *
 * Migrated to a version before the last step, the save holds the names of
 * that version, and lists its plugins under their names in that version.
 * The steps from that version on don't run, but their renames still tell
 * the steps that run what to name, and they can refuse the save as a load
 * of the game would.
 *
 * Fails with `Save.LoadRefused`: `"newer version"` for a save from a later
 * version, `"no migration"` when a step is missing from the save's version to
 * the last step, `"migration failed"` when a step throws, leaves a value that
 * can't be saved, or renames a name from two or two from one, or when two
 * steps give two plugins one name in one version, and a snapshot's own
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
