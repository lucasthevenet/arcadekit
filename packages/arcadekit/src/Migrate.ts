/**
 * Migrations bring a save that an older version of a game wrote up to the
 * game as it is. A name that changed is declared on its definition, with
 * `Migrate.was`, and what changed beside it is converted by a step, one from
 * each version to the next, an edit of the save that names what the game has
 * now by its definition.
 *
 *   const Ship = Component.define("game/Ship", {
 *     shield: Field.f64.pipe(Migrate.was("armor")),
 *   }).pipe(Migrate.was("game/Vessel"))
 *   const Struck = Event.define("game/Struck", Schema.Struct({ by: Schema.Int }))
 *     .pipe(Migrate.was("game/Hit"))
 *
 * Before each step and in the fit, a load renames each component, field,
 * event, action and state the save holds under such a name, so a step names
 * them as the game does. A step still renames a state's value.
 *
 * Whoever defines what a save holds migrates it. A plugin has a version and
 * migrations of its own, given to `Plugin.make`, for what it saves, and the
 * kit has its own for what arcadekit defines. A save records the version of
 * each, a plugin's by its name. A load runs the kit's steps, then each
 * plugin's, a plugin's dependencies ahead of it, then the game's, each from
 * the version the save holds of it, and then fits what they leave to the
 * game. A plugin whose name changed gives the names it had with
 * `Migrate.was`, and a load reads its version under them.
 *
 *   const Hangar = Plugin.make("hangar/Hangar", {
 *     version: 1,
 *     migrations: [
 *       Migrate.step(0, (save) => {               // from version 0 of the plugin
 *         save.removeComponent("hangar/Crane")
 *       }),
 *     ],
 *   }).pipe(Migrate.was("hangar/Dock"))           // saved as "hangar/Dock" before
 *
 *   const Duel = App.define({
 *     plugins: [Game],
 *     version: 2,
 *     migrations: [
 *       Migrate.step(1, (save) => {               // from version 1 to version 2
 *         save.addField(Health, "max", 10)        // a field of Health's, its kind Health's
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
import { makeColumn } from "./Ecs/Column.ts";
import type { Column } from "./Ecs/Column.ts";
import {
  NO_ENTITY,
  giveFormerNames,
  hadNames,
  idOf,
  isEntity,
  makeField,
} from "./Ecs/component.ts";
import type {
  ComponentDef,
  FieldDef,
  FieldKind,
  NumberColumn,
  ValueOf,
} from "./Ecs/component.ts";
import type {
  SnapshotComponent,
  SnapshotContents,
  SnapshotTable,
} from "./Ecs/contents.ts";
import { renameInChanges } from "./Ecs/query.ts";
import * as Event from "./Event.ts";
import { giveNames } from "./MigrateWas.ts";
import type * as Plugin from "./Plugin.ts";
import type { LoadRefused, Save } from "./Save.ts";
import { VISITS, VisitsData, migrated } from "./SaveWorld.ts";
import * as State from "./State.ts";

/** The field types that hold numbers, in a typed array. */
type NumericKind = "f32" | "f64" | "i32" | "u32" | "u16" | "u8" | "entity";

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

/**
 * Throws for a step's rename of a name `Migrate.was` gives, which the load
 * renamed before the step: the save holds the definition's name, not that one.
 */
const renamedAlready = (
  change: string,
  from: string,
  to: { readonly name: string; readonly was: readonly string[] },
  holds: (name: string) => boolean
): void => {
  if (to.was.includes(from) && !holds(from) && holds(to.name)) {
    throw new Error(
      `"${from}" was renamed "${to.name}" by \`Migrate.was\` already: remove the step's \`${change}\`.`
    );
  }
};

/** Whether a name is a state's, or the tag of one of its values. */
const isOfState = (name: string, state: string): boolean =>
  name === state || name.startsWith(`${state}.Scoped.`);

