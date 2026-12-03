import { Data, Exit } from "effect";

import { INTAKE } from "./Action.ts";
import type { Any } from "./Action.ts";
import { savedQueue } from "./ActionIntake.ts";
import { bareField, kindText, renamedComponent } from "./Ecs/component.ts";
import type { ComponentDef, FieldKind } from "./Ecs/component.ts";
import { readSnapshot, readToStores, writeSnapshot } from "./Ecs/contents.ts";
import type { SnapshotComponent } from "./Ecs/contents.ts";
import type { SnapshotStore } from "./Ecs/format.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import { STORE } from "./Event.ts";
import type { Event } from "./Event.ts";
import { decodedChannel, savedChannels } from "./EventBus.ts";
import type { SavedChannel } from "./EventBus.ts";
import { Contents } from "./Migrate.ts";
import {
  renameAction,
  renameComponent,
  renameEvent,
  renameField,
  renameState,
} from "./MigrateRename.ts";
import { renamedTo } from "./MigrateWas.ts";
import type { State } from "./State.ts";

/**
 * One thing a load changed to fit a save of another build to the game's
 * components, events, actions and states, which `Save.fit` returns. Each is
 * named as the game defines it. A game tells them apart by their `_tag`.
 *
 * @category Models
 */
export type Change = Data.TaggedEnum<{
  /**
   * The save holds a component or a singleton under `from`, a name the
   * game's `to` had before, as `Migrate.was` gives it, and none named `to`.
   * The load renamed it, with its data and what its change queries had yet
   * to visit.
   */
  ComponentRenamed: { readonly from: string; readonly to: string };
  /**
   * The save holds a state, or the tags of the entities scoped to its
   * values, under `from`, a name the game's state `to` had before, as
   * `Migrate.was` gives it, and none under `to`. The load renamed them, with
   * the value the state is at. A value the state no longer has is a step's
   * to rename, with `renameStateValue`.
   */
  StateRenamed: { readonly from: string; readonly to: string };
  /**
   * The save holds events waiting to be read under `from`, a name the game's
   * event `to` had before, as `Migrate.was` gives it, and none under `to`.
   * The load renamed them, with where each reader had read to, and fitted
   * them as `to`.
   */
  EventRenamed: { readonly from: string; readonly to: string };
  /**
   * The save holds actions queued for the next tick under `from`, a name the
   * game's action `to` had before, as `Migrate.was` gives it. The load
   * renamed them, each in its place in the queue.
   */
  ActionRenamed: { readonly from: string; readonly to: string };
  /**
   * The game's component has a field the save doesn't hold, which the load
   * gave what a component given bare holds.
   */
  FieldAdded: { readonly component: string; readonly field: string };
  /**
   * The save holds a field the game's component no longer has, which the
   * load dropped with its values.
   */
  FieldDropped: { readonly component: string; readonly field: string };
  /**
   * The save holds a field under `from`, a name the game's field `to` had
   * before, as `Migrate.was` gives it, and no field named `to`. The load
   * renamed it, with its values, and fitted it as `to`.
   */
  FieldRenamed: {
    readonly component: string;
    readonly from: string;
    readonly to: string;
  };
  /**
   * The save holds a number field in a kind, `from`, that the game's kind,
   * `to`, holds each value of, and the load widened it.
   */
  FieldWidened: {
    readonly component: string;
    readonly field: string;
    readonly from: FieldKind;
    readonly to: FieldKind;
  };
  /** The load put the fields of a component in the game's order. */
  FieldsReordered: { readonly component: string };
  /**
   * The load dropped the `count` events waiting to be read of an event the
   * game no longer defines.
   */
  EventDropped: { readonly event: string; readonly count: number };
  /**
   * The load dropped `count` events waiting to be read, in a form their
   * event's schema no longer takes, and kept the others of that event.
   */
  PayloadsDropped: { readonly event: string; readonly count: number };
}>;
const Change = Data.taggedEnum<Change>();

type EventChange = Extract<
  Change,
  { readonly _tag: "EventRenamed" | "EventDropped" | "PayloadsDropped" }
>;

type FieldChange = Extract<
  Change,
  {
    readonly _tag:
      | "FieldAdded"
      | "FieldDropped"
      | "FieldRenamed"
      | "FieldWidened"
      | "FieldsReordered";
  }
>;
const FieldChange = Data.taggedEnum<FieldChange>();

