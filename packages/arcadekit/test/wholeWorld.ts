/**
 * A world that holds a field of every kind there is, in tables of several
 * shapes and in sparse sets, with an empty table, freed slots, a relation in
 * each storage, a singleton written and one only read: what a test of what a
 * world saves, hashes and shows reads. NaN, -0 and an undefined are among its
 * values.
 */
import { Schema } from "effect";

import { Component, World as EcsWorld } from "../src/Ecs/index.ts";
import type { Entity, RefCodec } from "../src/Ecs/index.ts";
import { Field } from "../src/index.ts";
import type { JsonValue } from "../src/index.ts";

const dates: RefCodec<Date> = {
  encode: (value) => value.toISOString(),
  decode: (data) => new Date(data as string),
};

/** A field of every kind there is, and each way a number field is given. */
const kinds = {
  single: Field.f32,
  double: Field.f64,
  signed: Field.i32,
  unsigned: Field.u32,
  short: Field.u16,
  byte: Field.u8,
  flag: Field.bool,
  other: Field.entity,
  note: Field.json<JsonValue>(null),
  when: Field.ref(dates, new Date(0)),
  born: Field.schema(Schema.Date, new Date(0)),
  handle: Field.transient<{ readonly id: number }>(),
  heights: Field.array(Field.f32, 3),
  counts: Field.array(Field.u16, 2),
};

export const Sheet = Component.define("ww/Sheet", kinds);
export const Body = Component.define("ww/Body", { x: Field.f32, y: Field.f64 });
export const Marked = Component.tag("ww/Marked");
export const Aura = Component.define("ww/Aura", kinds, { storage: "sparse" });
export const Chilled = Component.tag("ww/Chilled", { storage: "sparse" });
export const Follows = Component.relation("ww/Follows", {
  onTargetDespawn: "remove",
});
export const Orbits = Component.relation("ww/Orbits", {
  onTargetDespawn: "despawn",
  storage: "sparse",
  fields: { radius: Field.f32 },
});
/** Written: a world holds it. */
export const Score = Component.singleton(
  "ww/Score",
  kinds,
  sheetOf(0, undefined)
);
/** Only read: a world holds its initial value, as if it never had it. */
export const Rules = Component.singleton(
  "ww/Rules",
  { speed: Field.f32, names: Field.json<readonly string[]>([]) },
  { speed: 2, names: ["slow"] }
);

/** A value of every kind, the `n`th of a sequence: NaN, -0 and an undefined among them. */
export function sheetOf(n: number, other: Entity | undefined) {
  return {
    single: n === 1 ? Number.NaN : n + 0.5,
    double: n === 2 ? -0 : n * 1.25,
    signed: -n,
    unsigned: 3_000_000_000 + n,
    short: 60_000 + n,
    byte: 200 + n,
    flag: n % 2 === 1,
    other: (other ?? -1) as unknown as Entity.Ref,
    note: [{ n }, ["list", n], undefined, `text ${n}`, Number.NaN][
      n % 5
    ] as JsonValue,
    when: new Date(Date.UTC(2026, 0, 1 + n)),
    born: new Date(Date.UTC(2000, n % 12, 1)),
    handle: { id: n },
    heights: new Float32Array([n, -0, n === 3 ? Number.NaN : -n]),
    counts: new Uint16Array([n, 65_535]),
  };
}

/**
 * Contents less the value of each field named `handle`, the one name a
 * `transient` field has in the tests of what a moment shows: what a moment's
 * contents show of contents taken when it was captured.
 */
export const lessTransient = <
  C extends {
    readonly entities: readonly {
      readonly id: unknown;
      readonly components: Readonly<Record<string, object>>;
    }[];
    readonly singletons: Readonly<Record<string, object>>;
  },
>(
  contents: C
): C => {
  const less = (rows: Readonly<Record<string, object>>) =>
    Object.fromEntries(
      Object.entries(rows).map(([name, row]) => {
        const { handle: _, ...rest } = row as Record<string, unknown>;
        return [name, rest];
      })
    );
  return {
    ...contents,
    entities: contents.entities.map(({ components, id }) => ({
      id,
      components: less(components),
    })),
    singletons: less(contents.singletons),
  };
};

/** The world, made the same way every time, and the entities it holds. */
export const wholeWorld = () => {
  const world = new EcsWorld({ seed: 11 });
  const hub = world.spawn(Body.of({ x: 1, y: -0 }), Marked);
  const sheets = Array.from({ length: 4 }, (_, n) =>
    world.spawn(Sheet.of(sheetOf(n, hub)), Body.of({ x: n, y: n / 3 }))
  );
  const auras = Array.from({ length: 3 }, (_, n) =>
    world.spawn(
      Body.of({ x: -n, y: 0 }),
      Aura.of(sheetOf(n + 4, sheets[n])),
      Chilled
    )
  );
  const followers = Array.from({ length: 3 }, (_, n) =>
    world.spawn(
      Follows.of({ target: hub }),
      Orbits.of({ target: auras[n]!, radius: n + 0.5 })
    )
  );
  // An empty table: its entities spawned, and despawned again.
  const gone = Array.from({ length: 2 }, () =>
    world.spawn(Marked, Body.of({ x: 9, y: 9 }), Sheet)
  );
  for (const entity of gone) {
    world.despawn(entity);
  }
  // A slot freed among the others, and one used again.
  world.despawn(sheets[1]!);
  world.spawn(Body.of({ x: 5, y: 5 }));
  Object.assign(world.singleton(Score), sheetOf(7, followers[0]));
  // Read, and never written.
  void world.singleton(Rules).speed;
  world.random.next();
  return { world, hub, sheets, auras, followers };
};