/** Every set of columns the save holds for a component, with its row count. */
const columnsOf = (
  world: SnapshotContents,
  name: string
): { columns: Record<string, Column>; count: number }[] => [
  ...world.tables
    .filter((table) => table.components.includes(name))
    .map((table) => ({
      columns: (table.columns[name] ??= {}),
      count: table.entities.length,
    })),
  ...world.sparse
    .filter((set) => set.component === name)
    .map((set) => ({ columns: set.columns, count: set.members.length })),
  // A singleton is one row.
  ...world.singletons
    .filter((single) => single.component === name)
    .map((single) => ({ columns: single.columns, count: 1 })),
];

const fieldOf = (component: SnapshotComponent, field: string) => {
  const found = component.fields.find((each) => each.name === field);
  if (found === undefined) {
    throw new Error(
      `"${component.name}" has no field named "${field}" in the save. It has: ${component.fields.map((each) => each.name).join(", ") || "none"}.`
    );
  }
  return found;
};

/**
 * The values a field of each number type holds. A typed array stores anything
 * else as something it is not: a string as NaN or the number it parses to, 300
 * in a `u8` as 44, 1.5 in an `i32` as 1. An entity field holds an id, or the
 * one number below them that points at no entity.
 */
const holds: Record<
  NumericKind,
  { readonly whole: boolean; min: number; max: number }
> = {
  f32: { whole: false, min: -Infinity, max: Infinity },
  f64: { whole: false, min: -Infinity, max: Infinity },
  i32: { whole: true, min: -2_147_483_648, max: 2_147_483_647 },
  u32: { whole: true, min: 0, max: 4_294_967_295 },
  u16: { whole: true, min: 0, max: 65_535 },
  u8: { whole: true, min: 0, max: 255 },
  entity: { whole: true, min: NO_ENTITY, max: Number.MAX_SAFE_INTEGER },
};

const isNumeric = (kind: FieldKind): kind is NumericKind => kind in holds;

const shown = (value: unknown): string =>
  typeof value === "string" ? JSON.stringify(value) : String(value);

/**
 * A column of `count` rows of a field of `kind`, each the value `at` gives for
 * its row: `length` numbers for a `Field.array`. A number field throws for a
 * value it cannot hold, and says which.
 */
const columnOf = (
  component: string,
  field: string,
  kind: FieldKind,
  count: number,
  at: (row: number) => unknown,
  length?: number
): Column => {
  const width = length ?? 1;
  const made = makeColumn(kind, count * width);
  if (!isNumeric(kind)) {
    const boxed = made as unknown[];
    for (let row = 0; row < count; row++) {
      boxed[row] = at(row);
    }
    return made;
  }
  const { whole, min, max } = holds[kind];
  const numbers = made as NumberColumn;
  const refused = (value: unknown): Error =>
    new Error(
      `The ${kind}${length === undefined ? "" : `[${length}]`} field "${field}" of "${component}" cannot hold ${shown(value)}: it holds ${length === undefined ? "" : `${length} `}${whole ? `whole numbers from ${min} to ${max}` : "numbers"}.`
    );
  for (let row = 0; row < count; row++) {
    const value = at(row);
    const values =
      length === undefined ? [value] : (value as ArrayLike<unknown>);
    if (values?.length !== width) {
      throw refused(value);
    }
    for (let i = 0; i < width; i++) {
      const number = values[i];
      if (
        typeof number !== "number" ||
        (whole && (!Number.isInteger(number) || number < min || number > max))
      ) {
        throw refused(value);
      }
      numbers[row * width + i] = number;
    }
  }
  return made;
};

/**
 * A value of a field as its column holds it: an entity as its id, a boolean
 * as 1 or 0, a `ref` encoded.
 */
