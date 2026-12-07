import { Effect, Exit, Scope } from "effect";

import * as Message from "../Message.ts";
import type * as Room from "../Room.ts";
import { AwayTooLong } from "../Session.ts";
import type { Connected, Session } from "../Session.ts";

/** Orders names by code unit, which is the same on every machine. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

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
  session: Session<E, HU>,
  opening: Effect.Effect<Room.Channel, never, Scope.Scope>,
  awayFor = 60_000
): Effect.Effect<Connected<E, HU>, never, Scope.Scope> =>
  // Nothing an interruption could slip between the channel and its closing.
  Effect.uninterruptible(
    Effect.gen(function* () {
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
      // Per peer away, the connection's tick it was said to go at.
      const away = new Map<string, number>();
      const allowed = (awayFor / 1000) * session.hz;
      let ticks = 0;
      const names = (peers: Iterable<string>): string[] =>
        Array.from(peers).toSorted(byCode);
      const sendAll = Effect.fnUntraced(function* (
        messages: readonly Message.Message[]
      ) {
        for (const message of messages) {
          // A session writes every tick and hash as a whole number and every
          // payload in its JSON form, so one that isn't a message is a defect.
          yield* channel.send(yield* Effect.orDie(Message.encode(message)));
        }
      });
      /**
       * Hands the session what arrived, and returns whether a peer came to the
       * channel, for what some peer hasn't heard to be sent again.
       */
      const hear = Effect.gen(function* () {
        let again = false;
        for (const arrived of yield* channel.receive()) {
          if ("bytes" in arrived) {
            const message = Message.decode(arrived.bytes);
            // The relay vouches for who sent the bytes, and not what they say.
            if (
              Exit.isSuccess(message) &&
              message.value.from === arrived.from
            ) {
              // Whoever speaks is there, whatever the channel said before.
              away.delete(arrived.from);
              session.receive(message.value);
            }
          } else if ("joined" in arrived) {
            away.delete(arrived.joined);
            again = true;
          } else if (!away.has(arrived.left)) {
            away.set(arrived.left, ticks);
          }
        }
        // A peer that left the game is not waited for.
        for (const peer of session.left) {
          away.delete(peer);
        }
        return again;
      });
      const ticking = Effect.gen(function* () {
        const again = yield* hear;
        const gone = session.left.includes(session.me)
          ? []
          : names(
              Array.from(away)
                .filter(([, since]) => ticks - since >= allowed)
                .map(([peer]) => peer)
            );
        if (gone.length > 0) {
          return yield* new AwayTooLong({ peers: gone, awayFor });
        }
        ticks++;
        if (again) {
          yield* sendAll(session.resend());
        }
        // What the session produced is sent whether its tick ran, waited or
        // failed. A tick that failed fails with its own error, sent or not.
        const ticked = yield* Effect.exit(session.tick());
        const sent = yield* Effect.exit(sendAll(session.outgoing()));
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
        receive: session.receive,
        outgoing: session.outgoing,
        resend: session.resend,
        tick: () => Effect.andThen(whileOpen, ticking),
        leave: Effect.gen(function* () {
          yield* whileOpen;
          yield* session.leave;
          // A room that closed for good carries nothing more.
          yield* Effect.ignore(
            Effect.gen(function* () {
              yield* sendAll(session.outgoing());
              for (
                let waited = 0;
                open && session.stats.unheard > 0 && waited < allowed;
                waited++
              ) {
                yield* Effect.sleep(1000 / session.hz);
                if (open && (yield* hear)) {
                  yield* sendAll(session.resend());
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
