import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { SchemaBinary } from "effect/encoding";

import { readSnapshot } from "../src/Ecs/index.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Random,
  Replay,
  Save,
  Singleton,
  System,
  Timeline,
  World,
} from "../src/index.ts";
import { Layout } from "../src/ReplayLayout.ts";
import { thrown, unwrap } from "./checks.ts";

// --- a run with settings: heroes by seat, and whether it is the tutorial -----------

const Run = Schema.Struct({
  heroes: Schema.Array(Schema.String),
  tutorial: Schema.Boolean,
});
/** A part of the settings, as a plugin of its own reads them. */
const Seats = Schema.Struct({ heroes: Schema.Array(Schema.String) });

const Hero = Component.define("st/Hero", { seat: Field.u8, hp: Field.i32 });
const Heroes = Query.all(Hero).pipe(Query.writes(Hero));
const Lesson = Singleton.define(
  "st/Lesson",
  { ticks: Field.u32 },
  { ticks: 0 }
);

/** One hero for each seat, from the plugin's setup. */
const Seating = Plugin.make("st/Seating", {
  setup: Effect.gen(function* () {
    const { heroes } = yield* App.Settings(Seats);
    const commands = yield* Commands.spawns(Hero);
    for (const seat of heroes.keys()) {
      commands.spawn(Hero.of({ seat, hp: 10 }));
    }
  }),
});

/** In the tutorial, a tick counts itself; out of it, the heroes take a hit. */
const Rules = System.tick("st/Rules", function* () {
  const { tutorial } = yield* App.Settings(Run);
  const random = yield* Random;
  if (tutorial) {
    (yield* Singleton.Write(Lesson)).ticks += 1;
    return;
  }
  (yield* Query.View(Heroes)).each((hero) => {
    hero.hp -= random.int(0, 2);
  });
});

/** Heals every hero by as many points as there are seats. */
const Heal = Action.define("st/Heal");
const heal = Action.handler(Heal, function* () {
  const { heroes } = yield* App.Settings(Run);
  (yield* Query.View(Heroes)).each((hero) => {
    hero.hp += heroes.length;
  });
});

/** What the frame stage read of the settings, last. */
let drawn: typeof Run.Type | undefined;
const Draw = System.frame("st/Draw", function* () {
  drawn = yield* App.Settings(Run);
});

const Game = App.define({
  plugins: [Seating],
  systems: [Rules, Draw],
  handlers: [heal],
  settings: Run,
});

const knights = { heroes: ["knight", "knight"], tutorial: false };
const lesson = { heroes: ["mage"], tutorial: true };

/** Ticks an app `n` times, healing on the first. */
const play = Effect.fnUntraced(function* (
  app: Effect.Success<ReturnType<typeof make>>,
  n: number
) {
  yield* app.enqueue(Heal);
  for (let i = 0; i < n; i++) {
    yield* app.tick(1 / 60);
  }
});
const make = (settings: typeof Run.Type, seed = 3) =>
  App.make(Game, { seed, settings, hashEvery: 1 });

const hashOf = (app: App.Any) =>
  Effect.map(app.read(World), (world) => world.hash());
const heroes = (app: App.Any) =>
  Effect.map(app.read(Query.View(Query.all(Hero))), (view) => {
    const hp: number[] = [];
    view.each((hero) => {
      hp.push(hero.hp);
    });
    return hp;
  });
const lessonOf = (app: App.Any) =>
  Effect.map(app.read(Singleton.Read(Lesson)), ({ ticks }) => ticks);

// --- a game without settings --------------------------------------------------

const Drift = System.tick("st/Drift", function* () {
  const random = yield* Random;
  (yield* Query.View(Heroes)).each((hero) => {
    hero.hp += random.int(-1, 1);
  });
});
const Plain = App.define({
  plugins: [
    Plugin.make("st/Two", {
      setup: Effect.map(Commands.spawns(Hero), (commands) => {
        commands.spawn(Hero.of({ seat: 0, hp: 10 }));
        commands.spawn(Hero.of({ seat: 1, hp: 10 }));
      }),
    }),
  ],
  systems: [Drift],
});

