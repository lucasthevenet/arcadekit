/**
 * What `Party.match` tells each peer of the matches its lobby begins: peers
 * that run ahead by as much as they like, over rooms that hold and reorder
 * what they carry, in a game that draws on every tick, play short matches
 * back to back as peers come and crash. Each answer a peer is given is the
 * match the host's world entered, and a peer never changes its answer.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  App,
  Field,
  Plugin,
  Random,
  Seed,
  Singleton,
  State,
  System,
  View,
} from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Hub, Lobby, Room, Session } from "../src/index.ts";
import { unsteady, until } from "./hosts.ts";
import { End, Party, Rules } from "./party.ts";

const HZ = 60;
const CHANNEL = "party";

/** What a lobby screen does as its players gather: it draws on every tick. */
const Churn = System.tick("begun/Churn", function* () {
  (yield* Random).int(0, 9);
});

/** Each match the game entered, as the lobby held it then, in its JSON form. */
const Entered = Singleton.define(
  "begun/Entered",
  { matches: Field.json<readonly string[]>([]) },
  { matches: [] }
);

const entered = State.onEnter(
  Lobby.Phase,
  "playing",
  "begun/Enter",
  function* () {
    const { players, seed, settings, picks, began } = yield* Singleton.Read(
      Party.Held
    );
    const written = yield* Singleton.Write(Entered);
    written.matches = [
      ...written.matches,
      JSON.stringify({ players, seed, settings, picks, began }),
    ];
  }
);

const Drawing = App.define({
  plugins: [
    View.plugin,
    Party,
    Rules,
    Plugin.make("begun/Drawing", { systems: [Churn, entered] }),
  ],
});

/** How far a peer runs ahead: by default, or 1, 2 or 16 ticks. */
const AHEADS = [undefined, 1, 2, 16] as const;

/** A peer that joins the party ada hosts, in `room`, `ahead` ticks ahead at most. */
const joining = (room: Room.Room, ahead: number | undefined) =>
  Session.join(Drawing, room, {
    channel: CHANNEL,
    host: "ada",
    hz: HZ,
    hashEvery: 1,
    entry: Party.entry,
    ...(ahead === undefined ? {} : { ahead }),
  });

interface Peer {
  readonly name: string;
  readonly scope: Scope.Closeable;
  readonly connected: Effect.Success<ReturnType<typeof joining>>;
}

