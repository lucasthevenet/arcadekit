/**
 * What the check shows of the server, step by step, against a relay: it
 * ticks with nobody in; players pick it from the list, join, leave stones,
 * end on its hash and leave; one comes back to the same world, on its hash;
 * a crowd plays at once, and what a tick costs it is said; stopped and
 * started again from its save, it has the world it had, and a player that
 * comes back finds what it left; and a second server, on another room in
 * the same folder, keeps a world and a save of its own across a stop and a
 * start; and a server on a room whose name is not a plain file name refuses
 * to begin.
 *
 * `check.ts` runs it against a relay a person started, and `server.test.ts`
 * against one of its own. It dies on the first step that fails, and says
 * which.
 */
import { existsSync, statSync } from "node:fs";
import path from "node:path";

import { Room } from "@arcadekit/net";
import { World } from "arcadekit";
import { Deferred, Effect, Exit, Fiber, Option, Scope, Stream } from "effect";

import { Place, inMeadow } from "./game.ts";
import { play, servers } from "./player.ts";
import type { Address } from "./player.ts";
import { HZ, NotAFileName, SERVER, serve } from "./server.ts";
import type { Server } from "./server.ts";

/** The relay the flow runs against, and how many players come at once. */
export interface Options {
  /** The relay's address, which takes `crowd` and two more in a room. */
  readonly relay: string;
  /** A room of the relay no one else is in, and the room after it with `-beside`. */
  readonly room: string;
  /** The folder the servers keep their saves in, which holds none yet. */
  readonly folder: string;
  /** How many players come at once. */
  readonly crowd: number;
  /** Says a step that held. */
  readonly say: (line: string) => Effect.Effect<void>;
}

/** Dies, saying what did not hold, unless `ok`. */
const holds = (ok: boolean, what: string) =>
  ok
    ? Effect.void
    : Effect.die(new Error(`the server did not do this: ${what}`));

/** The average and the worst of what ticks took, in milliseconds. */
const costOf = (took: readonly number[]) =>
  `${(took.reduce((sum, ms) => sum + ms, 0) / took.length).toFixed(2)} ms on average, ${Math.max(...took).toFixed(2)} at worst`;

/**
 * Starts the server in a fiber of its own, and returns it once it hosts the
 * game, with what stops it: its ticks end, it writes its save, and leaves.
 */
const start = (relay: string, room: string, folder: string) =>
  Effect.gen(function* () {
    const ready = yield* Deferred.make<Server>();
    const fiber = yield* Effect.forkChild(
      Effect.scoped(
        Effect.gen(function* () {
          const server = yield* serve({ relay, room, folder });
          yield* Deferred.succeed(ready, server);
          return yield* server.run;
        })
      ).pipe(
        Effect.orDie,
        Effect.onError((cause) => Deferred.failCause(ready, cause))
      )
    );
    return {
      server: yield* Deferred.await(ready),
      stop: Fiber.interrupt(fiber),
    };
  });

/** A player in the server's game, in a scope of its own that `gone` closes. */
const come = (address: Address, name: string) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const live = yield* Scope.provide(play(address, name), scope).pipe(
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.die(new Error(`${name} never came into the game`)),
      })
    );
    return { name, live, gone: Scope.close(scope, Exit.void) };
  });
type Player = Effect.Success<ReturnType<typeof come>>;

/**
 * Waits until the relay has let `name` go from `room`, as a peer that joins
 * the room to look sees.
 *
 * Stands in for a defect of the kit: a room joined again at once under its
 * name is refused, "name taken", since the relay lets the name go only once
 * it hears the old socket close, and a first connect does not try again. A
 * player or a server that comes back under its name waits for it here.
 */
const letGo = (relay: string, room: string, name: string) =>
  Effect.gen(function* () {
    const gone = yield* Effect.scoped(
      Effect.gen(function* () {
        const looking = yield* Room.join({ relay, room, me: "observer" });
        return yield* looking.changes.pipe(
          Stream.filter((members) => !members.includes(name)),
          Stream.runHead,
          Effect.orDie,
          Effect.timeoutOrElse({
            duration: "5 seconds",
            orElse: () => Effect.succeedNone,
          })
        );
      })
    );
    yield* holds(
      Option.isSome(gone),
      `let ${name} go from ${room} once it left`
    );
  });

