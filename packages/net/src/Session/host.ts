import type * as App from "arcadekit/App";
import { Effect, Exit } from "effect";

import * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type { Issued, Made, Played, Turn } from "../Message.ts";
import type { Session } from "../Session.ts";
import { hold } from "./connection.ts";
import type { Said, Wire } from "./connection.ts";
import { begun, madeOf, recorded } from "./peer.ts";
import type { Options as PeerOptions } from "./peer.ts";

/**
 * What a peer of a game a host orders is told of it: what a peer of a game
 * every peer orders is told, but how far it sends and runs ahead, and which
 * peer is its host.
 *
 * @internal
 */
export interface Options extends Omit<PeerOptions, "delay" | "ahead"> {
  readonly host: string;
}

/** An action on a turn: who issued it, its name, and its payload. */
type Ordered = Turn["actions"][number];

/**
 * What the host does, and what one other peer does: its tick, what its
 * connection carries for it, and what it says of itself.
 */
interface Role<E> {
  readonly tick: Effect.Effect<boolean, E | Drift.Unlike | Drift.Drifted>;
  readonly wire: Wire;
  readonly waitingFor: () => readonly string[];
  readonly drifted: () => Drift.Unlike | Drift.Drifted | undefined;
  readonly held: () => number;
  readonly unheard: () => number;
  readonly unanswered: () => number;
}

/** Writes each message with `encode`, for `to`, or for every other peer. */
const writing =
  <A>(encode: (message: A) => Effect.Effect<Uint8Array, Message.Invalid>) =>
  (messages: readonly A[], to?: string): Effect.Effect<readonly Said[]> =>
    // A session writes every tick and number as a whole number and every
    // payload in its JSON form, so one that isn't a message is a defect.
    Effect.forEach(messages, (message) =>
      Effect.map(Effect.orDie(encode(message)), (bytes) => ({ bytes, to }))
    );
const turns = writing(Message.encodeTurn);
const plays = writing(Message.encodePlayed);

/**
 * The host: it puts what each peer issued on the next tick it runs, once
 * and in the order the peer issued it, runs the tick, and sends every peer
 * what the tick held. It never waits.
 */
