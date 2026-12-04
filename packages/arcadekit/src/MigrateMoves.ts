import { Exit, Schema } from "effect";

import * as Action from "./Action.ts";
import { makeColumn } from "./Ecs/Column.ts";
import type { Column } from "./Ecs/Column.ts";
import { NO_ENTITY, idOf, isEntity } from "./Ecs/component.ts";
import type { ComponentDef, FieldKind, NumberColumn } from "./Ecs/component.ts";
import type {
  SnapshotComponent,
  SnapshotContents,
  SnapshotTable,
} from "./Ecs/contents.ts";
import { renameInChanges } from "./Ecs/query.ts";
import { Event, STORE } from "./Event.ts";
import type { Component, Definition, Migration, Move } from "./Migrate.ts";
import { VISITS, VisitsData } from "./SaveWorld.ts";
import { State } from "./State.ts";

type NumericKind = "f32" | "f64" | "i32" | "u32" | "u16" | "u8" | "entity";

/**
 * Every set of columns the save holds of a component: one per table that has
 * it, its sparse set, and its singleton, each with the number of rows its
 * columns hold.
 */
const columnSetsOf = (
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
  ...world.singletons
    .filter((single) => single.component === name)
    .map((single) => ({ columns: single.columns, count: 1 })),
];

const savedField = (component: SnapshotComponent, field: string) =>
  component.fields.find((each) => each.name === field);

const refuseHeldField = (component: SnapshotComponent, field: string): void => {
  if (component.fields.some((each) => each.name === field)) {
    throw new Error(
      `"${component.name}" already has a field named "${field}".`
    );
  }
};

/**
 * The values a field of each number type holds. A typed array stores anything
 * else as something it is not: a string as NaN or the number it parses to, 300
 * in a `u8` as 44, 1.5 in an `i32` as 1. An entity field holds an id, or the
 * one number below them that points at no entity.
 */
const rangeOf: Record<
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

const isNumeric = (kind: FieldKind): kind is NumericKind => kind in rangeOf;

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
  const { whole, min, max } = rangeOf[kind];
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

/**
 * Renames a component the save lists, or a singleton, with what its change
 * queries had yet to visit, so they go on from where they were. Its data is
 * unchanged. It throws when the save lists a component named `to`.
 */
const renameComponent = (
  world: SnapshotContents,
  component: SnapshotComponent,
  to: string
): void => {
  if (world.components.some((each) => each.name === to)) {
    throw new Error(`The save already holds a component named "${to}".`);
  }
  const from = component.name;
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
};

/**
 * Removes a component the save lists, and every entity's values of it. The
 * entities remain. Two tables that now hold the same components are merged,
 * with the later table's rows after the earlier one's.
 */
const removeComponent = (
  world: SnapshotContents,
  component: SnapshotComponent
): void => {
  const { name } = component;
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
};

/**
 * Renames a field of a component the save lists. Its values are unchanged.
 * It does nothing when the component has no field `from`, and throws when it
 * has one named `to` already.
 */
const renameField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  from: string,
  to: string
): void => {
  const field = savedField(component, from);
  if (field === undefined) {
    return;
  }
  refuseHeldField(component, to);
  field.name = to;
  for (const { columns } of columnSetsOf(world, component.name)) {
    if (columns[from] !== undefined) {
      columns[to] = columns[from];
      delete columns[from];
    }
  }
};

/**
 * @internal Adds a field of a definition, named by its name now, to a
 * component the save lists, under the name `savedName` gives it, with the
 * same value for every row. Its kind is the definition's, and it goes before
 * the first field the save holds that the definition puts after it, each
 * field of the definition held under the name `savedName` gives it. It throws
 * when the component has the field already, and on a value the field can't
 * hold: a fraction, or a number out of its range, for a whole-number type, or
 * an array of another length for a `Field.array`.
 */
