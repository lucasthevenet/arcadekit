/**
 * A save of another build of a game, fitted to the game's components: a load
 * does this after the game's migrations and before its world reads the save,
 * so that a save loads after the game added, removed, reordered or widened a
 * component's fields, with no migration and no new version. The world reads
 * the fitted save as exactly as it reads any other.
 *
 * Each field is matched by its name. A field the save and the game hold
 * alike is kept as it is, and one whose kind the game widened is converted.
 * A field only the save holds is dropped with its values, and one only the
 * game holds takes what a component of the game's given bare holds. The
 * fields are then in the game's order. A `transient` field has no values in
 * a save, so one that became or stopped being `transient` is dropped and
 * added.
 *
 * A field whose values the load can't fit without losing some, or without a
 * guess, is refused as `"component changed"`, and the refusal names the
 * migration that settles it.
 */
import { Data } from "effect";

import { bareField } from "./Ecs/component.ts";
import type { ComponentDef, FieldKind } from "./Ecs/component.ts";
import { readComponents, readSnapshot, writeSnapshot } from "./Ecs/contents.ts";
import type { SnapshotComponent } from "./Ecs/contents.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import { Contents } from "./Migrate.ts";

/**
 * One thing a load changed to fit a save of another build to the game's
 * components.
 *
 * @internal
 */
export type Change = Data.TaggedEnum<{
  /** A field the save doesn't hold, given what a component given bare holds. */
  FieldAdded: { readonly component: string; readonly field: string };
  /** A field the game no longer has, dropped with its values. */
  FieldDropped: { readonly component: string; readonly field: string };
  /** A field whose kind the game widened, with every value kept. */
  FieldWidened: {
    readonly component: string;
    readonly field: string;
    readonly from: FieldKind;
    readonly to: FieldKind;
  };
  /** A component whose fields the game holds in another order. */
  FieldsReordered: { readonly component: string };
}>;
const Change = Data.taggedEnum<Change>();

/**
 * The kinds a field of each kind widens to with every value it can hold kept
 * as it was: a whole number to a kind of a wider range, or to a float whose
 * significand holds all of it, 24 bits in an `f32` and 53 in an `f64`, and an
 * `f32` to an `f64`. An `entity` holds an id, which is no number to the game,
 * and a `json`, `ref` or `transient` field holds no number at all.
 */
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

/** A field's kind in words: `f64`, or `f64[4]` for a `Field.array` of four. */
const kindText = (kind: FieldKind, length: number | undefined): string =>
  length === undefined ? kind : `${kind}[${length}]`;

const refused = (component: string, message: string): SnapshotError =>
  new SnapshotError("component changed", message, component);

/**
 * What a load changes of a component a save lists to fit the game's
 * definition of it, in the order it makes them: the fields it drops, those it
 * widens, those it adds, and their order last. It throws the refusal of what
 * it can't fit.
 */
const changesOf = (saved: SnapshotComponent, def: ComponentDef): Change[] => {
  const component = def.name;
  const dropped: SnapshotComponent["fields"] = [];
  const widened: Change[] = [];
  // The fields the save and the game both hold, in the save's order.
  const kept: string[] = [];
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
    kept.push(was.name);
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
  const added = def.fields.filter((field) => !kept.includes(field));
  // A field gone and one come of the same kind: a rename, as far as a load
  // can tell, whose values a drop would lose. A transient field has none.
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
  const ordered = def.fields.filter((field) => kept.includes(field));
  return [
    ...dropped.map(({ name }) =>
      Change.FieldDropped({ component, field: name })
    ),
    ...widened,
    ...added.map((field) => Change.FieldAdded({ component, field })),
    ...(ordered.every((field, f) => field === kept[f])
      ? []
      : [Change.FieldsReordered({ component })]),
  ];
};

/** What a field holds in a component of the definition given bare. */
const bareValue = (def: ComponentDef, field: string): unknown => {
  const given = def.initial?.[field];
  return given === undefined ? bareField(def.schema[field]!) : given;
};

/** Makes one change to a save, with the edits of a migration. */
const apply = (save: Contents, def: ComponentDef, change: Change): void =>
  Change.$match(change, {
    FieldDropped: ({ field }) => {
      save.removeField(def, field);
    },
    // Each value fits the wider kind: the column is copied, value for value.
    FieldWidened: ({ field }) => {
      save.mapField(def, field, (value: unknown) => value);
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
 * What a load changed to fit a save to the game's components, in words, as
 * it warns of them.
 *
 * @internal
 */
export const described = (changes: readonly Change[]): string =>
  `The save's components differ from the game's, and the load fitted them: ${changes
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
      })
    )
    .join("; ")}.`;

/**
 * Fits a snapshot's components to the definitions the program has, which
 * `defOf` finds by name, and returns the snapshot fitted with what fitting it
 * changed. A snapshot none of whose components differs from its definition
 * is returned as it is, the same bytes, read no further than the list of its
 * components.
 *
 * It throws a `SnapshotError` for what it can't fit, and for a snapshot it
 * can't read. It leaves alone a component the program doesn't define, and
 * one stored another way, which the world refuses as it reads them.
 *
 * @internal
 */
export const conform = (
  bytes: Uint8Array,
  defOf: (name: string) => ComponentDef | undefined
): { readonly bytes: Uint8Array; readonly changes: readonly Change[] } => {
  const fits: (readonly [ComponentDef, readonly Change[]])[] = [];
  for (const saved of readComponents(bytes)) {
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
  if (fits.length === 0) {
    return { bytes, changes: [] };
  }
  const save = new Contents(readSnapshot(bytes));
  for (const [def, changes] of fits) {
    for (const change of changes) {
      apply(save, def, change);
    }
  }
  return {
    bytes: writeSnapshot(save.world),
    changes: fits.flatMap(([, changes]) => changes),
  };
};