const hosting = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  made: Made,
  me: string
): Role<E> => {
  const { app } = reins;
  const { peers, start } = made;
  const delta = 1 / made.hz;
  // Per other peer, the number of its next action to put on a tick, those
  // of its actions that came ahead of it, and the first tick it has said it
  // is missing a turn for.
  const next = new Map<string, number>();
  const early = new Map<string, Map<number, Issued>>();
  const heard = new Map<string, number>();
  for (const name of peers) {
    if (name !== me) {
      next.set(name, 0);
      early.set(name, new Map());
      heard.set(name, start);
    }
  }
  // What goes on the next tick, in the order it came.
  let queued: Ordered[] = [];
  // The turns some other peer hasn't said it has, by tick.
  const kept = new Map<number, Turn>();
  let outbox: Turn[] = [];
  // The hash of the state the game began in, once taken.
  let first: number | undefined;

  /** No longer keeps the turns every other peer has. */
  const forget = (): void => {
    const everyone = Math.min(...heard.values());
    for (const tick of kept.keys()) {
      if (tick >= everyone) {
        break;
      }
      kept.delete(tick);
    }
  };

  const tick = Effect.gen(function* () {
    const now = app.time.tick;
    if (first === undefined) {
      first = yield* begun(app);
    }
    // The devices next: what the host's own player issues goes on this tick.
    yield* app.input();
    for (const action of issued.splice(0)) {
      queued.push({ from: me, ...action });
    }
    const actions = queued;
    queued = [];
    for (const action of actions) {
      reins.deliver(action.name, action.payload, action.from);
    }
    const exit = yield* Effect.exit(reins.tick(delta));
    if (Exit.isFailure(exit) && app.time.tick === now) {
      return yield* Exit.failCause(exit.cause);
    }
    // A tick that ran is final, failed or not: every peer runs it the same.
    const hash = recorded(app);
    const hashChecks = [
      ...(now === start ? [{ tick: start, hash: first }] : []),
      ...(hash === undefined ? [] : [{ tick: app.time.tick, hash }]),
    ];
    const turn: Turn = {
      tick: now,
      actions,
      ...(hashChecks.length === 0 ? {} : { hashChecks }),
      ...(now === start ? { made } : {}),
    };
    outbox.push(turn);
    if (heard.size > 0) {
      kept.set(now, turn);
    }
    yield* exit;
    return true;
  });

  return {
    tick,
    wire: {
      hear(from, bytes) {
        // Only another peer of the game says what it played.
        const waiting = early.get(from);
        const played =
          waiting === undefined ? undefined : Message.decodePlayed(bytes);
        if (
          waiting === undefined ||
          played === undefined ||
          Exit.isFailure(played)
        ) {
          return false;
        }
        const { actions, first: number, heard: had } = played.value;
        if (had > heard.get(from)!) {
          heard.set(from, had);
          forget();
        }
        let wanted = next.get(from)!;
        for (const [at, action] of actions.entries()) {
          if (number + at >= wanted) {
            waiting.set(number + at, action);
          }
        }
        for (
          let action = waiting.get(wanted);
          action !== undefined;
          action = waiting.get(wanted)
        ) {
          waiting.delete(wanted++);
          queued.push({ from, ...action });
        }
        next.set(from, wanted);
        return true;
      },
      outgoing: () =>
        Effect.suspend(() => {
          const sending = outbox;
          outbox = [];
          return turns(sending);
        }),
      again: (came) =>
        Effect.map(
          Effect.forEach(came, (peer) => {
            const from = heard.get(peer);
            return from === undefined
              ? Effect.succeed([])
              : turns(
                  Array.from(kept.values()).filter((turn) => turn.tick >= from),
                  peer
                );
          }),
          (each) => each.flat()
        ),
      awaits: () => false,
    },
    waitingFor: () => [],
    drifted: () => undefined,
    held: () => {
      let count = queued.length;
      for (const waiting of early.values()) {
        count += waiting.size;
      }
      return count;
    },
    unheard: () => kept.size,
    unanswered: () => 0,
  };
};

/**
 * A peer that isn't the host: it sends its host what its player issued,
 * and runs each turn the host sent, in order, as it has them. It runs no
 * tick the host hasn't sent, and compares its hashes with the host's.
 */
