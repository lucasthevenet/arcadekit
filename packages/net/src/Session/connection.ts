import { Effect, Exit, Scope } from "effect";

import * as Message from "../Message.ts";
import type * as Room from "../Room.ts";
import { AwayTooLong } from "../Session.ts";
import type { Connected, Hosted, Session } from "../Session.ts";
import { CHANNEL } from "./frame.ts";

/** Orders names by code unit, which is the same on every machine. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * What a session says on its channel: its bytes, and the one peer they are
 * for, or undefined for every other peer with the channel open.
 *
 * @internal
 */
export interface Said {
  readonly bytes: Uint8Array;
  readonly to: string | undefined;
}

/**
 * What a connection carries for a session, in bytes: what it hears, what it
 * says and to whom, and whose absence ends its game.
 *
 * @internal
 */
export interface Wire {
  /**
   * Hands the session what a peer said on the channel, the peer the room
   * vouches for, and returns whether it was a message of the session's.
   */
  readonly hear: (from: string, bytes: Uint8Array) => boolean;
  /** Returns what the session has to say since the last call, and removes it. */
  readonly outgoing: () => Effect.Effect<readonly Said[]>;
  /** Returns what to say again, now that these peers came to the channel. */
  readonly again: (came: readonly string[]) => Effect.Effect<readonly Said[]>;
  /** Whether the session's game stops when this peer stays away. */
  readonly awaits: (peer: string) => boolean;
}

const wires = new WeakMap<object, Wire>();

/**
 * Keeps the wire of a session that `Session.make` made, for its connection
 * to carry.
 *
 * @internal
 */
export const hold = (session: object, wire: Wire): void => {
  wires.set(session, wire);
};

/**
 * The wire of a session that every peer orders: what its own calls say,
 * each to every other peer, and every peer that hasn't left awaited. A turn
 * from a peer it awaits that says what that peer was made with goes to
 * `told`: the two disagree on who orders the game.
 *
 * @internal
 */
export const everyPeer = <E, HU>(
  session: Session<E, HU>,
  told?: (from: string, made: Message.Made) => void
): Wire => {
  const said = (messages: readonly Message.Message[]) =>
    // A session writes every tick and hash as a whole number and every
    // payload in its JSON form, so one that isn't a message is a defect.
    Effect.forEach(messages, (message) =>
      Effect.map(Effect.orDie(Message.encode(message)), (bytes) => ({
        bytes,
        to: undefined,
      }))
    );
  const awaits = (peer: string): boolean =>
    !session.left.includes(session.me) && !session.left.includes(peer);
  return {
    hear(from, bytes) {
      const message = Message.decode(bytes);
      if (Exit.isFailure(message)) {
        const turn = Message.decodeTurn(bytes);
        if (
          Exit.isFailure(turn) ||
          turn.value.made === undefined ||
          !session.peers.includes(from) ||
          !awaits(from)
        ) {
          return false;
        }
        told?.(from, turn.value.made);
        return true;
      }
      // The relay vouches for who sent the bytes, and not what they say.
      if (message.value.from !== from) {
        return false;
      }
      session.receive(message.value);
      return true;
    },
    outgoing: () => Effect.suspend(() => said(session.outgoing())),
    again: () => Effect.suspend(() => said(session.resend())),
    awaits,
  };
};

/**
 * How many bytes the name of a session's channel takes, when the session is
 * one a host orders and the name takes more than `most`, `CHANNEL` unless
 * said: a relay takes each frame of such a session only on a channel within
 * it. Undefined for a name within it, and for a session every peer orders,
 * whose frames have no such bound.
 *
 * @internal
 */
export const overlong = <E, HU>(
  session: Session<E, HU> | Hosted<E, HU>,
  name: string,
  most = CHANNEL
): number | undefined => {
  if ("receive" in session) {
    return undefined;
  }
  const length = new TextEncoder().encode(name).length;
  return length > most ? length : undefined;
};

/**
 * Connects a session to the channel `opening` opens, which it opens in a
 * scope of the connection's own, within the current one. Closing the
 * connection, or the current scope, whichever comes first, closes the
 * session and then the channel, and the other then does nothing.
 * `Session.connect` and `lobby.connect` give it the channel to open, and
 * `awayFor` as `Session.ConnectOptions` has it.
 *
 * @internal
 */
