/**
 * A game a host begins from a save, alone or on a room: on its first tick the
 * host issues `Session.Resumed`, then its own `Session.Joined`, and a game
 * that handles it takes away the things of the players the save holds, none
 * of whom is in this game yet.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Query,
  Replay,
  Save,
  Seed,
  World,
} from "arcadekit";
import { Effect, Exit } from "effect";
import { TestClock } from "effect/testing";

import { Hub, Message, Session } from "../src/index.ts";
import type { Room } from "../src/index.ts";
import { HZ, Hall, Hallway, Tap, kit, tap } from "./hallway.ts";
import { failure, opening, until } from "./hosts.ts";

/** The name the host begins its game under, and joins its rooms as. */
const HOST = "arena";

/** A player's things in the game: an entity of its own, with its name. */
const Body = Component.define("resumed/Body", { who: Field.json<string>("") });
const Bodies = Query.all(Body);

const came = Action.handler(Session.Joined, function* (_, { from = "" }) {
  (yield* Commands.spawns(Body)).spawn(Body.of({ who: from }));
});
const went = Action.handler(Session.Left, function* (_, { from }) {
  const commands = yield* Commands;
  (yield* Query.View(Bodies)).each((body, entity) => {
    if (body.who === from) {
      commands.despawn(entity);
    }
  });
});
const resumed = Action.handler(Session.Resumed, function* () {
  const commands = yield* Commands;
  (yield* Query.View(Bodies)).each((_, entity) => {
    commands.despawn(entity);
  });
});

/** A game with no lobby, whose players' things come and go with them. */
const Bodied = App.define({ handlers: [came, went, resumed, tap] as const });

/** Whose things are in `app`'s game, by name. */
const bodies = (app: Pick<App.Any, "read">) =>
  Effect.map(app.read(Query.View(Bodies)), (view) => {
    const names: string[] = [];
    view.each((body) => {
      names.push(body.who);
    });
    return names.toSorted();
  });

/** The kit's actions in a log, each with who it came from, in its order. */
const kits = (log: readonly Action.LogEntry[]) =>
  log.flatMap((entry) =>
    "name" in entry && entry.name.startsWith("arcadekit/Session.")
      ? [{ tick: entry.tick, from: entry.from, name: entry.name }]
      : []
  );

/** A connection of the game, which ticks. */
interface Ticking {
  readonly tick: () => Effect.Effect<boolean, { readonly _tag: string }>;
}

/** Steps `hub`, then ticks each of `ticking`, `steps` times, as the clock moves. */
const walk = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  ticking: readonly Ticking[],
  steps: number
) {
  for (let step = 0; step < steps; step++) {
    hub.step();
    for (const one of ticking) {
      yield* Effect.orDie(one.tick());
    }
    yield* TestClock.adjust(1000 / HZ);
    yield* Effect.yieldNow;
  }
});

/** A peer that joins the game `HOST` hosts on `room`, in lockstep with it. */
const joining = (room: Room.Room) =>
  Session.join(Bodied, room, {
    channel: "hall",
    host: HOST,
    hz: HZ,
    hashEvery: 1,
    ahead: 0,
  });

/** Joins the game as each of `names` while `ticking` ticks: it dies on one that fails. */
const entered = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  ticking: readonly Ticking[],
  names: readonly string[]
) {
  const rooms = yield* Effect.forEach(names, (name) => hub.join(name));
  const done = yield* until(hub, ticking, rooms.map(joining));
  return yield* Effect.forEach(done, ({ exit }) =>
    Exit.isSuccess(exit)
      ? Effect.succeed(exit.value)
      : Effect.die(failure(exit))
  );
});

/** A save of the game, hosted by `HOST`, with each of `names` in it, and whose things it holds. */
const saved = Effect.fnUntraced(function* (names: readonly string[]) {
  const hub = Hub.make({ delay: 1 });
  const host = yield* Session.host(Bodied, yield* hub.join(HOST), {
    channel: "hall",
    hz: HZ,
    hashEvery: 1,
  }).pipe(Seed.withSeed(5));
  const peers = yield* entered(hub, [host], names);
  yield* walk(hub, [host, ...peers], 5);
  return { save: yield* Save.make(host.app), had: yield* bodies(host.app) };
});

/** Whether `app`'s recording, played back alone, ends with its world. */
const playsBack = Effect.fnUntraced(function* (
  app: Pick<App.Any, "phase" | "read">
) {
  const alone = yield* Replay.verify(yield* Replay.record(app), Bodied, {
    hashEvery: 1,
  });
  return (yield* alone.read(World)).hash() === (yield* app.read(World)).hash();
});

