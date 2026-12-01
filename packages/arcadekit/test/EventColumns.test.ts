import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Schema, Stream } from "effect";

import * as Build from "../src/App/build.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Event,
  Field,
  Query,
  Replay,
  Save,
  Sound,
  System,
  Time,
  Timeline,
  View,
  World,
} from "../src/index.ts";
import type { Events } from "../src/index.ts";
import { Ui } from "../src/ViewServices.ts";
import { DELTA, steered } from "./peers.ts";

// The same event, kept as objects and kept in columns: a game that rings with
// either hears the same, in the same order.
const RangObjects = Event.define(
  "ec/RangObjects",
  Schema.Struct({ n: Schema.Int, half: Schema.Number })
);
const Rang = Event.columns("ec/Rang", { n: Field.i32, half: Field.f64 });
type Kind = "objects" | "columns";

/** Rings `n`, and hears what its holder has not heard yet. */
const ringer = (kind: Kind) =>
  kind === "objects"
    ? Effect.map(Event.Emitter(RangObjects), (rang) => ({
        ring: (n: number) => rang.emit({ n, half: n / 2 }),
        heard: () => rang.read().map((one) => one.n),
      }))
    : Effect.map(Event.Emitter(Rang), (rang) => ({
        ring: (n: number) => rang.push(n, n / 2),
        heard: () => numbers(rang.read()),
      }));

/** What a reader in any stage has not heard yet. */
const hearer = (kind: Kind) =>
  kind === "objects"
    ? Effect.map(
        Event.Reader(RangObjects),
        (rang) => () => rang.read().map((one) => one.n)
      )
    : Effect.map(Event.Reader(Rang), (rang) => () => numbers(rang.read()));

/** The `n` of each event of a batch, as long as it also holds it halved. */
const numbers = ({ columns, count }: Event.Batch<typeof Rang.fields>) => {
  const heard: number[] = [];
  for (let i = 0; i < count; i++) {
    const n = columns.n[i]!;
    heard.push(columns.half[i] === n / 2 ? n : Number.NaN);
  }
  return heard;
};

const Bell = Component.define("ec/Bell", { extra: Field.i32 });
const Bells = Query.all(Bell);
const Louder = Action.define("ec/Louder", {
  payload: Schema.Struct({ by: Schema.Int }),
});
const louder = Action.handler(Louder, function* ({ by }) {
  (yield* Commands.spawns(Bell)).spawn(Bell.of({ extra: by }));
});
const Chime = Action.define("ec/Chime", {
  payload: Schema.Struct({ n: Schema.Int }),
});
class Hushed extends Schema.TaggedError<Hushed>()("Hushed", {}) {}
/** Rings, then is refused. */
const Hush = Action.define("ec/Hush", { error: Hushed });

/**
 * A game whose tick rings its number twice, and once more for each bell, read
 * by a system before the ringing, one after, the ringer itself, and the frame
 * and input stages.
 */
const ringing = (kind: Kind) => {
  const heard = {
    early: [] as number[],
    late: [] as number[],
    own: [] as number[],
    frame: [] as number[],
    input: [] as number[],
  };
  const Early = System.tick("ec/Early", function* () {
    heard.early.push(...(yield* hearer(kind))());
  });
  const Ring = System.tick("ec/Ring", function* () {
    const { heard: own, ring } = yield* ringer(kind);
    heard.own.push(...own());
    const { tick } = yield* Time;
    ring(tick);
    ring(tick);
    (yield* Query.View(Bells)).each((bell) => ring(tick * 100 + bell.extra));
  });
  const Late = System.tick("ec/Late", function* () {
    heard.late.push(...(yield* hearer(kind))());
  });
  const Draw = System.frame("ec/Draw", function* () {
    heard.frame.push(...(yield* hearer(kind))());
  });
  const Keys = System.input("ec/Keys", function* () {
    heard.input.push(...(yield* hearer(kind))());
  });
  const game = App.define({
    systems: [Early, Ring, Late, Draw, Keys],
    handlers: [
      louder,
      Action.handler(Chime, function* ({ n }) {
        (yield* ringer(kind)).ring(n);
      }),
      Action.handler(Hush, function* () {
        (yield* ringer(kind)).ring(99);
        return yield* Hushed.make({});
      }),
    ],
  });
  return { heard, game };
};