export const connection = <E, HU>(
  session: Session<E, HU> | Hosted<E, HU>,
  opening: Effect.Effect<Room.Channel, never, Scope.Scope>,
  awayFor = 60_000
): Effect.Effect<Connected<E, HU>, never, Scope.Scope> =>
  // Nothing an interruption could slip between the channel and its closing.
  Effect.uninterruptible(
    Effect.gen(function* () {
      // A session a host orders that Session.make didn't make has no wire.
      const wire =
        wires.get(session) ??
        ("receive" in session ? everyPeer(session) : undefined);
      if (wire === undefined) {
        return yield* Effect.die(
          new Error(
            `Session.connect was given a session of "${session.me}" that a host orders and that Session.make didn't make. Connect the one Session.make makes.`
          )
        );
      }
      const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
      const channel = yield* Scope.provide(opening, scope);
      // Whether the connection is open: `leave` stops waiting once it isn't.
      let open = true;
      // Run before the channel closes, since it was added after it opened.
      yield* Scope.addFinalizer(
        scope,
        Effect.suspend(() => {
          open = false;
          return session.close;
        })
      );
      /** What the connection's calls run first: it dies once it is closed. */
      const whileOpen = Effect.suspend(() =>
        open
          ? Effect.void
          : Effect.die(
              new Error(
                `The connection of "${session.me}" was used after it was closed, by its close or by the scope it was connected in ending. It closed its session and its channel with it: make a session and connect it again, in a scope that lasts as long as the game is played.`
              )
            )
      );
      // Per peer away, the connection's tick it was said to go at. A peer of
      // a session a host orders waits for its host from the first tick: one
      // that never comes is away as one that went.
      const away = new Map<string, number>(
        "receive" in session
          ? []
          : session.peers
              .filter((peer) => peer !== session.me && wire.awaits(peer))
              .map((peer) => [peer, 0])
      );
      const allowed = (awayFor / 1000) * session.hz;
      let ticks = 0;
      const names = (peers: Iterable<string>): string[] =>
        Array.from(peers).toSorted(byCode);
      const send = Effect.fnUntraced(function* (
        saying: Effect.Effect<readonly Said[]>
      ) {
        for (const { bytes, to } of yield* saying) {
          yield* channel.send(bytes, to === undefined ? undefined : { to });
        }
      });
      /**
       * Hands the session what arrived, and returns the peers that came to
       * the channel, for what they haven't heard to be sent again.
       */
      const hear = Effect.gen(function* () {
        const came: string[] = [];
        for (const arrived of yield* channel.receive()) {
          if ("bytes" in arrived) {
            if (wire.hear(arrived.from, arrived.bytes)) {
              // Whoever speaks is there, whatever the channel said before.
              away.delete(arrived.from);
            }
          } else if ("joined" in arrived) {
            away.delete(arrived.joined);
            came.push(arrived.joined);
          } else if (!away.has(arrived.left)) {
            away.set(arrived.left, ticks);
          }
        }
        // A peer that left the game is not waited for.
        for (const peer of session.left) {
          away.delete(peer);
        }
        return came;
      });
      const ticking = Effect.gen(function* () {
        const came = yield* hear;
        const gone = names(
          Array.from(away)
            .filter(
              ([peer, since]) => wire.awaits(peer) && ticks - since >= allowed
            )
            .map(([peer]) => peer)
        );
        if (gone.length > 0) {
          return yield* new AwayTooLong({ peers: gone, awayFor });
        }
        ticks++;
        if (came.length > 0) {
          yield* send(wire.again(came));
        }
        // What the session produced is sent whether its tick ran, waited or
        // failed. A tick that failed fails with its own error, sent or not.
        const ticked = yield* Effect.exit(session.tick());
        const sent = yield* Effect.exit(send(wire.outgoing()));
        if (Exit.isFailure(ticked)) {
          return yield* ticked;
        }
        yield* sent;
        return ticked.value;
      });
      return {
        app: session.app,
        me: session.me,
        peers: session.peers,
        hz: session.hz,
        delay: session.delay,
        ahead: session.ahead,
        tick: () => Effect.andThen(whileOpen, ticking),
        leave: Effect.gen(function* () {
          yield* whileOpen;
          yield* session.leave;
          // A room that closed for good carries nothing more.
          yield* Effect.ignore(
            Effect.gen(function* () {
              yield* send(wire.outgoing());
              for (
                let waited = 0;
                open && session.stats.unheard > 0 && waited < allowed;
                waited++
              ) {
                yield* Effect.sleep(1000 / session.hz);
                const came = open ? yield* hear : [];
                if (came.length > 0) {
                  yield* send(wire.again(came));
                }
              }
            })
          );
          return session.stats.unheard === 0;
        }),
        frame: session.frame,
        get drifted() {
          return session.drifted;
        },
        get waitingFor() {
          return session.waitingFor;
        },
        get confirmed() {
          return session.confirmed;
        },
        get lead() {
          return session.lead;
        },
        stats: session.stats,
        get away() {
          return names(away.keys());
        },
        get left() {
          return session.left;
        },
        close: Scope.close(scope, Exit.void),
      };
    })
  );
