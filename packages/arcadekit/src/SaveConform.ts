import { Data, Exit } from "effect";

import { bareField, kindText } from "./Ecs/component.ts";
import type { ComponentDef, FieldKind } from "./Ecs/component.ts";
import { readSnapshot, readToStores, writeSnapshot } from "./Ecs/contents.ts";
import type { SnapshotComponent } from "./Ecs/contents.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import { STORE } from "./Event.ts";
import type { Event } from "./Event.ts";
import { decodedChannel, savedChannels } from "./EventBus.ts";
import type { SavedChannel } from "./EventBus.ts";
import { Contents } from "./Migrate.ts";

/**
 * One thing a load changed to fit a save of another build to the game's
 * components and events, which `Save.fit` returns. A component, a field and
 * an event are named as the game defines them. A game tells them apart by
 * their `_tag`.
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
  { readonly _tag: "EventDropped" | "PayloadsDropped" }
>;

type FieldChange = Exclude<
  Change,
  EventChange | { readonly _tag: "ComponentRenamed" }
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
      save.renameField(def, from, to);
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

/**
 * How a load finds the game's component for a name a save holds: `defined`
 * finds the one with the name, and `renamed` the one that had the name, as
 * `Migrate.was` gives it, which the load renames it to first.
 *
 * @internal
 */
export interface Definitions {
  readonly defined: (name: string) => ComponentDef | undefined;
  readonly renamed: (name: string) => ComponentDef | undefined;
}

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

interface Rename {
  readonly from: string;
  readonly to: ComponentDef;
  /** The name the save holds `to` under already, if it does. */
  readonly held: string | undefined;
}

const renamesOf = (
  listings: readonly SnapshotComponent[],
  definitions: Definitions
): Rename[] => {
  const heldAs = new Map(listings.map(({ name }) => [name, name]));
  const renames: Rename[] = [];
  for (const { name: from } of listings) {
    const to = definitions.renamed(from);
    if (to === undefined) {
      continue;
    }
    const held = heldAs.get(to.name);
    if (held === undefined) {
      heldAs.set(to.name, from);
    }
    renames.push({ from, to, held });
  }
  return renames;
};

/**
 * Renames each component and singleton a save holds under a name
 * `Migrate.was` gives to the name of its component, and then each field
 * likewise, with their data, and returns the renames. It leaves each name of
 * a component the save holds under two, which the fit refuses unless a step
 * removes one.
 *
 * @internal
 */
export const resolveNames = (
  save: Contents,
  definitions: Definitions
): readonly Change[] => {
  const components = renamesOf(save.world.components, definitions);
  const twice = new Set(
    components.filter(({ held }) => held !== undefined).map(({ to }) => to)
  );
  const renames: Change[] = [];
  for (const { from, to } of components) {
    if (!twice.has(to)) {
      save.renameComponent(from, to);
      renames.push(Change.ComponentRenamed({ from, to: to.name }));
    }
  }
  for (const listing of save.world.components) {
    const def = storedAsSaved(listing, definitions.defined);
    if (def === undefined) {
      continue;
    }
    for (const rename of renamedIn(listing, def).renamed) {
      apply(save, def, rename);
      renames.push(rename);
    }
  }
  return renames;
};

const placeAmongKept = (
  had: number,
  payloads: readonly Exit.Exit<unknown, unknown>[]
): number => had - payloads.slice(0, had).filter(Exit.isFailure).length;

const fitWaiting = (
  saved: readonly SavedChannel[],
  eventOf: (name: string) => Event<unknown> | undefined
): { readonly kept: SavedChannel[]; readonly changes: EventChange[] } => {
  const kept: SavedChannel[] = [];
  const changes: EventChange[] = [];
  for (const channel of saved) {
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
  return { kept, changes };
};

const droppedText = (event: string, count: number): string =>
  count === 1
    ? `1 "${event}" event waiting to be read was dropped`
    : `${count} "${event}" events waiting to be read were dropped`;

/**
 * What a load changed to fit a save to the game's components and events, in
 * words, as it warns of them.
 *
 * @internal
 */
export const described = (changes: readonly Change[]): string =>
  `The save differs from the game, and the load fitted it: ${changes
    .map(
      Change.$match({
        ComponentRenamed: ({ from, to }) =>
          `"${from}" was renamed "${to}", by \`Migrate.was\``,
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
 * `definitions` and `eventOf` find by name, and returns the snapshot fitted
 * with what fitting it changed. It renames each component the snapshot holds
 * under a name `Migrate.was` gives, then fits the fields. Of the events
 * waiting to be read, it drops those of a name the program doesn't define
 * and those their event's schema no longer takes, and each reader keeps its
 * place among the rest. A snapshot that needs none of this is returned as it
 * is, the same bytes, read no further than its list of components and its
 * stores.
 *
 * It throws a `SnapshotError` for what it can't fit, such as a component held
 * under two names that load as one, and for a snapshot it can't read. It
 * leaves alone a component the program doesn't define, one stored another
 * way, and waiting events that are not as a world saves them, which the
 * world refuses as it reads them.
 *
 * @internal
 */
export const conform = (
  bytes: Uint8Array,
  definitions: Definitions,
  eventOf: (name: string) => Event<unknown> | undefined
): { readonly bytes: Uint8Array; readonly changes: readonly Change[] } => {
  const { components, stores } = readToStores(bytes);
  const renames = renamesOf(components, definitions);
  for (const { from, to, held } of renames) {
    if (held !== undefined) {
      throw refused(
        to.name,
        `The save holds both "${held}" and "${from}", which load as "${to.name}" by \`Migrate.was\`: a load can't tell which to keep. A step of \`Migrate.step\` removes one with \`removeComponent\`.`
      );
    }
  }
  const fits: (readonly [ComponentDef, readonly FieldChange[]])[] = [];
  for (const saved of components) {
    const rename = renames.find(({ from }) => from === saved.name);
    const def = storedAsSaved(
      rename === undefined ? saved : { ...saved, name: rename.to.name },
      definitions.defined
    );
    if (def === undefined) {
      continue;
    }
    const changes = changesOf(saved, def);
    if (changes.length > 0) {
      fits.push([def, changes]);
    }
  }
  const waiting = fitWaiting(
    savedChannels(stores.find((store) => store.name === STORE)?.data) ?? [],
    eventOf
  );
  if (
    renames.length === 0 &&
    fits.length === 0 &&
    waiting.changes.length === 0
  ) {
    return { bytes, changes: [] };
  }
  const save = new Contents(readSnapshot(bytes));
  for (const { from, to } of renames) {
    save.renameComponent(from, to);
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
  return {
    bytes: writeSnapshot(save.world),
    changes: [
      ...renames.map(({ from, to }) =>
        Change.ComponentRenamed({ from, to: to.name })
      ),
      ...fits.flatMap(([, changes]) => changes),
      ...waiting.changes,
    ],
  };
};
