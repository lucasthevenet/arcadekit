/**
 * What playing on several machines costs beside the game's own ticks: the
 * message a peer writes for each tick, and a tick that `Session.syncTest`
 * checks for what a rewind would not put back, beside the same tick
 * unchecked.
 *
 * `bench/compare.ts` runs them for two builds, turn and turn about, to say
 * whether a change made any of them slower: the `net` job of the
 * `Benchmarks` workflow. A variant is run on its own as
 *
 *   node --import tsx --conditions=source bench/net.ts <name>
 *
 * which prints the median milliseconds of a pass, and with no name each
 * variant is reported, the fastest of three processes:
 *
 *   bun run --cwd packages/net bench
 *
 * Each run is a process of its own, as arcadekit's `bench/core.ts` says why,
 * and measures as arcadekit's `bench/app.ts` does, with its `measureEffect`.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { App, Commands, Plugin, Query, Seed, System, Time } from "arcadekit";
import { Effect, Exit } from "effect";

import { Moving, measureEffect } from "../../arcadekit/bench/app.ts";
import { Position, Velocity, inUnit } from "../../arcadekit/bench/core.ts";
import type { Variant } from "../../arcadekit/bench/core.ts";
import { Message, Session } from "../src/index.ts";

// As arcadekit's `bench/core.ts` has it.
const DT = 1 / 60;

/** A thousand entities, spawned by a game's setup. */
const Thousand = Plugin.make("bench/Thousand", {
  setup: Effect.gen(function* () {
    const commands = yield* Commands.spawns(Position, Velocity);
    for (let i = 0; i < 1000; i++) {
      commands.spawn(Position.of({ x: i, y: i }), Velocity.of({ x: 1, y: 2 }));
    }
  }),
});

/** Moves what moves by its velocity, as arcadekit's `bench/accessors.ts` does. */
const Movement = System.tick("Movement", function* () {
  const moving = yield* Query.View(Moving);
  const { delta } = yield* Time;
  moving.each((pos, vel) => {
    pos.x += vel.x * delta;
    pos.y += vel.y * delta;
  });
});

/** Keeps what moves within a square of 1,000. */
const Wrap = System.tick("Wrap", function* () {
  (yield* Query.View(Moving)).each((pos) => {
    if (pos.x > 1000) {
      pos.x -= 1000;
    }
    if (pos.y > 1000) {
      pos.y -= 1000;
    }
  });
});

/**
 * Median milliseconds of a tick of a game of 1,000 entities and two
 * systems, run by `Session.syncTest` when `checked`, or by `app.tick`.
 */
const syncing = (checked: boolean): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const game = App.define({
        plugins: [Thousand],
        systems: [Movement, Wrap],
      });
      if (checked) {
        const test = yield* Session.syncTest(game).pipe(Seed.withSeed(0));
        const ms = yield* measureEffect(() => test.tick(DT));
        if (test.checked !== 380) {
          throw new Error(`It checked ${test.checked} ticks, not 380.`);
        }
        return ms;
      }
      const app = yield* App.make(game).pipe(Seed.withSeed(0));
      const ms = yield* measureEffect(() => app.tick(DT));
      if (app.time.tick !== 380) {
        throw new Error(`It ran ${app.time.tick} ticks, not 380.`);
      }
      return ms;
    })
  );

/** Median milliseconds of writing a peer's message for a tick as bytes, as a transport does to send it. */
const encoding = (): number => {
  const message: Message.Message = {
    from: "ada",
    tick: 120,
    actions: [{ name: "bench/Move", payload: { dx: 1, dy: 0 } }],
    hashChecks: [{ tick: 119, hash: 2_654_435_761 }],
    heard: 118,
    at: 120,
    lead: 1,
  };
  // A build whose message has no field of this one, as the base of a change
  // that renames one, would write less of it and be timed on other work. It
  // throws here, so that bench/compare.ts runs the base's own file instead.
  const read = Message.decode(Effect.runSync(Message.encode(message)));
  if (!Exit.isSuccess(read) || !isDeepStrictEqual(read.value, message)) {
    throw new Error(
      "This build's Message.decode does not give back the message that messageEncode writes."
    );
  }
  return Effect.runSync(
    measureEffect(() => Message.encode(message), 50_000, 20_000)
  );
};

export const variants: Record<string, Variant> = {
  // A tick checked for what a rewind would not put back: a capture, a
  // rewind, the tick run twice, and a world hash after each system.
  syncTest: {
    unit: "matches",
    label: "Session.syncTest: a tick, 1,000 entities, two systems",
    run: () => syncing(true),
  },
  syncTestWithout: {
    unit: "matches",
    label: "app.tick: the same game, unchecked",
    run: () => syncing(false),
  },

  // A peer writes one message for every tick, and its transport sends it.
  messageEncode: {
    unit: "matches",
    label: "Message.encode: a tick's message, one action and a hash check",
    run: encoding,
  },
};

// Run as a program: one variant, and its median on the last line, or each
// variant, the fastest of three processes, one a line.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const name = process.argv[2];
  if (name === undefined) {
    const self = fileURLToPath(import.meta.url);
    const width = Math.max(
      ...Object.values(variants).map(({ label }) => label.length)
    );
    for (const [one, variant] of Object.entries(variants)) {
      let ms = Infinity;
      for (let attempt = 0; attempt < 3; attempt++) {
        const out = execFileSync(
          process.execPath,
          ["--import", "tsx", "--conditions=source", self, one],
          { encoding: "utf8" }
        );
        ms = Math.min(ms, JSON.parse(out.trim().split("\n").pop()!) as number);
      }
      const { unit, value } = inUnit(variant, ms);
      console.log(
        `${variant.label.padEnd(width)} ${value.toFixed(2).padStart(8)} ${unit}`
      );
    }
  } else {
    const variant = variants[name];
    if (variant === undefined) {
      throw new Error(
        `bench/net.ts is given the name of a variant, one of: ${Object.keys(variants).join(", ")}.`
      );
    }
    console.log(JSON.stringify(variant.run()));
  }
}
