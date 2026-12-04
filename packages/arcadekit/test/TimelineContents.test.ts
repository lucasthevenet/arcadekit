import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { partsOf } from "../src/App/Parts.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Event,
  Field,
  Query,
  Singleton,
  System,
  Time,
  Timeline,
} from "../src/index.ts";
import { thrown } from "./checks.ts";
import { lessTransient } from "./wholeWorld.ts";

const Body = Component.define("tc/Body", { x: Field.f32, born: Field.i32 });
const Mark = Component.define(
  "tc/Mark",
  {
    note: Field.json<string>(""),
    handle: Field.transient<{ readonly id: number }>(),
  },
  { storage: "sparse" }
);
const Counter = Singleton.define(
  "tc/Counter",
  { n: Field.i32, handle: Field.transient<{ readonly id: number }>() },
  { n: 0, handle: undefined }
);
const Bumped = Event.define("tc/Bumped", Schema.Struct({ n: Schema.Int }));
const Drop = Action.define("tc/Drop", {
  payload: Schema.Struct({ x: Schema.Number }),
});

const Bodies = Query.all(Body).pipe(Query.writes(Body));
const Marked = Query.all(Body, Mark);
const Moved = Query.all(Body).pipe(Query.changed(Body));

const drop = Action.handler(Drop, function* ({ x }) {
  const { tick } = yield* Time;
  (yield* Commands.spawns(Body, Mark)).spawn(
    Body.of({ x, born: tick }),
    Mark.of({ note: `dropped at ${tick}`, handle: { id: tick } })
  );
});
// Reads the events before they are emitted, so that they wait between ticks.
const Hear = System.tick("tc/Hear", function* () {
  (yield* Event.Reader(Bumped)).read();
});
const Step = System.tick("tc/Step", function* () {
  const { tick } = yield* Time;
  (yield* Query.View(Bodies)).each((body) => {
    body.x += 1;
  });
  const counter = yield* Singleton.Write(Counter);
  counter.n += 1;
  counter.handle = { id: tick };
  const commands = yield* Commands;
  const [marked] = (yield* Query.View(Marked)).entities();
  if (tick % 3 === 0 && marked !== undefined) {
    commands.remove(marked, Mark);
  }
  const [oldest] = (yield* Query.View(Bodies)).entities();
  if (tick % 4 === 0 && oldest !== undefined) {
    commands.despawn(oldest);
  }
});
const Emit = System.tick("tc/Emit", function* () {
  (yield* Event.Emitter(Bumped)).emit({ n: (yield* Time).tick });
});
const Watch = System.tick("tc/Watch", function* () {
  (yield* Query.View(Moved)).each(() => {});
});
// A stage's reader, whose place a moment captured with `stages` holds too.
const Draw = System.frame("tc/Draw", function* () {
  (yield* Query.View(Moved)).each(() => {});
});

const Game = App.define({
  systems: [Hear, Step, Emit, Watch, Draw],
  handlers: [drop],
});

const game = () => App.make(Game);
type Played = Effect.Success<ReturnType<typeof game>>;

/** Ticks of the game, each with a drop queued, then a frame drawn. */
const play = Effect.fnUntraced(function* (app: Played, ticks: number) {
  for (let i = 0; i < ticks; i++) {
    yield* app.enqueue(Drop, { x: i * 10 });
    yield* app.tick(1 / 60);
    yield* app.frame();
  }
});

/** What `Timeline.contents` gives of `app.inspect()`. */
const contentsOf = ({
  entities,
  singletons,
  stores,
  tick,
}: App.Inspection): Timeline.Contents => ({
  entities,
  singletons,
  stores,
  tick,
});

/** What a game holds now, and what its world hashes. */
const now = Effect.fnUntraced(function* (app: Played) {
  const { world } = partsOf(app);
  return {
    hash: world.hash(),
    fullHash: world._fullHash(),
    saved: world.snapshot(),
    contents: contentsOf(yield* app.inspect()),
  };
});

describe("Timeline.contents", () => {
  for (const stages of [false, true]) {
    it.effect(
      `gives what app.inspect() gave at the tick of a moment captured ${stages ? "with" : "without"} stages, while the game plays on as one that read nothing`,
      () =>
        Effect.gen(function* () {
          const app = yield* game();
          const twin = yield* game();
          const both = [app, twin];
          for (const one of both) {
            yield* play(one, 5);
            // Queued for the next tick, beside the events that wait.
            yield* one.enqueue(Drop, { x: -1 });
          }
          const then = yield* now(app);
          const moments: Timeline.Moment[] = [];
          const worldMoments = [];
          for (const one of both) {
            moments.push(yield* Timeline.capture(one, { stages }));
            worldMoments.push(partsOf(one).world._capture());
          }
          // What a moment shows holds something of each part of the game.
          expect(Object.keys(then.contents.stores).toSorted()).toEqual([
            "arcadekit/actions",
            "arcadekit/changes",
            "arcadekit/events",
          ]);
          expect(then.contents.singletons[Counter.component.name]).toEqual({
            n: 5,
            handle: { id: 5 },
          });

          for (const one of both) {
            yield* play(one, 6);
          }
          expect((yield* now(app)).fullHash).not.toBe(then.fullHash);

          const { world } = partsOf(app);
          expect(Timeline.contents(moments[0]!)).toEqual(
            lessTransient(then.contents)
          );
          expect(world._hashAt(worldMoments[0]!)).toBe(then.fullHash);
          expect(world._snapshotAt(worldMoments[0]!)).toEqual(then.saved);
          expect(world._contentsAt(worldMoments[0]!)).toEqual({
            entities: lessTransient(then.contents).entities,
            singletons: lessTransient(then.contents).singletons,
            stores: then.contents.stores,
          });

          // The game is where it was, and goes on as the twin does.
          expect(yield* now(app)).toEqual(yield* now(twin));
          for (let turn = 0; turn < 4; turn++) {
            for (const one of both) {
              yield* play(one, 1);
            }
            expect(yield* now(app)).toEqual(yield* now(twin));
          }
        })
    );
  }

  it.effect(
    "of a moment of a future that a rewind gave up, gives what the game held then",
    () =>
      Effect.gen(function* () {
        const app = yield* game();
        yield* play(app, 3);
        const first = yield* Timeline.capture(app);
        const atFirst = contentsOf(yield* app.inspect());
        yield* play(app, 4);
        const later = yield* Timeline.capture(app);
        const atLater = contentsOf(yield* app.inspect());
        yield* play(app, 2);
        yield* Timeline.rewind(app, first);
        yield* play(app, 1);
        expect(Timeline.contents(later)).toEqual(lessTransient(atLater));
        expect(Timeline.contents(first)).toEqual(lessTransient(atFirst));
        expect(atLater.tick).toBe(7);
      })
  );

  it.effect(
    "of a moment of another app, gives what that app held, whatever the app at hand holds",
    () =>
      Effect.gen(function* () {
        const app = yield* game();
        const other = yield* game();
        yield* play(other, 2);
        const moment = yield* Timeline.capture(other);
        const atMoment = contentsOf(yield* other.inspect());
        yield* play(app, 5);
        yield* play(other, 3);
        expect(Timeline.contents(moment)).toEqual(lessTransient(atMoment));
        // The rewind of the app at hand refuses it, as before.
        expect(yield* thrown(Timeline.rewind(app, moment))).toThrow(
          /did not capture/
        );
      })
  );

  it("throws for a moment Timeline.capture did not take", () => {
    expect(() => Timeline.contents({ tick: 3 })).toThrow(
      "Timeline.contents() was given a moment that Timeline.capture did not take."
    );
  });
});
