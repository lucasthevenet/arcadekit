import type * as App from "arcadekit/App";
import { Effect, Exit } from "effect";
import type { Schema } from "effect";

import * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type { Issued, Made, Played, Turn } from "../Message.ts";
import type { Hosted } from "../Session.ts";
import { hold } from "./connection.ts";
import type { Said, Wire } from "./connection.ts";
import { FRAME, playedLength, turnLength } from "./frame.ts";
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

/** An action on a turn, and the most bytes it takes there. */
interface Sized {
  readonly action: Ordered;
  readonly size: number;
}

/** The greatest tick a frame says, and hash: those that take the most bytes. */
const MOST = Number.MAX_SAFE_INTEGER;
const MOST_HASH = 4_294_967_295;

/** Bytes to spare beyond what the parts of a frame take each alone. */
const SLACK = 8;

/**
 * The length of a frame of counts, hashes and names alone, which a session
 * can always write; were it not, `otherwise`, which keeps each frame within
 * `FRAME` all the same.
 */
const known = (
  length: Exit.Exit<number, Schema.SchemaError>,
  otherwise: number
): number => (Exit.isSuccess(length) ? length.value : otherwise);

/**
 * The most bytes a turn takes but for its actions: its tick and two hash
 * checks, and on the first turn what its host was made with, `made`.
 *
 * @internal
 */
export const headOf = (made?: Made): number =>
  known(
    turnLength({
      tick: MOST,
      actions: [],
      hashChecks: [
        { tick: MOST, hash: MOST_HASH },
        { tick: MOST, hash: MOST_HASH },
      ],
      ...(made === undefined ? {} : { made }),
    }),
    FRAME
  ) + SLACK;

/** The most bytes of actions a turn after the first carries. */
const ACTIONS = FRAME - headOf();

/**
 * The most bytes what a peer sends its host takes but for its actions.
 *
 * @internal
 */
export const PLAYED_HEAD =
  known(
    playedLength({ first: MOST, actions: [], heard: MOST, last: true }),
    FRAME
  ) + SLACK;

const EMPTY = known(turnLength({ tick: 0, actions: [] }), 0);

/**
 * An action, and what it adds to a turn of its own. Beside others on a turn
 * it adds no more, since a turn writes a string it repeats once, and to
 * what a peer sends its host, which doesn't say who issued it, less. Fails
 * on a payload that isn't in its JSON form.
 *
 * @internal
 */
export const sizeOf = (action: Ordered): Exit.Exit<Sized, Schema.SchemaError> =>
  Exit.map(turnLength({ tick: 0, actions: [action] }), (length) => ({
    action,
    size: length - EMPTY,
  }));

/**
 * The most bytes of one peer's actions the host holds, of what came that it
 * hasn't put on a turn, in order or ahead of one it is missing: sixteen
 * frames. Past it, the host takes nothing more that the peer sends until it
 * has put some on turns, and the peer sends the rest again.
 *
 * A peer sends no more than this of its actions, counted from the first it
 * hasn't found on a turn. The host has put on turns every action the peer
 * has found there, so all it holds of the peer lies within those bytes, and
 * the action it is missing always has room. Both reckon an action's bytes with
 * `sizeOf`, from the same name and payload. A peer that writes its own
 * frames and fills this with actions ahead of one it never sends holds up
 * its own actions alone.
 */
const HOLD = 16 * FRAME;

/**
 * The most of the host's turns a peer runs in one tick. A peer one or two
 * turns behind, as one is whose clock runs a little slower or faster than
 * its host's, runs them all at once; one far behind runs four for each the
 * host runs, and its frames go on drawing.
 */
const CATCH_UP = 4;

/** What a session dies with when its player issues more than a turn carries. */
const tooLarge = (me: string, { action, size }: Sized): Error =>
  new Error(
    `An action of "${action.name}" that "${me}" issued takes ${size} bytes on a turn, and a turn of a session a host orders carries ${ACTIONS} bytes of actions at most, so that a relay takes it. Issue it as several smaller actions.`
  );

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
const answers = writing(Message.encodeMade);

