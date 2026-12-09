/**
 * A hub is a network in memory, for tests: every peer of a test joins its one
 * room, with no socket and no relay, and nothing moves until the test steps
 * it. It delays, reorders and cuts off what is sent through it as it is told,
 * the same way for the same seed.
 *
 *   const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 3 })
 *   const room = yield* hub.join("ada")       // a Room.Room, as Room.join's
 *   hub.step()                                // everything in transit is a step closer
 *   hub.disconnect("ada")                     // as when ada's socket drops
 *   hub.reconnect("ada")
 *   hub.inFlight                              // what is still on its way
 */
import { Rng } from "arcadekit/Ecs";
import { Effect, Exit } from "effect";
import type { Scope } from "effect";

import * as Message from "./Message.ts";
import * as Room from "./Room.ts";

/**
 * Options for how a hub treats what is sent through it.
 *
 * @category Options
 */
export interface Options {
  /**
   * How many steps an envelope takes to arrive: a number, or a range to draw
   * each one's delay from, so that one sent later can arrive first. Defaults
   * to 0, so it is there on the next `receive`.
   */
  readonly delay?: number | { readonly min: number; readonly max: number };
  /** The seed delays are drawn from: the same seed produces the same network. */
  readonly seed?: number;
}

/**
 * An in-memory room for tests: every peer joins it, and what one sends
 * reaches every other, or the one it is for, as through a relay.
 *
 * @category Models
 */
export interface Hub {
  /**
   * Joins the hub's room as `me`, in the current scope, and leaves it when
   * the scope closes. As a relay does, it tells the others this peer joined,
   * and this peer who is there, and then the others that it left, once all
   * it sent has arrived. A peer hears what is sent from the moment it has
   * joined. It dies for a name that is in the room already. A name is free
   * again the moment the scope of the peer that had it closes, so a peer
   * joins again under its name at once, as `Room.join` does to a relay.
   */
  readonly join: (me: string) => Effect.Effect<Room.Room, never, Scope.Scope>;
  /** Advances time by one step: everything in transit is one step closer. */
  readonly step: () => void;
  /**
   * Cuts a peer off, as when its socket drops. What is on its way to it or
   * from it is lost. Until it reconnects, it hears nothing, and what it sends
   * is lost. The other peers are told it left, as a relay tells them.
   */
  readonly disconnect: (peer: string) => void;
  /**
   * Connects a peer that was cut off again. It is told it joined, and of each
   * of the others, and they are told it joined, as a relay tells them, so
   * that each sends again what was lost.
   */
  readonly reconnect: (peer: string) => void;
  /** The number of envelopes and notices in transit. */
  readonly inFlight: number;
}

/**
 * Makes an in-memory room. Nothing is lost unless a peer is cut off with
 * `disconnect`, and time moves only when the test calls `step`. An envelope
 * is in transit for as many steps as its delay, and a notice for none.
 * Envelopes travel as bytes and notices as text, so what wouldn't survive a
 * wire doesn't survive the hub either.
 *
 *   const hub = Hub.make({ delay: { min: 0, max: 4 }, seed: 1 })
 *   const room = yield* hub.join("ada")
 *   const ada = yield* Session.connect(session, room, { channel: "duel" })
 *   hub.step()
 *   yield* ada.tick()
 *
 * @category Constructors
 */