export const addField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  def: ComponentDef,
  field: string,
  savedName: (field: string) => string,
  value: unknown
): void => {
  const saved = savedName(field);
  refuseHeldField(component, saved);
  const order = def.fields.indexOf(field);
  const kind = def.kinds[order]!;
  const length = def.lengths[order];
  const later = def.fields.slice(order + 1).map(savedName);
  const next = component.fields.findIndex(({ name }) => later.includes(name));
  component.fields.splice(
    next === -1 ? component.fields.length : next,
    0,
    length === undefined ? { name: saved, kind } : { name: saved, kind, length }
  );
  if (kind === "transient") {
    return;
  }
  const stored = storedOf(def, field, value);
  for (const { columns, count } of columnSetsOf(world, component.name)) {
    columns[saved] = columnOf(
      def.name,
      field,
      kind,
      count,
      () => stored,
      length
    );
  }
};

/**
 * @internal Removes a field of a component the save lists, with its values.
 * It does nothing when the component has no such field.
 */
export const removeField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  field: string
): void => {
  const found = savedField(component, field);
  if (found === undefined) {
    return;
  }
  component.fields.splice(component.fields.indexOf(found), 1);
  for (const { columns } of columnSetsOf(world, component.name)) {
    delete columns[field];
  }
};

/**
 * @internal Changes a field of a definition, named by its name now, which a
 * component the save lists holds under the name `savedName` gives it, to the
 * kind the definition gives it, each value computed by `map` from the one the
 * save holds: a `ref` field's encoded form, an entity's id, or -1 where it
 * points at no entity, a `Field.bool`'s number, 0 or 1, a copy of a
 * `Field.array`'s numbers, and undefined for a `transient` field. It does
 * nothing when the component has no such field, and throws on a value the
 * field's kind can't hold, as `addField` does.
 */
export const mapField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  def: ComponentDef,
  field: string,
  savedName: (field: string) => string,
  map: (value: unknown) => unknown
): void => {
  const saved = savedName(field);
  const found = savedField(component, saved);
  if (found === undefined) {
    return;
  }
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
  for (const { columns, count } of columnSetsOf(world, component.name)) {
    const old = columns[saved];
    if (kind === "transient") {
      delete columns[saved];
      continue;
    }
    columns[saved] = columnOf(
      def.name,
      field,
      kind,
      count,
      (row) =>
        storedOf(
          def,
          field,
          map(
            was === "transient"
              ? undefined
              : wasLength === undefined
                ? old?.[row]
                : (old as NumberColumn | undefined)?.slice(
                    row * wasLength,
                    row * wasLength + wasLength
                  )
          )
        ),
      length
    );
  }
};

/** What a save holds of the events of a name waiting to be read. */
interface Waiting {
  name: string;
  waiting: unknown[];
  read: Record<string, number>;
}

/** What a save holds of an action queued for the next tick. */
interface Queued {
  name: string;
  payload: unknown;
}

const storeOf = (world: SnapshotContents, name: string) =>
  world.stores.find((store) => store.name === name);

const waitingIn = (world: SnapshotContents): Waiting[] =>
  (storeOf(world, STORE)?.data as Waiting[] | undefined) ?? [];

const queuedIn = (world: SnapshotContents): Queued[] =>
  (storeOf(world, Action.INTAKE)?.data as { queued: Queued[] } | undefined)
    ?.queued ?? [];

const savedComponent = (world: SnapshotContents, name: string) =>
  world.components.find((each) => each.name === name);

/** Whether a name is a state's, or the tag of one of its values. */
const isOfState = (name: string, state: string): boolean =>
  name === state || name.startsWith(`${state}.Scoped.`);

const defOf = (component: Component): ComponentDef =>
  "component" in component ? component.component : component;

const nameNow = (definition: Definition): string =>
  "component" in definition ? definition.component.name : definition.name;

/**
 * The list of a save that holds a definition's name: `world.components`
 * holds a component's, a relation's, a tag's, a singleton's and a state's.
 * A save tells definitions apart by the list and the name, and lists the
 * plugins' versions apart from its world.
 */
type List = "components" | "events" | "actions" | "plugins";

const listOf = (definition: Definition): List =>
  "rejected" in definition
    ? "actions"
    : definition instanceof Event
      ? "events"
      : "components";

/**
 * A rename a step makes, from the name `old` to the name `now`: of a
 * definition or a plugin, or of a field or a value of the definition named
 * `holder` now.
 */
