import { Schema } from "effect";

import { INTAKE } from "./Action.ts";
import type { Column } from "./Ecs/Column.ts";
import type { SnapshotComponent, SnapshotContents } from "./Ecs/contents.ts";
import { renameInChanges } from "./Ecs/query.ts";
import { STORE } from "./Event.ts";
import { VISITS, VisitsData } from "./SaveWorld.ts";

/**
 * @internal A component as the save lists it, or a refusal that names what it
 * holds.
 */
export const listed = (
  world: SnapshotContents,
  name: string
): SnapshotComponent => {
  const component = world.components.find((each) => each.name === name);
  if (component === undefined) {
    throw new Error(
      `The save holds no component named "${name}". It holds: ${world.components.map((each) => each.name).join(", ") || "none"}.`
    );
  }
  return component;
};

/** @internal Every set of columns the save holds for a component, with its row count. */
export const columnsOf = (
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

/**
 * @internal A field of a component as the save lists it, or a refusal that
 * names the fields it has.
 */
export const fieldOf = (component: SnapshotComponent, field: string) => {
  const found = component.fields.find((each) => each.name === field);
  if (found === undefined) {
    throw new Error(
      `"${component.name}" has no field named "${field}" in the save. It has: ${component.fields.map((each) => each.name).join(", ") || "none"}.`
    );
  }
  return found;
};

/**
 * @internal Renames a component, or a singleton, with what its change queries
 * had yet to visit, so they go on from where they were. Its data is unchanged.
 * It throws when the save holds no component of the old name, or one of the
 * new name already.
 */
export const renameComponent = (
  world: SnapshotContents,
  from: string,
  to: string
): void => {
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
};

/**
 * @internal Renames a field of a component. Its values are unchanged. It
 * throws when the save holds no such component or field. The caller has
 * checked that the component has no field of the new name.
 */
export const renameField = (
  world: SnapshotContents,
  component: string,
  from: string,
  to: string
): void => {
  fieldOf(listed(world, component), from).name = to;
  for (const { columns } of columnsOf(world, component)) {
    if (columns[from] !== undefined) {
      columns[to] = columns[from];
      delete columns[from];
    }
  }
};

/** Whether a name is a state's, or the tag of one of its values. */
const isOfState = (name: string, state: string): boolean =>
  name === state || name.startsWith(`${state}.Scoped.`);

/**
 * @internal Renames a state, with the tag of the entities scoped to each value
 * the save holds. A save of a game that never looked at the state holds the
 * tags alone. It throws when the save holds neither the state nor a tag of it
 * under the old name, and when it holds either under the new name.
 */
export const renameState = (
  world: SnapshotContents,
  from: string,
  to: string
): void => {
  const holds = (state: string) =>
    world.components.some(({ name }) => isOfState(name, state));
  if (!holds(from)) {
    throw new Error(
      `The save holds no state named "${from}", and no entity scoped to one of its values.`
    );
  }
  if (holds(to)) {
    throw new Error(
      `The save already holds the state "${to}", or an entity scoped to one of its values.`
    );
  }
  for (const { name } of world.components.filter(({ name }) =>
    isOfState(name, from)
  )) {
    renameComponent(world, name, `${to}${name.slice(from.length)}`);
  }
};

/**
 * @internal Renames the events of a name that are waiting to be read. Where
 * each system had read to goes with them. The caller has found them in the
 * save, and none waiting under the new name.
 */
export const renameEvent = (
  world: SnapshotContents,
  from: string,
  to: string
): void => {
  const waiting = world.stores.find((store) => store.name === STORE)!.data as {
    name: string;
  }[];
  waiting.find((each) => each.name === from)!.name = to;
  // In the order a world saves them.
  waiting.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
};

/**
 * @internal Renames the actions of a name queued for the next tick, each in
 * its place in the queue, among any of the new name queued already. The
 * caller has found the queue in the save.
 */
export const renameAction = (
  world: SnapshotContents,
  from: string,
  to: string
): void => {
  const { queued } = world.stores.find((store) => store.name === INTAKE)!
    .data as { queued: { name: string }[] };
  for (const action of queued) {
    if (action.name === from) {
      action.name = to;
    }
  }
};