describe("a game begun from a save", () => {
  it.effect(
    "issues Session.Resumed from its host on its first tick, before its own Session.Joined, and the game takes away the things of the players its save holds",
    () =>
      Effect.gen(function* () {
        const { save, had } = yield* saved(["grace", "edsger"]);
        expect(had).toEqual([HOST, "edsger", "grace"]);
        const host = yield* Session.alone(Bodied, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
          save,
        });
        const first = host.app.time.tick;
        yield* host.tick();
        yield* host.tick();
        expect(kits(host.app.actionLog)).toEqual([
          { tick: first, from: HOST, name: Session.Resumed.name },
          { tick: first, from: HOST, name: Session.Joined.name },
        ]);
        expect(yield* bodies(host.app)).toEqual([HOST]);
        expect(yield* playsBack(host.app)).toBe(true);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "issues it alone from a server, which doesn't play, and the game takes away every player's things",
    () =>
      Effect.gen(function* () {
        const { save } = yield* saved(["grace", "edsger"]);
        const server = yield* Session.alone(Bodied, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
          save,
          plays: false,
        });
        yield* server.tick();
        expect(kits(server.app.actionLog)).toEqual([
          {
            tick: server.app.time.tick - 1,
            from: HOST,
            name: Session.Resumed.name,
          },
        ]);
        expect(yield* bodies(server.app)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "has a host on a room issue it on every peer's turn, and a peer that joins is sent a save and hears none, and each recording plays back",
    () =>
      Effect.gen(function* () {
        const { save } = yield* saved(["grace", "edsger"]);
        const hub = Hub.make({ delay: 1 });
        const host = yield* Session.host(Bodied, yield* hub.join(HOST), {
          channel: "hall",
          hz: HZ,
          hashEvery: 1,
          save,
        });
        const first = host.app.time.tick;
        // Grace comes in at once, under the name she had in the save.
        const [grace] = yield* entered(hub, [host], ["grace"]);
        const [ada] = yield* entered(hub, [host, grace!], ["ada"]);
        yield* walk(hub, [host, grace!, ada!], 10);
        // Grace comes in on the host's first tick, after its own.
        expect(kits(host.app.actionLog).slice(0, 3)).toEqual([
          { tick: first, from: HOST, name: Session.Resumed.name },
          { tick: first, from: HOST, name: Session.Joined.name },
          { tick: first, from: "grace", name: Session.Joined.name },
        ]);
        expect(kit(host.app.actionLog, Session.Resumed.name)).toEqual([HOST]);
        for (const peer of [grace!, ada!]) {
          expect(kit(peer.app.actionLog, Session.Resumed.name)).toEqual([]);
          expect(yield* bodies(peer.app)).toEqual(["ada", HOST, "grace"]);
          expect(yield* playsBack(peer.app)).toBe(true);
        }
        expect(yield* bodies(host.app)).toEqual(["ada", HOST, "grace"]);
        expect(yield* playsBack(host.app)).toBe(true);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "issues none to a game that doesn't handle it, nor to a game begun with no save",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const hosted = yield* Session.host(Hallway, yield* hub.join(HOST), {
          channel: "hall",
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        yield* hosted.tick();
        const hall = yield* Session.alone(Hallway, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
          save: yield* Save.make(hosted.app),
        });
        yield* hall.tick();
        expect(kits(hall.app.actionLog).map(({ name }) => name)).toEqual([
          Session.Joined.name,
        ]);
        // The hallway counts its host in twice: once in the save, once now.
        expect((yield* hall.app.read(World)).singleton(Hall).in).toBe(2);

        const fresh = yield* Session.alone(Bodied, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        yield* fresh.tick();
        expect(kits(fresh.app.actionLog).map(({ name }) => name)).toEqual([
          Session.Joined.name,
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "drops a Session.Resumed that a player issues itself, the host's or a peer's, or that a peer writes on what it sends its host",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* Session.alone(Bodied, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        // The host's player issues it while the game is played alone, and
        // once it is open.
        yield* host.app.enqueue(Session.Resumed);
        yield* host.tick();
        yield* host.open(yield* hub.join(HOST), { channel: "hall" });
        yield* host.app.enqueue(Session.Resumed);
        yield* walk(hub, [host], 2);
        let channel: Room.Channel | undefined;
        const room = opening(yield* hub.join("grace"), (opened) => {
          channel = opened;
        });
        const [joined] = yield* until(hub, [host], [joining(room)]);
        const grace = Exit.isSuccess(joined!.exit)
          ? joined!.exit.value
          : yield* Effect.die(failure(joined!.exit));
        // Grace's player issues it: her session sends none of it.
        yield* grace.app.enqueue(Session.Resumed);
        yield* walk(hub, [host, grace], 5);
        // Then she writes it on what she sends, ahead of a tap.
        const forged = yield* Effect.orDie(
          Message.encodePlayed({
            first: 0,
            actions: [
              { name: Session.Resumed.name, payload: null },
              { name: Tap.name, payload: { value: 7 } },
            ],
            heard: grace.app.time.tick,
          })
        );
        yield* channel!.send(forged, { to: HOST });
        yield* walk(hub, [host, grace], 10);
        expect(kit(host.app.actionLog, Session.Resumed.name)).toEqual([]);
        expect(kit(grace.app.actionLog, Session.Resumed.name)).toEqual([]);
        expect(kit(host.app.actionLog, Tap.name)).toEqual(["grace"]);
        expect(yield* bodies(host.app)).toEqual([HOST, "grace"]);
        expect(yield* bodies(grace.app)).toEqual([HOST, "grace"]);
      }).pipe(Effect.scoped)
  );
});
