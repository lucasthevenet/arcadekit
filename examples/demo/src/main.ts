/**
 * A small simulation that uses every piece of the prototype, laid out as a
 * game is: a folder for each plugin, `game.ts` for the game's own rules and
 * the plugin they all make, and this file, which makes the app.
 *
 *   bun run --cwd examples/demo start
 */
import { NodeRuntime } from "@effect/platform-node";
import {
  App,
  Driver,
  Query,
  Resource,
  Seed,
  Singleton,
  World,
} from "arcadekit";
import { Console, Effect } from "effect";

import { Demo, Launch, Named, Spray, Thaw, WAVES } from "./game.ts";
import { Gravity } from "./physics/index.ts";
import * as Sketch from "./sketch/index.ts";

// --- the entry point -------------------------------------------------------------
// Driver.start makes an app of the game and runs it in the program's scope:
// sixty ticks a second, and the frame stage each time the display is due,
// which under Node is a timer. It hands the app back, and this demo holds the
// run while it steps the same app by hand.
const program = Effect.gen(function* () {
  const note = { frames: 0, highest: 0 };
  yield* Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(App.define({ plugins: [Demo] }), {
        hz: 60,
      }).pipe(Seed.withSeed(7));
      const { app } = run;
      // Paused, the run ticks nothing of its own.
      yield* run.pause;
      yield* Console.log(
        `system order: ${app.systemOrder.join(" -> ")}; each frame: ${app.frameOrder.join(" -> ")}`
      );

      // Outside the game, it is read with app.read.
      const world = yield* app.read(World);
      const named = yield* app.read(Query.View(Named));
      const rockY = (): string => {
        let y = Number.NaN;
        named.each((name, position) => {
          if (name.value === "rock") {
            y = position.y;
          }
        });
        return y.toFixed(1);
      };

      // 1. As fast as possible: three seconds of game time at a fixed 60 Hz.
      const step = Driver.fixedStep(app, { hz: 60, maxStepsPerCall: 1000 });
      const started = performance.now();
      for (let second = 1; second <= 3; second++) {
        yield* step(1);
        yield* Console.log(
          `t=${app.time.elapsed.toFixed(2)}s tick=${app.time.tick} entities=${world.entityCount} ` +
            `rock.y=${rockY()}`
        );
        if (second === 1) {
          yield* app.enqueue(Thaw);
        } // the rock starts falling
      }
      const { wave } = yield* app.read(Singleton.Read(Spray));
      yield* Console.log(
        `180 ticks took ${(performance.now() - started).toFixed(1)} ms; fountain: ${wave} of ${WAVES} waves`
      );

      // 2. Turn-based: nothing happens until a player acts, then exactly one tick.
      const before = app.time.tick;
      yield* app.tick(1);
      yield* Console.log(`turn-based step: tick ${before} -> ${app.time.tick}`);

      // 3. Real time is what the run does next, from here.
      yield* app.enqueue(Launch, { speed: 30 });
      const ticks = app.time.tick;
      const frames = note.frames;
      yield* run.resume;
      // A game runs until its page or its process goes away. This one stops
      // after a quarter of a second, when the scope closes, which stops the
      // frame loop and closes the app.
      yield* Effect.sleep("250 millis");
      yield* Console.log(
        `real time: ${app.time.tick - ticks} ticks and ${note.frames - frames} frames in 250 ms`
      );
    })
  ).pipe(
    Effect.provideService(Sketch.Note, note),
    Effect.provide(Resource.layer(Gravity, -20))
  );
});

// runMain runs the program, reports a failure, and interrupts it when the
// process is told to stop.
NodeRuntime.runMain(program);