/**
 * A player that comes back under its name, once the relay let it go: it
 * stands in for the kit's defect `letGo` says, and is `come` without it.
 */
const comeBack = (address: Address, name: string) =>
  Effect.andThen(letGo(address.relay, address.room, name), come(address, name));

/**
 * Ticks each player as far as the server's turns go, for `ms`. The flow
 * ticks the players itself, not under a driver, so that it can stop each on
 * the server's tick and read its hash there. A peer's `tick` runs a turn
 * that has come, or says none has, and nothing waits for the next: it looks
 * again after half a tick, and `onServersHash` after 5 ms.
 */
const keepUp = (players: readonly Player[], ms: number) =>
  Effect.gen(function* () {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      for (const { live } of players) {
        while (yield* live.tick()) {
          // Each call runs one turn: on to the last that has come.
        }
      }
      yield* Effect.sleep(1000 / HZ / 2);
    }
  });

/**
 * Reads the server's tick and hash between two of its ticks, then ticks each
 * player to that tick, and holds that each is on that hash there.
 */
const onServersHash = (server: Server, players: readonly Player[]) =>
  Effect.gen(function* () {
    const at = yield* server.between(
      Effect.map(server.app.read(World), (world) => ({
        tick: server.app.time.tick,
        hash: world.hash(),
      }))
    );
    for (const { name, live } of players) {
      for (let i = 0; i < 400 && live.app.time.tick < at.tick; i++) {
        if (!(yield* live.tick())) {
          yield* Effect.sleep(5);
        }
      }
      const hash = (yield* live.app.read(World)).hash();
      yield* holds(
        live.app.time.tick === at.tick && hash === at.hash,
        `${name} ended on tick ${live.app.time.tick} and hash ${hash}, the server on tick ${at.tick} and hash ${at.hash}`
      );
    }
    return at.tick;
  });

/** Leaves the game, as a player does, and its room. */
const leave = (player: Player) =>
  Effect.andThen(player.live.leave, player.gone);