const storedOf = (
  def: ComponentDef,
  field: string,
  value: unknown
): unknown => {
  const at = def.fields.indexOf(field);
  const kind = def.kinds[at];
  if (kind === "entity") {
    if (!isEntity(value)) {
      throw new Error(
        `The entity field "${field}" of "${def.name}" cannot hold ${shown(value)}: it holds an entity.`
      );
    }
    return idOf(value);
  }
  if (def.bools.includes(field)) {
    if (typeof value !== "boolean") {
      throw new Error(
        `The bool field "${field}" of "${def.name}" cannot hold ${shown(value)}: it holds true or false.`
      );
    }
    return value ? 1 : 0;
  }
  const codec = def.codecs[at];
  return codec === undefined ? value : codec.encode(value);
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
   * that name already, and for a name `Migrate.was` gives that the load
   * renamed already.
   */
  renameComponent(from: string, to: Component): void {
    const def = defOf(to);
    renamedAlready("renameComponent", from, def, (name) =>
      this.world.components.some((each) => each.name === name)
    );
    this.renamed(from, def.name);
  }

  private renamed(from: string, to: string): void {
    const { world } = this;
    const component = listed(world, from);
    if (world.components.some((each) => each.name === to)) {
      throw new Error(`The save already holds a component named "${to}".`);
    }
    component.name = to;
    for (const table of world.tables) {
      const at = table.components.indexOf(from);
      if (at !== -1) {
        table.components[at] = to;
        table.columns[to] = table.columns[from] ?? {};
        delete table.columns[from];
      }
    }
    for (const set of [...world.sparse, ...world.singletons]) {
      if (set.component === from) {
        set.component = to;
      }
    }
    const visits = world.stores.find((store) => store.name === VISITS);
    // Visits that aren't as a world saves them make the load fail as "corrupt".
    if (visits !== undefined && Schema.is(VisitsData)(visits.data)) {
      visits.data = renameInChanges(visits.data, from, to);
    }
  }

  /**
   * Removes a component, and every entity's values of it, from the save. The
   * entities remain. Two tables that now hold the same components are merged,
   * with the later table's rows after the earlier one's.
   */
  removeComponent(name: string): void {
    const { world } = this;
    const component = listed(world, name);
    world.components.splice(world.components.indexOf(component), 1);
    world.sparse = world.sparse.filter((set) => set.component !== name);
    world.singletons = world.singletons.filter(
      (single) => single.component !== name
    );
    const merged = new Map<string, SnapshotTable>();
    const tables: SnapshotTable[] = [];
    for (const table of world.tables) {
      const at = table.components.indexOf(name);
      if (at !== -1) {
        table.components.splice(at, 1);
        delete table.columns[name];
      }
      const key = table.components.toSorted().join("\\u0000");
      const first = merged.get(key);
      if (first === undefined) {
        merged.set(key, table);
        tables.push(table);
        continue;
      }
      // The same set of components as an earlier table: its rows move there.
      const count = first.entities.length;
      const entities = new Float64Array(count + table.entities.length);
      entities.set(first.entities);
      entities.set(table.entities, count);
      first.entities = entities;
      for (const [of, columns] of Object.entries(first.columns)) {
        for (const [field, values] of Object.entries(columns)) {
          const more = table.columns[of]?.[field];
          if (more === undefined) {
            continue;
          }
          if (Array.isArray(values)) {
            columns[field] = [...values, ...(more as unknown[])];
          } else {
            const joined = new (values.constructor as Float32ArrayConstructor)(
              entities.length
            );
            joined.set(values as Float32Array);
            joined.set(more as Float32Array, count);
            columns[field] = joined;
          }
        }
      }
    }
    world.tables = tables;
  }

  /**
   * Renames a field to one of its definition's. Its values are unchanged.
   * Throws for a name `Migrate.was` gives that the load renamed already.
   */
  renameField<C extends Component>(
    component: C,
    from: string,
    to: keyof FieldsOf<C> & string
  ): void {
    const def = defOf(component);
    const listing = listed(this.world, def.name);
    const now = def.formerly.get(from);
    const holds = (name: string) =>
      listing.fields.some((each) => each.name === name);
    if (now !== undefined && !holds(from) && holds(now)) {
      throw new Error(
        `"${def.name}.${from}" was renamed "${now}" by \`Migrate.was\` already: remove the step's \`renameField\`.`
      );
    }
    const field = fieldOf(listing, from);
    if (holds(to)) {
      throw new Error(`"${def.name}" already has a field named "${to}".`);
    }
    field.name = to;
    for (const { columns } of columnsOf(this.world, def.name)) {
      if (columns[from] !== undefined) {
        columns[to] = columns[from];
        delete columns[from];
      }
    }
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
    const listing = listed(this.world, def.name);
    if (listing.fields.some((each) => each.name === field)) {
      throw new Error(`"${def.name}" already has a field named "${field}".`);
    }
    const kind = def.kinds[def.fields.indexOf(field)]!;
    const length = def.lengths[def.fields.indexOf(field)];
    // Before the first field the save holds that the definition puts after it.
    const order = def.fields.indexOf(field);
    const after = listing.fields.findIndex(
      (each) => def.fields.indexOf(each.name) > order
    );
    listing.fields.splice(
      after === -1 ? listing.fields.length : after,
      0,
      length === undefined
        ? { name: field, kind }
        : { name: field, kind, length }
    );
    if (kind === "transient") {
      return;
    }
    const stored = storedOf(def, field, value);
    for (const { columns, count } of columnsOf(this.world, def.name)) {
      columns[field] = columnOf(
        def.name,
        field,
        kind,
        count,
        () => stored,
        length
      );
    }
  }

  /** Removes a field the component's definition no longer has, and its values. */
  removeField(component: Component, field: string): void {
    const def = defOf(component);
    const listing = listed(this.world, def.name);
    listing.fields.splice(listing.fields.indexOf(fieldOf(listing, field)), 1);
    for (const { columns } of columnsOf(this.world, def.name)) {
      delete columns[field];
    }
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
    const listing = listed(this.world, def.name);
    const found = fieldOf(listing, field);
    const was = found.kind;
    const wasLength = found.length;
    const kind = def.kinds[def.fields.indexOf(field)]!;
    const length = def.lengths[def.fields.indexOf(field)];
    found.kind = kind;
    if (length === undefined) {
      delete found.length;
    } else {
      found.length = length;
    }
    for (const { columns, count } of columnsOf(this.world, def.name)) {
      const old = columns[field];
      if (kind === "transient") {
        delete columns[field];
        continue;
      }
      columns[field] = columnOf(
        def.name,
        field,
        kind,
        count,
        (row) =>
          storedOf(
            def,
            field,
            map(
              (was === "transient"
                ? undefined
                : wasLength === undefined
                  ? old?.[row]
                  : (old as NumberColumn | undefined)?.slice(
                      row * wasLength,
                      row * wasLength + wasLength
                    )) as T
            )
          ),
        length
      );
    }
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
   * their definition. Where each system had read to goes with them. It
   * throws when the save holds events of that name waiting already, and for
   * a name `Migrate.was` gives that the load renamed already.
   */
  renameEvent(from: string, to: Event.Event<unknown>): void {
    const waiting = this.stored<Waiting[]>(Event.STORE) ?? [];
    const holds = (name: string) => waiting.some((each) => each.name === name);
    renamedAlready("renameEvent", from, to, holds);
    const found = this.waitingOf(from);
    if (holds(to.name)) {
      throw new Error(
        `The save already holds events named "${to.name}" waiting to be read.`
      );
    }
    found.name = to.name;
    // In the order a world saves them.
    waiting.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** Removes the events of a name that are waiting to be read. */
  removeEvent(name: string): void {
    const waiting = this.waitingOf(name);
    const store = this.world.stores.find((each) => each.name === Event.STORE)!;
    store.data = (store.data as Waiting[]).filter((each) => each !== waiting);
  }

  /**
   * Renames the actions of a name queued for the next tick to their
   * definition's, each in its place in the queue, among any of that name
   * queued already. It throws for a name `Migrate.was` gives that the load
   * renamed already.
   */
  renameAction(from: string, to: Action.Any): void {
    renamedAlready("renameAction", from, to, (name) =>
      (this.stored<Queued>(Action.INTAKE)?.queued ?? []).some(
        (each) => each.name === name
      )
    );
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
   * Renames a state to the name of its definition, with the tag of the
   * entities scoped to each value the save holds, which a step then renames
   * with `renameStateValue` where the state no longer has it. A save of a
   * game that never looked at the state holds the tags alone. It throws when
   * the save holds the state or a tag of it under the new name already, and
   * for a name `Migrate.was` gives that the load renamed already.
   */
  renameState(from: string, to: State.State<string>): void {
    const { world } = this;
    const holds = (state: string) =>
      world.components.some(({ name }) => isOfState(name, state));
    renamedAlready("renameState", from, to, holds);
    if (!holds(from)) {
      throw new Error(
        `The save holds no state named "${from}", and no entity scoped to one of its values.`
      );
    }
    if (holds(to.name)) {
      throw new Error(
        `The save already holds the state "${to.name}", or an entity scoped to one of its values.`
      );
    }
    for (const { name } of world.components.filter(({ name }) =>
      isOfState(name, from)
    )) {
      this.renamed(name, `${to.name}${name.slice(from.length)}`);
    }
  }

  /**
   * Renames a value of a state to one its definition has: where the state is,
   * where it is going, and the tag of the entities scoped to the value, which
   * a value the state no longer has would leave unknown to the game. A save
   * of a game that never looked at the state holds the tag alone.
   */
  renameStateValue<V extends string>(
    state: State.State<V>,
    from: string,
    to: NoInfer<V>
  ): void {
    const single = this.world.singletons.find(
      (each) => each.component === state.name
    );
    let found = false;
    for (const field of ["value", "next"] as const) {
      const column = single?.columns[field] as unknown[] | undefined;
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
 *     save.addField(Health, "max", 10)
 *   })
 *
 * @category Constructors
 */
export const step = (
  from: number,
  migrate: (save: Contents) => void
): Migration => ({ from, migrate });

/**
 * Gives a definition the names it had before, which a save may hold it
 * under: a field, a component, a relation, a tag, a singleton, an event, an
 * action, a state or a plugin. A load renames what the save holds under such
 * a name to the name now, with what it carries, before each step and in the
 * fit, so a step names it by its name now, and the rename needs no step.
 * What it carries is a component's data and what its change queries had yet
 * to visit, an event's payloads waiting with where each reader had read to,
 * an action's queued entries each in its place, and a state's value with the
 * tag of the entities scoped to each value the save holds.
 *
 * A save lists a plugin's version by its name. A load reads the version
 * under the plugin's name now when the save lists it, or else under the
 * first of its old names, in the order given, that the save lists, and runs
 * the plugin's steps from there. A plugin's rename changes nothing in the
 * world, so a load lists no change for it.
 *
 *   const Ship = Component.define("game/Ship", { shield: Field.f64.pipe(Migrate.was("armor")) }).pipe(Migrate.was("game/Vessel"))
 *   const Level = Singleton.define("game/Level", { floor: Field.u8.pipe(Migrate.was("depth")) }, { floor: 0 }).pipe(Migrate.was("game/Stage"))
 *   const Struck = Event.define("game/Struck", Schema.Struct({ by: Schema.Int })).pipe(Migrate.was("game/Hit"))
 *   const Steer = Action.define("game/Steer", { payload: Schema.Struct({ dx: Schema.Int }) }).pipe(Migrate.was("game/Move"))
 *   const Phase = State.define("game/Phase", ["menu", "playing"]).pipe(Migrate.was("game/Mode"))
 *   const Dock = Plugin.make("hangar/Dock", { version: 3, migrations }).pipe(Migrate.was("hangar/Bay"))
 *
 * It takes one name at least, and any field, in a component, a relation's
 * `fields` or a singleton. A definition renamed twice gives both of its
 * names. What is piped to it, but a field, is the definition given, so a
 * query, a system, a handler or a plugin that took it before holds it still.
 *
 * **Gotchas**
 *
 * - The renamed field then loads as a field of its name would: widened to a
 *   wider number type, or refused for a type that may not hold its values.
 * - A save that holds the field under its name too keeps that one, and drops
 *   the other. Of two of its old names in one save, the load takes the first
 *   in the save's order of fields, and drops the other.
 * - A save that holds a component, a state or events waiting under two
 *   names that load as one is refused, until a step removes one with
 *   `removeComponent` or `removeEvent`. Actions queued under two such names
 *   load each in its place in the queue.
 * - A state's value that changed is a step's to rename, with
 *   `renameStateValue`, which finds the state by its name now.
 * - A `Field.transient` field holds no value in a save, so its old name
 *   changes only what the load lists: the field renamed, not one dropped and
 *   one added.
 * - A name that is a field of the component now, or that two of its fields
 *   give, throws where the component is defined. A definition's own name
 *   throws where it is piped. A name that is another's of its kind, or that
 *   two of a kind give, throws where both are met: two components in a
 *   world, a state among them, two events where an app emits or reads them,
 *   two actions in an app's handlers, and two plugins that `App.define`
 *   reaches.
 * - A field of a component that a step renames is renamed after that step.
 * - A step's `renameComponent`, `renameField`, `renameEvent`,
 *   `renameAction` or `renameState` from a name it gives throws.
 * - The names are the program's, not the game's: a load renames by the
 *   definition given a name last, whatever game it is of. A plugin's are
 *   read from the plugins of the game that loads the save.
 * - A load that runs no step plays from the very save given, which lists a
 *   plugin under the name it had. A load that runs a step, and `Save.make`,
 *   list each plugin under its name now.
 * - No save holds the names, and neither the world's hash nor a session's
 *   hash of the game reads them.
 *
 * @category Combinators
 */
export const was =
  (...names: readonly [string, ...string[]]) =>
  <
    A extends
      | FieldDef<unknown, unknown>
      | Component
      | Event.Event<unknown>
      | Action.Any
      | State.State<string>
      | Plugin.Any,
  >(
    definition: A
  ): A => {
    const given:
      | FieldDef<unknown, unknown>
      | Component
      | Event.Event<unknown>
      | Action.Any
      | State.State<string>
      | Plugin.Any = definition;
    if ("kind" in given) {
      return makeField({
        ...given,
        was: [...(given.was ?? []), ...names],
      }) as A;
    }
    const named =
      given instanceof Event.Event ||
      given instanceof State.State ||
      "rejected" in given ||
      "migrations" in given
        ? given
        : defOf(given);
    if (names.includes(named.name)) {
      throw new Error(
        `Migrate.was says "${named.name}" was "${named.name}", its name now.`
      );
    }
    if (given instanceof Event.Event) {
      giveNames("event", given, names);
    } else if (given instanceof State.State) {
      giveNames("state", given, names);
      hadNames(given.component, names);
    } else if ("rejected" in given) {
      giveNames("action", given, names);
    } else if ("migrations" in given) {
      (given as { was: readonly string[] }).was = [...given.was, ...names];
    } else {
      giveFormerNames(defOf(given), names);
    }
    return definition;
  };

/**
 * Migrates a save to a version of the game, one step at a time, as a game's
 * `migrations` do when it loads the save. It runs these steps alone, and
 * leaves the versions the save holds of the kit and of the plugins as they
 * are. Before each step it renames what the save holds under a name
 * `Migrate.was` gives, by the program's definitions, so a step sees the names
 * it sees in a load. A save already at that version is
 * returned unchanged. `Save.fit` runs the kit's, each plugin's and the game's.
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