/** Plays a party of `seed`, and says what went otherwise than the host's world. */
const played = Effect.fnUntraced(function* (seed: number) {
  const dice = new Rng(seed * 13 + 5);
  const hub = Hub.make({ delay: { min: 0, max: dice.int(1, 6) }, seed });
  const host = yield* Session.host(
    Drawing,
    unsteady(yield* hub.join("ada"), dice),
    {
      channel: CHANNEL,
      hz: HZ,
      hashEvery: 1,
      entry: Party.entry,
      admit: Party.admit,
      awayFor: 1_500,
    }
  ).pipe(Seed.withSeed(seed));
  const peers: Peer[] = [];
  let made = 0;
  const join = Effect.gen(function* () {
    const name = `p${made++}`;
    const scope = yield* Scope.make();
    const room = unsteady(
      yield* hub.join(name).pipe(Scope.provide(scope)),
      dice
    );
    const ahead = AHEADS[dice.int(0, AHEADS.length - 1)];
    const [joined] = yield* until(
      hub,
      [host, ...peers.map((peer) => peer.connected)],
      [joining(room, ahead).pipe(Scope.provide(scope))],
      { steps: 3_000 }
    );
    if (Exit.isSuccess(joined!.exit)) {
      peers.push({ name, scope, connected: joined!.exit.value });
    } else {
      yield* Scope.close(scope, Exit.void);
    }
  });
  yield* join;
  yield* join;
  // Each peer's answers, by the tick each match began on.
  const answers = new Map<string, Map<number, string>>();
  const wrong: string[] = [];
  let given = 0;
  const ask = Effect.gen(function* () {
    for (const peer of peers) {
      const begun = yield* Party.match(peer.connected);
      if (begun === undefined) {
        continue;
      }
      given++;
      const said = JSON.stringify(begun);
      const mine = answers.get(peer.name) ?? new Map<number, string>();
      answers.set(peer.name, mine);
      const before = mine.get(begun.began);
      if (before !== undefined && before !== said) {
        wrong.push(`${peer.name} changed its answer for ${begun.began}`);
      }
      mine.set(begun.began, said);
    }
  });
  const step = Effect.gen(function* () {
    hub.step();
    yield* Effect.orDie(host.tick());
    // A copy, as a peer that stops leaves `peers` within the loop.
    for (const peer of peers.slice()) {
      const ticked = yield* Effect.exit(peer.connected.tick());
      if (Exit.isFailure(ticked)) {
        wrong.push(`${peer.name} stopped at ${peer.connected.app.time.tick}`);
        peers.splice(peers.indexOf(peer), 1);
      }
      yield* ask;
    }
    yield* TestClock.adjust(1000 / HZ);
    yield* Effect.yieldNow;
  });
  let playedFor = 0;
  let endAfter = dice.int(1, 20);
  for (let round = 0; round < 600; round++) {
    const roll = dice.int(0, 99);
    const all = [host, ...peers.map((peer) => peer.connected)];
    const who = all[dice.int(0, all.length - 1)]!;
    if (roll < 6) {
      yield* Effect.orDie(
        who.app.enqueue(Party.Pick, {
          hero: dice.int(0, 1) === 0 ? "knight" : "mage",
        })
      );
    } else if (roll < 8) {
      yield* Effect.orDie(
        who.app.enqueue(Party.Set, { map: dice.int(0, 1) ? "x" : "y" })
      );
    } else if (roll < 20) {
      yield* Effect.orDie(who.app.enqueue(Party.Ready));
    } else if (roll < 22) {
      yield* Effect.orDie(who.app.enqueue(Party.Begin));
    } else if (roll < 23 && peers.length < 3) {
      yield* join;
    } else if (roll < 24 && peers.length > 1) {
      // A crash: its name may come in again later.
      const gone = peers[dice.int(0, peers.length - 1)]!;
      peers.splice(peers.indexOf(gone), 1);
      yield* Scope.close(gone.scope, Exit.void);
    }
    const playing =
      (yield* host.app.read(Singleton.Read(Party.Held))).began !== 0;
    playedFor = playing ? playedFor + 1 : 0;
    if (playing && playedFor >= endAfter) {
      yield* Effect.orDie(who.app.enqueue(End));
      endAfter = dice.int(1, 20);
    }
    yield* step;
  }
  for (let round = 0; round < 120; round++) {
    yield* step;
  }
  const matches = new Map(
    (yield* host.app.read(Singleton.Read(Entered))).matches.map((one) => [
      (JSON.parse(one) as { readonly began: number }).began,
      one,
    ])
  );
  for (const [name, mine] of answers) {
    for (const [began, said] of mine) {
      if (matches.get(began) !== said) {
        wrong.push(`${name} was told of ${began} what the host didn't enter`);
      }
    }
  }
  for (const peer of peers) {
    yield* Scope.close(peer.scope, Exit.void);
  }
  return { wrong, matches: matches.size, given };
});

describe("what Party.match tells a peer", () => {
  for (const first of [1, 9, 17]) {
    it.effect(
      `is the match its host's world entered, at any ahead, over unsteady rooms, as matches end quickly and peers come and crash (seeds ${first} to ${first + 7})`,
      () =>
        Effect.gen(function* () {
          let matches = 0;
          let given = 0;
          for (let seed = first; seed < first + 8; seed++) {
            const party = yield* Effect.scoped(played(seed));
            expect([seed, party.wrong]).toEqual([seed, []]);
            matches += party.matches;
            given += party.given;
          }
          // The parties play many matches, and their peers are told of them.
          expect(matches).toBeGreaterThan(40);
          expect(given).toBeGreaterThan(1_000);
        }),
      // Eight parties of 600 rounds each: seconds on a machine that is busy.
      { timeout: 60_000 }
    );
  }
});