/** What the host holds of the actions of one peer, itself among them. */
interface Sender {
  /** The number of the peer's next action to queue. */
  next: number;
  /** What goes on the next turns, in the order the peer issued it. */
  readonly queue: Sized[];
  /** What came ahead of the action numbered `next`, by number. */
  readonly ahead: Map<number, Sized>;
  /** The bytes `queue` and `ahead` take together: for another peer, `HOLD` at most. */
  bytes: number;
}

/** Queues `sized` as the sender's next action, then those that came ahead of it. */
const queue = (sender: Sender, sized: Sized): void => {
  sender.queue.push(sized);
  sender.next++;
  for (
    let early = sender.ahead.get(sender.next);
    early !== undefined;
    early = sender.ahead.get(sender.next)
  ) {
    sender.ahead.delete(sender.next++);
    sender.queue.push(early);
  }
};

/**
 * Takes from the senders' queues what fits on a turn, `room` bytes: an
 * action from each sender in `order` with something queued, then another
 * from each, and so on, so that each has a share. A sender whose next
 * action doesn't fit gives way to the others.
 */
const share = (order: readonly Sender[], room: number): Ordered[] => {
  const taken: Ordered[] = [];
  const counts = new Map<Sender, number>();
  let left = room;
  let open = order.filter((sender) => sender.queue.length > 0);
  while (open.length > 0) {
    const still: Sender[] = [];
    for (const sender of open) {
      const count = counts.get(sender) ?? 0;
      const { action, size } = sender.queue[count]!;
      if (size <= left) {
        left -= size;
        taken.push(action);
        counts.set(sender, count + 1);
        if (count + 1 < sender.queue.length) {
          still.push(sender);
        }
      }
    }
    open = still;
  }
  for (const [sender, count] of counts) {
    for (const { size } of sender.queue.splice(0, count)) {
      sender.bytes -= size;
    }
  }
  return taken;
};

