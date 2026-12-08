import type * as Save from "arcadekit/Save";
import { Effect, Exit, Scope } from "effect";

import type * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type * as Room from "../Room.ts";
import { AwayTooLong } from "../Session.ts";
import type { Connected, Session } from "../Session.ts";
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
 * What a connection steps: a session, with no `receive`, `outgoing` or
 * `resend`, since its wire carries what it hears and says, and with a `tick`
 * that may fail with `X` too.
 *
 * @internal
 */
export interface Steps<E, HU, X = never> extends Omit<
  Session<E, HU>,
  "receive" | "outgoing" | "resend" | "tick" | "leave"
> {
  readonly tick: () => Effect.Effect<
    boolean,
    E | Drift.Unlike | Drift.Drifted | Save.Refused | X
  >;
}

/**
 * What a connection carries for a session, in bytes: what it hears, what it
 * says and to whom, whose absence ends its game, and how it leaves.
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
  /** Makes the session leave the game: what it says next says so. */
  readonly leave: Effect.Effect<void>;
  /** Whether what the session's leaving waits for has come. */
  readonly left: () => boolean;
  /** Whether the session runs its ticks while it waits for that. */
  readonly ticksAsItLeaves: boolean;
}

/**
 * The wire of a session that every peer orders: what its own calls say,
 * each to every other peer, and every peer that hasn't left awaited.
 */
const everyPeer = <E, HU>(session: Session<E, HU>): Wire => {
  const said = (messages: readonly Message.Message[]) =>
    // A session writes every tick and hash as a whole number and every
    // payload in its JSON form, so one that isn't a message is a defect.
    Effect.forEach(messages, (message) =>
      Effect.map(Effect.orDie(Message.encode(message)), (bytes) => ({
        bytes,
        to: undefined,
      }))
    );
  return {
    hear(from, bytes) {
      const message = Message.decode(bytes);
      // The relay vouches for who sent the bytes, and not what they say.
      if (Exit.isFailure(message) || message.value.from !== from) {
        return false;
      }
      session.receive(message.value);
      return true;
    },
    outgoing: () => Effect.suspend(() => said(session.outgoing())),
    again: () => Effect.suspend(() => said(session.resend())),
    awaits: (peer) =>
      !session.left.includes(session.me) && !session.left.includes(peer),
    leave: session.leave,
    left: () => session.stats.unheard === 0,
    ticksAsItLeaves: false,
  };
};

/**
 * How many bytes the name of the channel of a session a host orders takes,
 * when it takes more than `CHANNEL`: a relay takes each of its frames only
 * on a channel within it. Undefined for a name within it.
 *
 * @internal
 */
export const overlong = (name: string): number | undefined => {
  const length = new TextEncoder().encode(name).length;
  return length > CHANNEL ? length : undefined;
};

/**
 * Connects a session every peer orders to the channel `opening` opens,
 * which it opens in a scope of the connection's own, within the current
 * one. Closing the connection, or the current scope, whichever comes first,
 * closes the session and then the channel, and the other then does nothing.
 * `Session.connect` and `lobby.connect` give it the channel to open, and
 * `awayFor` as `Session.ConnectOptions` has it.
 *
 * @internal
 */
export const connection = <E, HU>(
  session: Session<E, HU>,
  opening: Effect.Effect<Room.Channel, never, Scope.Scope>,
  awayFor = 60_000
): Effect.Effect<Connected<E, HU>, never, Scope.Scope> =>
  // Nothing an interruption could slip between the channel and its closing.
  Effect.uninterruptible(
    Effect.gen(function* () {
      const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
      const channel = yield* Scope.provide(opening, scope);
      return yield* link(session, everyPeer(session), channel, scope, awayFor);
    })
  );

/**
 * Joins a session to a channel its connection has opened in `scope`, and
 * returns the connection. Closing the connection, or `scope`, whichever comes
 * first, closes the session, then whatever `scope` closes, the channel among
 * it. `away` holds the peers the channel has said are away already, by the
 * connection's tick they went at, 0.
 *
 * @internal
 */
export const link = <E, HU, X>(
  session: Steps<E, HU, X>,
  wire: Wire,
  channel: Room.Channel,
  scope: Scope.Closeable,
  awayFor = 60_000,
  away: Map<string, number> = new Map()
): Effect.Effect<Connected<E, HU, X>> =>
  Effect.gen(function* () {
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
    // Per peer away, the connection's tick it was said to go at.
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
      // A name that isn't a peer of the game, and isn't waited for, is
      // forgotten when it would have stayed away too long, so that names that
      // came to the channel and never come back don't pile up.
      let peers: readonly string[] | undefined;
      for (const [peer, since] of away) {
        if (ticks - since >= allowed && !wire.awaits(peer)) {
          peers ??= session.peers;
          if (!peers.includes(peer)) {
            away.delete(peer);
          }
        }
      }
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
    const connected: Connected<E, HU, X> = {
      app: session.app,
      me: session.me,
      get peers() {
        return session.peers;
      },
      hz: session.hz,
      delay: session.delay,
      ahead: session.ahead,
      tick: () => Effect.andThen(whileOpen, ticking),
      leave: Effect.gen(function* () {
        yield* whileOpen;
        yield* wire.leave;
        // A room that closed for good carries nothing more, and a tick that
        // fails as it leaves ends its wait.
        yield* Effect.ignore(
          Effect.gen(function* () {
            yield* send(wire.outgoing());
            for (
              let waited = 0;
              open && !wire.left() && waited < allowed;
              waited++
            ) {
              yield* Effect.sleep(1000 / session.hz);
              const came = open ? yield* hear : [];
              if (came.length > 0) {
                yield* send(wire.again(came));
              }
              if (open && wire.ticksAsItLeaves) {
                yield* session.tick();
                yield* send(wire.outgoing());
              }
            }
          })
        );
        return wire.left();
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
    return connected;
  });
