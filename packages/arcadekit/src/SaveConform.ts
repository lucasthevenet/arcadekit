import { Data, Exit } from "effect";

import { bareField, kindText } from "./Ecs/component.ts";
import type { ComponentDef, FieldKind } from "./Ecs/component.ts";
import { readSnapshot, readStores, writeSnapshot } from "./Ecs/contents.ts";
import type { SnapshotComponent } from "./Ecs/contents.ts";
import type { SnapshotStore } from "./Ecs/format.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import { STORE } from "./Event.ts";
import type { Event } from "./Event.ts";
import { savedWaiting, taken } from "./EventBus.ts";
import type { SavedEvents } from "./EventBus.ts";
import { Contents } from "./Migrate.ts";

/**
 * One thing a load changed to fit a save of another build to the game's
 * components and events.
 *
 * @internal
 */
export type Change = Data.TaggedEnum<{
  FieldAdded: { readonly component: string; readonly field: string };
  FieldDropped: { readonly component: string; readonly field: string };
  FieldWidened: {
    readonly component: string;
    readonly field: string;
    readonly from: FieldKind;
    readonly to: FieldKind;
  };
  FieldsReordered: { readonly component: string };
  EventDropped: { readonly event: string; readonly count: number };
  PayloadsDropped: { readonly event: string; readonly count: number };
}>;
const Change = Data.taggedEnum<Change>();

type FieldChange = Data.TaggedEnum.Value<
  Change,
  "FieldAdded" | "FieldDropped" | "FieldWidened" | "FieldsReordered"
>;

interface EventsFit {
  readonly change: Data.TaggedEnum.Value<
    Change,
    "EventDropped" | "PayloadsDropped"
  >;
  readonly kept: SavedEvents | undefined;
}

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
        `"${component}" has a field "${twin}" that the snapshot doesn't hold, and no longer has its field "${gone.name}", both ${kindText(gone.kind, gone.length)}: a load can't tell a renamed field from one removed and one added. A step of \`Migrate.step\` renames it with \`renameField\`, or removes the old one with \`removeField\`.`
      );
    }
  }
};

