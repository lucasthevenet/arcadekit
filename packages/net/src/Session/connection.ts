import type * as Save from "arcadekit/Save";
import { type Cause, Effect, Exit, Scope } from "effect";

import type * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type * as Room from "../Room.ts";
import { AwayTooLong } from "../Session.ts";
import type { Connected, Hosting, OpenOptions, Session } from "../Session.ts";
import { CHANNEL } from "./frame.ts";
import type { Door, Hosted } from "./host.ts";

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
      // Run before the channel closes, since it was added after it opened.
      yield* Scope.addFinalizer(scope, session.close);
      return yield* link(session, everyPeer(session), channel, scope, awayFor);
    })
  );

/** What a call on a connection that was closed dies with. */
const usedClosed = (me: string): Effect.Effect<never> =>
  Effect.die(
    new Error(
      `The connection of "${me}" was used after it was closed, by its close or by the scope it was connected in ending. It closed its session and its channel with it: make a session and connect it again, in a scope that lasts as long as the game is played.`
    )
  );

/**
 * Joins a session to a channel its connection has opened in `scope`, and
 * returns the connection. Closing the connection, or `scope`, whichever comes
 * first, closes whatever `scope` closes, the channel among it: the session
 * too, once the caller adds its `close` to `scope`. `away` holds the peers
 * the channel has said are away already, by the connection's tick they went
 * at, 0.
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
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        open = false;
      })
    );
    /** What the connection's calls run first: it dies once it is closed. */
    const whileOpen = Effect.suspend(() =>
      open ? Effect.void : usedClosed(session.me)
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

/**
 * The host's connection as `hosting` makes it: a `Session.Hosting` whose
 * tick fails with what a connection's does, `Room.Closed` among it, for a
 * game made for its room.
 *
 * @internal
 */
export type Host<E, HU> = Omit<Hosting<E, HU>, "tick"> &
  Pick<Connected<E, HU>, "tick">;

/**
 * Makes the door of an opening from what `open` is given, and dies when it
 * describes none: a channel's name or an `alike` too long for a frame.
 *
 * @internal
 */
export type Opens<E, HU> = <Hello, Refusal, R>(
  options: OpenOptions<Hello, Refusal, R, E, HU>
) => Effect.Effect<Door, never, R>;

/**
 * An opening asked for: a channel of a room, the door the game opens by, and
 * whether the game's own code asked for it, a system or a handler.
 */
interface Asked {
  readonly room: Room.Room;
  readonly name: string;
  readonly door: Door;
  readonly playing: boolean;
}

/** The channel the host's game is open on, as `asked` asked, and its connection to it. */
interface Opening<E, HU> {
  readonly asked: Asked;
  readonly channel: Room.Channel;
  readonly scope: Scope.Closeable;
  readonly connected: Connected<E, HU>;
  readonly wire: Wire;
  /** Shuts the game, and says what it says to its peers as it does. */
  readonly shut: Effect.Effect<readonly Said[]>;
  /** Whether the room closed for good under it: it ends after the tick that found it. */
  readonly lost: () => boolean;
}

/**
 * A channel that takes its room's closing for good as `lose` says, in place
 * of failing with `Room.Closed`: what it sends then goes nowhere, and the
 * receive that finds it hears nothing, as each after it. A tick receives
 * before it sends, so that receive is the tick's.
 */
const keeping = (channel: Room.Channel, lose: () => void): Room.Channel => ({
  send: (bytes, options) =>
    Effect.catchTag(
      channel.send(bytes, options),
      "RoomClosed",
      () => Effect.void
    ),
  receive: () =>
    Effect.catchTag(channel.receive(), "RoomClosed", () =>
      Effect.sync(() => {
        lose();
        return [];
      })
    ),
});

/** A call or a tick that waits for its turn, and what wakes it to take it. */
interface Waiter {
  wake: () => void;
}

/** What lets an interruption in again, as `Effect.uninterruptibleMask` gives it. */
type Restore = <A, E, R>(
  effect: Effect.Effect<A, E, R>
) => Effect.Effect<A, E, R>;

/** Says on `now`'s channel what `saying` says, as far as the channel carries it. */
const say = <E, HU>(
  now: Opening<E, HU>,
  saying: Effect.Effect<readonly Said[]>
): Effect.Effect<void> =>
  // A room that closed for good, or was let go, carries nothing more.
  Effect.asVoid(
    Effect.exit(
      Effect.gen(function* () {
        for (const { bytes, to } of yield* saying) {
          yield* now.channel.send(bytes, to === undefined ? undefined : { to });
        }
      })
    )
  );

/**
 * The connection of the host of a game, which it begins alone, with no
 * channel: its tick runs the game's. `open` opens a channel of a room in a
 * scope of its own within `scope`, and links the game to it, as a game a
 * host orders is linked, until `shut` lets go of every peer and closes it.
 *
 * What changes the channel, or uses it, takes a turn, one at a time: a tick
 * open to others, and `open`, `shut`, `leave` and `close`, each of which
 * returns once done. The game's own code, a system or a handler, can't wait
 * for one: an `open` or a `shut` it calls says where the game is to be, which
 * the call that has the turn makes so as it ends, or at once when none has
 * it, and an opening it asked for that dies in another call's turn kills the
 * next tick; its `leave` and `close` run at once. A tick played alone uses
 * no channel and takes no turn. Closing the connection, or `scope`, closes the
 * channel, then the game's app. A game made `forGood` for its room fails with
 * `Room.Closed` once the room closes for good; any other goes on alone, as
 * after `shut`.
 *
 * @internal
 */
export const hosting = <E, HU>(
  hosted: Hosted<E, HU>,
  scope: Scope.Closeable,
  door: Opens<E, HU>,
  forGood: boolean
): Effect.Effect<Host<E, HU>> =>
  Effect.gen(function* () {
    const { session } = hosted;
    // Whether the connection is open, whether its player left, the channel
    // the game is open on, and where it is to be, which `room` says: open as
    // `wanted` asks, or alone.
    let open = true;
    let ended = false;
    let opening: Opening<E, HU> | undefined;
    let wanted: Asked | undefined;
    // How an opening the game's own code asked for died in another call's
    // turn: the game's next tick dies of it.
    let failed: Cause.Cause<never> | undefined;
    // Whether a call or a tick has the turn, and those that wait for it,
    // first to last.
    let held = false;
    const waiting: Waiter[] = [];
    // Run after each channel it opens closes, since those are added after.
    yield* Scope.addFinalizer(
      scope,
      Effect.suspend(() => {
        open = false;
        opening = undefined;
        wanted = undefined;
        failed = undefined;
        return session.close;
      })
    );
    const whileOpen = Effect.suspend(() =>
      open ? Effect.void : usedClosed(session.me)
    );
    /** Whether the game's own code calls: a system or a handler, which can't wait. */
    const playing = () => session.app.phase !== "idle";
    /** Opens the channel `to` names, and links the game to it. */
    const connect = (to: Asked) =>
      Effect.gen(function* () {
        const within = yield* Scope.fork(scope, "sequential");
        const channel = yield* Effect.onError(
          Scope.provide(to.room.channel(to.name), within),
          (cause) =>
            Effect.andThen(
              Scope.close(within, Exit.failCause(cause)),
              Effect.sync(() => {
                // Nothing opened.
                if (wanted === to) {
                  wanted = undefined;
                }
              })
            )
        );
        let lost = false;
        const { shut, wire } = hosted.open(to.door);
        const connected = yield* link(
          session,
          wire,
          forGood
            ? channel
            : keeping(channel, () => {
                lost = true;
              }),
          within,
          to.door.awayFor
        );
        opening = {
          asked: to,
          channel,
          scope: within,
          connected,
          wire,
          shut,
          lost: () => lost,
        };
      });
    /**
     * Goes on alone: lets go of every peer, says farewell to them as far as
     * the channel carries it, and closes the channel, whatever its sends do.
     */
    const disconnect = (now: Opening<E, HU>) =>
      Effect.ensuring(
        say(now, now.shut),
        Effect.andThen(
          Effect.exit(Scope.close(now.scope, Exit.void)),
          Effect.sync(() => {
            opening = undefined;
          })
        )
      );
    /**
     * Makes the game what `wanted` says, whatever was done of it before, and
     * whatever is asked as it does: it shuts the channel the game is open on
     * unless it is the one wanted, and opens the one wanted. A game begun
     * alone goes on alone once the room it is open on closed for good,
     * unless another opening was asked. Run for the game's own code or its
     * tick, `forGame`, an opening that dies dies there; run for another
     * call, one the game's own code asked for dies on the next tick.
     */
    const settling = (forGame: boolean): Effect.Effect<void> => {
      const settle: Effect.Effect<void> = Effect.uninterruptible(
        Effect.suspend(() => {
          if (!open) {
            return Effect.void;
          }
          if (opening?.lost() === true && wanted === opening.asked) {
            wanted = undefined;
          }
          if (opening !== undefined && wanted !== opening.asked) {
            return Effect.andThen(disconnect(opening), settle);
          }
          if (opening !== undefined || wanted === undefined) {
            return Effect.void;
          }
          const to = wanted;
          return Effect.andThen(
            forGame || !to.playing
              ? connect(to)
              : Effect.flatMap(Effect.exit(connect(to)), (exit) =>
                  Effect.sync(() => {
                    if (Exit.isFailure(exit)) {
                      failed = exit.cause;
                    }
                  })
                ),
            settle
          );
        })
      );
      return settle;
    };
    const settle = settling(true);
    const settleForCall = settling(false);
    /** Whether the game is what it is to be, which a settle leaves as it is. */
    const settled = () =>
      !open ||
      (wanted === opening?.asked && (opening === undefined || !opening.lost()));
    /** Lets go of the turn, and wakes the first that waits, which takes it. */
    const letGo = () => {
      held = false;
      waiting[0]?.wake();
    };
    /**
     * Takes the turn, once it is free and none waits before. Run where an
     * interruption is held off: `restore` lets it in while it waits alone,
     * and the next is woken when it comes then.
     */
    const taking = (restore: Restore): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (!held && waiting.length === 0) {
          held = true;
          return Effect.void;
        }
        const waiter: Waiter = { wake: () => undefined };
        waiting.push(waiter);
        const waited: Effect.Effect<void> = Effect.flatMap(
          restore(
            Effect.callback<void>((resume) => {
              // A wake may have come as it went to wait.
              if (!held && waiting[0] === waiter) {
                resume(Effect.void);
              } else {
                waiter.wake = () => resume(Effect.void);
              }
            })
          ),
          () => {
            if (held || waiting[0] !== waiter) {
              return waited;
            }
            waiting.shift();
            held = true;
            return Effect.void;
          }
        );
        return Effect.onInterrupt(waited, () =>
          Effect.sync(() => {
            const at = waiting.indexOf(waiter);
            if (at !== -1) {
              waiting.splice(at, 1);
            }
            if (!held) {
              waiting[0]?.wake();
            }
          })
        );
      });
    /**
     * Ends a turn: makes the game what it is to be, as `making` does, and
     * lets go of the turn in the step that finds nothing left to make, so
     * that what the game's own code asks as it ends is made too.
     */
    const ending = (making: Effect.Effect<void>) => {
      const end: Effect.Effect<void> = Effect.suspend(() => {
        if (settled()) {
          letGo();
          return Effect.void;
        }
        return Effect.onExit(making, () => end);
      });
      return () => end;
    };
    const endCall = ending(settleForCall);
    const endTick = ending(settle);
    /** Runs `effect` in its turn, and makes the game what it is to be as it ends. */
    const turn = <A, X>(effect: Effect.Effect<A, X>) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.andThen(taking(restore), Effect.onExit(restore(effect), endCall))
      );
    /**
     * Asks for the game the game's own code wants: made at once when no
     * turn is taken, and otherwise as the turn ends.
     */
    const ask = Effect.uninterruptible(
      Effect.suspend(() => {
        if (held || waiting.length > 0) {
          return Effect.void;
        }
        held = true;
        return endTick();
      })
    );
    /** Dies when an open can't open the game, which is to be open on `on`. */
    const opens = (on: Asked | undefined) =>
      Effect.suspend(() => {
        if (!open) {
          return usedClosed(session.me);
        }
        if (ended) {
          return Effect.die(
            new Error(
              `The game of "${session.me}" ended when its host left it with leave, and nobody can come into it. Begin another with Session.alone.`
            )
          );
        }
        return on === undefined
          ? Effect.void
          : Effect.die(
              new Error(
                `The game of "${session.me}" is open to others already, on the channel "${on.name.slice(0, 16)}" of its room. Shut it before it opens again.`
              )
            );
      });
    /** What a tick runs once it has its turn and the game is what it is to be. */
    const played = Effect.suspend(() => {
      if (!open) {
        return usedClosed(session.me);
      }
      if (failed !== undefined) {
        const died = failed;
        failed = undefined;
        return Exit.failCause(died);
      }
      return opening === undefined ? session.tick() : opening.connected.tick();
    });
    /** A tick that waits for its turn, and makes the game what it is to be first. */
    const waited = Effect.uninterruptibleMask((restore) =>
      Effect.andThen(
        taking(restore),
        Effect.onExit(restore(Effect.andThen(settle, played)), endTick)
      )
    );
    /**
     * The connection's tick. Played alone, with nothing asked, it uses no
     * channel and takes no turn. Open as it is to be, with the turn free and
     * none waiting, it takes the turn in the step that finds it so, and
     * otherwise waits for it.
     */
    const ticking = Effect.suspend(() => {
      if (!open) {
        return usedClosed(session.me);
      }
      if (
        opening === undefined &&
        wanted === undefined &&
        failed === undefined
      ) {
        return session.tick();
      }
      // Whether this tick took the turn: an interruption may come before it
      // looks.
      let took = false;
      return Effect.onExit(
        Effect.suspend(() => {
          if (
            !held &&
            waiting.length === 0 &&
            failed === undefined &&
            opening !== undefined &&
            wanted === opening.asked &&
            !opening.lost()
          ) {
            held = true;
            took = true;
            return opening.connected.tick();
          }
          return waited;
        }),
        () => (took ? endTick() : Effect.void)
      );
    });
    /** Leaves the game, and says so to every peer in it. */
    const leaving = Effect.suspend(() => {
      ended = true;
      // An open asked since the game was last made what it is to be opens
      // nothing; a shut still shuts.
      if (wanted !== opening?.asked) {
        wanted = undefined;
      }
      const now = opening;
      return Effect.as(
        Effect.andThen(
          hosted.leave,
          now === undefined ? Effect.void : say(now, now.wire.outgoing())
        ),
        true
      );
    });
    const host: Host<E, HU> = {
      app: session.app,
      me: session.me,
      get peers() {
        return session.peers;
      },
      hz: session.hz,
      delay: session.delay,
      ahead: session.ahead,
      get room() {
        return wanted?.room;
      },
      tick: () => ticking,
      open: (room, options) =>
        Effect.gen(function* () {
          // Checked as it is asked, and again in its turn.
          yield* opens(wanted);
          const to = {
            room,
            name: options.channel,
            playing: playing(),
            door: yield* door(options),
          };
          if (room.me !== session.me) {
            return yield* Effect.die(
              new Error(
                `A host opens its game on a room under the name it began the game with: the game was begun as "${session.me}", and the room knows this peer as "${room.me}". Join the room as "${session.me}".`
              )
            );
          }
          const asking = Effect.suspend(() =>
            Effect.andThen(
              opens(wanted),
              Effect.sync(() => {
                wanted = to;
              })
            )
          );
          yield* to.playing ? Effect.andThen(asking, ask) : turn(asking);
        }),
      shut: Effect.suspend(() => {
        const asking = Effect.andThen(
          whileOpen,
          Effect.sync(() => {
            wanted = undefined;
          })
        );
        return playing() ? Effect.andThen(asking, ask) : turn(asking);
      }),
      leave: Effect.andThen(
        whileOpen,
        Effect.suspend(() =>
          playing() ? leaving : turn(Effect.andThen(whileOpen, leaving))
        )
      ),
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
        return opening?.connected.away ?? [];
      },
      get left() {
        return session.left;
      },
      close: Effect.suspend(() =>
        playing()
          ? Scope.close(scope, Exit.void)
          : turn(Scope.close(scope, Exit.void))
      ),
    };
    return host;
  });