interface Rename {
  readonly list: List;
  readonly holder: string | undefined;
  readonly now: string;
  readonly old: string;
}

const renamesIn = (moves: readonly Move[]): Rename[] =>
  moves.flatMap((move): Rename[] =>
    move._tag === "Rename"
      ? [
          {
            list: listOf(move.definition),
            holder: undefined,
            now: nameNow(move.definition),
            old: move.old,
          },
        ]
      : move._tag === "RenamePlugin"
        ? [
            {
              list: "plugins",
              holder: undefined,
              now: move.plugin.name,
              old: move.old,
            },
          ]
        : move._tag === "RenameKeys"
          ? Object.entries(move.old).map(([now, old]) => ({
              list: listOf(move.definition),
              holder: nameNow(move.definition),
              now,
              old,
            }))
          : []
  );

/** The key of a name among the definitions of a list, or the fields or values of one. */
const slotOf = (list: List, holder: string | undefined, name: string) =>
  JSON.stringify([list, holder, name]);

/**
 * @internal Throws for a step that renames one definition, field, value or
 * plugin from two names, or two of them from one name, as a save holds one
 * name of each before the step.
 */
export const refuseTwoNames = (moves: readonly Move[]): void => {
  const oldOf = new Map<string, string>();
  const nowOf = new Map<string, string>();
  for (const { list, holder, now, old } of renamesIn(moves)) {
    const what = list === "plugins" ? "the plugin " : "";
    const whose = holder === undefined ? "" : ` of "${holder}"`;
    const from = oldOf.get(slotOf(list, holder, now));
    if (from !== undefined && from !== old) {
      throw new Error(
        `It renames ${what}"${now}"${whose} from two names, "${from}" and "${old}".`
      );
    }
    const to = nowOf.get(slotOf(list, holder, old));
    if (to !== undefined && to !== now) {
      throw new Error(
        `It renames ${what}"${old}"${whose} to two names, "${to}" and "${now}".`
      );
    }
    oldOf.set(slotOf(list, holder, now), old);
    nowOf.set(slotOf(list, holder, old), now);
  }
};

/**
 * Why a plugin was added after a step: the step, from version `from`,
 * renames the plugin named `by` now from `name`, the name the first plugin
 * has just after the step.
 */
interface Taken {
  readonly from: number;
  readonly by: string;
  readonly name: string;
}

/**
 * @internal The names a save holds just after a step, of each definition,
 * of each field or state's value of one, and of each plugin, found by their
 * names now. A plugin that a step doesn't rename, and that has just after the
 * step the name the step renames another plugin from, was added after the
 * step, and has no name before it.
 */
export class Names {
  static readonly now = new Names(new Map(), new Map(), new Map());

  private readonly saved: ReadonlyMap<string, string>;
  /** The name of each plugin a later step renames, by its name now. */
  private readonly plugins: ReadonlyMap<string, string>;
  /** Each plugin a later step found added after it, by its name now. */
  private readonly added: ReadonlyMap<string, Taken>;

  private constructor(
    saved: ReadonlyMap<string, string>,
    plugins: ReadonlyMap<string, string>,
    added: ReadonlyMap<string, Taken>
  ) {
    this.saved = saved;
    this.plugins = plugins;
    this.added = added;
  }

  of(definition: Definition): string {
    const now = nameNow(definition);
    return this.saved.get(slotOf(listOf(definition), undefined, now)) ?? now;
  }

  key(definition: Component | State<string>, key: string): string {
    return (
      this.saved.get(slotOf(listOf(definition), nameNow(definition), key)) ??
      key
    );
  }

  plugin(name: string): string {
    return this.plugins.get(name) ?? name;
  }

  /** A plugin's name, or none for a plugin added after a later step. */
  listed(name: string): string | undefined {
    return this.added.has(name) ? undefined : this.plugin(name);
  }

