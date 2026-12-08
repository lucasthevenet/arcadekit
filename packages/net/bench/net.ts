/**
 * What playing on several machines costs beside the game's own ticks: the
 * message a peer writes for each tick, a tick that `Session.syncTest`
 * checks for what a rewind would not put back, beside the same tick
 * unchecked, a tick of a game a host orders, played alone and open to
 * others, beside the same game's tick with no host, and a peer's tick in a
 * match of 48 a host orders, as it runs the host's turns alone and as it
 * runs ahead of them.
 *
 * How matches of 48 go as their frames take longer, how far a peer leads
 * its host and how often it goes back, is printed by
 *
 *   node --import tsx --conditions=source bench/net.ts matches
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

import {
  Action,
  App,
  Commands,
  Field,
  Plugin,
  Query,
  Seed,
  Singleton,
  System,
  Time,
  World,
} from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Clock, Duration, Effect, Exit, Schema } from "effect";

import { Moving, measureEffect } from "../../arcadekit/bench/app.ts";
import { Position, Velocity, inUnit } from "../../arcadekit/bench/core.ts";
import type { Variant } from "../../arcadekit/bench/core.ts";
import { Hub, Message, Session } from "../src/index.ts";

// As arcadekit's `bench/core.ts` has it.
const DT = 1 / 60;

/** `count` entities that move, spawned by a game's setup. */
const movers = (name: string, count: number) =>
  Plugin.make(name, {
    setup: Effect.gen(function* () {
      const commands = yield* Commands.spawns(Position, Velocity);
      for (let i = 0; i < count; i++) {
        commands.spawn(
          Position.of({ x: i, y: i }),
          Velocity.of({ x: 1, y: 2 })
        );
      }
    }),
  });

/** A thousand entities, spawned by a game's setup. */
const Thousand = movers("bench/Thousand", 1000);
/** A hundred, for a game 48 peers play at once in one process. */
const Hundred = movers("bench/Hundred", 100);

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

/**
 * Median milliseconds of a tick of a game of 1,000 entities and two
 * systems, with an action its player issued before it, and its input stage
 * first, as a driver steps it: of `App.make`'s app, of the same game a host
 * orders, played alone, or open on a channel of a hub with nobody else in
 * it.
 */
const hosting = (by: "app" | "alone" | "open"): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const game = App.define({
        plugins: [Thousand],
        systems: [Movement, Wrap],
        handlers: [nudge],
      });
      if (by === "app") {
        const app = yield* App.make(game).pipe(Seed.withSeed(0));
        return yield* measureEffect(() =>
          Effect.andThen(
            app.enqueue(Nudge, { by: 1 }),
            Effect.andThen(app.input(), app.tick(DT))
          )
        );
      }
      const live =
        by === "alone"
          ? yield* Session.alone(game, { me: "ada", hz: 60 }).pipe(
              Seed.withSeed(0)
            )
          : yield* Session.host(game, yield* Hub.make().join("ada"), {
              channel: "arena",
              hz: 60,
            }).pipe(Seed.withSeed(0));
      const ms = yield* measureEffect(() =>
        Effect.andThen(live.app.enqueue(Nudge, { by: 1 }), live.tick())
      );
      // A build whose host put its player's actions on no tick would be
      // timed on less work.
      const { sum } = (yield* live.app.read(World)).singleton(Nudged);
      if (live.app.time.tick !== 380 || sum !== 380) {
        throw new Error(
          `It ran ${live.app.time.tick} ticks, and ${sum} nudges, not 380 of each.`
        );
      }
      return ms;
    }).pipe(Effect.scoped)
  );

/** Median milliseconds of writing a peer's message for a tick as bytes, as a session does to send it. */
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

/** The ticks a second a match of 48 runs at. */
const HZ = 30;