const changesOf = (
  saved: SnapshotComponent,
  def: ComponentDef
): FieldChange[] => {
  const component = def.name;
  const dropped: SnapshotComponent["fields"] = [];
  const widened: FieldChange[] = [];
  const keptAsSaved: string[] = [];
  for (const was of saved.fields) {
    const at = def.fields.indexOf(was.name);
    const kind = def.kinds[at];
    if (
      kind === undefined ||
      (kind === "transient") !== (was.kind === "transient")
    ) {
      dropped.push(was);
      continue;
    }
    keptAsSaved.push(was.name);
    const length = def.lengths[at];
    if (kind === was.kind && length === was.length) {
      continue;
    }
    const then = `The ${kindText(kind, length)} field "${was.name}" of "${component}" was ${kindText(was.kind, was.length)} when the snapshot was taken`;
    if (length !== was.length) {
      throw refused(
        component,
        `${then}, and a load changes the length of no Field.array alone. A step of \`Migrate.step\` converts its values with \`mapField\`.`
      );
    }
    if (!WIDER[was.kind].includes(kind)) {
      throw refused(
        component,
        `${then}, and a load widens a field alone only to a kind that holds each of its values as it was. A step of \`Migrate.step\` converts its values with \`mapField\`.`
      );
    }
    widened.push(
      Change.FieldWidened({
        component,
        field: was.name,
        from: was.kind,
        to: kind,
      })
    );
  }
  const added = def.fields.filter((field) => !keptAsSaved.includes(field));
  refuseRenamed(def, dropped, added);
  const ordered = def.fields.filter((field) => keptAsSaved.includes(field));
  return [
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

const apply = (
  save: Contents,
  def: ComponentDef,
  change: FieldChange
): void => {
  switch (change._tag) {
    case "FieldDropped": {
      save.removeField(def, change.field);
      return;
    }
    case "FieldWidened": {
      save.mapField(def, change.field, asItWas);
      return;
    }
    case "FieldAdded": {
      save.addField(def, change.field, bareValue(def, change.field));
      return;
    }
    case "FieldsReordered": {
      const listed = save.world.components.find(
        (each) => each.name === def.name
      )!;
      listed.fields.sort(
        (a, b) => def.fields.indexOf(a.name) - def.fields.indexOf(b.name)
      );
      return;
    }
    default: {
      const never: never = change;
      throw new Error(`Not a change to a field: ${String(never)}`);
    }
  }
};

const eventFitsOf = (
  stores: readonly SnapshotStore[],
  eventOf: (name: string) => Event<unknown> | undefined
): EventsFit[] =>
  (
    savedWaiting(stores.find((store) => store.name === STORE)?.data) ?? []
  ).flatMap((events): EventsFit[] => {
    const { name: event, read, waiting } = events;
    const found = taken(events, eventOf);
    if (found === undefined) {
      return [
        {
          change: Change.EventDropped({ event, count: waiting.length }),
          kept: undefined,
        },
      ];
    }
    const { payloads } = found;
    const count = payloads.filter(Exit.isFailure).length;
    if (count === 0) {
      return [];
    }
    const kept = waiting.filter((_, at) => Exit.isSuccess(payloads[at]!));
    return [
      {
        change: Change.PayloadsDropped({ event, count }),
        kept:
          kept.length === 0
            ? undefined
            : {
                name: event,
                waiting: kept,
                read: Object.fromEntries(
                  Object.entries(read).map(([reader, had]) => [
                    reader,
                    had - payloads.slice(0, had).filter(Exit.isFailure).length,
                  ])
                ),
              },
      },
    ];
  });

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
        FieldAdded: ({ component, field }) =>
          `"${component}.${field}" was added, as a component given bare holds it`,
        FieldDropped: ({ component, field }) =>
          `"${component}.${field}" was dropped, with its values`,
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
 * what fitting it changed. Of the events waiting to be read, it drops those
 * of a name the program doesn't define, and those `taken` finds in a form
 * their event's schema no longer takes, and moves each reader back by those
 * it dropped that the reader had read. A snapshot that needs none of this is
 * returned as it is, the same bytes, read no further than its list of
 * components and its stores.
 *
 * It throws a `SnapshotError` for what it can't fit, and for a snapshot it
 * can't read. It leaves alone a component the program doesn't define, one
 * stored another way, and waiting events that are not as a world saves
 * them, which the world refuses as it reads them.
 *
 * @internal
 */
export const conform = (
  bytes: Uint8Array,
  defOf: (name: string) => ComponentDef | undefined,
  eventOf: (name: string) => Event<unknown> | undefined
): { readonly bytes: Uint8Array; readonly changes: readonly Change[] } => {
  const { components, stores } = readStores(bytes);
  const fits: (readonly [ComponentDef, readonly FieldChange[]])[] = [];
  for (const saved of components) {
    const def = defOf(saved.name);
    if (
      def === undefined ||
      saved.storage !== (def.single ? "singleton" : def.storage)
    ) {
      continue;
    }
    const changes = changesOf(saved, def);
    if (changes.length > 0) {
      fits.push([def, changes]);
    }
  }
  const events = eventFitsOf(stores, eventOf);
  if (fits.length === 0 && events.length === 0) {
    return { bytes, changes: [] };
  }
  const save = new Contents(readSnapshot(bytes));
  for (const [def, changes] of fits) {
    for (const change of changes) {
      apply(save, def, change);
    }
  }
  for (const { change, kept } of events) {
    save.removeEvent(change.event);
    if (kept !== undefined) {
      const waiting = save.world.stores.find((store) => store.name === STORE)!;
      waiting.data = [...(waiting.data as SavedEvents[]), kept];
    }
  }
  return {
    bytes: writeSnapshot(save.world),
    changes: [
      ...fits.flatMap(([, changes]) => changes),
      ...events.map(({ change }) => change),
    ],
  };
};