/** What `play` heard with each kind of event. */
const both = Effect.fnUntraced(function* <E>(
  play: (made: ReturnType<typeof ringing>) => Effect.Effect<void, E, never>
) {
  const objects = ringing("objects");
  yield* play(objects);
  const columns = ringing("columns");
  yield* play(columns);
  return { objects: objects.heard, columns: columns.heard };
});

describe("an event kept in columns", () => {
  it.effect("reaches each system of the tick once, as an event does", () =>
    Effect.gen(function* () {
      const { columns: heard, objects } = yield* both(({ game }) =>
        Effect.gen(function* () {
          const app = yield* App.make(game);
          for (let i = 0; i < 3; i++) {
            yield* app.tick(DELTA);
          }
        })
      );
      expect(heard).toEqual(objects);
      // A system after the ringing hears a tick's events in that tick, one
      // before it and the ringer itself in the next.
      expect(heard.late).toEqual([1, 1, 2, 2, 3, 3]);
      expect(heard.early).toEqual([1, 1, 2, 2]);
      expect(heard.own).toEqual([1, 1, 2, 2]);
    })
  );

  it.effect(
    "reaches the frame and input stages once each, however many ticks ran",
    () =>
      Effect.gen(function* () {
        const { columns: heard, objects } = yield* both(({ game }) =>
          Effect.gen(function* () {
            const app = yield* App.make(game);
            yield* app.dispatch(Louder, { by: 7 });
            yield* app.tick(DELTA);
            yield* app.input();
            yield* app.tick(DELTA);
            yield* app.frame();
            yield* app.frame();
            yield* app.dispatch(Chime, { n: 5 });
            yield* app.input();
            yield* app.tick(DELTA);
            yield* app.frame();
          })
        );
        expect(heard).toEqual(objects);
        expect(heard.frame).toEqual([1, 1, 107, 2, 2, 207, 5, 3, 3, 307]);
        expect(heard.input).toEqual([1, 1, 107, 2, 2, 207, 5]);
      })
  );

  it.effect("is taken back with the action that pushed it, when refused", () =>
    Effect.gen(function* () {
      const { columns: heard, objects } = yield* both(({ game }) =>
        Effect.gen(function* () {
          const app = yield* App.make(game);
          yield* app.tick(DELTA);
          const world = yield* app.read(World);
          const before = world.hash();
          const refused = yield* Effect.exit(app.dispatch(Hush));
          expect(Exit.isFailure(refused)).toBe(true);
          expect(world.hash()).toBe(before);
          yield* app.tick(DELTA);
          yield* app.frame();
        })
      );
      expect(heard).toEqual(objects);
      expect(heard.late).toEqual([1, 1, 2, 2]);
      expect(heard.frame).toEqual([1, 1, 2, 2]);
    })
  );

  describe("when a session runs ticks again", () => {
    it.effect(
      "is heard once by the stages, and what the ticks run again do otherwise",
      () =>
        Effect.gen(function* () {
          const { columns: heard, objects } = yield* both(({ game }) =>
            Effect.gen(function* () {
              const session = steered(yield* Build.build(game, {}));
              const { app } = session;
              yield* session.tick(DELTA);
              yield* app.frame();
              const back = yield* session.capture();
              yield* session.tick(DELTA);
              yield* session.tick(DELTA);
              yield* app.frame();
              // Run again with a bell that rings on tick 3: only that is new.
              yield* session.rewind(back);
              yield* session.tick(DELTA);
              yield* app.enqueue(Louder, { by: 7 });
              yield* session.tick(DELTA);
              yield* app.frame();
              yield* session.tick(DELTA);
              yield* app.frame();
            })
          );
          expect(heard).toEqual(objects);
          expect(heard.frame).toEqual([1, 1, 2, 2, 3, 3, 307, 4, 4, 407]);
          expect(heard.input).toEqual([1, 1, 2, 2, 3, 3, 307]);
        })
    );

    it.effect(
      "is heard again when a later tick now pushes what an earlier one did",
      () =>
        Effect.gen(function* () {
          const { columns: heard, objects } = yield* both(({ game }) =>
            Effect.gen(function* () {
              const session = steered(yield* Build.build(game, {}));
              const { app } = session;
              yield* session.tick(DELTA);
              yield* app.frame();
              const back = yield* session.capture();
              // As predicted: the chime on the second tick.
              yield* app.enqueue(Chime, { n: 5 });
              yield* session.tick(DELTA);
              yield* session.tick(DELTA);
              yield* app.frame();
              // As it was: on the third.
              yield* session.rewind(back);
              yield* session.tick(DELTA);
              yield* app.enqueue(Chime, { n: 5 });
              yield* session.tick(DELTA);
              yield* app.frame();
            })
          );
          expect(heard).toEqual(objects);
          expect(heard.frame).toEqual([1, 1, 5, 2, 2, 3, 3, 5]);
        })
    );
  });

  describe("when the game goes back and plays on, as an undo does", () => {
    it.effect(
      "is heard afresh, and never from the future given up before it was heard",
      () =>
        Effect.gen(function* () {
          const { columns: heard, objects } = yield* both(({ game }) =>
            Effect.gen(function* () {
              const app = yield* App.make(game);
              yield* app.tick(DELTA);
              yield* app.frame();
              const back = yield* Timeline.capture(app);
              // Run ahead with no frame, and come back.
              yield* app.dispatch(Chime, { n: 5 });
              yield* app.tick(DELTA);
              yield* Timeline.rewind(app, back);
              yield* app.frame();
              // The same chime again is a new one.
              yield* app.dispatch(Chime, { n: 5 });
              yield* app.tick(DELTA);
              yield* app.frame();
            })
          );
          expect(heard).toEqual(objects);
          expect(heard.frame).toEqual([1, 1, 5, 2, 2]);
        })
    );
  });

  describe("waiting to be read", () => {
    /** A game rung and chimed `n`, with its events waiting to be read. */
    const chimed = Effect.fnUntraced(function* (n: number) {
      const { game } = ringing("columns");
      const app = yield* App.make(game, { seed: 3, hashEvery: 1 });
      yield* app.dispatch(Louder, { by: 4 });
      yield* app.tick(DELTA);
      yield* app.dispatch(Chime, { n });
      return { app, game, world: yield* app.read(World) };
    });

    it.effect(
      "hashes the same on every machine, and differs when a row does",
      () =>
        Effect.gen(function* () {
          const one = yield* chimed(5);
          const same = yield* chimed(5);
          const other = yield* chimed(6);
          expect(one.world.hash()).toBe(same.world.hash());
          expect(other.world.hash()).not.toBe(one.world.hash());
          // Read by every system, the rows are gone, and so is the difference.
          for (const { app } of [one, other]) {
            yield* app.tick(DELTA);
            yield* app.tick(DELTA);
          }
          expect(other.world.hash()).toBe(one.world.hash());
        })
    );

    it.effect("replays with a hash check every tick", () =>
      Effect.gen(function* () {
        const { app, game } = yield* chimed(5);
        for (let i = 0; i < 5; i++) {
          yield* app.enqueue(Chime, { n: i });
          yield* app.tick(DELTA);
        }
        const recording = yield* Replay.record(app);
        const replayed = yield* Replay.verify(recording, game, {
          hashEvery: 1,
        });
        expect((yield* replayed.read(World)).hash()).toBe(
          (yield* app.read(World)).hash()
        );
      })
    );

    it.effect(
      "is saved and loaded, each system where it had read to, and shown as rows",
      () =>
        Effect.gen(function* () {
          const { app, game, world } = yield* chimed(5);
          const save = yield* Save.make(app);
          const loaded = yield* App.make(game, { save });
          expect((yield* loaded.read(World)).hash()).toBe(world.hash());
          expect((yield* loaded.inspect()).stores[Event.STORE]).toEqual({
            "ec/Rang": [
              { n: 1, half: 0.5 },
              { n: 1, half: 0.5 },
              { n: 104, half: 52 },
              { n: 5, half: 2.5 },
            ],
          });
          for (const each of [app, loaded]) {
            yield* each.tick(DELTA);
          }
          expect((yield* loaded.read(World)).hash()).toBe(world.hash());
          expect(yield* Effect.exit(Save.make(loaded))).toEqual(
            yield* Effect.exit(Save.make(app))
          );
        })
    );

    it.effect("is put back by a rewind", () =>
      Effect.gen(function* () {
        const { app, world } = yield* chimed(5);
        const at = world.hash();
        const back = yield* Timeline.capture(app);
        yield* app.dispatch(Chime, { n: 6 });
        yield* app.tick(DELTA);
        yield* Timeline.rewind(app, back);
        expect(world.hash()).toBe(at);
        const straight = (yield* chimed(5)).app;
        for (const each of [app, straight]) {
          yield* each.tick(DELTA);
        }
        expect(world.hash()).toBe((yield* straight.read(World)).hash());
      })
    );
  });

  it.effect("plays a cue for each event, handed as a row", () =>
    Effect.gen(function* () {
      const Hit = Event.columns("ec/Hit", {
        amount: Field.f32,
        kind: Field.u8,
      });
      const Sfx = Sound.sheet("ec/Sfx", {
        thud: "/thud.wav",
        bang: "/bang.wav",
      });
      const Hits = System.tick("ec/Hits", function* () {
        const hit = yield* Event.Emitter(Hit);
        hit.push(3, 0);
        hit.push(5, 1);
        hit.push(8, 0);
      });
      const Cues = Sound.cues("ec/Cues", Sfx, ({ bang, thud }) => [
        Sound.on(Hit, ({ amount, kind }) => ({
          cue: kind === 0 ? thud : bang,
          volume: amount / 10,
        })),
      ]);
      const sound = Sound.makeRecorder();
      const app = yield* App.make(
        App.define({ plugins: [Sound.plugin], systems: [Hits, Cues] })
      ).pipe(Effect.provide(Sound.layer(sound)));
      yield* app.tick(DELTA);
      yield* app.frame();
      // One sound for each cue a frame asks for, at the loudest volume asked.
      expect(sound.played).toEqual([
        { cue: "thud", volume: 0.8, rate: 1 },
        { cue: "bang", volume: 0.5, rate: 1 },
      ]);
    })
  );

  it.effect("is handed to a UI as an object of its fields, once each", () =>
    Effect.gen(function* () {
      let bridge: View.Bridge | undefined;
      const Ringer = System.tick("ec/Ringer", function* () {
        const { tick } = yield* Time;
        const rang = yield* Event.Emitter(Rang);
        rang.push(tick, tick / 2);
        rang.push(tick, tick / 2);
      });
      const game = App.define({ plugins: [View.plugin], systems: [Ringer] });
      const app = yield* App.make(game).pipe(
        Effect.provideService(Ui, (ui) => {
          bridge = ui;
        })
      );
      const heard: { readonly n: number; readonly half: number }[] = [];
      const reading = yield* Effect.forkChild(
        Stream.runForEach(bridge!.events(Rang), (row) =>
          Effect.sync(() => {
            heard.push(row);
          })
        ),
        { startImmediately: true }
      );
      yield* app.tick(DELTA);
      yield* app.tick(DELTA);
      yield* Effect.andThen(app.frame(), Effect.yieldNow);
      yield* Effect.andThen(app.frame(), Effect.yieldNow);
      yield* Fiber.interrupt(reading);
      expect(heard).toEqual([
        { n: 1, half: 0.5 },
        { n: 1, half: 0.5 },
        { n: 2, half: 1 },
        { n: 2, half: 1 },
      ]);
    })
  );

  it("holds numbers, eight at most, pushed as many as it has", () => {
    expect(() =>
      Event.columns("ec/Named", {
        // @ts-expect-error: a string is no number.
        name: Field.json<string>(""),
      })
    ).toThrow('The field "name" of the event "ec/Named" is not a number');
    expect(() =>
      // @ts-expect-error: a flag is no number.
      Event.columns("ec/Flagged", { on: Field.bool })
    ).toThrow("is not a number");
    const nine = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`f${i}`, Field.f64])
    );
    expect(() => Event.columns("ec/Nine", nine)).toThrow(
      "has 9 fields. An event kept in columns has at most 8"
    );
    const check = (pushing: Event.ColumnsEmitter<typeof Rang.fields>) => {
      pushing.push(1, 0.5);
      // @ts-expect-error: one number for each of the two fields.
      pushing.push(1);
      expectTypeOf(pushing.read().columns.n[0]).toEqualTypeOf<
        number | undefined
      >();
    };
    expectTypeOf(check).toBeFunction();
    expectTypeOf(Event.Reader(Rang)).toEqualTypeOf<
      Effect.Effect<Event.ColumnsReader<typeof Rang.fields>, never, Events>
    >();
  });
});