export const flow = Effect.fnUntraced(function* ({
  relay,
  room,
  folder,
  crowd,
  say,
}: Options) {
  const first = yield* start(relay, room, folder);
  let server = first.server;
  const inServers = () => server.between(inMeadow(server.app));

  // --- it ticks with nobody in ---------------------------------------------
  server.took();
  yield* Effect.sleep(1000);
  const alone = server.took();
  yield* holds(
    alone.length >= HZ / 2,
    `tick at ${HZ} a second with nobody in: ${alone.length} ticks in a second`
  );
  yield* say(
    `✓ the server ticks with nobody in: ${alone.length} ticks in a second, ${costOf(alone)}`
  );

  // --- players pick it from the list, join, leave stones, and go -------------
  const besideRoom = `${room}-beside`;
  const [address, besideAddress] = servers(relay, [room, besideRoom]);
  if (address === undefined || besideAddress === undefined) {
    return yield* Effect.die(new Error("the list of servers is short"));
  }
  const ada = yield* come(address, "ada");
  const grace = yield* come(address, "grace");
  yield* ada.live.app.enqueue(Place, { x: 1, y: 1 });
  yield* ada.live.app.enqueue(Place, { x: 2, y: 1 });
  yield* grace.live.app.enqueue(Place, { x: 5, y: 5 });
  yield* keepUp([ada, grace], 400);
  const met = yield* inServers();
  yield* holds(
    met.bodies.join() === "ada,grace" && met.stones.length === 3,
    `bring a body for each player and keep their stones: ${JSON.stringify(met)}`
  );
  const tick = yield* onServersHash(server, [ada, grace]);
  yield* say(
    `✓ ada and grace picked the server from the list, joined it, left 3 stones, and are on its hash at tick ${tick}`
  );
  yield* leave(grace);
  yield* leave(ada);
  const empty = yield* inServers();
  yield* holds(
    empty.bodies.length === 0 && empty.stones.join() === met.stones.join(),
    `take the bodies of the players that left and keep their stones: ${JSON.stringify(empty)}`
  );
  yield* say(
    `✓ both left: their bodies went with them, and their ${empty.stones.length} stones stay`
  );

  // --- one comes back ---------------------------------------------------------
  const back = yield* comeBack(address, "ada");
  yield* keepUp([back], 300);
  const again = yield* inServers();
  const found = yield* inMeadow(back.live.app);
  yield* holds(
    again.stones.join() === empty.stones.join() &&
      again.bodies.join() === "ada" &&
      found.stones.join() === empty.stones.join(),
    `keep its world for a player that comes back: ${JSON.stringify(found)}`
  );
  const backTick = yield* onServersHash(server, [back]);
  yield* say(
    `✓ ada came back to the same world, with a body again, found the ${found.stones.length} stones, and is on the server's hash at tick ${backTick}`
  );
  yield* leave(back);

  // --- a crowd at once ----------------------------------------------------------
  const names = Array.from(
    { length: crowd },
    (_, at) => `player-${String(at + 1).padStart(2, "0")}`
  );
  const joining = performance.now();
  const players = yield* Effect.forEach(names, (name) => come(address, name), {
    concurrency: "unbounded",
  });
  const joinedIn = performance.now() - joining;
  // For a second, each player leaves a stone on every tick.
  server.took();
  for (let beat = 0; beat < HZ; beat++) {
    for (const [at, { live }] of players.entries()) {
      yield* live.app.enqueue(Place, { x: at, y: 10 + beat });
    }
    yield* keepUp(players, 1000 / HZ);
  }
  const busy = server.took();
  yield* keepUp(players, 300);
  const crowded = yield* inServers();
  yield* holds(
    crowded.bodies.length === crowd &&
      crowded.stones.length === empty.stones.length + crowd * HZ,
    `take ${crowd} players at once: ${crowded.bodies.length} bodies, ${crowded.stones.length} stones`
  );
  const crowdTick = yield* onServersHash(server, players);
  yield* say(
    `✓ ${crowd} players joined at once in ${Math.round(joinedIn)} ms, each left a stone on every tick for a second, and all are on the server's hash at tick ${crowdTick}`
  );
  yield* say(
    `✓ with ${crowd} players in, a tick took the server ${costOf(busy)}, of the ${1000 / HZ} ms it has at ${HZ} a second`
  );
  yield* Effect.forEach(players, leave, { concurrency: "unbounded" });

  // --- stopped, and started again from its save ---------------------------------
  // It writes its save every 5 seconds, the first on its tick 100, and says
  // nothing as it does: the flow looks for the file.
  const { file } = server;
  for (let i = 0; i < 200 && !existsSync(file); i++) {
    yield* Effect.sleep(50);
  }
  yield* holds(
    existsSync(file) && file === path.join(folder, `${room}.save`),
    `write its save as it runs, to ${room}.save in its folder, every 5 seconds: ${file}`
  );
  yield* say(
    `✓ the server wrote its save as it ran, before it was stopped: ${path.basename(file)}, ${statSync(file).size} bytes`
  );

  // A second server, on another room, in the same folder.
  const beside = yield* start(relay, besideRoom, folder);
  yield* holds(
    beside.server.began === undefined && beside.server.file !== file,
    `begin a new world for another room, with a save of its own: ${beside.server.file}`
  );
  const visitor = yield* come(besideAddress, "grace");
  yield* visitor.live.app.enqueue(Place, { x: 4, y: 4 });
  yield* keepUp([visitor], 300);
  yield* leave(visitor);
  const besideBefore = yield* beside.server.between(
    inMeadow(beside.server.app)
  );
  yield* holds(
    besideBefore.stones.join() === "grace at 4,4",
    `keep a world of its own beside the first: ${JSON.stringify(besideBefore)}`
  );
  yield* say(
    `✓ a second server, on ${besideRoom} in the same folder, began a new world of its own, and grace left a stone in it`
  );

  const stays = yield* comeBack(address, "ada");
  yield* stays.live.app.enqueue(Place, { x: 9, y: 9 });
  yield* keepUp([stays], 300);
  const before = yield* inServers();
  yield* Effect.all([first.stop, beside.stop], { concurrency: "unbounded" });
  // Their last ticks, of which each wrote its save.
  const stoppedAt = server.app.time.tick;
  const besideStoppedAt = beside.server.app.time.tick;
  // The server ended the game as it left, and the player hears it as it
  // ticks: on the tick of the turn that says so.
  let ticked: Exit.Exit<unknown, { readonly _tag: string }> = Exit.void;
  for (let i = 0; i < 400 && Exit.isSuccess(ticked); i++) {
    ticked = yield* Effect.exit(stays.live.tick());
    yield* Effect.sleep(5);
  }
  const ended = Exit.isFailure(ticked)
    ? Option.getOrUndefined(Exit.findErrorOption(ticked))?._tag
    : "nothing";
  yield* holds(
    ended === "SessionDropped",
    `end the game for the player in it as it stopped: it heard ${ended}`
  );
  yield* stays.gone;
  yield* say(
    `✓ the server stopped at tick ${stoppedAt} with ada in: it wrote its save, ${statSync(file).size} bytes, and her game ended (${ended})`
  );

  yield* letGo(relay, room, SERVER);
  const second = yield* start(relay, room, folder);
  yield* letGo(relay, besideRoom, SERVER);
  const besideAgain = yield* start(relay, besideRoom, folder);
  server = second.server;
  // It hears Session.Resumed on the first tick it runs from its save, on a
  // fiber of its own that says nothing as it ticks: the flow reads its tick
  // until it is past the save's.
  for (let i = 0; i < 100 && server.app.time.tick <= stoppedAt; i++) {
    yield* Effect.sleep(10);
  }
  const resumed = yield* inServers();
  yield* holds(
    server.began === stoppedAt &&
      resumed.resumed === 1 &&
      resumed.bodies.length === 0 &&
      resumed.stones.join() === before.stones.join() &&
      server.app.time.tick > stoppedAt,
    `start again from its save at tick ${stoppedAt}, hear Session.Resumed, and keep no body of the run before: began at ${server.began}, ${JSON.stringify(resumed)} at tick ${server.app.time.tick}`
  );
  yield* say(
    `✓ started again, it began from its save at tick ${stoppedAt}, heard Session.Resumed, took away ada's body of the run before, and has its ${resumed.stones.length} stones`
  );
  const besideResumed = yield* besideAgain.server.between(
    inMeadow(besideAgain.server.app)
  );
  yield* holds(
    besideAgain.server.began === besideStoppedAt &&
      besideResumed.stones.join() === besideBefore.stones.join(),
    `begin the second server again from a save of its own, at tick ${besideStoppedAt}: began at ${besideAgain.server.began}, ${JSON.stringify(besideResumed)}`
  );
  yield* say(
    `✓ stopped and started again, the second server began from ${path.basename(besideAgain.server.file)} at tick ${besideStoppedAt}, with grace's stone, and the first has none of it`
  );
  const returns = yield* comeBack(address, "ada");
  yield* keepUp([returns], 300);
  const hers = yield* inMeadow(returns.live.app);
  yield* holds(
    hers.bodies.join() === "ada" && hers.stones.includes("ada at 9,9"),
    `keep what a player left across a restart: ${JSON.stringify(hers)}`
  );
  const lastTick = yield* onServersHash(server, [returns]);
  yield* say(
    `✓ ada came back to the server begun again, found the stone she left before it stopped, and is on its hash at tick ${lastTick}`
  );
  yield* leave(returns);
  yield* Effect.all([second.stop, besideAgain.stop], {
    concurrency: "unbounded",
  });

  // Rooms whose names a save can't be named after: one in a folder of its
  // own, and one outside the folder.
  const unnamed = [`${room}/x`, `../${room}`];
  const refusals = yield* Effect.forEach(unnamed, (name) =>
    Effect.map(
      Effect.exit(Effect.scoped(serve({ relay, room: name, folder }))),
      (exit) =>
        Exit.isFailure(exit)
          ? Option.getOrUndefined(Exit.findErrorOption(exit))
          : undefined
    )
  );
  yield* holds(
    refusals.every((refusal) => refusal instanceof NotAFileName),
    `refuse a room that is not a plain file name as it begins: ${refusals.map((refusal) => refusal?.message ?? "no refusal").join(" | ")}`
  );
  yield* say(
    `✓ a server on ${unnamed.map((name) => `"${name}"`).join(" or ")} refused to begin, before it joined the room or read a save: "${refusals[0]?.message}"`
  );
});