  /**
   * Throws for a step that renames a plugin which a later step found added
   * after it, as the later step renames another plugin from the name the
   * first has: two plugins of one name in one version.
   */
  refuseTaken(moves: readonly Move[]): void {
    for (const { list, now, old } of renamesIn(moves)) {
      const taken = list === "plugins" ? this.added.get(now) : undefined;
      if (taken !== undefined) {
        throw new Error(
          `It renames the plugin "${now}" from "${old}", and the step from version ${taken.from} renames the plugin "${taken.by}" from "${taken.name}", so the steps name both plugins "${taken.name}" in version ${taken.from}. The rename of a plugin that the game no longer has goes when the plugin goes.`
        );
      }
    }
  }

  /** The names just before a step: these, with the step's renames undone. */
  undo({ from, moves }: Migration): Names {
    const saved = new Map(this.saved);
    const plugins = new Map(this.plugins);
    const added = new Map(this.added);
    const renames = renamesIn(moves);
    const renamed = new Set(
      renames.filter(({ list }) => list === "plugins").map(({ now }) => now)
    );
    for (const { list, holder, now, old } of renames) {
      if (list !== "plugins") {
        saved.set(slotOf(list, holder, now), old);
        continue;
      }
      for (const named of this.pluginsNamed(old)) {
        if (!renamed.has(named) && !added.has(named)) {
          added.set(named, { from, by: now, name: old });
        }
      }
      plugins.set(now, old);
    }
    return new Names(saved, plugins, added);
  }

  /** The plugins named `name`, by their names now, which may be no plugin of the game's. */
  private pluginsNamed(name: string): string[] {
    const renamed = [...this.plugins]
      .filter(([, then]) => then === name)
      .map(([now]) => now);
    return this.plugins.has(name) ? renamed : [...renamed, name];
  }
}

/**
 * Names the save holds nowhere, which a step's renames move each name aside
 * to first, so that one can take a name another moves away from. Each starts
 * with a run of NULs that no name the save holds has in it, nor a field's
 * name, nor a string a singleton holds, as a state's value.
 */
const asidesIn = (world: SnapshotContents): ((at: number) => string) => {
  const held = [
    ...world.components.flatMap(({ name, fields }) => [
      name,
      ...fields.map((field) => field.name),
    ]),
    ...waitingIn(world).map(({ name }) => name),
    ...queuedIn(world).map(({ name }) => name),
    ...world.singletons.flatMap(({ columns }) =>
      Object.values(columns).flatMap((column) =>
        Array.isArray(column)
          ? column.filter((value) => typeof value === "string")
          : []
      )
    ),
  ];
  let prefix = "\u0000";
  while (held.some((name) => name.includes(prefix))) {
    prefix += "\u0000";
  }
  return (at) => `${prefix}${at}`;
};

const renameEvent = (
  world: SnapshotContents,
  from: string,
  to: string
): void => {
  const waiting = waitingIn(world);
  const events = waiting.find((each) => each.name === from);
  if (events === undefined) {
    return;
  }
  if (waiting.some((each) => each.name === to)) {
    throw new Error(
      `The save already holds events named "${to}" waiting to be read.`
    );
  }
  events.name = to;
  // In the order of names a world saves them in.
  waiting.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
};

const renameAction = (
  world: SnapshotContents,
  from: string,
  to: string
): void => {
  const queued = queuedIn(world);
  if (!queued.some((each) => each.name === from)) {
    return;
  }
  if (queued.some((each) => each.name === to)) {
    throw new Error(
      `The save already holds actions named "${to}" queued for the next tick.`
    );
  }
  for (const action of queued) {
    if (action.name === from) {
      action.name = to;
    }
  }
};

/**
 * Renames a state with the tags of its values. A save of a game that never
 * set the state holds the tags alone.
 */
const renameState = (
  world: SnapshotContents,
  from: string,
  to: string
): void => {
  const parts = world.components.filter(({ name }) => isOfState(name, from));
  if (parts.length === 0) {
    return;
  }
  if (world.components.some(({ name }) => isOfState(name, to))) {
    throw new Error(
      `The save already holds the state "${to}", or an entity scoped to one of its values.`
    );
  }
  for (const component of parts) {
    renameComponent(
      world,
      component,
      `${to}${component.name.slice(from.length)}`
    );
  }
};

