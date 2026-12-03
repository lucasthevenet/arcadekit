import { Data } from "effect";

import { bareField, kindText } from "./Ecs/component.ts";
import type { ComponentDef, FieldKind } from "./Ecs/component.ts";
import { readSnapshot, readStores, writeSnapshot } from "./Ecs/contents.ts";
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
  FieldAdded: { readonly component: string; readonly field: string };
  FieldDropped: { readonly component: string; readonly field: string };
  FieldWidened: {
    readonly component: string;
    readonly field: string;
    readonly from: FieldKind;
    readonly to: FieldKind;
  };
  FieldsReordered: { readonly component: string };
}>;
const Change = Data.taggedEnum<Change>();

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

const changesOf = (saved: SnapshotComponent, def: ComponentDef): Change[] => {
  const component = def.name;
  const dropped: SnapshotComponent["fields"] = [];
  const widened: Change[] = [];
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

const apply = (save: Contents, def: ComponentDef, change: Change): void =>
  Change.$match(change, {
    FieldDropped: ({ field }) => {
      save.removeField(def, field);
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
  for (const saved of readStores(bytes).components) {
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