/** What a player does now and then: adds to a tally of the game's. */
const Nudge = Action.define("bench/Nudge", {
  payload: Schema.Struct({ by: Schema.Int }),
});
const Nudged = Singleton.define("bench/Nudged", { sum: Field.i32 }, { sum: 0 });
const nudge = Action.handler(Nudge, function* ({ by }) {
  (yield* Singleton.Write(Nudged)).sum += by;
});

/** The game of a match of 48: a hundred movers, and the players' tally. */
const Arena = App.define({
  plugins: [Hundred],
  systems: [Movement, Wrap],
  handlers: [nudge],
});

/**
 * A clock that moves only when `adjust` moves it, and wakes what sleeps on it
 * as it does: a match plays a tick's time a step, and runs within
 * `Effect.runSync`, which waits on nothing.
 */
const manualClock = () => {
  let now = 0;
  let sleeps: { readonly at: number; readonly wake: () => void }[] = [];
  const nanos = () => BigInt(Math.round(now * 1_000_000));
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => now,
    currentTimeMillis: Effect.sync(() => now),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: (duration) =>
      Effect.callback<void>((resume) => {
        const sleep = {
          at: now + Duration.toMillis(duration),
          wake: () => resume(Effect.void),
        };
        sleeps.push(sleep);
        return Effect.sync(() => {
          sleeps = sleeps.filter((one) => one !== sleep);
        });
      }),
  };
  return {
    clock,
    adjust: (millis: number) =>
      Effect.suspend(() => {
        now += millis;
        const due = sleeps.filter(({ at }) => at <= now);
        sleeps = sleeps.filter(({ at }) => at > now);
        for (const { wake } of due) {
          wake();
        }
        return Effect.yieldNow;
      }),
  };
};

/** How a match of 48 went, for its measured peer and on average a peer. */
interface Played {
  /** Median milliseconds of the measured peer's tick. */
  readonly ms: number;
  /** Ticks a peer ran again, a second, on average. */
  readonly resimulated: number;
  /** Times a peer went back, a second, on average. */
  readonly rewinds: number;
  /** How far the measured peer's tick ended past its host's. */
  readonly lead: number;
}

/** The seconds of a match of 48 that are timed. */
const SECONDS = 5;

/**
 * A match of 48 over a hub whose frames take `lag` steps each way, a step a
 * tick: a host and 47 peers that join it, each running `ahead` ticks past
 * its host's turns at most, and each player nudging the tally on one tick in
 * ten, so that a turn holds about five nudges of others. It plays two
 * seconds for each peer to find its pace, then `SECONDS`, and times the
 * ticks of one peer.
 */