const renameDefinition = (
  world: SnapshotContents,
  definition: Definition,
  from: string,
  to: string
): void => {
  if ("rejected" in definition) {
    renameAction(world, from, to);
  } else if (definition instanceof Event) {
    renameEvent(world, from, to);
  } else if (definition instanceof State) {
    renameState(world, from, to);
  } else {
    const component = savedComponent(world, from);
    if (component !== undefined) {
      renameComponent(world, component, to);
    }
  }
};

type MoveOf<T extends Move["_tag"]> = Extract<Move, { readonly _tag: T }>;

const renameDefinitions = (
  world: SnapshotContents,
  renames: readonly MoveOf<"Rename">[],
  names: Names
): void => {
  const aside = asidesIn(world);
  renames.forEach(({ definition, old }, at) => {
    renameDefinition(world, definition, old, aside(at));
  });
  renames.forEach(({ definition }, at) => {
    renameDefinition(world, definition, aside(at), names.of(definition));
  });
};

/**
 * Lists under each plugin's name that `names` gives it the version a save
 * lists under the name a step renames it from, or nothing when it lists none
 * there, all at once, so two can swap names. In that version no other plugin
 * has the name, so what the save lists under it that no rename of the step
 * moves away is of a plugin the game doesn't have then, and the step replaces
 * or removes it.
 */
const renamePlugins = (
  listed: Record<string, number> | undefined,
  renames: readonly MoveOf<"RenamePlugin">[],
  names: Names
): void => {
  if (listed === undefined) {
    return;
  }
  const versions = renames.map(
    ({ plugin, old }) =>
      [
        names.plugin(plugin.name),
        Object.hasOwn(listed, old) ? listed[old] : undefined,
      ] as const
  );
  for (const { old } of renames) {
    delete listed[old];
  }
  for (const [name, version] of versions) {
    if (version === undefined) {
      delete listed[name];
    } else {
      listed[name] = version;
    }
  }
};

/**
 * Renames a value of a state: where it is, where it is going, and the tag of
 * the entities scoped to it. A save of a game that never set the state holds
 * the tag alone.
 */
const renameStateValue = (
  world: SnapshotContents,
  name: string,
  old: string,
  value: string
): void => {
  const single = world.singletons.find((each) => each.component === name);
  const places = ["value", "next"].map(
    (field) => single?.columns[field] as unknown[] | undefined
  );
  const holdsValue = (held: string): boolean =>
    places.some((column) => column?.[0] === held) ||
    savedComponent(world, `${name}.Scoped.${held}`) !== undefined;
  if (!holdsValue(old)) {
    return;
  }
  if (holdsValue(value)) {
    throw new Error(
      `The save already holds the value "${value}" of the state "${name}": the state is at it or going to it, or an entity is scoped to it.`
    );
  }
  for (const column of places) {
    if (column?.[0] === old) {
      column[0] = value;
    }
  }
  const tag = savedComponent(world, `${name}.Scoped.${old}`);
  if (tag !== undefined) {
    renameComponent(world, tag, `${name}.Scoped.${value}`);
  }
};

const renameKey = (
  world: SnapshotContents,
  definition: Component | State<string>,
  names: Names,
  from: string,
  to: string
): void => {
  if (definition instanceof State) {
    renameStateValue(world, names.of(definition), from, to);
    return;
  }
  const component = savedComponent(world, names.of(definition));
  if (component !== undefined) {
    renameField(world, component, from, to);
  }
};

const renameKeys = (
  world: SnapshotContents,
  moves: readonly MoveOf<"RenameKeys">[],
  names: Names
): void => {
  const renames = moves.flatMap(({ definition, old }) =>
    Object.entries(old).map(([key, from]) => ({
      definition,
      from,
      to: names.key(definition, key),
    }))
  );
  const aside = asidesIn(world);
  renames.forEach(({ definition, from }, at) => {
    renameKey(world, definition, names, from, aside(at));
  });
  renames.forEach(({ definition, to }, at) => {
    renameKey(world, definition, names, aside(at), to);
  });
};