/**
 * The host: it puts what each peer issued on the next ticks it runs, once
 * and in the order the peer issued it, as much as a frame carries and a
 * share for each peer with something waiting, runs the tick, and sends
 * every peer what the tick held. It never waits.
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
  // Per peer, the host among them, what it holds of its actions, in the
  // order of the peers' names, which each turn's share goes round from one
  // further along.
  const senders = new Map(
    peers.map((name): [string, Sender] => [
      name,
      { next: 0, queue: [], ahead: new Map(), bytes: 0 },
    ])
  );
  const order = Array.from(senders.values());
  const own = senders.get(me)!;
  // Per other peer, the first tick it has said it is missing a turn for.
  const heard = new Map<string, number>();
  for (const name of peers) {
    if (name !== me) {
      heard.set(name, start);
    }
  }
  // The turns some other peer hasn't said it has, by tick.
  const kept = new Map<number, Turn>();
  let outbox: Turn[] = [];
  // The hash of the state the game began in, once taken.
  let first: number | undefined;
  const firstHead = headOf(made);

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
    // The devices next: what the host's own player issues goes on a turn
    // as what the others issue does.
    yield* app.input();
    for (const action of issued.splice(0)) {
      // A session writes every payload in its JSON form.
      const sized = yield* Effect.orDie(sizeOf({ from: me, ...action }));
      if (sized.size > ACTIONS) {
        return yield* Effect.die(tooLarge(me, sized));
      }
      own.bytes += sized.size;
      queue(own, sized);
    }
    const at = now % order.length;
    const actions = share(
      [...order.slice(at), ...order.slice(0, at)],
      now === start ? FRAME - firstHead : ACTIONS
    );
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
        const sender = from === me ? undefined : senders.get(from);
        const played =
          sender === undefined ? undefined : Message.decodePlayed(bytes);
        if (
          sender === undefined ||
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
        for (const [at, action] of actions.entries()) {
          const numbered = number + at;
          if (numbered < sender.next || sender.ahead.has(numbered)) {
            continue;
          }
          const measured = sizeOf({ from, ...action });
          if (
            Exit.isFailure(measured) ||
            sender.bytes + measured.value.size > HOLD
          ) {
            break;
          }
          const sized = measured.value;
          sender.bytes += sized.size;
          if (numbered > sender.next) {
            sender.ahead.set(numbered, sized);
          } else {
            queue(sender, sized);
          }
        }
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
      let count = 0;
      for (const sender of order) {
        count += sender.queue.length + sender.ahead.size;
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
  // The host's turns that came before this peer could run them, by tick,
  // and the first tick it is missing the turn for: it has every one before.
  const early = new Map<number, Turn>();
  let through = made.start;
  // What this peer issued that it hasn't found on a turn it has yet, and
  // how many of its actions it has found on them: the number of the first.
  const unsure: Sized[] = [];
  let found = 0;
  // How many of those it has said since it last said them all again, and
  // the bytes they take: no more than its host holds of a peer.
  let sent = 0;
  let out = 0;
  // How many times it was called to tick, ran or not: its clock, which
  // counts a second as its driver does, whether turns come or not.
  let calls = 0;
  // The call it last said anything to its host at. The call its word of
  // each second was last due at, or it said everything again at. The call
  // it last found an action on a turn or said them all again at. And the
  // call it last heard a turn of its host's at.
  let said = 0;
  let told = 0;
  let resent = 0;
  let spoke = 0;
  let outbox: Played[] = [];
  let started = false;
  // Per peer that takes it for its host, the call it last answered at, and
  // those to answer next.
  const answered = new Map<string, number>();
  let answering: string[] = [];

  /**
   * Says to the host what it issued from number `first` on, in as many
   * frames as that takes, and how far it has the turns.
   */
  const say = (first: number, actions: readonly Sized[]): void => {
    said = calls;
    let at = 0;
    do {
      let room = FRAME - PLAYED_HEAD;
      let end = at;
      while (end < actions.length && actions[end]!.size <= room) {
        room -= actions[end]!.size;
        end++;
      }
      // Each action fits a frame of its own, as it fits a turn.
      end = Math.max(end, at + 1);
      outbox.push({
        first: first + at,
        actions: actions
          .slice(at, end)
          .map(({ action: { name, payload } }) => ({ name, payload })),
        heard: through,
      });
      at = end;
    } while (at < actions.length);
  };

  /**
   * Says what it issued and hasn't said, as far as its host holds of a peer
   * from the first action on no turn it has, which its host then has room
   * for. It says more as it finds them on turns.
   */
  const feed = (): void => {
    const from = sent;
    while (sent < unsure.length && out + unsure[sent]!.size <= HOLD) {
      out += unsure[sent]!.size;
      sent++;
    }
    if (sent > from) {
      say(found + from, unsure.slice(from, sent));
    }
  };

  /** Says again what it issued from the first action on no turn it has. */
  const again = (): void => {
    resent = calls;
    told = calls;
    sent = 0;
    out = 0;
    feed();
    if (sent === 0) {
      say(found, []);
    }
  };

  const tick = Effect.gen(function* () {
    calls++;
    if (!started) {
      started = true;
      drift.took(app.time.tick, yield* begun(app));
    }
    const stopped = drift.drifted;
    if (stopped !== undefined) {
      return yield* Exit.fail(stopped);
    }
    yield* app.input();
    // A session writes every payload in its JSON form.
    const fresh = yield* Effect.orDie(
      Effect.forEach(issued.splice(0), (action) =>
        sizeOf({ from: me, ...action })
      )
    );
    const large = fresh.find(({ size }) => size > ACTIONS);
    if (large !== undefined) {
      return yield* Effect.die(tooLarge(me, large));
    }
    unsure.push(...fresh);
    feed();
    let ran = 0;
    for (
      let turn = early.get(app.time.tick);
      turn !== undefined && ran < CATCH_UP && drift.drifted === undefined;
      turn = early.get(app.time.tick)
    ) {
      const now = turn.tick;
      early.delete(now);
      for (const action of turn.actions) {
        reins.deliver(action.name, action.payload, action.from);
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
      ran++;
      yield* exit;
    }
    // After a second with none of its actions found, again what its host
    // may not have taken, if its host has sent a turn since: while its host
    // is away, what it says is lost or waits in its room until the socket is
    // back, and it says it all again when its host comes back. And once a
    // second how far it has the turns, so that its host lets go of what it
    // has, and so that a peer it takes for its host that isn't one answers:
    // on the call a second after the last such word, whatever its player
    // issued between, since such a peer answers once a second and none of
    // what comes sooner. What it said on that call already says it.
    if (unsure.length > 0 && calls - resent >= made.hz && spoke > resent) {
      again();
    } else if (calls - told >= made.hz) {
      told = calls;
      if (said < calls) {
        say(found + sent, []);
      }
    }
    if (drift.drifted !== undefined) {
      return yield* Exit.fail(drift.drifted);
    }
    return ran > 0;
  });

  /**
   * What it has to say since the last call: for its host alone, and what it
   * was made with for each peer that takes it for its host.
   */
  const sending = Effect.suspend(() => {
    const said = outbox;
    const asking = answering;
    outbox = [];
    answering = [];
    return Effect.map(
      Effect.all([
        plays(said, host),
        Effect.forEach(asking, (peer) => answers([made], peer)),
      ]),
      ([played, answer]) => [...played, ...answer.flat()]
    );
  });

  /**
   * Takes what its host says of itself other than a turn: a host made with
   * no host says a Message, and in its first what it was made with, and a
   * peer that isn't a host says what it was made with alone. Either stops
   * this peer with `Drift.Unlike`.
   */
  const hostSaid = (bytes: Uint8Array): boolean => {
    const message = Message.decode(bytes);
    const answer = Message.decodeMade(bytes);
    const theirs = Exit.isSuccess(message)
      ? message.value.made
      : Exit.isSuccess(answer)
        ? answer.value
        : undefined;
    if (theirs === undefined) {
      return false;
    }
    drift.told(host, theirs);
    return true;
  };

  /**
   * Answers a peer of the game that sent this one what a peer sends its
   * host, with what this peer was made with, once a second at most.
   */
  const asked = (from: string, bytes: Uint8Array): boolean => {
    if (
      !made.peers.includes(from) ||
      Exit.isFailure(Message.decodePlayed(bytes))
    ) {
      return false;
    }
    const last = answered.get(from);
    if (last === undefined || calls - last >= made.hz) {
      answered.set(from, calls);
      answering.push(from);
    }
    return true;
  };

  return {
    tick,
    wire: {
      hear(from, bytes) {
        const turn = Message.decodeTurn(bytes);
        if (Exit.isFailure(turn)) {
          return from === host ? hostSaid(bytes) : asked(from, bytes);
        }
        // Another peer that orders a game: this one runs none of it, and
        // waits for its own host, for as long as `awayFor` says.
        if (from !== host) {
          return false;
        }
        spoke = calls;
        const { hashChecks, made: theirs, tick: at } = turn.value;
        if (theirs !== undefined) {
          drift.told(host, theirs);
        }
        if (at >= app.time.tick && !early.has(at)) {
          early.set(at, turn.value);
          drift.heard(host, at, hashChecks ?? []);
        }
        // What of its own the turns it now has in order carry is on a turn,
        // whether it has run them or not, and it sends that no more.
        for (
          let next = early.get(through);
          next !== undefined;
          next = early.get(through)
        ) {
          for (const action of next.actions) {
            if (action.from === me) {
              out -= sent > 0 ? unsure[0]!.size : 0;
              sent = Math.max(0, sent - 1);
              unsure.shift();
              found++;
              resent = calls;
            }
          }
          through++;
        }
        return true;
      },
      outgoing: () => sending,
      again: (came) =>
        Effect.suspend(() => {
          if (came.includes(host)) {
            // Everything the host may not have put on a tick, again.
            again();
          }
          return sending;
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
 * every peer orders. Its connection carries what it says.
 *
 * @internal
 */
export const build = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  options: Options
): Hosted<E, HU> => {
  const { app } = reins;
  const { host, me } = options;
  const made: Made = { ...madeOf(options, app.time.tick), host };
  if (!made.peers.includes(host)) {
    throw new Error(
      `A session's host is one of its peers, and "${host}" is not one of the peers, ${made.peers.join(", ")}. Give every peer the same host, one of me and others.`
    );
  }
  const head = headOf(made);
  if (head > FRAME) {
    throw new Error(
      `A session a host orders says what it was made with on its first turn, and its first turn takes ${head} bytes with no action on it, more than the ${FRAME} a relay is sent at once. Make it with fewer peers, or shorter names.`
    );
  }
  const role =
    me === host
      ? hosting(reins, issued, made, me)
      : following(reins, issued, made, me, host);
  const session: Hosted<E, HU> = {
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