// Only where the new kind holds every value of the old one: an `f32` holds
// whole numbers of 24 bits exactly, and an `f64` those of 53.
const WIDER: Readonly<Record<FieldKind, readonly FieldKind[]>> = {
  u8: ["u16", "u32", "i32", "f32", "f64"],
  u16: ["u32", "i32", "f32", "f64"],
  u32: ["f64"],
  i32: ["f64"],
  f32: ["f64"],
  f64: [],
  entity: [],
  json: [],
  ref: [],
  transient: [],
};

const refused = (component: string, message: string): SnapshotError =>
  new SnapshotError("component changed", message, component);

const refuseRenamed = (
  def: ComponentDef,
  dropped: SnapshotComponent["fields"],
  added: readonly string[]
): void => {
  const component = def.name;
  for (const gone of dropped.filter(({ kind }) => kind !== "transient")) {
    const twin = added.find((field) => {
      const at = def.fields.indexOf(field);
      return def.kinds[at] === gone.kind && def.lengths[at] === gone.length;
    });
    if (twin !== undefined) {
      throw refused(
        component,
        `"${component}" has a field "${twin}" that the snapshot doesn't hold, and no longer has its field "${gone.name}", both ${kindText(gone.kind, gone.length)}: a load can't tell a renamed field from one removed and one added. The field "${twin}" piped to \`Migrate.was("${gone.name}")\` renames it, or a step of \`Migrate.step\` removes the old one with \`removeField\`.`
      );
    }
  }
};

// A field the listing holds under its name, or under a former name earlier in
// the listing, is not renamed.
const renamedIn = (
  listing: SnapshotComponent,
  def: ComponentDef
): {
  readonly fields: SnapshotComponent["fields"];
  readonly renamed: FieldChange[];
} => {
  const held = new Set(listing.fields.map(({ name }) => name));
  const renamed: FieldChange[] = [];
  const fields = listing.fields.map((saved) => {
    const to = def.formerly.get(saved.name);
    if (to === undefined || held.has(to)) {
      return saved;
    }
    held.add(to);
    renamed.push(
      Change.FieldRenamed({ component: def.name, from: saved.name, to })
    );
    return { ...saved, name: to };
  });
  return { fields, renamed };
};

const changesOf = (
  listing: SnapshotComponent,
  def: ComponentDef
): FieldChange[] => {
  const component = def.name;
  const { fields, renamed } = renamedIn(listing, def);
  const dropped: SnapshotComponent["fields"] = [];
  const widened: FieldChange[] = [];
  const keptAsSaved: string[] = [];
  for (const saved of fields) {
    const at = def.fields.indexOf(saved.name);
    const kind = def.kinds[at];
    if (
      kind === undefined ||
      (kind === "transient") !== (saved.kind === "transient")
    ) {
      dropped.push(saved);
      continue;
    }
    keptAsSaved.push(saved.name);
    const length = def.lengths[at];
    if (kind === saved.kind && length === saved.length) {
      continue;
    }
    const then = `The ${kindText(kind, length)} field "${saved.name}" of "${component}" was ${kindText(saved.kind, saved.length)} when the snapshot was taken`;
    if (length !== saved.length) {
      throw refused(
        component,
        `${then}, and a load changes the length of no Field.array alone. A step of \`Migrate.step\` converts its values with \`mapField\`.`
      );
    }
    if (!WIDER[saved.kind].includes(kind)) {
      throw refused(
        component,
        `${then}, and a load widens a field alone only to a kind that holds each of its values as it was. A step of \`Migrate.step\` converts its values with \`mapField\`.`
      );
    }
    widened.push(
      Change.FieldWidened({
        component,
        field: saved.name,
        from: saved.kind,
        to: kind,
      })
    );
  }
  const added = def.fields.filter((field) => !keptAsSaved.includes(field));
  refuseRenamed(def, dropped, added);
  const ordered = def.fields.filter((field) => keptAsSaved.includes(field));
  return [
    ...renamed,
    ...dropped.map(({ name }) =>
      Change.FieldDropped({ component, field: name })
    ),
    ...widened,
    ...added.map((field) => Change.FieldAdded({ component, field })),
    ...(ordered.every((field, f) => field === keptAsSaved[f])
      ? []
      : [Change.FieldsReordered({ component })]),
  ];
};

const bareValue = (def: ComponentDef, field: string): unknown => {
  const given = def.initial?.[field];
  return given === undefined ? bareField(def.schema[field]!) : given;
};

const asItWas = (value: unknown): unknown => value;