describe("a run's settings", () => {
  it.effect(
    "reach a plugin's setup, a system of the tick and of the frame, and an action's handler",
    () =>
      Effect.gen(function* () {
        const fight = yield* make(knights);
        yield* play(fight, 3);
        yield* fight.frame();
        // Two seats, so two heroes, healed by two each, then hit.
        expect((yield* heroes(fight)).length).toBe(2);
        expect(yield* lessonOf(fight)).toBe(0);
        expect(drawn).toEqual(knights);
        const taught = yield* make(lesson);
        yield* play(taught, 3);
        yield* taught.frame();
        expect(yield* heroes(taught)).toEqual([11]);
        expect(yield* lessonOf(taught)).toBe(3);
        expect(drawn).toEqual(lesson);
        // Every read of the run shares the one value, which can't be changed.
        assert(drawn !== undefined);
        expect(Object.isFrozen(drawn)).toBe(true);
        expect(Object.isFrozen(drawn.heroes)).toBe(true);
        // A copy of what the app holds, in their JSON form.
        expect((yield* taught.inspect()).stores["arcadekit/settings"]).toEqual(
          lesson
        );
      })
  );

  it.effect(
    "are given to a fresh run of a game with settings, of their type, and to no other",
    () =>
      Effect.gen(function* () {
        const save = yield* Save.make(yield* make(knights));
        expect(
          yield* thrown(
            // @ts-expect-error: a fresh run of a game with settings is given them
            App.make(Game, { seed: 1 })
          )
        ).toThrow(
          "App.make was given no settings, and the game is defined with settings."
        );
        expect(
          // @ts-expect-error: and no start at all is none
          yield* thrown(App.make(Game))
        ).toThrow(/given no settings/u);
        expect(
          yield* thrown(
            // @ts-expect-error: a game without settings takes none
            App.make(Plain, { settings: knights })
          )
        ).toThrow(
          "App.make was given settings, and the game is defined with none."
        );
        expect(
          yield* thrown(
            // @ts-expect-error: a save holds its run's
            App.make(Game, { save, settings: knights })
          )
        ).toThrow(
          "App.make was given a save and settings. A save holds the settings of its run: give one of the two."
        );
        expect(
          yield* thrown(
            App.make(
              App.define({
                settings: Schema.Struct({
                  seats: Schema.Int.check(Schema.isGreaterThan(0)),
                }),
              }),
              { settings: { seats: 0 } }
            )
          )
        ).toThrow(
          /App.make was given settings that the game's schema doesn't take/u
        );
        // A save, or a start that may be one, takes no settings.
        expect(yield* hashOf(yield* App.make(Game, { save }))).toBe(
          yield* hashOf(yield* make(knights))
        );
      })
  );

  it("are read only as the type the game was given them, or a part of it", () => {
    const Other = Schema.Struct({ map: Schema.String });
    const ReadsRun = Plugin.make("st/ReadsRun", {
      setup: Effect.asVoid(App.Settings(Run)),
    });
    const ReadsOther = Plugin.make("st/ReadsOther", {
      setup: Effect.asVoid(App.Settings(Other)),
    });
    const of = <A extends Effect.Effect<unknown, unknown, unknown>>(made: A) =>
      made;
    // The game's own type, and a part of it: the app provides them.
    const own = of(
      App.make(App.define({ plugins: [ReadsRun], settings: Run }), {
        settings: knights,
      })
    );
    const part = of(App.make(Game, { settings: knights }));
    expectTypeOf<Effect.Services<typeof own>>().toEqualTypeOf<never>();
    expectTypeOf<Effect.Services<typeof part>>().toEqualTypeOf<never>();
    // Another type, or any in a game without settings: left to the caller,
    // which nothing provides, so the program doesn't compile.
    const other = of(
      App.make(App.define({ plugins: [ReadsOther], settings: Run }), {
        settings: knights,
      })
    );
    const none = of(App.make(App.define({ plugins: [ReadsRun] })));
    expectTypeOf<Effect.Services<typeof other>>().toEqualTypeOf<
      App.Settings<typeof Other.Type>
    >();
    expectTypeOf<Effect.Services<typeof none>>().toEqualTypeOf<
      App.Settings<typeof Run.Type>
    >();
  });

  it.effect(
    "are covered by the world's hash, and by nothing of a game without settings",
    () =>
      Effect.gen(function* () {
        // Nothing reads them, so only the hash tells two runs apart.
        const Unread = App.define({
          plugins: Plain.plugins,
          systems: Plain.systems,
          settings: Run,
        });
        const one = yield* App.make(Unread, { seed: 4, settings: knights });
        const same = yield* App.make(Unread, {
          seed: 4,
          settings: { ...knights },
        });
        const other = yield* App.make(Unread, { seed: 4, settings: lesson });
        expect(yield* hashOf(same)).toBe(yield* hashOf(one));
        expect(yield* hashOf(other)).not.toBe(yield* hashOf(one));
        // A game without settings hashes and saves as it did before there
        // were settings: this hash was taken then.
        const plain = yield* App.make(Plain, { seed: 4 });
        for (let i = 0; i < 10; i++) {
          yield* plain.tick(1 / 60);
        }
        expect(yield* hashOf(plain)).toBe(PLAIN_HASH);
        const saved = (yield* Save.make(plain)).world;
        expect([saved.length, readSnapshot(saved).stores]).toEqual([216, []]);
        expect(
          readSnapshot((yield* Save.make(one)).world).stores.find(
            ({ name }) => name === "arcadekit/settings"
          )?.data
        ).toEqual(knights);
      })
  );

  it.effect(
    "are held by a save: an app made from it, or one that loads it, plays with the settings it was saved with",
    () =>
      Effect.gen(function* () {
        const taught = yield* make(lesson);
        yield* play(taught, 2);
        const save = yield* Save.make(taught);
        yield* play(taught, 2);
        const again = yield* App.make(Game, { save });
        yield* play(again, 2);
        expect(yield* hashOf(again)).toBe(yield* hashOf(taught));
        expect(yield* lessonOf(again)).toBe(4);
        // An app of other settings that loads it is the run that was saved.
        const fight = yield* make(knights);
        yield* play(fight, 1);
        yield* Save.load(fight, save);
        yield* play(fight, 2);
        yield* fight.frame();
        expect(drawn).toEqual(lesson);
        expect(yield* hashOf(fight)).toBe(yield* hashOf(taught));
      })
  );

  it.effect(
    "refuse a save of settings the game can't take, and of none for a game with settings",
    () =>
      Effect.gen(function* () {
        const ofGame = yield* Save.make(yield* make(knights));
        const ofPlain = yield* Save.make(yield* App.make(Plain, { seed: 1 }));
        const Wider = App.define({
          plugins: [Seating],
          settings: Schema.Struct({ ...Run.fields, map: Schema.String }),
        });
        const refusal = <A>(made: Effect.Effect<A, Save.LoadRefused>) =>
          Effect.map(Effect.flip(made), ({ message, problem }) => ({
            message,
            problem,
          }));
        // A game without settings keeps no store of them.
        expect(yield* refusal(App.make(Plain, { save: ofGame }))).toEqual({
          problem: "unknown store",
          message:
            'The snapshot holds what a store named "arcadekit/settings" kept, and this world has no such store: the program that made it kept more of a game in its world than this one does.',
        });
        expect(yield* refusal(App.make(Game, { save: ofPlain }))).toEqual({
          problem: "store changed",
          message:
            "The run was played with no settings, and the game is defined with settings.",
        });
        const wider = yield* refusal(App.make(Wider, { save: ofGame }));
        expect(wider.problem).toBe("store changed");
        expect(wider.message).toMatch(
          /^The run's settings are not ones the game's schema takes: .*map/su
        );
        // In place, the app is left as it was.
        const fight = yield* make(knights);
        const before = yield* hashOf(fight);
        expect(yield* refusal(Save.load(fight, ofPlain))).toMatchObject({
          problem: "store changed",
        });
        expect(yield* hashOf(fight)).toBe(before);
      })
  );

  it.effect("go back with a rewind as they were", () =>
    Effect.gen(function* () {
      const taught = yield* make(lesson);
      yield* play(taught, 2);
      const moment = yield* Timeline.capture(taught);
      const hash = yield* hashOf(taught);
      yield* play(taught, 5);
      yield* Timeline.rewind(taught, moment);
      expect(yield* hashOf(taught)).toBe(hash);
      yield* taught.frame();
      expect(drawn).toEqual(lesson);
      expect(yield* lessonOf(taught)).toBe(2);
    })
  );
});

