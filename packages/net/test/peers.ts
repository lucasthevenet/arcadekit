import { Input, Query, Seed, World } from "arcadekit";
import { World as EcsWorld } from "arcadekit/Ecs";
import type { ReadingWorld } from "arcadekit/Services";
/**
 * What the tests of several peers share: peers of the coin game in one
 * process, and a network made by hand that delays and reorders.
 */
import { Cause, Effect, Exit } from "effect";

import {
  CoinGame,
  Drop,
  HZ,
  Lying,
  Take,
  Tip,
} from "../../arcadekit/test/coinGame.ts";
import type { Parts, SteeredGame } from "../../arcadekit/test/coinGame.ts";
import { Message, Session } from "../src/index.ts";

export interface Peer {
  readonly name: string;
  /** The session's app. */
  readonly app: SteeredGame;
  /** Its world, as `app.read(World)` gives it. */
  readonly world: ReadingWorld;
  /** A session, whether or not it runs ahead. */
  readonly session: Session.Session<Parts["e"], Parts["hu"]>;
  /** The world's hash after each tick this peer ran: `hashes[0]` is after the first. */
  readonly hashes: number[];
  readonly source: Input.ManualSource;
}

export interface Setup {
  readonly delay?: number;
  /** The seed of each peer's game, by name: all the same unless told. */
  readonly seeds?: Readonly<Record<string, number>>;
  /** How often each peer's log records a hash check, by name: 1 unless told. */
  readonly hashEvery?: Readonly<Record<string, number>>;
  /** How far the sessions run ahead: not at all unless told. */
  readonly ahead?: number;
  /** Whether each peer is given the others the other way round from the last. */
  readonly shuffled?: boolean;
}

export const withPeers = <A, E = never>(
  names: readonly string[],
  setup: Setup,
  use: (peers: Peer[]) => Effect.Effect<A, E>
) =>
  Effect.gen(function* () {
    const peers: Peer[] = [];
    for (const name of names) {
      const source = Input.makeManualSource();
      const others = names.filter((other) => other !== name);
      const session = yield* Session.make(CoinGame, {
        hashEvery: setup.hashEvery?.[name] ?? 1,
        me: name,
        others:
          setup.shuffled === true && peers.length % 2 === 1
            ? others.toReversed()
            : others,
        hz: HZ,
        ...(setup.delay === undefined ? {} : { delay: setup.delay }),
        ahead: setup.ahead ?? 0,
      }).pipe(
        Seed.withSeed(setup.seeds?.[name] ?? 5),
        Effect.provide(Input.layer(source))
      );
      const { app } = session;
      peers.push({
        name,
        app,
        world: yield* app.read(World),
        session,
        hashes: [],
        source,
      });
    }
    return yield* use(peers);
  });

/**
 * A network that is nothing like a wire: every message takes a random
 * number of rounds to arrive, so they overtake each other, and the ones
 * that arrive together arrive shuffled. Nothing is lost. Messages travel
 * as bytes.
 */
export const network = (seed: number, lag: { min: number; max: number }) => {
  const dice = new EcsWorld({ seed }).random;
  let now = 0;
  let inFlight: { at: number; to: string; bytes: Uint8Array }[] = [];
  return {
    get inFlight() {
      return inFlight.length;
    },
    round(): void {
      now++;
    },
    send: Effect.fnUntraced(function* (
      to: readonly string[],
      messages: readonly Message.Message[]
    ) {
      for (const message of messages) {
        const bytes = yield* Message.encode(message);
        for (const name of to) {
          inFlight.push({
            at: now + dice.int(lag.min, lag.max),
            to: name,
            bytes,
          });
        }
      }
    }),
    arrivals(to: string): Message.Message[] {
      const due = inFlight.filter((m) => m.to === to && m.at <= now);
      inFlight = inFlight.filter((m) => !(m.to === to && m.at <= now));
      return dice.shuffle(due).map((m) => {
        const message = Message.decode(m.bytes);
        if (Exit.isFailure(message)) {
          throw new Error("a message did not survive the wire");
        }
        return message.value;
      });
    },
  };
};
export type Network = ReturnType<typeof network>;

/** One round: every peer is handed what arrived, tries its tick, and sends. */
export const round = Effect.fnUntraced(function* (
  peers: readonly Peer[],
  net: Network,
  only: readonly Peer[] = peers
) {
  net.round();
  for (const peer of only) {
    for (const message of net.arrivals(peer.name)) {
      peer.session.receive(message);
    }
    if (yield* peer.session.tick()) {
      peer.hashes.push(peer.world.hash());
    }
    yield* net.send(
      peers.filter((other) => other !== peer).map((other) => other.name),
      peer.session.outgoing()
    );
  }
});

/** Brings every peer to the tick the furthest has reached. */
export const catchUp = Effect.fnUntraced(function* (
  peers: readonly Peer[],
  net: Network
) {
  const furthest = Math.max(...peers.map((peer) => peer.app.time.tick));
  for (let i = 0; i < 1000; i++) {
    const behind = peers.filter((peer) => peer.app.time.tick < furthest);
    if (behind.length === 0) {
      return furthest;
    }
    yield* round(peers, net, behind);
  }
  throw new Error("the peers never caught up with each other");
});

/** A peer's coins, read again each time: a rollback ends a view. */
export const coinsOf = (peer: Peer) =>
  Effect.map(peer.app.read(Query.View(Lying)), (coins) => coins.entities());

/** Each peer's player does something at random, from what its own world holds. */
export const players = (seed: number) => {
  const dice = new EcsWorld({ seed }).random;
  return Effect.fnUntraced(function* (peer: Peer) {
    const by = peer.name as "ada" | "grace";
    const roll = dice.int(1, 6);
    if (roll <= 2) {
      yield* peer.app.enqueue(Drop, { by, value: dice.int(1, 9) });
    } else if (roll === 4) {
      // Whose it is, the payload does not say.
      yield* peer.app.enqueue(Tip, { amount: 1 });
    } else if (roll === 3) {
      const coins = yield* coinsOf(peer);
      if (coins.length > 0) {
        // Both players go for the oldest coin: one of them is refused.
        yield* peer.app.enqueue(Take, { by, coin: coins[0]! });
      }
    }
  });
};

/**
 * Rounds of a game that is expected to stop: every peer is handed what
 * arrived and tries its tick, until every one of them has failed. Returns
 * what each failed with, by name.
 */
export const untilStopped = Effect.fnUntraced(function* (
  peers: readonly Peer[],
  net: Network,
  rounds: number
) {
  const stopped = new Map<string, unknown>();
  for (let i = 0; i < rounds && stopped.size < peers.length; i++) {
    net.round();
    for (const peer of peers) {
      for (const message of net.arrivals(peer.name)) {
        peer.session.receive(message);
      }
      const exit = yield* Effect.exit(peer.session.tick());
      if (Exit.isFailure(exit)) {
        stopped.set(peer.name, Cause.squash(exit.cause));
      }
      yield* net.send(
        peers.filter((other) => other !== peer).map((other) => other.name),
        peer.session.outgoing()
      );
    }
  }
  return stopped;
});
