import { Data, Exit } from "effect";

import { bareField, kindText } from "./Ecs/component.ts";
import type { ComponentDef, FieldKind } from "./Ecs/component.ts";
import { readSnapshot, readToStores, writeSnapshot } from "./Ecs/contents.ts";
import type { SnapshotComponent, SnapshotContents } from "./Ecs/contents.ts";
import { isSaved } from "./Ecs/fieldKinds.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import { decodedPayloads, heldAs, savedChannels } from "./EventBus.ts";
import type { Definition, SavedChannel } from "./EventBus.ts";
import { STORE } from "./Message.ts";
import { addField, mapField, removeField } from "./MigrateMoves.ts";

/**
 * One thing a load changed to fit a save of another build to the game's
 * components and messages, which `Save.fit` returns. A component, a field
 * and a message are named as the game defines them. A game tells them apart
 * by their `_tag`.
 *
 * @category Models
 */
export type Change = Data.TaggedEnum<{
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
   * The load dropped the `count` messages waiting to be read of a name the
   * game no longer defines.
   */
  MessageDropped: { readonly message: string; readonly count: number };
  /**
   * The load dropped `count` messages waiting to be read, in a form their
   * schema no longer takes, and kept the others of that name.
   */
  PayloadsDropped: { readonly message: string; readonly count: number };
}>;
const Change = Data.taggedEnum<Change>();

type MessageChange = Extract<
  Change,
  { readonly _tag: "MessageDropped" | "PayloadsDropped" }
>;

type FieldChange = Exclude<Change, MessageChange>;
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
  for (const gone of dropped.filter(({ kind }) => isSaved(kind))) {
    const twin = added.find((field) => {
      const at = def.fields.indexOf(field);
      return def.kinds[at] === gone.kind && def.lengths[at] === gone.length;
    });
    if (twin !== undefined) {
      throw refused(
        component,
        `"${component}" has a field "${twin}" that the snapshot doesn't hold, and no longer has its field "${gone.name}", both ${kindText(gone.kind, gone.length)}: a load can't tell a renamed field from one removed and one added. A step of \`Migrate.step\` renames it with \`Migrate.rename\` and \`{ ${twin}: "${gone.name}" }\`, or drops the old one with \`Migrate.drop\`.`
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
    if (kind === undefined || isSaved(kind) !== isSaved(was.kind)) {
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
        `${then}, and a load changes the length of no Field.array alone. A step of \`Migrate.step\` converts its values with the \`map\` of \`Migrate.to\`.`
      );
    }
    if (!WIDER[was.kind].includes(kind)) {
      throw refused(
        component,
        `${then}, and a load widens a field alone only to a kind that holds each of its values as it was. A step of \`Migrate.step\` converts its values with the \`map\` of \`Migrate.to\`.`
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

const sameName = (field: string): string => field;

const apply = (
  world: SnapshotContents,
  saved: SnapshotComponent,
  def: ComponentDef,
  change: FieldChange
): void =>
  FieldChange.$match(change, {
    FieldDropped: ({ field }) => {
      removeField(world, saved, field);
    },
    FieldWidened: ({ field }) => {
      mapField(world, saved, def, field, sameName, asItWas);
    },
    FieldAdded: ({ field }) => {
      addField(world, saved, def, field, sameName, bareValue(def, field));
    },
    FieldsReordered: () => {
      saved.fields.sort(
        (a, b) => def.fields.indexOf(a.name) - def.fields.indexOf(b.name)
      );
    },
  });

const placeAmongKept = (
  had: number,
  payloads: readonly Exit.Exit<unknown, unknown>[]
): number => had - payloads.slice(0, had).filter(Exit.isFailure).length;

const fitWaiting = (
  saved: readonly SavedChannel[],
  definitionOf: (name: string) => Definition<unknown> | undefined
): {
  readonly kept: SavedChannel[];
  readonly changes: MessageChange[];
  readonly fitted: boolean;
} => {
  const kept: SavedChannel[] = [];
  const changes: MessageChange[] = [];
  for (const channel of saved) {
    const { name: message, read, waiting } = channel;
    const def = definitionOf(message);
    if (def === undefined) {
      changes.push(Change.MessageDropped({ message, count: waiting.length }));
      continue;
    }
    // The program defines it as an event now, which no world holds.
    const held = heldAs(def);
    if (held === undefined) {
      continue;
    }
    const payloads = decodedPayloads(waiting, held);
    const count = payloads.filter(Exit.isFailure).length;
    if (count === 0) {
      kept.push(channel);
      continue;
    }
    changes.push(Change.PayloadsDropped({ message, count }));
    if (count < waiting.length) {
      kept.push({
        name: message,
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
  return {
    kept,
    changes,
    fitted: changes.length > 0 || kept.length < saved.length,
  };
};

const droppedText = (message: string, count: number): string =>
  count === 1
    ? `1 "${message}" message waiting to be read was dropped`
    : `${count} "${message}" messages waiting to be read were dropped`;

/**
 * What a load changed to fit a save to the game's components and messages,
 * in words, as it warns of them.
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
        MessageDropped: ({ count, message }) =>
          `${droppedText(message, count)}, as the game no longer defines the message`,
        PayloadsDropped: ({ count, message }) =>
          `${droppedText(message, count)}, in a form the message's schema no longer takes`,
      })
    )
    .join("; ")}.`;

/**
 * Fits a snapshot to the components and messages the program has, which
 * `defOf` and `definitionOf` find by name, and returns the snapshot fitted
 * with what fitting it changed. Of the messages waiting to be read, it drops
 * those of a name the program doesn't define and those their schema no
 * longer takes, and each reader keeps its place among the rest. It drops
 * without a word those of a name the program defines as an event, which no
 * world holds. A snapshot that needs none of this is returned as it is, the
 * same bytes, read no further than its list of components and its stores.
 *
 * It throws a `SnapshotError` for what it can't fit, and for a snapshot it
 * can't read. It leaves alone a component the program doesn't define, one
 * stored another way, and waiting messages that are not as a world saves
 * them, which the world refuses as it reads them.
 *
 * @internal
 */
export const conform = (
  bytes: Uint8Array,
  defOf: (name: string) => ComponentDef | undefined,
  definitionOf: (name: string) => Definition<unknown> | undefined
): { readonly bytes: Uint8Array; readonly changes: readonly Change[] } => {
  const { components, stores } = readToStores(bytes);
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
  const waiting = fitWaiting(
    savedChannels(stores.find((store) => store.name === STORE)?.data) ?? [],
    definitionOf
  );
  if (fits.length === 0 && !waiting.fitted) {
    return { bytes, changes: [] };
  }
  const world = readSnapshot(bytes);
  for (const [def, changes] of fits) {
    const saved = world.components.find((each) => each.name === def.name)!;
    for (const change of changes) {
      apply(world, saved, def, change);
    }
  }
  if (waiting.fitted) {
    world.stores.find((store) => store.name === STORE)!.data = waiting.kept;
  }
  return {
    bytes: writeSnapshot(world),
    changes: [...fits.flatMap(([, changes]) => changes), ...waiting.changes],
  };
};