const changeFields = (
  world: SnapshotContents,
  definition: Component,
  insert: Readonly<Record<string, unknown>>,
  map: Readonly<Record<string, (old: unknown) => unknown>>,
  names: Names
): void => {
  const component = savedComponent(world, names.of(definition));
  if (component === undefined) {
    return;
  }
  const def = defOf(definition);
  const savedName = (field: string): string => names.key(definition, field);
  for (const [field, value] of Object.entries(insert)) {
    addField(world, component, def, field, savedName, value);
  }
  for (const [field, mapped] of Object.entries(map)) {
    mapField(world, component, def, field, savedName, mapped);
  }
};

const changePayloads = (
  world: SnapshotContents,
  definition: Event<unknown> | Action.Any,
  payload: (old: unknown) => unknown,
  names: Names
): void => {
  const name = names.of(definition);
  const encoded = (old: unknown): unknown => {
    const json = Schema.encodeUnknownExit(definition.codec)(payload(old));
    if (Exit.isFailure(json)) {
      throw new Error(
        `A payload of "${definition.name}" is not one its schema takes: ${String(json.cause)}`
      );
    }
    return json.value;
  };
  if (definition instanceof Event) {
    const events = waitingIn(world).find((each) => each.name === name);
    if (events !== undefined) {
      events.waiting = events.waiting.map(encoded);
    }
    return;
  }
  for (const action of queuedIn(world)) {
    if (action.name === name) {
      action.payload = encoded(action.payload);
    }
  }
};

const dropName = (world: SnapshotContents, name: string): void => {
  for (const component of world.components.filter((each) =>
    isOfState(each.name, name)
  )) {
    removeComponent(world, component);
  }
  const events = storeOf(world, STORE);
  if (events !== undefined) {
    events.data = waitingIn(world).filter((each) => each.name !== name);
  }
  const intake = storeOf(world, Action.INTAKE)?.data as
    | { queued: Queued[] }
    | undefined;
  if (intake !== undefined) {
    intake.queued = intake.queued.filter((each) => each.name !== name);
  }
};

const dropField = (
  world: SnapshotContents,
  definition: Component,
  field: string,
  names: Names
): void => {
  const component = savedComponent(world, names.of(definition));
  if (component !== undefined) {
    removeField(world, component, field);
  }
};

/**
 * @internal Makes a step's moves on a save's world, and on the versions it
 * lists of plugins, when it lists them, each finding what it names under the
 * name `names` gives it.
 */
export const makeMoves = (
  world: SnapshotContents,
  moves: readonly Move[],
  names: Names,
  plugins?: Record<string, number>
): void => {
  const drops: string[] = [];
  const renames: MoveOf<"Rename">[] = [];
  const pluginRenames: MoveOf<"RenamePlugin">[] = [];
  const fieldDrops: MoveOf<"DropField">[] = [];
  const keyRenames: MoveOf<"RenameKeys">[] = [];
  const changes: (() => void)[] = [];
  for (const move of moves) {
    switch (move._tag) {
      case "Drop": {
        drops.push(move.name);
        break;
      }
      case "Rename": {
        renames.push(move);
        break;
      }
      case "RenamePlugin": {
        pluginRenames.push(move);
        break;
      }
      case "DropField": {
        fieldDrops.push(move);
        break;
      }
      case "RenameKeys": {
        keyRenames.push(move);
        break;
      }
      case "ChangeFields": {
        changes.push(() => {
          changeFields(world, move.definition, move.insert, move.map, names);
        });
        break;
      }
      case "ChangePayloads": {
        changes.push(() => {
          changePayloads(world, move.definition, move.payload, names);
        });
        break;
      }
      case "Edit": {
        changes.push(() => {
          move.edit(world);
        });
        break;
      }
      default: {
        const never: never = move;
        throw new Error(`Not a move: ${String(never)}`);
      }
    }
  }
  for (const name of drops) {
    dropName(world, name);
  }
  renameDefinitions(world, renames, names);
  renamePlugins(plugins, pluginRenames, names);
  for (const { definition, field } of fieldDrops) {
    dropField(world, definition, field, names);
  }
  renameKeys(world, keyRenames, names);
  for (const change of changes) {
    change();
  }
};