export const make = (options: Options = {}): Hub => {
  const dice = new Rng(options.seed ?? 0);
  const delay = options.delay ?? 0;
  const min = typeof delay === "number" ? delay : delay.min;
  const max = typeof delay === "number" ? delay : delay.max;
  if (
    !Number.isSafeInteger(min) ||
    !Number.isSafeInteger(max) ||
    min < 0 ||
    max < min
  ) {
    throw new Error(
      `A hub's delay is a whole number of steps, 0 or more, or a range of them, and this one is ${min} to ${max}.`
    );
  }
  let now = 0;
  let sent = 0;
  interface Flight {
    readonly at: number;
    readonly order: number;
    readonly from: string | undefined;
    readonly to: string;
    readonly data: string | Uint8Array;
  }
  let flights: Flight[] = [];
  // Per peer in the room, what hears it.
  const present = new Map<string, (data: string | Uint8Array) => void>();
  // The peers cut off from the network.
  const cut = new Set<string>();
  let delivering = false;
  /** Hands each peer what has arrived for it, in the order it arrived. */
  const deliver = (): void => {
    // What a peer sends as it hears is handed by the loop it hears in.
    if (delivering) {
      return;
    }
    delivering = true;
    try {
      for (;;) {
        const due = flights
          .filter((flight) => flight.at <= now)
          .toSorted((a, b) => a.at - b.at || a.order - b.order);
        if (due.length === 0) {
          return;
        }
        flights = flights.filter((flight) => flight.at > now);
        for (const flight of due) {
          present.get(flight.to)?.(flight.data);
        }
      }
    } finally {
      delivering = false;
    }
  };
  /** What the hub says of a peer, as a relay does: at once, or after `at`. */
  const tell = (to: string, notice: Message.Notice, at = now): void => {
    flights.push({
      at,
      order: sent++,
      from: undefined,
      to,
      data: Message.encodeNotice(notice),
    });
  };
  /** Tells a peer it joined and who is there, and the others that it joined. */
  const greet = (peer: string): void => {
    tell(peer, { joined: peer });
    for (const other of present.keys()) {
      if (other !== peer && !cut.has(other)) {
        tell(other, { joined: peer });
        tell(peer, { joined: other });
      }
    }
    deliver();
  };
  const known = (peer: string): void => {
    if (!present.has(peer)) {
      throw new Error(
        `No peer named "${peer}" is in the hub's room: a peer is in it from hub.join until the scope it joined in closes.`
      );
    }
  };
  return {
    join: (me) =>
      Effect.suspend(() => {
        if (present.has(me)) {
          return Effect.die(
            new Error(
              `A peer named "${me}" is in the hub's room already, as a relay would refuse it: give each peer a name of its own.`
            )
          );
        }
        return Effect.tap(
          Room.fromWire(
            {
              send(bytes) {
                if (cut.has(me)) {
                  return;
                }
                // As a relay reads it: whom it is for, and nothing else.
                const envelope = Message.decodeEnvelope(bytes);
                const to = Exit.isSuccess(envelope)
                  ? envelope.value.to
                  : undefined;
                for (const other of present.keys()) {
                  if (
                    other !== me &&
                    !cut.has(other) &&
                    (to === undefined || other === to)
                  ) {
                    flights.push({
                      at: now + (min === max ? min : dice.int(min, max)),
                      order: sent++,
                      from: me,
                      to: other,
                      data: bytes,
                    });
                  }
                }
                deliver();
              },
              listen(onData) {
                present.set(me, onData);
                return () => {
                  present.delete(me);
                  flights = flights.filter((flight) => flight.to !== me);
                  if (!cut.delete(me)) {
                    // Once all it sent has arrived, as through a socket.
                    for (const other of present.keys()) {
                      if (!cut.has(other)) {
                        const last = flights
                          .filter(
                            (flight) =>
                              flight.from === me && flight.to === other
                          )
                          .reduce((at, flight) => Math.max(at, flight.at), now);
                        tell(other, { left: me }, last);
                      }
                    }
                  }
                  deliver();
                };
              },
            },
            { me }
          ),
          () => Effect.sync(() => greet(me))
        );
      }),
    step() {
      now++;
      deliver();
    },
    disconnect(peer) {
      known(peer);
      if (cut.has(peer)) {
        return;
      }
      cut.add(peer);
      // What was on its way to it, and from it, is lost.
      flights = flights.filter(
        (flight) => flight.to !== peer && flight.from !== peer
      );
      for (const other of present.keys()) {
        if (other !== peer && !cut.has(other)) {
          tell(other, { left: peer });
        }
      }
      deliver();
    },
    reconnect(peer) {
      known(peer);
      if (cut.delete(peer)) {
        greet(peer);
      }
    },
    get inFlight() {
      return flights.length;
    },
  };
};