const following = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  made: Made,
  me: string,
  host: string
): Role<E> => {
  const { app } = reins;
  const delta = 1 / made.hz;
  const drift = Drift.make({ peer: me, made });
  // It compares its hashes with the host's alone.
  for (const name of made.peers) {
    if (name !== me && name !== host) {
      drift.left(name);
    }
  }
  // The host's turns that came before this peer could run them, by tick.
  const early = new Map<number, Turn>();
  // What this peer issued that it hasn't found on a turn yet, and how many
  // of its actions it has found on turns: the number of the first of them.
  let unsure: Issued[] = [];
  let found = 0;
  // The tick it last told its host it had every turn before.
  let told = made.start;
  let outbox: Played[] = [];
  let started = false;

  /** Says to the host what it issued from `first` on, and how far it has the turns. */
  const say = (first: number, actions: readonly Issued[]): void => {
    told = app.time.tick;
    outbox.push({ first, actions, heard: told });
  };

  const tick = Effect.gen(function* () {
    if (!started) {
      started = true;
      drift.took(app.time.tick, yield* begun(app));
    }
    yield* app.input();
    const fresh = issued.splice(0);
    if (fresh.length > 0) {
      say(found + unsure.length, fresh);
      unsure = [...unsure, ...fresh];
    }
    let ran = false;
    for (
      let turn = early.get(app.time.tick);
      turn !== undefined && drift.drifted === undefined;
      turn = early.get(app.time.tick)
    ) {
      const now = turn.tick;
      early.delete(now);
      for (const action of turn.actions) {
        reins.deliver(action.name, action.payload, action.from);
        if (action.from === me) {
          unsure = unsure.slice(1);
          found++;
        }
      }
      const exit = yield* Effect.exit(reins.tick(delta));
      if (Exit.isFailure(exit) && app.time.tick === now) {
        return yield* Exit.failCause(exit.cause);
      }
      const hash = recorded(app);
      if (hash !== undefined) {
        drift.took(app.time.tick, hash);
      }
      // Every tick it runs is final, and compared as soon as it has run.
      drift.compare(app.time.tick, app.time.tick);
      // Its own hashes go to nobody: the host has the hashes that count.
      drift.unsent();
      ran = true;
      yield* exit;
    }
    // Now and then, so the host lets go of what this peer has.
    if (app.time.tick - told >= made.hz) {
      say(found + unsure.length, []);
    }
    if (drift.drifted !== undefined) {
      return yield* Exit.fail(drift.drifted);
    }
    return ran;
  });

  return {
    tick,
    wire: {
      hear(from, bytes) {
        const turn = from === host ? Message.decodeTurn(bytes) : undefined;
        if (turn === undefined || Exit.isFailure(turn)) {
          return false;
        }
        const { hashChecks, made: theirs, tick: at } = turn.value;
        if (theirs !== undefined) {
          drift.told(host, theirs);
        }
        if (at >= app.time.tick && !early.has(at)) {
          early.set(at, turn.value);
          drift.heard(host, at, hashChecks ?? []);
        }
        return true;
      },
      outgoing: () =>
        Effect.suspend(() => {
          const sending = outbox;
          outbox = [];
          return plays(sending, host);
        }),
      again: (came) =>
        Effect.suspend(() => {
          if (!came.includes(host)) {
            return Effect.succeed([]);
          }
          // Everything the host may not have put on a tick, again.
          told = app.time.tick;
          return plays([{ first: found, actions: unsure, heard: told }], host);
        }),
      awaits: (peer) => peer === host,
    },
    waitingFor: () => (early.has(app.time.tick) ? [] : [host]),
    drifted: () => drift.drifted,
    held: () => early.size,
    unheard: () => unsure.length,
    unanswered: () => drift.unanswered,
  };
};

/**
 * Makes the peer of an app, from its reins, for a game that `options.host`
 * orders: the host itself, or one of the others. `issued` holds what this
 * peer issued from outside and has not sent yet, as for a peer of a game
 * every peer orders. Its connection carries what it says, and its
 * `receive`, `outgoing` and `resend` die.
 *
 * @internal
 */
export const build = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  options: Options
): Session<E, HU> => {
  const { app } = reins;
  const { host, me } = options;
  const made = madeOf(options, app.time.tick);
  if (!made.peers.includes(host)) {
    throw new Error(
      `A session's host is one of its peers, and "${host}" is not one of the peers, ${made.peers.join(", ")}. Give every peer the same host, one of me and others.`
    );
  }
  const role =
    me === host
      ? hosting(reins, issued, made, me)
      : following(reins, issued, made, me, host);
  const unspoken = (): never => {
    throw new Error(
      `A session ordered by a host says what isn't a Message.Message, to its host alone or to one peer. Connect it to a channel of a room with Session.connect, which carries what it says.`
    );
  };
  const session: Session<E, HU> = {
    app,
    close: reins.close,
    me,
    peers: made.peers,
    hz: made.hz,
    delay: 0,
    ahead: 0,
    left: [],
    leave: Effect.die(
      new Error(
        `A session ordered by a host has no leave: close its connection. The host plays on without a peer that went, and the peers of a host that went stop with Session.AwayTooLong.`
      )
    ),
    receive: unspoken,
    outgoing: unspoken,
    resend: unspoken,
    tick: () => role.tick,
    get drifted() {
      return role.drifted();
    },
    get waitingFor() {
      return role.waitingFor();
    },
    // It runs only ticks the host has run: every one is final.
    get confirmed() {
      return app.time.tick;
    },
    lead: 0,
    stats: {
      get held() {
        return role.held();
      },
      kept: 0,
      get unheard() {
        return role.unheard();
      },
      get unanswered() {
        return role.unanswered();
      },
      rewinds: 0,
      resimulated: 0,
    },
    frame: app.frame,
  };
  hold(session, role.wire);
  return session;
};