const apply = (save: Contents, def: ComponentDef, change: FieldChange): void =>
  FieldChange.$match(change, {
    FieldDropped: ({ field }) => {
      save.removeField(def, field);
    },
    FieldRenamed: ({ from, to }) => {
      renameField(save.world, def.name, from, to);
    },
    FieldWidened: ({ field }) => {
      save.mapField(def, field, asItWas);
    },
    FieldAdded: ({ field }) => {
      save.addField(def, field, bareValue(def, field));
    },
    FieldsReordered: () => {
      const listed = save.world.components.find(
        (each) => each.name === def.name
      )!;
      listed.fields.sort(
        (a, b) => def.fields.indexOf(a.name) - def.fields.indexOf(b.name)
      );
    },
  });

const storedAsSaved = (
  listing: SnapshotComponent,
  defOf: (name: string) => ComponentDef | undefined
): ComponentDef | undefined => {
  const def = defOf(listing.name);
  return def !== undefined &&
    listing.storage === (def.single ? "singleton" : def.storage)
    ? def
    : undefined;
};

/**
 * What a save holds under a name `Migrate.was` gives, by that name, with what
 * it loads as, and the refusal of the first that it holds under two names
 * that load as one, which it leaves out. `names` are those the save holds,
 * and `clash` words a refusal of `to` held as `held` and as `from`.
 */
const renamesOf = <D extends { readonly name: string }>(
  names: readonly string[],
  renamed: (name: string) => D | undefined,
  clash: (held: string, from: string, to: D) => SnapshotError
): {
  readonly renames: ReadonlyMap<string, D>;
  readonly clash: SnapshotError | undefined;
} => {
  const heldAs = new Map(names.map((name) => [name, name]));
  const renames = new Map<string, D>();
  let first: SnapshotError | undefined;
  for (const from of names) {
    const to = renamed(from);
    if (to === undefined) {
      continue;
    }
    const held = heldAs.get(to.name);
    if (held === undefined) {
      heldAs.set(to.name, from);
      renames.set(from, to);
      continue;
    }
    renames.delete(held);
    first ??= clash(held, from, to);
  }
  return { renames, clash: first };
};

const componentRenamesOf = (listings: readonly SnapshotComponent[]) =>
  renamesOf(
    listings.map(({ name }) => name),
    renamedComponent,
    (held, from, to) =>
      refused(
        to.name,
        `The save holds both "${held}" and "${from}", which load as "${to.name}" by \`Migrate.was\`: a load can't tell which to keep. A step of \`Migrate.step\` removes one with \`removeComponent\`.`
      )
  );

const SCOPED = ".Scoped.";

/**
 * The names of the states a save may hold, each once: each singleton's, and
 * each name a tag of a state's value is under, `<state>.Scoped.<value>`.
 */
const stateNamesIn = (listings: readonly SnapshotComponent[]): string[] => {
  const names = new Set<string>();
  for (const { name, storage } of listings) {
    if (storage === "singleton") {
      names.add(name);
    }
    for (
      let at = name.indexOf(SCOPED);
      at !== -1;
      at = name.indexOf(SCOPED, at + 1)
    ) {
      names.add(name.slice(0, at));
    }
  }
  return [...names];
};

const stateRenamesOf = (listings: readonly SnapshotComponent[]) =>
  renamesOf(
    stateNamesIn(listings),
    (name) => renamedTo("state", name),
    (held, from, to) =>
      refused(
        to.name,
        `The save holds the state "${to.name}" under both "${held}" and "${from}", which load as "${to.name}" by \`Migrate.was\`: a load can't tell which to keep. A step of \`Migrate.step\` removes one, and each tag of its values, with \`removeComponent\`.`
      )
  );

/**
 * The name a component of a save loads as, the state it is of renamed, or
 * undefined for a component of no renamed state.
 */
const movedWith = (
  { name, storage }: SnapshotComponent,
  states: ReadonlyMap<string, State<string>>
): string | undefined => {
  if (storage === "singleton" && states.has(name)) {
    return states.get(name)!.name;
  }
  for (const [from, to] of states) {
    if (name.startsWith(`${from}${SCOPED}`)) {
      return `${to.name}${name.slice(from.length)}`;
    }
  }
  return undefined;
};

const eventRenamesOf = (saved: readonly SavedChannel[]) =>
  renamesOf(
    saved.map(({ name }) => name),
    (name) => renamedTo("event", name),
    (held, from, to) =>
      new SnapshotError(
        "store changed",
        `The save holds events waiting to be read named both "${held}" and "${from}", which load as "${to.name}" by \`Migrate.was\`: a load can't tell which come first. A step of \`Migrate.step\` removes one with \`removeEvent\`.`
      )
  );

/**
 * The actions a save holds queued under a name `Migrate.was` gives, by that
 * name, with the action they load as. It refuses none.
 */