const matchOf48 = (lag: number, ahead: number): Played => {
  const { adjust, clock } = manualClock();
  return Effect.runSync(
    Effect.gen(function* () {
      const hub = Hub.make({ delay: lag });
      const host = yield* Session.host(Arena, yield* hub.join("p00"), {
        channel: "arena",
        hz: HZ,
      }).pipe(Seed.withSeed(1));
      const joining = (name: string) =>
        Effect.flatMap(hub.join(name), (room) =>
          Session.join(Arena, room, {
            channel: "arena",
            host: "p00",
            hz: HZ,
            ahead,
          })
        );
      const peers: Effect.Success<ReturnType<typeof joining>>[] = [];
      for (let at = 1; at < 48; at++) {
        yield* Effect.forkChild(
          Effect.flatMap(joining(`p${String(at).padStart(2, "0")}`), (peer) =>
            Effect.sync(() => peers.push(peer))
          )
        );
      }
      for (let step = 0; peers.length < 47; step++) {
        if (step === 600) {
          throw new Error(`${47 - peers.length} peers never joined.`);
        }
        hub.step();
        yield* Effect.orDie(host.tick());
        for (const peer of peers) {
          yield* Effect.orDie(peer.tick());
        }
        yield* adjust(1000 / HZ);
      }
      const dice = new Rng(7);
      const measured = peers[0]!;
      const samples: number[] = [];
      const step = Effect.fnUntraced(function* (timed: boolean) {
        hub.step();
        for (const peer of [host, ...peers]) {
          if (dice.int(1, 10) === 1) {
            yield* peer.app.enqueue(Nudge, { by: dice.int(1, 9) });
          }
          const start = performance.now();
          yield* Effect.orDie(peer.tick());
          if (timed && peer === measured) {
            samples.push(performance.now() - start);
          }
        }
        yield* adjust(1000 / HZ);
      });
      for (let at = 0; at < 2 * HZ; at++) {
        yield* step(false);
      }
      const before = peers.map(({ stats }) => ({ ...stats }));
      for (let at = 0; at < SECONDS * HZ; at++) {
        yield* step(true);
      }
      // A build whose peer of a host runs no tick ahead would be timed on
      // less work. It throws here, so that bench/compare.ts runs the base's
      // own file instead.
      if (ahead > 0 && peers.every(({ stats }) => stats.kept === 0)) {
        throw new Error("This build's peer of a host runs no tick ahead.");
      }
      const each = (key: "resimulated" | "rewinds") =>
        peers.reduce(
          (sum, { stats }, at) => sum + stats[key] - before[at]![key],
          0
        ) /
        peers.length /
        SECONDS;
      samples.sort((a, b) => a - b);
      return {
        ms: samples[samples.length >> 1]!,
        resimulated: each("resimulated"),
        rewinds: each("rewinds"),
        lead: measured.app.time.tick - host.app.time.tick,
      };
    }).pipe(Effect.scoped, Effect.provideService(Clock.Clock, clock))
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

  // A game a host orders, played alone, beside the same game no host
  // orders, and open to others with nobody in: what the host adds to a
  // tick, and what it adds while it is open.
  appTick: {
    unit: "matches",
    label: "app.tick: 1,000 entities, two systems, an action a tick",
    run: () => hosting("app"),
  },
  hostAlone: {
    unit: "matches",
    label: "Session.alone: the same game's tick, played alone",
    run: () => hosting("alone"),
  },
  hostOpen: {
    unit: "matches",
    label: "Session.host: the same game's tick, open, nobody in",
    run: () => hosting("open"),
  },

  // A peer writes one message for every tick, and its room sends it.
  messageEncode: {
    unit: "matches",
    label: "Message.encode: a tick's message, one action and a hash check",
    run: encoding,
  },

  // A peer's tick in a match of 48 a host orders: the turns it has alone,
  // or with the ticks it runs ahead of them, and those a turn sends it back
  // over, as its frames take longer each way.
  hostedPeer: {
    unit: "matches",
    label: "Session.join: a peer's tick of 48, its host's turns, 2 steps",
    run: () => matchOf48(2, 0).ms,
  },
  hostedAhead2: {
    unit: "matches",
    label: "Session.join: a peer's tick of 48, ahead 8, 2 steps each way",
    run: () => matchOf48(2, 8).ms,
  },
  hostedAhead4: {
    unit: "matches",
    label: "Session.join: a peer's tick of 48, ahead 8, 4 steps each way",
    run: () => matchOf48(4, 8).ms,
  },
  hostedAhead8: {
    unit: "matches",
    label: "Session.join: a peer's tick of 48, ahead 8, 8 steps each way",
    run: () => matchOf48(8, 8).ms,
  },
};

// Run as a program: one variant, and its median on the last line, or each
// variant, the fastest of three processes, one a line; or, given `matches`,
// how matches of 48 go as their frames take longer.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const name = process.argv[2];
  if (name === "matches") {
    console.log(
      "steps each way | ahead | lead | went back /s | ticks run again /s | µs a tick"
    );
    for (const lag of [2, 4, 8]) {
      for (const ahead of [0, 8]) {
        const { lead, ms, resimulated, rewinds } = matchOf48(lag, ahead);
        console.log(
          [
            lag,
            ahead,
            lead,
            rewinds.toFixed(1),
            resimulated.toFixed(1),
            (ms * 1000).toFixed(0),
          ].join(" | ")
        );
      }
    }
  } else if (name === undefined) {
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
