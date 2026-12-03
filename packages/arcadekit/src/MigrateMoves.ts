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
import type { Component, Definition, Move } from "./Migrate.ts";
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

/** A field of a component the save lists, or a refusal that names the fields it has. */
const savedField = (component: SnapshotComponent, field: string) => {
  const found = component.fields.find((each) => each.name === field);
  if (found === undefined) {
    throw new Error(
      `"${component.name}" has no field named "${field}" in the save. It has: ${component.fields.map((each) => each.name).join(", ") || "none"}.`
    );
  }
  return found;
};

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
 * What the writers of a field read of a definition: its name and its fields,
 * by the names the save holds them under, with how each field is stored.
 */
type Stored = Pick<
  ComponentDef,
  "name" | "fields" | "kinds" | "lengths" | "codecs" | "bools"
>;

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
const storedOf = (def: Stored, field: string, value: unknown): unknown => {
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
 * It throws when the component has no field `from`, or has one named `to`
 * already.
 */
const renameField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  from: string,
  to: string
): void => {
  const field = savedField(component, from);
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
 * @internal Adds a field of a definition to a component the save lists, of
 * the kind and at the place the definition gives it, with the same value for
 * every row. It throws when the component has the field already, and on a
 * value the field can't hold: a fraction, or a number out of its range, for a
 * whole-number type, or an array of another length for a `Field.array`.
 */
export const addField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  def: Stored,
  field: string,
  value: unknown
): void => {
  refuseHeldField(component, field);
  const order = def.fields.indexOf(field);
  const kind = def.kinds[order]!;
  const length = def.lengths[order];
  // Before the first field the save holds that the definition puts after it.
  const after = component.fields.findIndex(
    (each) => def.fields.indexOf(each.name) > order
  );
  component.fields.splice(
    after === -1 ? component.fields.length : after,
    0,
    length === undefined ? { name: field, kind } : { name: field, kind, length }
  );
  if (kind === "transient") {
    return;
  }
  const stored = storedOf(def, field, value);
  for (const { columns, count } of columnSetsOf(world, component.name)) {
    columns[field] = columnOf(
      component.name,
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
 * It throws when the component has no such field.
 */
export const removeField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  field: string
): void => {
  component.fields.splice(
    component.fields.indexOf(savedField(component, field)),
    1
  );
  for (const { columns } of columnSetsOf(world, component.name)) {
    delete columns[field];
  }
};

/**
 * @internal Changes a field of a component the save lists to the kind its
 * definition gives it, each value computed by `map` from the one the save
 * holds: a `ref` field's encoded form, an entity's id, or -1 where it points
 * at no entity, a `Field.bool`'s number, 0 or 1, a copy of a `Field.array`'s
 * numbers, and undefined for a `transient` field. It throws when the
 * component has no such field, and on a value the field's kind can't hold,
 * as `addField` does.
 */
export const mapField = (
  world: SnapshotContents,
  component: SnapshotComponent,
  def: Stored,
  field: string,
  map: (value: unknown) => unknown
): void => {
  const found = savedField(component, field);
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
    const old = columns[field];
    if (kind === "transient") {
      delete columns[field];
      continue;
    }
    columns[field] = columnOf(
      component.name,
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
 * A definition's kind of name: one `world.components` lists, as a
 * component's, a relation's, a tag's, a singleton's and a state's are, an
 * event's, or an action's.
 */
const kindOf = (definition: Definition): "component" | "event" | "action" =>
  "rejected" in definition
    ? "action"
    : definition instanceof Event
      ? "event"
      : "component";

/**
 * Each rename a step's moves make: of a definition among the names of its
 * kind, or of a field or a state's value among those of its definition.
 */
const renamesIn = (moves: readonly Move[]) =>
  moves.flatMap((move) =>
    move._tag === "Rename"
      ? [
          {
            among: [kindOf(move.definition)],
            of: "",
            now: nameNow(move.definition),
            had: move.had,
          },
        ]
      : move._tag === "RenameKeys"
        ? Object.entries(move.had).map(([now, had]) => ({
            among: [kindOf(move.definition), nameNow(move.definition)],
            of: ` of "${nameNow(move.definition)}"`,
            now,
            had,
          }))
        : []
  );

/**
 * @internal What a step is told: the name the save holds each definition,
 * field and state's value under just after the step. Two definitions are
 * the same when they are of one kind of name and have the same name now.
 */
export class Names {
  /** The names of a save no step is left to rename: the names now. */
  static readonly now = new Names(new Map());

  // The names that differ from those now, by the kind, the definition's name
  // now and the key's.
  private readonly had: ReadonlyMap<string, string>;

  private constructor(had: ReadonlyMap<string, string>) {
    this.had = had;
  }

  of(definition: Definition): string {
    const now = nameNow(definition);
    return this.had.get(JSON.stringify([kindOf(definition), now])) ?? now;
  }

  /** The name of a field of a component, a relation or a singleton, or of a value of a state. */
  key(definition: Component | State<string>, key: string): string {
    return (
      this.had.get(
        JSON.stringify([kindOf(definition), nameNow(definition), key])
      ) ?? key
    );
  }

  /**
   * The names just before a step of these moves: those its renames rename
   * from, and these names for the rest. It throws for a step that renames
   * one definition, field or value from two names, or two from one name, as
   * the save held one name before the step.
   */
  before(moves: readonly Move[]): Names {
    const had = new Map(this.had);
    const renamed = new Map<string, string>();
    const taken = new Map<string, string>();
    for (const { among, of, now, had: name } of renamesIn(moves)) {
      const slot = JSON.stringify([...among, now]);
      const from = JSON.stringify([...among, name]);
      const twice = renamed.get(slot);
      if (twice !== undefined) {
        throw new Error(
          `It renames "${now}"${of} from two names, "${twice}" and "${name}".`
        );
      }
      const other = taken.get(from);
      if (other !== undefined) {
        throw new Error(
          `It renames "${name}"${of} to two names, "${other}" and "${now}".`
        );
      }
      renamed.set(slot, name);
      taken.set(from, now);
      had.set(slot, name);
    }
    return new Names(had);
  }
}

/** A name no save holds, which a step's renames move each name aside to first. */
const aside = (at: number): string => `\u0000${at}`;

const renameEvent = (
  world: SnapshotContents,
  had: string,
  to: string
): void => {
  const waiting = waitingIn(world);
  const events = waiting.find((each) => each.name === had);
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
  had: string,
  to: string
): void => {
  const queued = queuedIn(world);
  if (!queued.some((each) => each.name === had)) {
    return;
  }
  if (queued.some((each) => each.name === to)) {
    throw new Error(
      `The save already holds actions named "${to}" queued for the next tick.`
    );
  }
  for (const action of queued) {
    if (action.name === had) {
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
  had: string,
  to: string
): void => {
  const named = world.components.filter(({ name }) => isOfState(name, had));
  if (named.length === 0) {
    return;
  }
  if (world.components.some(({ name }) => isOfState(name, to))) {
    throw new Error(
      `The save already holds the state "${to}", or an entity scoped to one of its values.`
    );
  }
  for (const component of named) {
    renameComponent(
      world,
      component,
      `${to}${component.name.slice(had.length)}`
    );
  }
};

const renameDefinition = (
  world: SnapshotContents,
  definition: Definition,
  had: string,
  to: string
): void => {
  if ("rejected" in definition) {
    renameAction(world, had, to);
  } else if (definition instanceof Event) {
    renameEvent(world, had, to);
  } else if (definition instanceof State) {
    renameState(world, had, to);
  } else {
    const component = savedComponent(world, had);
    if (component !== undefined) {
      renameComponent(world, component, to);
    }
  }
};

/**
 * Renames definitions at once, each from the name it had to its name just
 * after the step: each moves aside first, so that one can take a name
 * another moves away from.
 */
const renameDefinitions = (
  world: SnapshotContents,
  renames: readonly { readonly definition: Definition; readonly had: string }[],
  names: Names
): void => {
  renames.forEach(({ definition, had }, at) => {
    renameDefinition(world, definition, had, aside(at));
  });
  renames.forEach(({ definition }, at) => {
    renameDefinition(world, definition, aside(at), names.of(definition));
  });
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
  had: string,
  to: string
): void => {
  if (definition instanceof State) {
    renameStateValue(world, names.of(definition), had, to);
    return;
  }
  const component = savedComponent(world, names.of(definition));
  if (component !== undefined) {
    renameField(world, component, had, to);
  }
};

/**
 * Renames fields and states' values at once, each from the name it had to
 * its name just after the step, as `renameDefinitions` renames definitions.
 * It refuses a field the save's component doesn't have before any moves
 * aside, so the refusal lists the names the save holds.
 */
const renameKeys = (
  world: SnapshotContents,
  moves: readonly {
    readonly definition: Component | State<string>;
    readonly had: Readonly<Record<string, string>>;
  }[],
  names: Names
): void => {
  const renames = moves.flatMap(({ definition, had }) =>
    Object.entries(had).map(([now, old]) => ({
      definition,
      had: old,
      to: names.key(definition, now),
    }))
  );
  for (const { definition, had } of renames) {
    const component =
      definition instanceof State
        ? undefined
        : savedComponent(world, names.of(definition));
    if (component !== undefined) {
      savedField(component, had);
    }
  }
  renames.forEach(({ definition, had }, at) => {
    renameKey(world, definition, names, had, aside(at));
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
  const named = (field: string): string => names.key(definition, field);
  const stored: Stored = {
    name: component.name,
    fields: def.fields.map(named),
    kinds: def.kinds,
    lengths: def.lengths,
    codecs: def.codecs,
    bools: def.bools.map(named),
  };
  for (const [field, value] of Object.entries(insert)) {
    addField(world, component, stored, named(field), value);
  }
  for (const [field, mapped] of Object.entries(map)) {
    mapField(world, component, stored, named(field), mapped);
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
        `A payload of "${name}" is not one its schema takes: ${String(json.cause)}`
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
  if (component?.fields.some((each) => each.name === field)) {
    removeField(world, component, field);
  }
};

type MoveOf<T extends Move["_tag"]> = Extract<Move, { readonly _tag: T }>;

/**
 * @internal Makes a step's moves on a save's world, each finding a
 * definition, a field or a state's value under the name `names` gives it:
 * its drops of names, its renames of definitions at once, its drops of
 * fields, its renames of fields and of states' values at once, then its
 * other moves in the order the step lists them. A move whose subject the
 * save doesn't hold does nothing. A move the save refuses throws, naming
 * what in the save stopped it.
 */
export const makeMoves = (
  world: SnapshotContents,
  moves: readonly Move[],
  names: Names
): void => {
  const listed = <T extends Move["_tag"]>(tag: T): MoveOf<T>[] =>
    moves.filter((move): move is MoveOf<T> => move._tag === tag);
  for (const { name } of listed("Drop")) {
    dropName(world, name);
  }
  renameDefinitions(world, listed("Rename"), names);
  for (const { definition, field } of listed("DropField")) {
    dropField(world, definition, field, names);
  }
  renameKeys(world, listed("RenameKeys"), names);
  for (const move of moves) {
    switch (move._tag) {
      case "ChangeFields": {
        changeFields(world, move.definition, move.insert, move.map, names);
        break;
      }
      case "ChangePayloads": {
        changePayloads(world, move.definition, move.payload, names);
        break;
      }
      case "Edit": {
        move.edit(world);
        break;
      }
      case "Drop":
      case "Rename":
      case "DropField":
      case "RenameKeys": {
        break;
      }
      default: {
        const never: never = move;
        throw new Error(`Not a move: ${String(never)}`);
      }
    }
  }
};