const actionRenamesOf = (data: unknown) => {
  const renames = new Map<string, Any>();
  for (const { name } of savedQueue(data) ?? []) {
    const to = renamedTo("action", name);
    if (to !== undefined) {
      renames.set(name, to);
    }
  }
  return renames;
};

const dataOf = (stores: readonly SnapshotStore[], name: string): unknown =>
  stores.find((store) => store.name === name)?.data;

/**
 * Renames what a save holds under a name `Migrate.was` gives to the name of
 * its definition, with what it carries: each component and singleton, each
 * state with the tags of its values, then each field, then the events
 * waiting and the actions queued. It returns the renames, and leaves a
 * component, a state or waiting events the save holds under two names that
 * load as one.
 *
 * @internal
 */
export const resolveNames = (
  save: Contents,
  defOf: (name: string) => ComponentDef | undefined
): readonly Change[] => {
  const renames: Change[] = [];
  for (const [from, to] of componentRenamesOf(save.world.components).renames) {
    renameComponent(save.world, from, to.name);
    renames.push(Change.ComponentRenamed({ from, to: to.name }));
  }
  for (const [from, to] of stateRenamesOf(save.world.components).renames) {
    renameState(save.world, from, to.name);
    renames.push(Change.StateRenamed({ from, to: to.name }));
  }
  for (const listing of save.world.components) {
    const def = storedAsSaved(listing, defOf);
    if (def === undefined) {
      continue;
    }
    for (const rename of renamedIn(listing, def).renamed) {
      apply(save, def, rename);
      renames.push(rename);
    }
  }
  const { stores } = save.world;
  for (const [from, to] of eventRenamesOf(
    savedChannels(dataOf(stores, STORE)) ?? []
  ).renames) {
    renameEvent(save.world, from, to.name);
    renames.push(Change.EventRenamed({ from, to: to.name }));
  }
  for (const [from, to] of actionRenamesOf(dataOf(stores, INTAKE))) {
    renameAction(save.world, from, to.name);
    renames.push(Change.ActionRenamed({ from, to: to.name }));
  }
  return renames;
};

const placeAmongKept = (
  had: number,
  payloads: readonly Exit.Exit<unknown, unknown>[]
): number => had - payloads.slice(0, had).filter(Exit.isFailure).length;

const byName = (a: SavedChannel, b: SavedChannel): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

const fitWaiting = (
  saved: readonly SavedChannel[],
  eventOf: (name: string) => Event<unknown> | undefined,
  renames: ReadonlyMap<string, Event<unknown>>
): { readonly kept: SavedChannel[]; readonly changes: EventChange[] } => {
  const kept: SavedChannel[] = [];
  const changes: EventChange[] = [...renames].map(([from, to]) =>
    Change.EventRenamed({ from, to: to.name })
  );
  for (const held of saved) {
    const to = renames.get(held.name);
    const channel = to === undefined ? held : { ...held, name: to.name };
    const { name: event, read, waiting } = channel;
    const found = decodedChannel(channel, eventOf);
    if (found === undefined) {
      changes.push(Change.EventDropped({ event, count: waiting.length }));
      continue;
    }
    const { payloads } = found;
    const count = payloads.filter(Exit.isFailure).length;
    if (count === 0) {
      kept.push(channel);
      continue;
    }
    changes.push(Change.PayloadsDropped({ event, count }));
    if (count < waiting.length) {
      kept.push({
        name: event,
        waiting: waiting.filter((_, at) => Exit.isSuccess(payloads[at]!)),
        read: Object.fromEntries(
          Object.entries(read).map(([reader, had]) => [
            reader,
            placeAmongKept(had, payloads),
          ])
        ),
      });
    }
  }
  // In the order a world saves them, which a rename may have changed.
  return { kept: kept.toSorted(byName), changes };
};

const droppedText = (event: string, count: number): string =>
  count === 1
    ? `1 "${event}" event waiting to be read was dropped`
    : `${count} "${event}" events waiting to be read were dropped`;

/**
 * What a load changed to fit a save to the game's components, events,
 * actions and states, in words, as it warns of them.
 *
 * @internal
 */
