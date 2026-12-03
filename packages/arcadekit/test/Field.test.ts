import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import {
  CommandBuffer,
  World as EcsWorld,
  SnapshotError,
  entityGeneration,
  entityIndex,
  readSnapshot,
  writeSnapshot,
} from "../src/Ecs/index.ts";
import type {
  ComponentDef,
  ComponentInput,
  ReadonlyColumn,
} from "../src/Ecs/index.ts";
import {
  App,
  Commands,
  Component,
  Entity,
  Field,
  Grid,
  Migrate,
  Plugin,
  Query,
  Save,
  Singleton,
  System,
  Timeline,
  Timer,
  World,
} from "../src/index.ts";
import type { JsonValue, RefCodec } from "../src/index.ts";

const dates: RefCodec<Date> = {
  encode: (value) => {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError("not a date");
    }
    return value.toISOString();
  },
  decode: (data) => {
    if (typeof data !== "string" || Number.isNaN(Date.parse(data))) {
      throw new TypeError(`"${String(data)}" is not a date`);
    }
    return new Date(data);
  },
};
const sets: RefCodec<Set<string>> = {
  encode: (value) => [...value].toSorted(),
  decode: (data) => new Set(data as string[]),
};

const Profile = Schema.Struct({
  name: Schema.String,
  level: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
  joined: Schema.Date,
  gold: Schema.BigInt,
  title: Schema.optional(Schema.String),
});
type Profile = typeof Profile.Type;

// Every kind of field that is not a number, in a table and in a sparse set.
const fields = {
  data: Field.json<JsonValue>(null),
  when: Field.ref(dates, new Date(0)),
  tags: Field.ref(sets, new Set()),
  profile: Field.schema(Profile, {
    name: "",
    level: 1,
    joined: new Date(0),
    gold: 0n,
  }),
  handle: Field.transient<{ readonly id: number }>(),
  hp: Field.i32,
};
const Card = Component.define("fld/Card", fields);
const Badge = Component.define("fld/Badge", fields, { storage: "sparse" });
const both = [Card, Badge] as ComponentDef[];

const card = (n: number) => ({
  data: [{ n }, ["list", n], n % 2 === 0 ? null : `text ${n}`][n % 3],
  when: new Date(Date.UTC(2026, 0, 1 + n)),
  tags: new Set([`t${n}`, "common"]),
  profile: {
    name: `hero ${n}`,
    level: 1 + (n % 99),
    joined: new Date(Date.UTC(2020, n % 12, 1)),
    gold: 10n ** 20n + BigInt(n),
    ...(n % 2 === 0 ? { title: "the bold" } : {}),
  },
  handle: { id: n },
  hp: n,
});

type Row = Omit<ReturnType<typeof card>, "handle"> & {
  readonly handle: { readonly id: number } | undefined;
};

const populated = (count = 9) => {
  const world = new EcsWorld({ seed: 1 });
  const entities: Entity[] = [];
  for (let n = 0; n < count; n++) {
    const entity = world.spawn(Card.of(card(n)));
    world.add(entity, Badge.of(card(n + 50)));
    entities.push(entity);
  }
  return { world, entities };
};

const reload = (world: EcsWorld, components = both): EcsWorld => {
  const copy = new EcsWorld();
  copy.load(world.snapshot(), components);
  return copy;
};