describe("a recording of a run with settings", () => {
  it.effect(
    "holds its settings beside its seed, so it replays from itself alone, through its bytes too",
    () =>
      Effect.gen(function* () {
        const taught = yield* make(lesson, 8);
        yield* play(taught, 30);
        const recording = yield* Replay.record(taught);
        expect([recording.seed, recording.settings]).toEqual([8, lesson]);
        const bytes = yield* Replay.encode(recording);
        for (const played of [recording, yield* Replay.decode(bytes)]) {
          const again = yield* Replay.verify(played, Game);
          expect(yield* hashOf(again)).toBe(yield* hashOf(taught));
          expect((yield* Replay.record(again)).settings).toEqual(lesson);
        }
        // Since a save, the save holds them.
        const save = yield* Save.make(taught);
        yield* play(taught, 10);
        const tail = yield* Replay.record(taught, save);
        expect(tail.settings).toBeUndefined();
        const present = yield* Replay.verify(
          yield* Replay.decode(yield* Replay.encode(tail)),
          Game
        );
        expect(yield* hashOf(present)).toBe(yield* hashOf(taught));
      })
  );

  it.effect(
    "is refused by a game that can't take its settings, as a load is",
    () =>
      Effect.gen(function* () {
        const fight = yield* make(knights);
        yield* play(fight, 3);
        const recording = yield* Replay.record(fight);
        const plain = yield* App.make(Plain, { seed: 1 });
        yield* plain.tick(1 / 60);
        const none = yield* Replay.record(plain);
        expect(none.settings).toBeUndefined();
        const refused = <A, E>(
          verified: Effect.Effect<A, E>
        ): Effect.Effect<string, A> =>
          Effect.map(Effect.flip(verified), (error) => {
            assert(error instanceof Save.LoadRefused, String(error));
            return `${error.problem}: ${error.message}`;
          });
        expect(yield* refused(Replay.verify(recording, Plain))).toBe(
          "store changed: The run was played with settings, and the game is defined with none."
        );
        expect(
          yield* refused(
            Replay.verify(
              none,
              App.define({
                plugins: Plain.plugins,
                systems: Plain.systems,
                settings: Run,
              })
            )
          )
        ).toBe(
          "store changed: The run was played with no settings, and the game is defined with settings."
        );
        // Settings beside a save are no recording's.
        const written = SchemaBinary.toCodec(Layout);
        const save = yield* Save.make(fight);
        const both = unwrap(
          Schema.encodeExit(written)({
            settings: knights,
            save: Save.encode(save),
            start: 0,
            end: 0,
            endHash: 0,
            deltas: [],
            log: [],
          })
        );
        const failed = yield* Effect.flip(Replay.decode(both));
        expect(failed.message).toMatch(
          /it holds settings beside a save, which holds its run's own/u
        );
      })
  );
});

/**
 * The hash of `Plain` from seed 4 after ten ticks, which arcadekit gave it
 * before a game had settings, with a save of 216 bytes.
 */
const PLAIN_HASH = 2_549_336_234;