export const described = (changes: readonly Change[]): string =>
  `The save differs from the game, and the load fitted it: ${changes
    .map(
      Change.$match({
        ComponentRenamed: ({ from, to }) =>
          `"${from}" was renamed "${to}", by \`Migrate.was\``,
        StateRenamed: ({ from, to }) =>
          `the state "${from}" was renamed "${to}", by \`Migrate.was\``,
        EventRenamed: ({ from, to }) =>
          `the event "${from}" was renamed "${to}", by \`Migrate.was\``,
        ActionRenamed: ({ from, to }) =>
          `the action "${from}" was renamed "${to}", by \`Migrate.was\``,
        FieldAdded: ({ component, field }) =>
          `"${component}.${field}" was added, as a component given bare holds it`,
        FieldDropped: ({ component, field }) =>
          `"${component}.${field}" was dropped, with its values`,
        FieldRenamed: ({ component, from, to }) =>
          `"${component}.${from}" was renamed "${to}", by \`Migrate.was\``,
        FieldWidened: ({ component, field, from, to }) =>
          `"${component}.${field}" was widened from ${from} to ${to}`,
        FieldsReordered: ({ component }) =>
          `the fields of "${component}" were put in the game's order`,
        EventDropped: ({ count, event }) =>
          `${droppedText(event, count)}, as the game no longer defines the event`,
        PayloadsDropped: ({ count, event }) =>
          `${droppedText(event, count)}, in a form the event's schema no longer takes`,
      })
    )
    .join("; ")}.`;

/**
 * Fits a snapshot to the components and events the program has, which
 * `defOf` and `eventOf` find by name, and returns the snapshot fitted with
 * what fitting it changed. It renames what the snapshot holds under a name
 * `Migrate.was` gave a definition of this program, then fits the fields. Of the events
 * waiting to be read, it drops those of a name the program doesn't define
 * and those their event's schema no longer takes, and each reader keeps its
 * place among the rest. A snapshot that needs none of this is returned as it
 * is, the same bytes, read no further than its list of components and its
 * stores.
 *
 * It throws a `SnapshotError` for what it can't fit, such as a component, a
 * state or waiting events held under two names that load as one, and for a
 * snapshot it can't read. It leaves alone a component the program doesn't
 * define, one stored another way, and waiting events or queued actions that
 * are not as a world saves them, which the world refuses as it reads them.
 *
 * @internal
 */
export const conform = (
  bytes: Uint8Array,
  defOf: (name: string) => ComponentDef | undefined,
  eventOf: (name: string) => Event<unknown> | undefined
): { readonly bytes: Uint8Array; readonly changes: readonly Change[] } => {
  const { components, stores } = readToStores(bytes);
  const channels = savedChannels(dataOf(stores, STORE)) ?? [];
  const renamed = componentRenamesOf(components);
  const states = stateRenamesOf(components);
  const events = eventRenamesOf(channels);
  const clash = renamed.clash ?? states.clash ?? events.clash;
  if (clash !== undefined) {
    throw clash;
  }
  const { renames } = renamed;
  const fits: (readonly [ComponentDef, readonly FieldChange[]])[] = [];
  for (const saved of components) {
    const name =
      renames.get(saved.name)?.name ??
      movedWith(saved, states.renames) ??
      saved.name;
    const def = storedAsSaved({ ...saved, name }, defOf);
    if (def === undefined) {
      continue;
    }
    const changes = changesOf(saved, def);
    if (changes.length > 0) {
      fits.push([def, changes]);
    }
  }
  const waiting = fitWaiting(channels, eventOf, events.renames);
  const actions = actionRenamesOf(dataOf(stores, INTAKE));
  if (
    renames.size === 0 &&
    states.renames.size === 0 &&
    fits.length === 0 &&
    waiting.changes.length === 0 &&
    actions.size === 0
  ) {
    return { bytes, changes: [] };
  }
  const save = new Contents(readSnapshot(bytes));
  for (const [from, to] of renames) {
    renameComponent(save.world, from, to.name);
  }
  for (const [from, to] of states.renames) {
    renameState(save.world, from, to.name);
  }
  for (const [def, changes] of fits) {
    for (const change of changes) {
      apply(save, def, change);
    }
  }
  if (waiting.changes.length > 0) {
    save.world.stores.find((store) => store.name === STORE)!.data =
      waiting.kept;
  }
  for (const [from, to] of actions) {
    renameAction(save.world, from, to.name);
  }
  return {
    bytes: writeSnapshot(save.world),
    changes: [
      ...[...renames].map(([from, to]) =>
        Change.ComponentRenamed({ from, to: to.name })
      ),
      ...[...states.renames].map(([from, to]) =>
        Change.StateRenamed({ from, to: to.name })
      ),
      ...fits.flatMap(([, changes]) => changes),
      ...waiting.changes,
      ...[...actions].map(([from, to]) =>
        Change.ActionRenamed({ from, to: to.name })
      ),
    ],
  };
};