describe("a field that is not a number", () => {
  it("says where it is defined what kind it is: Field.ref takes a codec", () => {
    expect(() =>
      Component.define("fld/Bare", {
        // @ts-expect-error a bare ref says nothing about what saving does with it
        v: Field.ref<string>(),
      })
    ).not.toThrow();
    expect(Card.kinds).toEqual([
      "json",
      "ref",
      "ref",
      "ref",
      "transient",
      "i32",
    ]);
    expect(Card.codecs.map((codec) => codec !== undefined)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it("holds in a component given bare what it was made with, as its type says", () => {
    const Holder = Component.tag("fld/Holder", { requires: [Card, Badge] });
    const world = new EcsWorld();
    const added = world.spawn();
    world.add(added, Card);
    world.add(added, Badge);
    for (const entity of [
      world.spawn(Card, Badge),
      added,
      world.spawn(Holder),
    ]) {
      for (const def of both) {
        expect(world.get(entity, def)).toEqual({
          data: null,
          when: new Date(0),
          tags: new Set(),
          profile: { name: "", level: 1, joined: new Date(0), gold: 0n },
          handle: undefined,
          hp: 0,
        });
      }
    }
    expect(reload(world, [...both, Holder]).hash()).toBe(world.hash());

    const Named = Component.define("fld/Named", {
      name: Field.json<string>("nobody"),
    });
    const name = world.get(world.spawn(Named), Named)!.name;
    expectTypeOf(name).toEqualTypeOf<string>();
    expect(name).toBe("nobody");

    // A bool beside a json field is false, a boolean, in the bare value too.
    const flagged = { open: Field.bool, label: Field.json<string>("door") };
    const Gate = Component.define("fld/Gate", flagged);
    const Hatch = Component.define("fld/Hatch", flagged, { storage: "sparse" });
    const bare = { open: false, label: "door" };
    expect([Gate.initial, Hatch.initial]).toStrictEqual([bare, bare]);
    const Latch = Singleton.define("fld/Latch", flagged, Gate.initial!);
    const gates = new EcsWorld({ seed: 2 });
    const shut = gates.spawn();
    gates.add(shut, Gate);
    gates.add(shut, Hatch);
    for (const entity of [shut, gates.spawn(Gate, Hatch)]) {
      expect([gates.get(entity, Gate), gates.get(entity, Hatch)]).toStrictEqual(
        [bare, bare]
      );
    }
    const read: unknown[] = [];
    gates.view(Query.all(Gate, Hatch)).each((gate, hatch) => {
      read.push([gate.open, gate.label], [hatch.open, hatch.label]);
    });
    expect(read).toStrictEqual([
      [false, "door"],
      [false, "door"],
      [false, "door"],
      [false, "door"],
    ]);
    const latch = gates.singleton(Latch);
    expect([latch.open, latch.label]).toStrictEqual([false, "door"]);
    latch.label = "latch";

    const given = new EcsWorld({ seed: 2 });
    const kept = given.spawn();
    given.add(kept, Gate.of(bare));
    given.add(kept, Hatch.of(bare));
    given.spawn(Gate.of(bare), Hatch.of(bare));
    given.singleton(Latch).label = "latch";
    expect(gates.hash()).toBe(given.hash());
    const loaded = reload(gates, [Gate, Hatch, Latch.component]);
    expect(loaded.hash()).toBe(gates.hash());
    expect(loaded.get(shut, Hatch)).toStrictEqual(bare);
    expect(loaded.singleton(Latch).open).toBe(false);
  });

  it("is told where it is made what a component given bare holds", () => {
    expect(() =>
      Component.define("fld/Untold", {
        // @ts-expect-error a json field is given what a bare component holds
        name: Field.json<string>(),
        // @ts-expect-error a ref field is given what a bare component holds
        when: Field.ref(dates),
        // @ts-expect-error a schema field is given what a bare component holds
        born: Field.schema(Schema.Date),
      })
    ).not.toThrow();
  });

  it("is saved and loaded as what it held, or not at all when it is transient", () => {
    const { entities, world } = populated();
    const copy = reload(world);
    for (const def of both) {
      for (const [n, entity] of entities.entries()) {
        const then = world.get(entity, def) as Row;
        const now = copy.get(entity, def) as Row;
        expect(now.data).toEqual(then.data);
        expect(now.when).toEqual(then.when);
        expect(now.when).toBeInstanceOf(Date);
        expect(now.tags).toEqual(then.tags);
        expect(now.tags).toBeInstanceOf(Set);
        expect(now.profile).toEqual(then.profile);
        expect(now.profile.joined).toBeInstanceOf(Date);
        expect(typeof now.profile.gold).toBe("bigint");
        expect(now.hp).toBe(then.hp);
        // Not saved: the loaded world has to make its handles again.
        expect(then.handle).toEqual({ id: def === Card ? n : n + 50 });
        expect(now.handle).toBeUndefined();
      }
    }
  });

  it("is hashed as it is saved: a loaded world hashes the same", () => {
    const { world } = populated();
    expect(reload(world).hash()).toBe(world.hash());
    // And a loaded world saves to the same bytes again.
    expect(reload(world).snapshot()).toEqual(world.snapshot());
  });

  it("changes the hash when it changes, unless it is transient", () => {
    const { entities, world } = populated(5);
    const base = world.hash();
    const seen = new Set([base]);
    const changes: Record<string, unknown> = {
      data: { other: true },
      when: new Date(0),
      tags: new Set(["x"]),
      profile: { ...card(0).profile, level: 42 },
      hp: -1,
    };
    for (const def of both) {
      for (const entity of entities) {
        const original = world.get(entity, def)!;
        for (const [field, value] of Object.entries(changes)) {
          world.set(entity, def, { [field]: value });
          const changed = world.hash();
          expect(changed, `${def.name}.${field}`).not.toBe(base);
          seen.add(changed);
          world.set(entity, def, { [field]: original[field] });
          expect(world.hash(), `${def.name}.${field} restored`).toBe(base);
        }
        world.set(entity, def, { handle: { id: 999 } });
        expect(world.hash(), `${def.name}.handle`).toBe(base);
        world.set(entity, def, { handle: undefined });
        expect(world.hash(), `${def.name}.handle`).toBe(base);
      }
    }
    expect(seen.size).toBe(1 + both.length * entities.length * 5);
  });

  it("hashes a ref field by what its codec makes of it, not by which object it is", () => {
    const hashWith = (tags: Set<string>, when: Date): number => {
      const world = new EcsWorld();
      world.spawn(Card.of({ ...card(1), tags, when }));
      return world.hash();
    };
    const base = hashWith(new Set(["a", "b"]), new Date(5));
    // Another Set with the same members, added in another order.
    expect(hashWith(new Set(["b", "a"]), new Date(5))).toBe(base);
    expect(hashWith(new Set(["a", "c"]), new Date(5))).not.toBe(base);
    expect(hashWith(new Set(["a", "b"]), new Date(6))).not.toBe(base);
  });

  it("keeps a transient field through a transaction, like any other", () => {
    const { entities, world } = populated(3);
    const handle = world.get(entities[0]!, Card)!.handle;
    world.begin();
    world.set(entities[0]!, Card, { handle: { id: 7 } });
    world.view(Query.all(Card).pipe(Query.writes(Card))).each((row) => {
      row.handle = undefined;
      row.data = "gone";
    });
    world.rollback();
    expect(world.get(entities[0]!, Card)!.handle).toBe(handle);
    expect(world.get(entities[1]!, Card)!.data).toEqual(card(1).data);
  });

  it("is part of what its component is: a snapshot does not load into another kind", () => {
    const { world } = populated(2);
    const bytes = world.snapshot();
    const retyped = (data: ComponentDef) => {
      try {
        new EcsWorld().load(bytes, [data, Badge]);
      } catch (error) {
        return error as SnapshotError;
      }
    };
    const transient = retyped(
      Component.define("fld/Card", { ...fields, data: Field.transient() })
    );
    expect(transient!.problem).toBe("component changed");
    expect(transient!.message).toContain("data: json");
    expect(transient!.message).toContain("data: transient");
    expect(
      retyped(
        Component.define("fld/Card", {
          ...fields,
          handle: Field.json<JsonValue>(null),
        })
      )!.problem
    ).toBe("component changed");
    expect(
      retyped(
        Component.define("fld/Card", {
          ...fields,
          data: Field.ref(dates, new Date(0)),
        })
      )!.problem
    ).toBe("component changed");
  });

  it("refuses a snapshot when a codec or a schema will not take a value, naming the field and saying why", () => {
    const refused = (
      change: Record<string, unknown>,
      def: ComponentDef = Card
    ) => {
      const { entities, world } = populated(3);
      world.set(entities[1]!, def, change);
      try {
        world.snapshot();
      } catch (error) {
        return error as SnapshotError;
      }
    };
    const date = refused({ when: new Date(Number.NaN) })!;
    expect(date).toBeInstanceOf(SnapshotError);
    expect(date.problem).toBe("cannot be saved");
    expect(date.component).toBe("fld/Card");
    expect(date.message).toBe(
      '"fld/Card.when" holds a value its codec refuses: not a date'
    );
    // A level the schema does not allow, which the compiler cannot see.
    const level = refused({ profile: { ...card(1).profile, level: 100 } })!;
    expect(level.problem).toBe("cannot be saved");
    expect(level.message).toMatch(
      /^"fld\/Card\.profile" holds a value its codec refuses: Expected a value between 1 and 99/
    );
    expect(refused({ when: "yesterday" }, Badge)!.message).toContain(
      '"fld/Badge.when"'
    );
    expect(refused({ hp: 5 })).toBeUndefined();
  });

  it("refuses to load a value its codec will not take back, and names the field", () => {
    // Saved with one codec for `when`, loaded with one that wants a number.
    const strict: RefCodec<Date> = {
      encode: (value) => value.getTime(),
      decode: (data) => {
        if (typeof data !== "number") {
          throw new TypeError("a date is saved as a number here");
        }
        return new Date(data);
      },
    };
    const Changed = Component.define("fld/Card", {
      ...fields,
      when: Field.ref(strict, new Date(0)),
    });
    const { world } = populated(2);
    let error: unknown;
    try {
      new EcsWorld().load(world.snapshot(), [Changed, Badge]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(SnapshotError);
    expect((error as SnapshotError).problem).toBe("component changed");
    expect((error as SnapshotError).component).toBe("fld/Card");
    expect((error as SnapshotError).message).toBe(
      '"fld/Card.when" has a codec that refuses a value the snapshot holds: a date is saved as a number here'
    );
  });

  it("refuses a snapshot whose JSON is damaged, as damaged and not as a changed component", () => {
    const Note = Component.define("fld/Note", {
      v: Field.json<JsonValue>(null),
    });
    const world = new EcsWorld();
    world.spawn(Note.of({ v: { key: "value" } }));
    const bytes = world.snapshot();
    const text = new TextEncoder().encode('{"key":"value"}');
    const at = bytes.findIndex((_, i) =>
      text.every((byte, k) => bytes[i + k] === byte)
    );
    expect(at).toBeGreaterThan(0);
    // The opening brace becomes a letter: still text, no longer JSON.
    bytes[at] = 0x78;
    let error: unknown;
    try {
      new EcsWorld().load(bytes, [Note]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(SnapshotError);
    expect((error as SnapshotError).problem).toBe("corrupt");
    expect((error as SnapshotError).message).toMatch(/is not JSON/);
  });

  it("saves plain data in a json field as JSON does: what comes back is what JSON makes of it", () => {
    const world = new EcsWorld();
    const Note = Component.define("fld/Note", {
      v: Field.json<JsonValue>(null),
    });
    const values: JsonValue[] = [
      { a: 1, b: [true, null, "x", { c: [] }] },
      [],
      {},
      [[[]]],
      "text",
      0,
      -0,
      Number.NaN,
      12n,
      undefined,
      null,
      // Not plain data, and JSON's own rules apply: the date becomes text,
      // the undefined member is dropped, and NaN inside becomes null.
      // @ts-expect-error A Date is not JSON, nor is an undefined member.
      { when: new Date(0), gone: undefined, bad: Number.NaN },
    ];
    const entities = values.map((v) => world.spawn(Note.of({ v })));
    const copy = new EcsWorld();
    copy.load(world.snapshot(), [Note]);
    const back = entities.map((entity) => copy.get(entity, Note)!.v);
    expect(back.slice(0, 11)).toEqual(values.slice(0, 11));
    expect(Object.is(back[6], -0)).toBe(true);
    expect(back[11]).toEqual({ when: "1970-01-01T00:00:00.000Z", bad: null });
    // The hash is of the saved form, so it agrees all the same.
    expect(copy.hash()).toBe(world.hash());
  });
});

describe("a bool field", () => {
  const Door = Component.define("fld/Door", {
    open: Field.bool,
    label: Field.json<string>(""),
  });
  const Lever = Singleton.define(
    "fld/Lever",
    { pulled: Field.bool, pulls: Field.u8 },
    { pulled: true, pulls: 1 }
  );

  it("reads and writes true and false, and is false in a component spawned bare", () => {
    const world = new EcsWorld();
    const bare = world.spawn(Door);
    const front = world.spawn(Door.of({ open: true, label: "front" }));
    expect(world.get(bare, Door)).toEqual({ open: false, label: "" });
    expect(world.get(front, Door)).toEqual({ open: true, label: "front" });
    expectTypeOf(world.get(bare, Door)!.open).toEqualTypeOf<boolean>();

    world.set(front, Door, { open: false });
    expect(world.get(front, Door)!.open).toBe(false);
    const doors = world.view(Query.all(Door).pipe(Query.writes(Door)));
    const read: unknown[] = [];
    doors.each((door) => {
      expectTypeOf(door.open).toEqualTypeOf<boolean>();
      read.push(door.open);
      door.open = !door.open;
    });
    expect(read).toEqual([false, false]);
    expect(world.get(bare, Door)).toEqual({ open: true, label: "" });
    expect(world.get(front, Door)).toEqual({ open: true, label: "front" });

    const lever = world.singleton(Lever);
    expect([lever.pulled, lever.pulls]).toEqual([true, 1]);
    lever.pulled = false;
    expect(lever.pulled).toBe(false);
    // What a tool reads of the world, as `app.inspect()` gives it.
    expect(world.contents().entities[0]!.components["fld/Door"]).toEqual({
      open: true,
      label: "",
    });
    expect(world.contents().singletons["fld/Lever"]).toEqual({
      pulled: false,
      pulls: 1,
    });

    // Only compiled: a number is no boolean.
    const numbers = (): void => {
      // @ts-expect-error a bool field is given true or false
      Door.of({ open: 1, label: "back" });
      // @ts-expect-error in set, too
      world.set(front, Door, { open: 0 });
      doors.each((door) => {
        // @ts-expect-error and in each
        door.open = 1;
      });
    };
    void numbers;
  });

  it("refuses an assignment where it is only read, and is put back by a rollback", () => {
    const world = new EcsWorld();
    const door = world.spawn(Door.of({ open: true, label: "front" }));
    expect(() =>
      world.view(Query.all(Door)).each((read) => {
        (read as { open: boolean }).open = false;
      })
    ).toThrow(
      /"fld\/Door\.open" was assigned to through a query that only reads/
    );
    world.begin();
    world.view(Query.all(Door).pipe(Query.writes(Door))).each((written) => {
      written.open = false;
    });
    expect(world.get(door, Door)!.open).toBe(false);
    world.rollback();
    expect(world.get(door, Door)!.open).toBe(true);
  });

  it("is handed to eachChunk as its column, a Uint8Array of 0 for false and 1 for true", () => {
    const world = new EcsWorld();
    const doors = [true, false, true].map((open) =>
      world.spawn(Door.of({ open, label: "" }))
    );
    world
      .view(Query.all(Door).pipe(Query.writes(Door)))
      .eachChunk((start, end, door) => {
        expectTypeOf(door.open).toEqualTypeOf<Uint8Array>();
        expect(door.open).toBeInstanceOf(Uint8Array);
        expect(Array.from(door.open.subarray(start, end))).toEqual([1, 0, 1]);
        door.open[start + 1] = 1;
      });
    expect(doors.map((door) => world.get(door, Door)!.open)).toEqual([
      true,
      true,
      true,
    ]);
    world.view(Query.all(Door)).eachChunk((start, _end, door) => {
      expectTypeOf(door.open[start]).toEqualTypeOf<number | undefined>();
    });
  });

  it("is saved and hashed as a u8 of 0 and 1, so a save of either kind loads as the other", () => {
    const Switch = Component.define("fld/Switch", { on: Field.bool });
    const SwitchU8 = Component.define("fld/Switch", { on: Field.u8 });
    const world = new EcsWorld({ seed: 3 });
    const entities = [true, false, true].map((on) =>
      world.spawn(Switch.of({ on }))
    );
    const asU8 = new EcsWorld({ seed: 3 });
    for (const on of [1, 0, 1]) {
      asU8.spawn(SwitchU8.of({ on }));
    }
    expect(world.snapshot()).toEqual(asU8.snapshot());
    expect(world.hash()).toBe(asU8.hash());

    const loaded = new EcsWorld();
    loaded.load(world.snapshot(), [Switch]);
    expect(entities.map((entity) => loaded.get(entity, Switch)!.on)).toEqual([
      true,
      false,
      true,
    ]);
    expect(loaded.hash()).toBe(world.hash());
    world.set(entities[1]!, Switch, { on: true });
    expect(world.hash()).not.toBe(loaded.hash());

    // Loaded with no migration, either way.
    const fromU8 = new EcsWorld();
    fromU8.load(asU8.snapshot(), [Switch]);
    expect(entities.map((entity) => fromU8.get(entity, Switch)!.on)).toEqual([
      true,
      false,
      true,
    ]);
    expect(fromU8.hash()).toBe(asU8.hash());
    const toU8 = new EcsWorld();
    toU8.load(loaded.snapshot(), [SwitchU8]);
    expect(entities.map((entity) => toU8.get(entity, SwitchU8)!.on)).toEqual([
      1, 0, 1,
    ]);
  });

  it("refuses a save that holds a number other than 0 or 1 where a bool field is now, as a changed component", () => {
    const counts = { on: Field.u8, label: Field.json<string>("") };
    const flags = { on: Field.bool, label: Field.json<string>("") };
    const Count = Component.define("fld/Switch", counts);
    const SparseCount = Component.define("fld/Toggle", counts, {
      storage: "sparse",
    });
    const LeverCount = Singleton.define(
      "fld/Lever",
      { pulled: Field.u8, pulls: Field.u8 },
      { pulled: 0, pulls: 0 }
    );
    const refused = (save: (world: EcsWorld) => void, def: ComponentDef) => {
      const world = new EcsWorld();
      save(world);
      try {
        new EcsWorld().load(world.snapshot(), [def]);
      } catch (error) {
        return error as SnapshotError;
      }
    };

    const count = refused(
      (world) => {
        for (const on of [0, 1, 7]) {
          world.spawn(Count.of({ on, label: "" }));
        }
      },
      Component.define("fld/Switch", flags)
    )!;
    expect(count).toBeInstanceOf(SnapshotError);
    expect(count.problem).toBe("component changed");
    expect(count.component).toBe("fld/Switch");
    expect(count.message).toBe(
      '"fld/Switch.on" is a Field.bool, and the snapshot holds 7 there, which is neither false nor true: the field was a number when the snapshot was taken. A migration\'s mapField turns its numbers into true and false.'
    );
    const sparse = refused(
      (world) => {
        world.spawn(SparseCount.of({ on: 2, label: "" }));
      },
      Component.define("fld/Toggle", flags, { storage: "sparse" })
    )!;
    expect(sparse.problem).toBe("component changed");
    expect(sparse.message).toMatch(/^"fld\/Toggle\.on" is a Field\.bool/);
    const single = refused((world) => {
      world.singleton(LeverCount).pulled = 255;
    }, Lever.component)!;
    expect(single.problem).toBe("component changed");
    expect(single.message).toMatch(/^"fld\/Lever\.pulled" is a Field\.bool/);

    // A count of only 0 and 1 is what a bool holds, and loads as one.
    expect(
      refused(
        (world) => {
          world.spawn(Count.of({ on: 1, label: "" }));
        },
        Component.define("fld/Switch", flags)
      )
    ).toBeUndefined();
  });

  it("refuses to save a number other than 0 or 1 written to its column, so that no save it makes is refused", () => {
    const world = new EcsWorld();
    const doors = [0, 1].map(() => world.spawn(Door));
    world
      .view(Query.all(Door).pipe(Query.writes(Door)))
      .eachChunk((start, _end, door) => {
        door.open[start + 1] = 4;
      });
    expect(world.get(doors[1]!, Door)!.open).toBe(true);
    let error: unknown;
    try {
      world.snapshot();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(SnapshotError);
    expect((error as SnapshotError).problem).toBe("cannot be saved");
    expect((error as SnapshotError).component).toBe("fld/Door");
    expect((error as SnapshotError).message).toBe(
      '"fld/Door.open" is a Field.bool, and holds 4, which a snapshot takes for neither false nor true: write 0 or 1 to its column.'
    );
    world.set(doors[1]!, Door, { open: true });
    expect(() => world.snapshot()).not.toThrow();
  });
});

describe("an entity field", () => {
  const Aim = Component.define("fld/Aim", {
    target: Field.entity,
    n: Field.u8,
  });
  const Lock = Component.define(
    "fld/Lock",
    { target: Field.entity, n: Field.u8 },
    { storage: "sparse" }
  );
  // Beside a json field, a bare component is the value its fields make.
  const Quest = Component.define("fld/Quest", {
    target: Field.entity,
    name: Field.json<string>(""),
  });
  const Aimer = Component.tag("fld/Aimer", { requires: [Aim, Lock, Quest] });
  const Mark = Component.tag("fld/Mark");
  // Past the compiler, as JavaScript or a cast gets there.
  const Aimed = Singleton.define(
    "fld/Aimed",
    { target: Field.entity },
    {} as never
  );
  const pointing = [Aim, Lock, Quest] as ComponentDef[];
  const defs = [...pointing, Aimer, Mark, Aimed.component];

  /** What `world.live` makes of each entity field an entity has. */
  const live = (world: EcsWorld, entity: Entity): (Entity | undefined)[] =>
    pointing
      .filter((def) => world.has(entity, def))
      .map((def) =>
        world.live(
          (world.get(entity, def) as { readonly target: Entity.Ref }).target
        )
      );
  /** What it makes of them where each points at no entity. */
  const nowhere = (world: EcsWorld, entity: Entity): undefined[] =>
    pointing.filter((def) => world.has(entity, def)).map(() => undefined);
  /** Points every entity field of the world at `target`, through a loop. */
  const aimAll = (world: EcsWorld, target: Entity): void => {
    for (const def of [Aim, Lock, Quest]) {
      world
        .view(Query.all(def).pipe(Query.writes(def)))
        .each((row: { target: Entity.Ref }) => {
          row.target = target;
        });
    }
  };

  it("points at no entity in a component given bare, though the world's first entity is alive", () => {
    const world = new EcsWorld();
    const first = world.spawn(Mark);
    expect([entityIndex(first), entityGeneration(first)]).toEqual([0, 0]);
    const aimer = world.spawn(Aim);
    expect(world.live(world.get(aimer, Aim)!.target)).toBeUndefined();

    const spawned = world.spawn(Aim, Lock, Quest);
    expect(live(world, spawned), "spawned bare").toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const added = world.spawn(Mark);
    world.add(added, Aim);
    world.add(added, Lock);
    world.add(added, Quest);
    expect(live(world, added), "added bare").toStrictEqual(
      nowhere(world, added)
    );
    const left = world.spawn(
      Aim.of({ n: 1 } as never),
      Lock.of({ n: 1 } as never),
      Quest.of({ name: "left" } as never)
    );
    expect(
      live(world, left),
      "spawned with a value that leaves it out"
    ).toStrictEqual(nowhere(world, left));
    const over = world.spawn(
      Aim.of({ target: first, n: 1 }),
      Lock.of({ target: first, n: 1 }),
      Quest.of({ target: first, name: "over" })
    );
    world.add(over, Aim.of({ n: 2 } as never));
    world.add(over, Lock.of({ n: 2 } as never));
    world.add(over, Quest.of({ name: "over" } as never));
    expect(
      live(world, over),
      "added again with a value that leaves it out"
    ).toStrictEqual(nowhere(world, over));
    const required = world.spawn(Aimer);
    expect(live(world, required), "filled in at a spawn").toStrictEqual(
      nowhere(world, required)
    );
    const requiredLater = world.spawn(Mark);
    world.add(requiredLater, Aimer);
    expect(live(world, requiredLater), "filled in at an add").toStrictEqual(
      nowhere(world, requiredLater)
    );
    const commands = new CommandBuffer(world);
    const queued = commands.spawn(Aim, Lock, Quest);
    commands.apply();
    expect(live(world, queued), "spawned through commands").toStrictEqual(
      nowhere(world, queued)
    );
    expect(
      world.live(world.singleton(Aimed).target),
      "a singleton whose initial leaves it out"
    ).toBeUndefined();
    // Rows that pointed at another entity, given out again, and the rows of
    // a table grown past them.
    const other = world.spawn(Mark);
    const held = Array.from({ length: 20 }, (_, n) =>
      world.spawn(
        Aim.of({ target: other, n }),
        Lock.of({ target: other, n }),
        Quest.of({ target: other, name: "held" })
      )
    );
    for (const entity of held) {
      world.despawn(entity);
    }
    const again = Array.from({ length: 40 }, () =>
      world.spawn(Aim, Lock, Quest)
    );
    expect(
      again.map((entity) => live(world, entity)),
      "in a row given out again, or one a table grew"
    ).toStrictEqual(again.map((entity) => nowhere(world, entity)));

    // Saved, loaded, put back to a snapshot and rewound.
    const bare = [
      aimer,
      spawned,
      added,
      left,
      over,
      required,
      requiredLater,
      queued,
      ...again,
    ];
    const none = bare.map((entity) => nowhere(world, entity));
    expect(bare.map((entity) => live(world, entity))).toStrictEqual(none);
    const bytes = world.snapshot();
    const loaded = new EcsWorld();
    loaded.load(bytes, defs);
    expect(loaded.isAlive(first)).toBe(true);
    expect(
      bare.map((entity) => live(loaded, entity)),
      "loaded"
    ).toStrictEqual(none);
    expect(loaded.hash()).toBe(world.hash());
    // A migration that maps each field to what it held.
    const contents = readSnapshot(bytes);
    const save = new Migrate.Contents(contents);
    for (const def of pointing) {
      save.mapField(def, "target", (id: Entity.Ref) => id);
    }
    const migrated = new EcsWorld();
    migrated.load(writeSnapshot(contents), defs);
    expect(
      bare.map((entity) => live(migrated, entity)),
      "migrated"
    ).toStrictEqual(none);
    const moment = world._capture();
    aimAll(world, first);
    expect(live(world, spawned)).toStrictEqual([first, first, first]);
    world._rewind(moment, []);
    expect(
      bare.map((entity) => live(world, entity)),
      "rewound"
    ).toStrictEqual(none);
    aimAll(world, first);
    world.restore(bytes);
    expect(
      bare.map((entity) => live(world, entity)),
      "restored"
    ).toStrictEqual(none);
  });

  it("takes Entity.none in a value, the id a bare component holds", () => {
    const Aiming = Singleton.define(
      "fld/Aiming",
      { target: Field.entity },
      { target: Entity.none }
    );
    const make = (...aim: ComponentInput[]): EcsWorld => {
      const world = new EcsWorld();
      world.spawn(Mark);
      world.spawn(...aim);
      return world;
    };
    const named = make(Aim.of({ target: Entity.none, n: 0 }));
    const bare = make(Aim);
    const aimer = named.view(Query.all(Aim)).entities()[0]!;

    expect(named.live(named.get(aimer, Aim)!.target)).toBeUndefined();
    expect(named.isAlive(Entity.none)).toBe(false);
    expect(named.live(named.singleton(Aiming).target)).toBeUndefined();
    expect(named.get(aimer, Aim)).toStrictEqual(bare.get(aimer, Aim));
    expect(named.hash()).toBe(bare.hash());
  });
});

describe("a field that holds an object", () => {
  it("holds in a json field only what JSON holds, refused where the field is made", () => {
    const Notes = Component.define("fld/Notes", {
      tags: Field.json<{ tags: string[] }>({ tags: [] }),
      // @ts-expect-error A Date comes back from JSON as text: it is a ref.
      when: Field.json<Date>(new Date()),
      // @ts-expect-error A Map comes back from JSON as an empty object.
      counts: Field.json<Map<string, number>>(new Map()),
      // @ts-expect-error JSON cannot write a function at all.
      call: Field.json<() => void>(() => {}),
    });
    expect(Notes.kinds).toEqual(["json", "json", "json", "json"]);
  });

  it("is read-only where it is read, and replaced with set", () => {
    const Tagged = Component.define("fld/Tagged", {
      tags: Field.json<{ tags: string[] }>({ tags: [] }),
      labels: Field.ref(sets, new Set()),
    });
    const world = new EcsWorld();
    const entity = world.spawn(
      Tagged.of({ tags: { tags: ["a"] }, labels: new Set(["x"]) })
    );
    // Only compiled: run, each line would change the stored value where no
    // change query sees it and no rollback undoes it.
    const inPlace = (): void => {
      const read = world.get(entity, Tagged);
      if (read === undefined) return;
      // @ts-expect-error The array is read-only.
      read.tags.tags.push("b");
      // @ts-expect-error So is each of its elements.
      read.tags.tags[0] = "b";
      // @ts-expect-error A set read back is a ReadonlySet.
      read.labels.add("y");
      world.view(Query.all(Tagged).pipe(Query.writes(Tagged))).each((row) => {
        // @ts-expect-error In a query, too.
        row.tags.tags.push("b");
        // @ts-expect-error In a query, too.
        row.labels.add("y");
      });
    };
    void inPlace;

    world.set(entity, Tagged, {
      tags: { tags: ["a", "b"] },
      labels: new Set(["x", "y"]),
    });
    expect(world.get(entity, Tagged)?.tags).toEqual({ tags: ["a", "b"] });
    expect(world.get(entity, Tagged)?.labels).toEqual(new Set(["x", "y"]));
    // In a query, a field is assigned whole.
    world.view(Query.all(Tagged).pipe(Query.writes(Tagged))).each((row) => {
      row.tags = { tags: [...row.tags.tags, "c"] };
      row.labels = new Set([...row.labels, "z"]);
    });
    expect(world.get(entity, Tagged)?.tags).toEqual({ tags: ["a", "b", "c"] });
    expect(world.get(entity, Tagged)?.labels).toEqual(new Set(["x", "y", "z"]));
  });
});

describe("an array field", () => {
  const SIDE = 101;
  const Ground = Singleton.define(
    "fld/Ground",
    { heights: Field.array(Field.f64, SIDE * SIDE), version: Field.u32 },
    { heights: new Float64Array(SIDE * SIDE), version: 0 }
  );
  const Cooldowns = Component.define("fld/Cooldowns", {
    left: Field.array(Field.f32, 4),
    slot: Field.u8,
  });
  const Stacks = Component.define(
    "fld/Stacks",
    { of: Field.array(Field.u8, 3) },
    { storage: "sparse" }
  );
  const Mark = Component.tag("fld/Mark");
  const cooldowns = (...left: number[]) => Float32Array.from(left);
  /** A slope: each row of the ground a quarter higher than the last. */
  const slope = () =>
    Float64Array.from(
      { length: SIDE * SIDE },
      (_, i) => (i % SIDE) * 0.25 - 3.5
    );

  it("is made of one of the number field types and a length of at least one", () => {
    expect(Field.array(Field.u16, 2)).toEqual({ kind: "u16", length: 2 });
    expect(() => Field.array(Field.bool as never, 2)).toThrow(
      /takes one of the number field types.*"bool"/
    );
    expect(() => Field.array(Field.entity as never, 2)).toThrow(
      /takes one of the number field types.*"entity"/
    );
    for (const length of [0, -1, 1.5, Number.NaN]) {
      expect(() => Field.array(Field.f64, length)).toThrow(
        /a whole number of at least 1/
      );
    }
    // Only compiled: no field but a number field makes an array.
    const others = (): void => {
      // @ts-expect-error a bool is no number field
      Field.array(Field.bool, 2);
      // @ts-expect-error nor is a json field
      Field.array(Field.json<number>(0), 2);
    };
    void others;
  });

  it("holds zeros where it is not given, and a copy of what it was given", () => {
    const world = new EcsWorld();
    const given = cooldowns(1, 2, 3, 4);
    const armed = world.spawn(Cooldowns.of({ left: given, slot: 2 }));
    const bare = world.spawn(Cooldowns);
    given[0] = 99;
    expect(world.get(armed, Cooldowns)).toEqual({
      left: cooldowns(1, 2, 3, 4),
      slot: 2,
    });
    expect(world.get(bare, Cooldowns)).toEqual({
      left: cooldowns(0, 0, 0, 0),
      slot: 0,
    });
    expectTypeOf(
      world.get(armed, Cooldowns)!.left
    ).toEqualTypeOf<Float32Array>();
    // What `get` returns is a copy.
    world.get(armed, Cooldowns)!.left[1] = 50;
    expect(world.get(armed, Cooldowns)!.left[1]).toBe(2);

    world.add(bare, Stacks.of({ of: Uint8Array.of(1, 2, 3) }));
    world.add(armed, Stacks);
    expect(world.get(bare, Stacks)!.of).toEqual(Uint8Array.of(1, 2, 3));
    expect(world.get(armed, Stacks)!.of).toEqual(Uint8Array.of(0, 0, 0));

    const ground = world.singleton(Ground);
    expect(ground.heights).toBeInstanceOf(Float64Array);
    expect(ground.heights.length).toBe(SIDE * SIDE);
    expect(ground.heights.every((height) => height === 0)).toBe(true);
    // A singleton's numbers are the world's own, the same array each read.
    expect(world.singleton(Ground).heights).toBe(ground.heights);
    // A tool reads a copy.
    expect(world.contents().singletons["fld/Ground"]).toEqual({
      heights: new Float64Array(SIDE * SIDE),
      version: 0,
    });
  });

  it("throws, naming the field, when given another number of numbers", () => {
    const world = new EcsWorld();
    const entity = world.spawn(Cooldowns);
    expect(() =>
      world.spawn(Cooldowns.of({ left: cooldowns(1, 2), slot: 0 }))
    ).toThrow(
      /"fld\/Cooldowns\.left" is a Field\.array of 4 numbers, and was given 2 of them/
    );
    expect(() =>
      world.set(entity, Cooldowns, { left: cooldowns(1, 2, 3, 4, 5) })
    ).toThrow(/of 4 numbers, and was given 5 of them/);
    expect(() =>
      world
        .view(Query.all(Cooldowns).pipe(Query.writes(Cooldowns)))
        .each((row) => {
          row.left = cooldowns(1);
        })
    ).toThrow(
      /"fld\/Cooldowns\.left" is a Field\.array of 4 numbers, and was given 1 of them/
    );
    expect(() => {
      world.singleton(Ground).heights = new Float64Array(3);
    }).toThrow(/"fld\/Ground\.heights" is a Field\.array of 10201 numbers/);
    expect(world.get(entity, Cooldowns)!.left).toEqual(cooldowns(0, 0, 0, 0));
  });

  it("keeps each entity's numbers as others leave its table, as it moves to another, and as the table grows", () => {
    const world = new EcsWorld();
    const entities = Array.from({ length: 40 }, (_, n) =>
      world.spawn(
        Cooldowns.of({ left: cooldowns(n, n + 0.5, -n, n * 2), slot: n })
      )
    );
    const sparse = entities.map((entity, n) => {
      world.add(entity, Stacks.of({ of: Uint8Array.of(n, n + 1, n + 2) }));
      return entity;
    });
    // The first leaves: the last entity's row moves into its place.
    world.despawn(entities[0]!);
    world.remove(sparse[1]!, Stacks);
    // Every third moves to the table of Cooldowns and Mark.
    for (let n = 3; n < 40; n += 3) {
      world.add(entities[n]!, Mark);
    }
    for (let n = 1; n < 40; n++) {
      expect(world.get(entities[n]!, Cooldowns)).toEqual({
        left: cooldowns(n, n + 0.5, -n, n * 2),
        slot: n,
      });
      expect(world.get(entities[n]!, Stacks)?.of).toEqual(
        n === 1 ? undefined : Uint8Array.of(n, n + 1, n + 2)
      );
    }
  });

  it("is written in place through each, and through eachChunk as its column, row after row", () => {
    const world = new EcsWorld();
    const entities = [1, 2, 3].map((n) =>
      world.spawn(Cooldowns.of({ left: cooldowns(n, n, n, n), slot: n }))
    );
    const writes = world.view(
      Query.all(Cooldowns).pipe(Query.writes(Cooldowns))
    );
    writes.each((row) => {
      expectTypeOf(row.left).toEqualTypeOf<Float32Array>();
      row.left[row.slot] = 10 * row.slot;
    });
    writes.eachChunk((start, end, row) => {
      expectTypeOf(row.left).toEqualTypeOf<Float32Array>();
      expect(row.left.length).toBeGreaterThanOrEqual((end - start) * 4);
      for (let i = start; i < end; i++) {
        row.left[i * 4] = -i;
      }
    });
    expect(
      entities.map((entity) => world.get(entity, Cooldowns)!.left)
    ).toEqual([
      cooldowns(-0, 10, 1, 1),
      cooldowns(-1, 2, 20, 2),
      cooldowns(-2, 3, 3, 30),
    ]);
    // A query that only reads it hands out numbers typed read-only.
    world.view(Query.all(Cooldowns)).each((row) => {
      expectTypeOf(row.left).toEqualTypeOf<Readonly<Float32Array>>();
    });
    world.view(Query.all(Cooldowns)).eachChunk((_start, _end, row) => {
      expectTypeOf(row.left).toEqualTypeOf<ReadonlyColumn<number>>();
    });
    const reads = (): void => {
      world.view(Query.all(Cooldowns)).each((row) => {
        // @ts-expect-error read-only where the query only reads it
        row.left[0] = 1;
      });
    };
    void reads;
    const readsSingleton = Effect.gen(function* () {
      const ground = yield* Singleton.Read(Ground);
      // @ts-expect-error and through Singleton.Read
      ground.heights[0] = 1;
    });
    void readsSingleton;
  });

  it("is hashed as the numbers it holds: worlds built alike hash alike, and one number changes the hash", () => {
    const build = () => {
      const world = new EcsWorld({ seed: 4 });
      for (let n = 0; n < 5; n++) {
        world.spawn(
          Cooldowns.of({ left: cooldowns(n, 0, 0, n), slot: n }),
          Stacks.of({ of: Uint8Array.of(n, 0, n) })
        );
      }
      world.singleton(Ground).heights = slope();
      return world;
    };
    const one = build();
    const two = build();
    expect(one.hash()).toBe(two.hash());
    const kept = one.hash();
    const last = SIDE * SIDE - 1;
    one.singleton(Ground, { writes: true }).heights[last] = 21.500000001;
    expect(one.hash()).not.toBe(kept);
    expect(one.hash()).toBe(one._fullHash());
    one.singleton(Ground, { writes: true }).heights[last] = slope()[last]!;
    expect(one.hash()).toBe(kept);
    one.view(Query.all(Stacks).pipe(Query.writes(Stacks))).each((row) => {
      row.of[1] = 7;
    });
    expect(one.hash()).not.toBe(kept);
    expect(one.hash()).toBe(one._fullHash());
    // An array of one number is not the number field it is made of.
    const One = Component.define("fld/One", { of: Field.f32 });
    const plain = new EcsWorld();
    plain.spawn(One.of({ of: 0 }));
    const OneArray = Component.define("fld/One", {
      of: Field.array(Field.f32, 1),
    });
    const arrays = new EcsWorld();
    arrays.spawn(OneArray.of({ of: cooldowns(0) }));
    expect(arrays.hash()).not.toBe(plain.hash());
    expect(arrays.get(arrays.live(0 as never)!, OneArray)).toEqual({
      of: cooldowns(0),
    });
    expect(() => new EcsWorld().load(plain.snapshot(), [OneArray])).toThrow(
      /Then: table \{ of: f32 \}\. Now: table \{ of: f32\[1\] \}/
    );
  });

  it("notes a singleton written in place where it is asked for to be written, and only there", () => {
    const world = new EcsWorld();
    const read = world.singleton(Ground);
    read.heights = slope();
    const kept = world.hash();
    // A write through a value that was not asked for to write is unseen.
    read.heights[5] = 100;
    expect(world.hash()).toBe(kept);
    expect(world._fullHash()).not.toBe(kept);
    read.heights[5] = slope()[5]!;
    // Asked for to write, the singleton is written from then on.
    const writes = world.singleton(Ground, { writes: true });
    writes.heights[5] = 100;
    expect(world.hash()).toBe(world._fullHash());
    expect(world.hash()).not.toBe(kept);
  });

  it("is saved as its bytes and loaded to the same hash, in a table, a sparse set and a singleton", () => {
    const world = new EcsWorld({ seed: 2 });
    let last = world.spawn(Mark);
    for (let n = 0; n < 1000; n++) {
      last = world.spawn(
        Cooldowns.of({ left: cooldowns(n, -n, n / 3, 0), slot: n % 4 })
      );
    }
    world.add(world.spawn(Mark), Stacks.of({ of: Uint8Array.of(4, 5, 6) }));
    const bare = world.snapshot();
    world.singleton(Ground).heights = slope();
    const bytes = world.snapshot();
    // The ground's 10,201 numbers are 81,608 bytes, with its name, its
    // fields and their kinds.
    expect(bytes.length - bare.length).toBeGreaterThanOrEqual(SIDE * SIDE * 8);
    expect(bytes.length - bare.length).toBeLessThan(SIDE * SIDE * 8 + 100);
    const loaded = new EcsWorld();
    loaded.load(bytes, [Cooldowns, Stacks, Mark, Ground.component]);
    expect(loaded.hash()).toBe(world.hash());
    expect(loaded.singleton(Ground).heights).toEqual(slope());
    expect(loaded.get(last, Cooldowns)).toEqual({
      left: cooldowns(999, -999, 333, 0),
      slot: 3,
    });
    // What a snapshot holds, read without the program's definitions.
    const contents = readSnapshot(bytes);
    expect(
      contents.components.find((each) => each.name === "fld/Ground")!.fields
    ).toEqual([
      { name: "heights", kind: "f64", length: SIDE * SIDE },
      { name: "version", kind: "u32" },
    ]);
    expect(
      contents.singletons.find((each) => each.component === "fld/Ground")!
        .columns.heights
    ).toEqual(slope());
    expect(writeSnapshot(contents)).toEqual(bytes);
  });

  it("refuses a save of another length as a changed component, and a migration changes it", () => {
    const Short = Component.define("fld/Wide", {
      of: Field.array(Field.i32, 2),
    });
    const world = new EcsWorld();
    world.spawn(Short.of({ of: Int32Array.of(1, 2) }));
    const bytes = world.snapshot();
    const Long = Component.define("fld/Wide", {
      of: Field.array(Field.i32, 3),
    });
    const error = (() => {
      try {
        new EcsWorld().load(bytes, [Long]);
      } catch (thrown) {
        return thrown as SnapshotError;
      }
      throw new Error("the load was not refused");
    })();
    expect(error.problem).toBe("component changed");
    expect(error.message).toMatch(
      /Then: table \{ of: i32\[2\] \}\. Now: table \{ of: i32\[3\] \}/
    );
  });

  it("is put back by a rollback after a write in place, in a table and in a singleton", () => {
    const world = new EcsWorld();
    const entity = world.spawn(
      Cooldowns.of({ left: cooldowns(1, 2, 3, 4), slot: 0 })
    );
    world.singleton(Ground).heights = slope();
    const kept = world.hash();
    world.begin();
    world
      .view(Query.all(Cooldowns).pipe(Query.writes(Cooldowns)))
      .each((row) => {
        row.left[2] = 30;
      });
    world.singleton(Ground, { writes: true }).heights.fill(9);
    world.set(entity, Cooldowns, { left: cooldowns(5, 6, 7, 8) });
    expect(world.get(entity, Cooldowns)!.left).toEqual(cooldowns(5, 6, 7, 8));
    world.rollback();
    expect(world.get(entity, Cooldowns)!.left).toEqual(cooldowns(1, 2, 3, 4));
    expect(world.singleton(Ground).heights).toEqual(slope());
    expect(world.hash()).toBe(kept);
  });

  it("is noted for a change query where each reads it to write, and not where the query only reads it", () => {
    const world = new EcsWorld();
    const entities = [0, 1, 2].map((slot) =>
      world.spawn(Cooldowns.of({ left: cooldowns(0, 0, 0, 0), slot }))
    );
    const changed = world.view(
      Query.all(Cooldowns).pipe(Query.changed(Cooldowns))
    );
    const seen = () => {
      const found: number[] = [];
      changed.each((row) => found.push(row.slot));
      return found;
    };
    expect(seen()).toEqual([0, 1, 2]);
    expect(seen()).toEqual([]);
    world.view(Query.all(Cooldowns)).each((row) => {
      void row.left[0];
    });
    expect(seen()).toEqual([]);
    world
      .view(Query.all(Cooldowns).pipe(Query.writes(Cooldowns)))
      .each((row) => {
        if (row.slot === 1) {
          row.left[3] = 1;
        }
      });
    expect(seen()).toEqual([1]);
    world.set(entities[2]!, Cooldowns, { left: cooldowns(1, 1, 1, 1) });
    expect(seen()).toEqual([2]);
  });

  it("is put back by a rewind after a write in place, and a singleton not written since is kept as it is", () => {
    const world = new EcsWorld();
    const entity = world.spawn(
      Cooldowns.of({ left: cooldowns(1, 2, 3, 4), slot: 0 })
    );
    world.singleton(Ground).heights = slope();
    const kept = world.hash();
    const moment = world._capture();
    world
      .view(Query.all(Cooldowns).pipe(Query.writes(Cooldowns)))
      .each((row) => {
        row.left[0] = 10;
      });
    world.singleton(Ground, { writes: true }).heights[7] = 70;
    world._rewind(moment, []);
    expect(world.get(entity, Cooldowns)!.left).toEqual(cooldowns(1, 2, 3, 4));
    expect(world.singleton(Ground).heights).toEqual(slope());
    expect(world.hash()).toBe(kept);
    expect(world.hash()).toBe(world._fullHash());
    // A moment shares the ground with the one before while it is unwritten,
    // and a rewind to either puts back its own.
    const again = world._capture();
    world.singleton(Ground, { writes: true }).heights[7] = 71;
    const later = world._capture();
    world.singleton(Ground, { writes: true }).heights[7] = 72;
    world._rewind(later, []);
    expect(world.singleton(Ground).heights[7]).toBe(71);
    world._rewind(again, []);
    expect(world.singleton(Ground).heights[7]).toBe(slope()[7]);
  });

  it("is added and mapped by a migration, as numbers for each entity", () => {
    const Before = Component.define("fld/Migrated", {
      slot: Field.u8,
      pair: Field.array(Field.u8, 2),
    });
    const world = new EcsWorld();
    const entities = [1, 2].map((slot) =>
      world.spawn(Before.of({ slot, pair: Uint8Array.of(slot, slot * 10) }))
    );
    const contents = readSnapshot(world.snapshot());
    const After = Component.define("fld/Migrated", {
      slot: Field.u8,
      pair: Field.array(Field.f64, 3),
      left: Field.array(Field.f32, 2),
    });
    const save = new Migrate.Contents(contents);
    save.addField(After, "left", cooldowns(0.5, 1));
    save.mapField(After, "pair", (pair: Uint8Array) =>
      Float64Array.of(pair[0]!, pair[1]!, pair[0]! + pair[1]!)
    );
    const migrated = new EcsWorld();
    migrated.load(writeSnapshot(contents), [After]);
    expect(entities.map((entity) => migrated.get(entity, After))).toEqual([
      { slot: 1, pair: Float64Array.of(1, 10, 11), left: cooldowns(0.5, 1) },
      { slot: 2, pair: Float64Array.of(2, 20, 22), left: cooldowns(0.5, 1) },
    ]);
    const short = readSnapshot(world.snapshot());
    expect(() =>
      new Migrate.Contents(short).addField(After, "left", cooldowns(1, 2, 3))
    ).toThrow(
      /The f32\[2\] field "left" of "fld\/Migrated" cannot hold 1,2,3: it holds 2 numbers/
    );
  });
});

describe("an array field in an app", () => {
  const SIDE = 101;
  const slope = Float64Array.from(
    { length: SIDE * SIDE },
    (_, i) => (i % SIDE) * 0.25 - 3.5
  );
  // A stage's ground, and its spawn lines, each with an accumulator per
  // kind of enemy, as grimbonk's port keeps them.
  const Ground = Singleton.define(
    "fla/Ground",
    { heights: Field.array(Field.f64, SIDE * SIDE), version: Field.u32 },
    { heights: new Float64Array(SIDE * SIDE), version: 0 }
  );
  const Line = Component.define("fla/Line", {
    due: Field.array(Field.f64, 4),
    rate: Field.f64,
  });
  const seen: number[] = [];
  const Accumulate = System.tick("fla/Accumulate", function* () {
    const lines = yield* Query.View(Query.all(Line).pipe(Query.writes(Line)));
    lines.each((line) => {
      // Only the line of rate 2 is written, in place.
      if (line.rate === 2) {
        const due = line.due;
        for (let kind = 0; kind < 4; kind++) {
          due[kind]! += (line.rate * (kind + 1)) / 60;
        }
      }
    });
    const ground = yield* Singleton.Write(Ground);
    ground.heights[SIDE * 50 + 50]! -= 0.125;
  });
  const Watch = System.tick("fla/Watch", function* () {
    const changed = yield* Query.View(
      Query.all(Line).pipe(Query.changed(Line))
    );
    changed.each((line) => {
      seen.push(line.rate);
    });
  });
  const Rules = Plugin.make("fla/Rules", {
    setup: Effect.gen(function* () {
      const ground = yield* Singleton.Write(Ground);
      ground.heights = slope;
      ground.version += 1;
      const commands = yield* Commands.spawns(Line);
      for (const rate of [1, 2, 3]) {
        commands.spawn(Line.of({ due: new Float64Array(4), rate }));
      }
    }),
    systems: [Accumulate, Watch],
  });
  const Game = App.define({ plugins: [Rules] });
  const run = (app: App.App<typeof Game>, ticks: number) =>
    Effect.gen(function* () {
      for (let tick = 0; tick < ticks; tick++) {
        yield* app.tick(1 / 60);
      }
    });
  const state = (app: App.App<typeof Game>) =>
    Effect.gen(function* () {
      const world = yield* app.read(World);
      const lines = yield* app.read(Query.View(Query.all(Line)));
      const dues: number[][] = [];
      lines.each((line) => {
        dues.push(Array.from(line.due));
      });
      return {
        hash: world.hash(),
        under: world.singleton(Ground).heights[SIDE * 50 + 50],
        dues,
      };
    });

  it.effect(
    "is written in place by a tick, hashes alike in two apps, and is saved, loaded and rewound as it was",
    () =>
      Effect.gen(function* () {
        seen.length = 0;
        const app = yield* App.make(Game, { seed: 5 });
        yield* run(app, 30);
        // The change reader saw every line once, then the one written, at
        // each tick.
        expect(seen).toEqual([1, 2, 3, ...Array.from({ length: 29 }, () => 2)]);
        const other = yield* App.make(Game, { seed: 5 });
        yield* run(other, 30);
        const at30 = yield* state(app);
        expect(at30.under).toBe(slope[SIDE * 50 + 50]! - 30 * 0.125);
        expect(at30.dues).toEqual([
          [0, 0, 0, 0],
          [1, 2, 3, 4].map((kind) => {
            let due = 0;
            for (let tick = 0; tick < 30; tick++) {
              due += (2 * kind) / 60;
            }
            return due;
          }),
          [0, 0, 0, 0],
        ]);
        expect(yield* state(other)).toEqual(at30);

        // A save holds the numbers, and loads to the same hash.
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("the save was refused");
        }
        const loaded = yield* App.make(Game, { save: save.value });
        expect(yield* state(loaded)).toEqual(at30);

        // A rewind puts back what the ticks since wrote in place.
        const moment = yield* Effect.exit(Timeline.capture(app));
        if (Exit.isFailure(moment)) {
          throw new Error("the capture was refused");
        }
        yield* run(app, 10);
        const at40 = yield* state(app);
        expect(at40.hash).not.toBe(at30.hash);
        yield* Timeline.rewind(app, moment.value);
        expect(yield* state(app)).toEqual(at30);
        yield* run(app, 10);
        yield* run(loaded, 10);
        expect(yield* state(app)).toEqual(at40);
        expect(yield* state(loaded)).toEqual(at40);
      })
  );
});

/** A field of each maker of the package, by its maker. */
const eachMade = {
  f32: Field.f32,
  f64: Field.f64,
  i32: Field.i32,
  u32: Field.u32,
  u16: Field.u16,
  u8: Field.u8,
  bool: Field.bool,
  entity: Field.entity,
  array: Field.array(Field.u16, 3),
  json: Field.json<readonly string[]>(["a"]),
  ref: Field.ref(dates, new Date(0)),
  schema: Field.schema(Schema.BigInt, 1n),
  transient: Field.transient<object>(),
  timer: Timer.field,
  tiles: Grid.tiles(2, 2),
};

describe("a field's pipe", () => {
  it("passes the field to each function in turn, whichever maker made it", () => {
    for (const [name, field] of Object.entries(eachMade)) {
      expect(
        field.pipe(
          (piped) => [piped],
          (list) => list.length
        ),
        name
      ).toBe(1);
      expect(
        field.pipe((piped) => piped),
        name
      ).toBe(field);
    }
    expectTypeOf(eachMade.array.pipe((field) => field)).toEqualTypeOf<
      typeof eachMade.array
    >();
  });
});

describe("a field piped to Migrate.was", () => {
  it("is the field it was given, of its type, with the names it had, and pipes, whichever maker made it", () => {
    for (const [name, field] of Object.entries(eachMade)) {
      const renamed = field.pipe(Migrate.was("old", "older"));
      expect(renamed, name).toEqual({ ...field, was: ["old", "older"] });
      expect(
        renamed.pipe((piped) => piped.was),
        name
      ).toEqual(["old", "older"]);
      expect(field.was, name).toBeUndefined();
    }
    expectTypeOf(
      Field.array(Field.u16, 3).pipe(Migrate.was("old"))
    ).toEqualTypeOf<typeof eachMade.array>();
    expectTypeOf(Field.u8.pipe(Migrate.was("old"))).toEqualTypeOf<
      typeof Field.u8
    >();
  });

  it("adds each name it is given to those the field had, and takes one at least", () => {
    expect(
      Field.f32.pipe(Migrate.was("old"), Migrate.was("older", "oldest")).was
    ).toEqual(["old", "older", "oldest"]);
    // @ts-expect-error a field renamed had one name at least
    Migrate.was();
  });
});
