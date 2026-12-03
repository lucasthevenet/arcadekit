/**
 * The demo's game: a fountain that sprays in waves, what a player does, and
 * the plugin it all is, made of the plugins of its folders. `main.ts` runs
 * it, and `corpus.test.ts` loads the saves that builds of the kit wrote of it.
 */
import {
  Action,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Random,
  Singleton,
  System,
  Time,
  Timer,
} from "arcadekit";
import { Effect, Schema } from "effect";

import * as Physics from "./physics/index.ts";
import * as Sketch from "./sketch/index.ts";

const { Frozen, Position, Velocity } = Physics;

// --- game logic spread over many ticks ------------------------------------------
// What the fountain is in the middle of is in the world, so a save holds it
// and a replay or a rewind picks it up where it was.
export const Spray = Singleton.define(
  "demo/Spray",
  { wave: Field.u8, wait: Timer.field },
  { wave: 0, wait: 0 }
);
export const WAVES = 5;
const Fountain = System.tick("Fountain", function* () {
  const spray = yield* Singleton.Write(Spray);
  if (spray.wave >= WAVES) {
    return;
  }
  spray.wait = Timer.tick(spray.wait, (yield* Time).delta);
  if (!Timer.ready(spray.wait)) {
    return;
  }
  spray.wave += 1;
  spray.wait = 0.5;
  const commands = yield* Commands.spawns(Position, Velocity, Timer.Lifetime);
  // Seeded: the same seed sprays the same fountain on every run and machine.
  const random = yield* Random;
  for (let i = 0; i < 100; i++) {
    commands.spawn(
      Position.of({ x: 0, y: 0 }),
      Velocity.of({ x: random.range(-5, 5), y: 8 + spray.wave }),
      Timer.lifetime(1 + random.next())
    );
  }
});

// --- what a player does --------------------------------------------------------------
// Code outside the game changes it with actions alone, which the log holds and
// a replay repeats.
export const Thaw = Action.define("demo/Thaw");
const thaw = Action.handler(Thaw, function* () {
  const commands = yield* Commands;
  for (const entity of (yield* Query.View(
    Query.all().pipe(Query.with(Frozen))
  )).entities()) {
    commands.remove(entity, Frozen);
  }
});
export const Launch = Action.define("demo/Launch", {
  payload: Schema.Struct({ speed: Schema.Number }),
});
const launch = Action.handler(Launch, function* ({ speed }) {
  (yield* Commands.spawns(Position, Velocity)).spawn(
    Position.of({ x: 0, y: 0 }),
    Velocity.of({ x: 0, y: speed })
  );
});

// The demo itself is a plugin too: the ones it is made of, and what no
// plugin of its has.
const Name = Component.define("demo/Name", { value: Field.json<string>("") });
export const Named = Query.all(Name, Position);
export const Demo = Plugin.make("Demo", {
  plugins: [Physics.plugin, Sketch.plugin],
  systems: [Fountain],
  handlers: [thaw, launch],
  // A rock, held in the air until it thaws.
  setup: Effect.gen(function* () {
    (yield* Commands.spawns(Name, Position, Velocity, Frozen)).spawn(
      Name.of({ value: "rock" }),
      Position.of({ x: 0, y: 100 }),
      Velocity,
      Frozen
    );
  }),
});
