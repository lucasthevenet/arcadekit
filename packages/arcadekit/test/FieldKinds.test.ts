import { describe, expect, it } from "vitest";

import { FIELD_KINDS, isKept, isSaved } from "../src/Ecs/fieldKinds.ts";
import { Component, World as EcsWorld } from "../src/Ecs/index.ts";
import type { Entity, FieldDef, FieldKind } from "../src/Ecs/index.ts";
import { Field } from "../src/index.ts";

/**
 * A field of each kind, and two values it holds in turn. A kind added to
 * `FieldKind` is a compile error here until it has a field and its values,
 * and then the test of what each walk does runs it through every walk: the
 * hash, the snapshot, a moment, the contents and a difference of two
 * moments.
 */
const fields: {
  readonly [K in FieldKind]: readonly [
    FieldDef<unknown, unknown>,
    unknown,
    unknown,
  ];
} = {
  f32: [Field.f32, 1.5, Number.NaN],
  f64: [Field.f64, -0, 2.25],
  i32: [Field.i32, -3, 7],
  u32: [Field.u32, 3_000_000_000, 4],
  u16: [Field.u16, 60_000, 5],
  u8: [Field.u8, 200, 6],
  entity: [Field.entity, 5 as unknown as Entity.Ref, 9],
  json: [Field.json<string | null>(null), "text", null],
  ref: [
    Field.ref<Date>(
      {
        encode: (value) => value.toISOString(),
        decode: (data) => new Date(data as string),
      },
      new Date(0)
    ),
    new Date(Date.UTC(2026, 0, 1)),
    new Date(Date.UTC(2026, 11, 4)),
  ],
  transient: [Field.transient<{ readonly id: number }>(), { id: 1 }, { id: 2 }],
};

const kinds = Object.keys(FIELD_KINDS) as FieldKind[];

/**
 * What a field of each kind holds where no value is given to it, written out,
 * so that a change to a kind's `blank` shows here.
 */
const blanks: { readonly [K in FieldKind]: unknown } = {
  f32: 0,
  f64: 0,
  i32: 0,
  u32: 0,
  u16: 0,
  u8: 0,
  // No entity: 0 is the id of the first entity a world spawns.
  entity: -1,
  json: undefined,
  ref: undefined,
  transient: undefined,
};

/** A component of each storage with the one field, and a world that holds each. */
const holding = (kind: FieldKind) => {
  const [field, first] = fields[kind];
  const schema = { value: field };
  const Table = Component.define(`fk/${kind}/Table`, schema);
  const Sparse = Component.define(`fk/${kind}/Sparse`, schema, {
    storage: "sparse",
  });
  const Single = Component.singleton(`fk/${kind}/Single`, schema, {
    value: first,
  });
  const world = new EcsWorld({ seed: 3 });
  const entity = world.spawn(
    Table.of({ value: first }),
    Sparse.of({ value: first })
  );
  world.singleton(Single).value = first;
  const write = (value: unknown) => {
    world.set(entity, Table, { value });
    world.set(entity, Sparse, { value });
    world.singleton(Single).value = value;
  };
  return { Single, Sparse, Table, entity, world, write };
};

describe("the table of field kinds", () => {
  it("gives each kind a code of its own, and this test a field of each", () => {
    expect(kinds.toSorted()).toEqual(Object.keys(fields).toSorted());
    expect(new Set(kinds.map((kind) => FIELD_KINDS[kind].code)).size).toBe(
      kinds.length
    );
  });

  it.each(kinds)(
    "holds 0, no entity or undefined in a field of kind %s given no value, in a table and a sparse set",
    (kind) => {
      const [field, first] = fields[kind];
      const schema = { value: field };
      const Table = Component.define(`fk/${kind}/BlankTable`, schema);
      const Sparse = Component.define(`fk/${kind}/BlankSparse`, schema, {
        storage: "sparse",
      });
      const world = new EcsWorld();
      // A row that held a value, so that nothing holds its blank by luck.
      world.despawn(
        world.spawn(Table.of({ value: first }), Sparse.of({ value: first }))
      );
      // Past the compiler, as JavaScript or a cast gets there.
      const entity = world.spawn(Table.of({} as never), Sparse.of({} as never));
      expect(world.get(entity, Table)).toStrictEqual({ value: blanks[kind] });
      expect(world.get(entity, Sparse)).toStrictEqual({ value: blanks[kind] });
    }
  );

  it.each(kinds)(
    "is what each walk does with a field of kind %s, in a table, a sparse set and a singleton",
    (kind) => {
      const { Single, Sparse, Table, entity, world, write } = holding(kind);
      const then = {
        hash: world._fullHash(),
        saved: world.snapshot(),
        contents: world.contents(),
      };
      const moment = world._capture();
      write(fields[kind][2]);

      // The hash and a snapshot cover a field whose rules say they do.
      expect(world._fullHash() !== then.hash).toBe(
        FIELD_KINDS[kind].hashed !== "nothing"
      );
      expect(world.hash()).toBe(world._fullHash());
      const saved = world.snapshot();
      expect(
        saved.length === then.saved.length &&
          saved.every((byte, i) => byte === then.saved[i])
      ).toBe(!isSaved(kind));

      // A moment gives what the world held when it was captured, and its
      // contents show the field where the moment keeps a copy of it.
      expect(world._hashAt(moment)).toBe(then.hash);
      expect(world._snapshotAt(moment)).toEqual(then.saved);
      const past = world._contentsAt(moment);
      const shown = isKept(kind) ? { value: fields[kind][1] } : {};
      expect(past.entities).toEqual([
        {
          id: entity,
          components: { [Table.name]: shown, [Sparse.name]: shown },
        },
      ]);
      expect(past.singletons).toEqual({ [Single.component.name]: shown });
      expect(then.contents.entities[0]!.components[Table.name]).toEqual({
        value: fields[kind][1],
      });

      // A difference of the moment and one after the write lists the field
      // where the hash tells the two apart, as the contents show it.
      const sides = {
        before: shown,
        after: isKept(kind) ? { value: fields[kind][2] } : {},
      };
      const listed = FIELD_KINDS[kind].hashed !== "nothing";
      expect(world._differenceAt(moment, world._capture())).toEqual({
        added: [],
        removed: [],
        changed: listed
          ? [
              {
                id: entity,
                components: { [Table.name]: sides, [Sparse.name]: sides },
              },
            ]
          : [],
        singletons: listed ? { [Single.component.name]: sides } : {},
        stores: {},
      });

      // A load of the snapshot holds what it saved, and a rewind what the
      // moment kept, each as the world that wrote it hashes.
      const loaded = new EcsWorld();
      loaded.load(then.saved, [Table, Sparse, Single.component]);
      expect(loaded._fullHash()).toBe(then.hash);
      world._rewind(moment, []);
      expect(world._fullHash()).toBe(then.hash);
    }
  );
});
