import type * as App from "arcadekit/App";
import * as Save from "arcadekit/Save";
import { Effect, Exit, Fiber, Option } from "effect";
import type { Schema } from "effect";

import * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type { Issued, Made, Played, Turn } from "../Message.ts";
import { Dropped, Joined, Left, Resumed } from "../Session.ts";
import type { Said, Steps, Wire } from "./connection.ts";
import {
  FRAME,
  MOST_ID,
  PIECE,
  jsonLength,
  kindOf,
  playedLength,
  refusedLength,
  turnLength,
} from "./frame.ts";
import { recorded, rollback } from "./Rollback.ts";

/** An action on a turn: who issued it, its name, and its payload. */
type Ordered = Turn["actions"][number];

/**
 * An action on a turn, and the most bytes it takes there. One the kit alone
 * issues, which came in a peer's actions, is `forged`: it counts among what
 * the peer issued, and goes on no turn. One whose peer named a tick still to
 * come goes on no turn before that `tick`.
 */
interface Sized {
  readonly action: Ordered;
  readonly size: number;
  readonly forged?: true;
  readonly tick?: number;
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
 * checks.
 *
 * @internal
 */
export const TURN_HEAD =
  known(
    turnLength({
      tick: MOST,
      actions: [],
      hashChecks: [
        { tick: MOST, hash: MOST_HASH },
        { tick: MOST, hash: MOST_HASH },
      ],
    }),
    FRAME
  ) + SLACK;

/** The most bytes of actions a turn carries. */
const ACTIONS = FRAME - TURN_HEAD;

/**
 * The most bytes what a peer sends its host takes but for its actions.
 *
 * @internal
 */
export const PLAYED_HEAD =
  known(
    playedLength({
      first: MOST,
      actions: [],
      heard: MOST,
      at: MOST,
      last: true,
    }),
    FRAME
  ) + SLACK;

/** An action as a peer sends it to its host, for `AGO`. */
const plain = { name: "", payload: 0 };

/**
 * The most bytes that naming a tick before the one it is at adds to an
 * action, of what a peer sends its host: its `ago`, and the row of another
 * shape it is written in.
 *
 * @internal
 */
export const AGO =
  known(
    playedLength({
      first: 0,
      actions: [{ ...plain, ago: MOST }, plain],
      heard: 0,
      at: MOST,
    }),
    FRAME
  ) -
  known(
    playedLength({ first: 0, actions: [plain, plain], heard: 0, at: MOST }),
    0
  ) +
  SLACK;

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
 * The most pieces of a save the host sends past what the peer it is for
 * says it has, in order: as many frames as it holds of a peer's actions. A
 * peer that loads its save says it has a window's more, or all of it, within
 * the host's `awayFor` each time, or the host lets go of it.
 */
const WINDOW = HOLD / FRAME;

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
    `An action of "${action.name}" that "${me}" issued takes ${size} bytes on a turn, and a turn of a game a host orders carries ${ACTIONS} bytes of actions at most, so that a relay takes it. Issue it as several smaller actions.`
  );

/**
 * What the host dies with when `admit` refuses a peer with more than a frame
 * carries: the refusal, in its JSON form, takes `size` bytes, and `most` at
 * most.
 */
const refusalTooLarge = (peer: string, size: number, most: number): Error =>
  new Error(
    `The host's admit refused "${peer}" with what takes ${size} bytes in its JSON form, and a refusal takes ${most} at most, so that a relay takes the frame it goes in. Refuse with less: a code or a short reason.`
  );

/** Orders names by code unit, which is the same on every machine. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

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
const refusals = writing(Message.encodeRefused);
const pieces = writing(Message.encodePiece);
const gones = writing(Message.encodeGone);
const paces = writing(Message.encodePace);

/** Writes what each of `said` says, to whom it says it, one after another. */
const saying = (
  said: readonly Effect.Effect<readonly Said[]>[]
): Effect.Effect<readonly Said[]> =>
  Effect.map(Effect.all(said), (each) => each.flat());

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

const sender = (): Sender => ({
  next: 0,
  queue: [],
  ahead: new Map(),
  bytes: 0,
});

/** Queues `sized` as the sender's next action, then those that came ahead of it. */
const queue = (sender: Sender, sized: Sized): void => {
  if (sized.forged !== true) {
    sender.queue.push(sized);
  }
  sender.next++;
  for (
    let early = sender.ahead.get(sender.next);
    early !== undefined;
    early = sender.ahead.get(sender.next)
  ) {
    sender.ahead.delete(sender.next++);
    if (early.forged !== true) {
      sender.queue.push(early);
    }
  }
};

/** Whether `sized` may go on the turn of the tick `now`: its tick has come. */
const ready = (sized: Sized | undefined, now: number): boolean =>
  sized !== undefined && (sized.tick === undefined || sized.tick <= now);

/**
 * Takes from the senders' queues what fits on the turn of the tick `now`,
 * `room` bytes: an action from each sender in `order` with something due,
 * then another from each, and so on, so that each has a share. A sender
 * whose next action doesn't fit, or names a tick still to come, gives way to
 * the others, and what it issued after waits behind it.
 */
const share = (
  order: readonly Sender[],
  room: number,
  now: number
): Ordered[] => {
  const taken: Ordered[] = [];
  const counts = new Map<Sender, number>();
  let left = room;
  let open = order.filter((sender) => ready(sender.queue[0], now));
  while (open.length > 0) {
    const still: Sender[] = [];
    for (const sender of open) {
      const count = counts.get(sender) ?? 0;
      const { action, size } = sender.queue[count]!;
      if (size <= left) {
        left -= size;
        taken.push(action);
        counts.set(sender, count + 1);
        if (ready(sender.queue[count + 1], now)) {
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
 * Whether an action is one the kit alone issues: `Session.Joined`,
 * `Session.Left` or `Session.Resumed`.
 */
const kit = (name: string): boolean =>
  name === Joined.name || name === Left.name || name === Resumed.name;

/** How `admit` ended for the ask `id` of `peer`, as the host hears it. */
interface Decided {
  readonly peer: string;
  readonly id: number;
  readonly exit: Exit.Exit<void, unknown>;
}

/**
 * What the host is told of its game as it begins it, alone: who it is, the
 * ticks a second, whether its player plays, the actions the game handles,
 * and whether it begins from a save.
 *
 * @internal
 */
export interface HostOptions {
  readonly me: string;
  readonly hz: number;
  readonly plays: boolean;
  readonly handles: ReadonlySet<string>;
  readonly resumed: boolean;
}

/**
 * What the host is told as it opens its game to others: what it says it was
 * made with, how long a peer may say nothing, how to read a peer's hello and
 * write a refusal, the game's `admit` with all it needs, and how to run it
 * beside the ticks.
 *
 * @internal
 */
export interface Door {
  readonly made: Made;
  readonly awayFor: number;
  /** Reads a peer's hello from its JSON text, as its ask carries it. */
  readonly hello:
    | ((said: Uint8Array | undefined) => Exit.Exit<unknown, unknown>)
    | undefined;
  readonly refusal:
    | ((refusal: unknown) => Exit.Exit<unknown, unknown>)
    | undefined;
  /** Runs the host's `admit` for a peer, and says how it ended. */
  readonly admit:
    | ((asking: {
        readonly peer: string;
        readonly hello: unknown;
        readonly watch: boolean;
      }) => Effect.Effect<Exit.Exit<void, unknown>>)
    | undefined;
  /** Runs an Effect beside the ticks, and returns its fiber. */
  readonly fork: (
    effect: Effect.Effect<void>
  ) => Effect.Effect<Fiber.Fiber<void>>;
}

/** A peer's ask the host decides on, from when it is heard until it goes on a turn. */
interface Pending {
  readonly id: number;
  readonly watch: boolean;
  readonly hello: unknown;
  /** The host's call the peer last asked it at. */
  asked: number;
  /** Whether `admit` has begun for it. */
  begun: boolean;
  /** Whether `admit` let it in, so that it waits for a turn. */
  admitted: boolean;
}

/** A peer the host counts in its game, as the host knows it. */
interface Member {
  /** The ask it came in with: another is the same name come back. */
  readonly id: number;
  /** The tick it came in on: it has every turn before, in its save. */
  readonly since: number;
  /** Whether it watches, and is in the game for nobody. */
  readonly watch: boolean;
  /** The first tick it has said it is missing the turn for. */
  heard: number;
  /**
   * The tick it had its whole save by, as the host heard: from then on it
   * has `awayFor` to say how far it has the turns.
   */
  loaded: number;
  /** What the host holds of its actions. */
  readonly sender: Sender;
  /** How many actions it issued in all, once it has said it leaves. */
  last: number | undefined;
  /**
   * The greatest tick it has said it was at, as it runs ahead: a word that
   * says no more came behind a newer one, or again.
   */
  at: number;
  /**
   * How early the word came that came least early, of those that said a
   * tick it hadn't said before since the host last told it: its pace.
   */
  pace: Message.Pace | undefined;
}

/** A peer that left, and waits for the turn that holds its going. */
interface Quit {
  /** The host's call it went at. */
  readonly at: number;
  /** The turns it hadn't said it has as it went, and those since. */
  readonly turns: Turn[];
  /** Whether the turn that holds its going is among them: the last. */
  whole: boolean;
}

/** A save the host sends a peer that came in, and how far it has it. */
interface Load {
  /** The ask it came in with. */
  readonly id: number;
  /** The save's tick, which each piece says. */
  readonly tick: number;
  /** The save's bytes, in pieces of a frame each. */
  readonly pieces: readonly Uint8Array[];
  /** How many pieces it has said it has, each before them too. */
  have: number;
  /** How many pieces the host has sent it, from the first. */
  sent: number;
  /** The host's call it last sent it a piece at. */
  at: number;
  /**
   * The host's call it last sent the window again at, from what the peer
   * has: once a second at most.
   */
  again: number;
  /**
   * How many pieces it had at the tick `moved`, when it last had a window's
   * more, or when it came in: it has a window's more, or all of them, within
   * `awayFor` of that tick, or it goes.
   */
  mark: number;
  moved: number;
}

/** An ask the host answered for good, which a copy of it is answered as. */
interface Answer {
  readonly id: number;
  /** The host's call it last heard of it at: it forgets it `awayFor` after. */
  at: number;
}

/** An ask the host refused, and what it said. */
interface Refusal extends Answer {
  readonly refused: Message.Refused;
}

/**
 * What the host issues on its turns, in the order it comes: a peer that
 * comes in, one that goes, or the game resumed from a save.
 */
type Coming =
  | {
      readonly joined: string;
      readonly id: number;
      readonly watch: boolean;
    }
  | { readonly left: string; readonly vanished: boolean }
  | { readonly resumed: true };

/** What a session a connection steps is, and what carries what it says. */
interface Ordering<E, HU, X = never> {
  readonly session: Steps<E, HU, X>;
  readonly wire: Wire;
}

/**
 * The game a host orders, from `order`: the session a connection steps,
 * alone or open to others, and how it opens and shuts.
 *
 * @internal
 */
export interface Hosted<E, HU> {
  readonly session: Steps<E, HU>;
  /** Opens the game to others as `door` says, until it is shut. */
  readonly open: (door: Door) => Opened;
  /** Ends the game, as the wire's `leave` does: alone, it says nothing. */
  readonly leave: Effect.Effect<void>;
}

/**
 * A game a host orders while it is open to others: what carries what it
 * hears and says, and how it shuts.
 *
 * @internal
 */
export interface Opened {
  readonly wire: Wire;
  /**
   * Shuts the game again, once: it lets go of every peer in its game, and
   * issues `Session.Left` from each, vanished, on its next tick, refuses the
   * asks it decides on and interrupts their `admit`. It succeeds with what
   * it says to them as it goes: that each in its game, or that left and
   * waits for its going, is gone, and that each that asks is refused.
   */
  readonly shut: Effect.Effect<readonly Said[]>;
}

/**
 * The host: it begins its game alone, and once it is open to others lets in
 * the peers that ask, as `admit` says. It puts what each peer in its game
 * issued on the tick the peer named for it, when that one is still to come
 * and a second at most away, and otherwise on the next tick it runs, once
 * and in the order the peer issued it, as much as a frame carries and a
 * share for each peer with something waiting, runs the tick, and sends
 * every peer what the tick held. It tells each peer that runs ahead of it
 * how early its words come. It never waits. Alone, it runs its own player's
 * actions on its ticks as it would with others, and makes no turn.
 *
 * @internal
 */
export const order = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  options: HostOptions
): Hosted<E, HU> => {
  const { app } = reins;
  const { handles, hz, me, plays: playing, resumed } = options;
  const delta = 1 / hz;
  // What it was opened with, while it is open to others.
  let door: Door | undefined;
  // How many of its ticks a peer in the game may get nowhere for, and a
  // peer that asks may stop asking for, as its door says.
  let allowed = 0;
  // The most ticks it holds an action whose peer named a tick still to
  // come, past the tick it came on: a second's.
  const far = Math.max(1, Math.ceil(hz));
  // How many of its ticks pass between two words to a peer of how early
  // its own came: a quarter of a second's.
  const report = Math.max(1, Math.round(hz / 4));
  const own = sender();
  const members = new Map<string, Member>();
  const loads = new Map<string, Load>();
  // What goes first on the next turns: the game resumed from a save, for a
  // game that handles it, then the host itself, if it plays.
  const coming: Coming[] = [
    ...(resumed && handles.has(Resumed.name)
      ? [{ resumed: true } as const]
      : []),
    ...(playing ? [{ joined: me, id: 0, watch: false }] : []),
  ];
  // Per name, the ask the host decides on, until it is refused, forgotten or
  // on a turn, and how each `admit` ended.
  const pending = new Map<string, Pending>();
  const decided: Decided[] = [];
  // Per name, the `admit` that runs for it, until its fiber has ended,
  // interrupted or not: the next for the name begins on a tick after.
  const admitting = new Map<string, { fiber: Fiber.Fiber<void> | undefined }>();
  // Per name, the ask it refused, and the ask it let in and has let go of
  // since: a copy of either is answered as it was, until `awayFor` after the
  // host last heard of it.
  const refused = new Map<string, Refusal>();
  const lost = new Map<string, Answer>();
  // Per name, the call `admit` last began at for it, the call it was last
  // answered at, with what the host was made with or a refusal, and the call
  // it was last told it is gone at: each once a second at most.
  const began = new Map<string, number>();
  const answered = new Map<string, number>();
  const told = new Map<string, number>();
  // Per peer that left and waits for the turn that holds its going, the
  // call it went at, and the turns it hadn't said it has, up to that one:
  // what it says for `awayFor` after isn't a stranger's, and it is sent
  // them again when it is back on its channel.
  const quit = new Map<string, Quit>();
  // The turns some peer in the game hasn't said it has, by tick.
  const kept = new Map<number, Turn>();
  let outbox: Turn[] = [];
  let answering: string[] = [];
  let refusing: { readonly peer: string; readonly refused: Message.Refused }[] =
    [];
  let going: { readonly peer: string; readonly id?: number }[] = [];
  let pacing: { readonly peer: string; readonly pace: Message.Pace }[] = [];
  // The peers that came in on the tick that runs, for its save, and those
  // whose save is whole, for the turns from the first each is missing.
  let saving: { readonly peer: string; readonly id: number }[] = [];
  let loaded: { readonly peer: string; readonly id: number }[] = [];
  // The peers that went on the tick that runs and wait for the turn that
  // holds their going, with the turns each is missing before it, of one
  // that said it has its save as it went.
  let parting: { readonly peer: string; readonly missed: Turn[] }[] = [];
  let calls = 0;
  // The tick the host left its game at, once it has, and whether it has
  // said so: the first whose turn no peer is sent. Every turn before it
  // goes before its farewell, and the turns each peer that came in may lack
  // with them, which it sends until then.
  let ended: number | undefined;
  let said = false;
  let owed: Effect.Effect<readonly Said[]>[] = [];

  /** No longer keeps the turns every peer in the game has. */
  const forget = (): void => {
    let everyone = MOST;
    for (const member of members.values()) {
      everyone = Math.min(everyone, member.heard);
    }
    for (const tick of kept.keys()) {
      if (tick >= everyone) {
        break;
      }
      kept.delete(tick);
    }
  };

  /** The turns it keeps that `member` has said it is missing, in order. */
  const missing = (member: Member): Turn[] =>
    Array.from(kept.values()).filter((turn) => turn.tick >= member.heard);

  /**
   * Takes that `member` has the turns before `heard`, as far as the host has
   * run them.
   */
  const hears = (member: Member, heard: number): void => {
    const now = Math.min(heard, app.time.tick);
    if (now > member.heard) {
      member.heard = now;
      forget();
    }
  };

  /**
   * Takes that a peer that came in has its whole save: it runs its game, and
   * is sent the turns from the first it is missing, which came before a
   * piece told it its save's tick, or are on their way.
   */
  const whole = (peer: string, member: Member): void => {
    member.loaded = app.time.tick;
    loaded.push({ peer, id: member.id });
  };

  /**
   * The turns from the first it is missing, for each peer that came in and
   * may have its whole save but wasn't sent them since: those that came
   * before a piece told it its save's tick, which a farewell would leave it
   * without.
   */
  const lacking = (): Effect.Effect<readonly Said[]>[] =>
    Array.from(members)
      .filter(
        ([peer, { id }]) =>
          loads.has(peer) ||
          loaded.some((one) => one.peer === peer && one.id === id)
      )
      .map(([peer, member]) => turns(missing(member), peer));

  /**
   * Whether `peer` is answered now, once `every` calls at most, a second
   * unless said, by `when`.
   */
  const due = (
    when: Map<string, number>,
    peer: string,
    every = hz
  ): boolean => {
    const last = when.get(peer);
    if (last !== undefined && calls - last < every) {
      return false;
    }
    when.set(peer, calls);
    return true;
  };

  /**
   * Says to `peer`, which asks and waits, that its host is there: twice a
   * second at most, so that each ask it makes a second is answered.
   */
  const there = (peer: string): void => {
    if (due(answered, peer, hz / 2)) {
      answering.push(peer);
    }
  };

  /**
   * Forgets a peer in the game, and issues `Session.Left` from it, for a
   * game that handles it and a peer that played: before `Session.Joined`
   * from its name again, if that waits to go on a turn. A copy of the ask it
   * came in with is answered that it is gone.
   */
  const drop = (peer: string, member: Member, vanished: boolean): void => {
    members.delete(peer);
    loads.delete(peer);
    quit.delete(peer);
    lost.set(peer, { id: member.id, at: calls });
    if (!member.watch && handles.has(Left.name)) {
      const again = coming.findIndex(
        (next) => "joined" in next && next.joined === peer
      );
      coming.splice(again === -1 ? coming.length : again, 0, {
        left: peer,
        vanished,
      });
    }
    forget();
  };

  /** Refuses the ask `id` of `peer`, saying why if it can. */
  const refuse = (peer: string, id: number, refusal: unknown): void => {
    pending.delete(peer);
    const answer = { id, ...(refusal === undefined ? {} : { refusal }) };
    refused.set(peer, { id, at: calls, refused: answer });
    refusing.push({ peer, refused: answer });
  };

  /**
   * Answers what `peer` said under the ask `id`, if it is the one the host
   * let in and has let go of since: that it is gone, once a second at most,
   * unless it left and waits for the turn that holds its going, which a
   * copy the wire brought late doesn't change. Returns whether it is.
   */
  const gone = (peer: string, id: number): boolean => {
    const answer = lost.get(peer);
    if (answer?.id !== id) {
      return false;
    }
    answer.at = calls;
    if (!quit.has(peer) && due(told, peer)) {
      going.push({ peer, id });
    }
    return true;
  };

  /**
   * Answers a word of a peer of the game to a host that left it, `bytes`
   * from `peer`, that it is gone, under the ask the word names, if it names
   * one, once a second at most.
   */
  const bygone = (peer: string, bytes: Uint8Array) => {
    const kind = kindOf(bytes);
    // The ask the word names, if it names one.
    const under: Exit.Exit<number | undefined, Message.Invalid> | undefined =
      kind === "played"
        ? Exit.map(Message.decodePlayed(bytes), () => undefined)
        : kind === "have"
          ? Exit.map(Message.decodeHave(bytes), ({ id }) => id)
          : kind === "ask"
            ? Exit.map(Message.decodeAsk(bytes), ({ id }) => id)
            : undefined;
    if (under !== undefined && Exit.isSuccess(under) && due(told, peer)) {
      const id = under.value;
      going.push({ peer, ...(id === undefined ? {} : { id }) });
    }
  };

  /**
   * Sends the window of a save again, from what its peer has, unless it did
   * within a second: what it sent may be lost.
   */
  const restart = (load: Load): void => {
    if (calls - load.again >= hz) {
      load.again = calls;
      load.sent = load.have;
    }
  };

  /** Sends the window of a save again when it sent its peer nothing for a second. */
  const resend = (load: Load): void => {
    if (calls - load.at >= hz) {
      restart(load);
    }
  };

  /** Takes what a peer in the game sends its host. */
  const took = (from: string, played: Played): void => {
    const member = members.get(from);
    if (member === undefined) {
      // Not one of the game: one the host forgot, or a stranger.
      if (!quit.has(from) && due(told, from)) {
        going.push({ peer: from });
      }
      return;
    }
    if (played.heard < member.since) {
      // One of its name that came in before it.
      return;
    }
    if (loads.delete(from)) {
      // What said it has all of its save is lost, or on its way.
      whole(from, member);
    }
    hears(member, played.heard);
    if (member.watch) {
      // Nothing it issues is applied: it goes as soon as it says it leaves.
      if (played.last === true) {
        member.last = member.sender.next;
      }
      return;
    }
    const { actions, at, first: number } = played;
    const now = app.time.tick;
    if (at !== undefined && at > member.at) {
      // How early the first word of a tick came: one that came behind a
      // newer one, or again, says nothing of the pace.
      member.at = at;
      const early = at - now;
      if (member.pace === undefined || early < member.pace.early) {
        member.pace = { tick: at, early };
      }
    }
    if (played.last === true) {
      member.last = number + actions.length;
    }
    const { sender } = member;
    for (const [index, action] of actions.entries()) {
      const numbered = number + index;
      if (member.last !== undefined && numbered >= member.last) {
        break;
      }
      if (numbered < sender.next || sender.ahead.has(numbered)) {
        continue;
      }
      const ordered = { from, name: action.name, payload: action.payload };
      const measured: Exit.Exit<Sized, unknown> = kit(action.name)
        ? Exit.succeed({ action: ordered, size: 0, forged: true })
        : sizeOf(ordered);
      if (
        Exit.isFailure(measured) ||
        sender.bytes + measured.value.size > HOLD
      ) {
        break;
      }
      // The tick it names, when it is still to come: a second at most
      // after the tick it came on.
      const named = at === undefined ? now : at - (action.ago ?? 0);
      const sized =
        named > now
          ? { ...measured.value, tick: Math.min(named, now + far) }
          : measured.value;
      sender.bytes += sized.size;
      if (numbered > sender.next) {
        sender.ahead.set(numbered, sized);
      } else {
        queue(sender, sized);
      }
    }
  };

  /** Takes how many pieces of its save a peer that came in has. */
  const had = (from: string, { have, heard, id }: Message.Have): void => {
    const member = members.get(from);
    if (member?.id !== id) {
      gone(from, id);
      return;
    }
    const load = loads.get(from);
    if (load === undefined) {
      return;
    }
    const now = app.time.tick;
    if (have >= load.pieces.length) {
      loads.delete(from);
      whole(from, member);
      if (heard !== undefined) {
        hears(member, heard);
      }
    } else if (have > load.have) {
      load.have = have;
      load.sent = Math.max(load.sent, have);
      if (have >= load.mark + WINDOW) {
        load.mark = have;
        load.moved = now;
      }
    } else {
      resend(load);
    }
  };

  /** Takes a peer's ask to come in, or a copy of one the host has heard. */
  const asked = (opened: Door, from: string, ask: Message.Ask): void => {
    const { made } = opened;
    if (
      ask.game !== made.game ||
      ask.hz !== made.hz ||
      ask.alike !== made.alike
    ) {
      if (due(answered, from)) {
        answering.push(from);
      }
      return;
    }
    const member = members.get(from);
    if (member?.id === ask.id) {
      // Let in, it has none of its save yet: the window again, and that its
      // host is there.
      const load = loads.get(from);
      if (load !== undefined) {
        resend(load);
      }
      there(from);
      return;
    }
    if (gone(from, ask.id)) {
      return;
    }
    const no = refused.get(from);
    if (no?.id === ask.id) {
      no.at = calls;
      if (due(answered, from, hz / 2)) {
        refusing.push({ peer: from, refused: no.refused });
      }
      return;
    }
    const deciding = pending.get(from);
    if (deciding !== undefined) {
      // One ask of a name at a time: the one it decides on waits while its
      // peer asks, and every one hears that its host is there.
      if (deciding.id === ask.id) {
        deciding.asked = calls;
      }
      there(from);
      return;
    }
    if (!due(began, from)) {
      return;
    }
    let hello: unknown;
    if (opened.hello !== undefined) {
      const read = opened.hello(ask.hello);
      if (Exit.isFailure(read)) {
        refuse(from, ask.id, undefined);
        return;
      }
      hello = read.value;
    }
    pending.set(from, {
      id: ask.id,
      watch: ask.watch === true,
      hello,
      asked: calls,
      begun: false,
      admitted: false,
    });
    there(from);
  };

  /**
   * The kit's actions for what goes first on a turn, `next`: from the host,
   * for a game resumed from a save, from a peer that went, or from one that
   * came, after its name's going when the same name is in the game already,
   * `old`.
   */
  const announced = (next: Coming, old: Member | undefined): Ordered[] => {
    if ("resumed" in next) {
      return [{ from: me, name: Resumed.name, payload: null }];
    }
    if ("left" in next) {
      return [
        {
          from: next.left,
          name: Left.name,
          payload: { vanished: next.vanished },
        },
      ];
    }
    const these: Ordered[] = [];
    // The same name in the game already: it crashed and came back.
    if (old !== undefined && !old.watch && handles.has(Left.name)) {
      these.push({
        from: next.joined,
        name: Left.name,
        payload: { vanished: true },
      });
    }
    if (!next.watch && handles.has(Joined.name)) {
      these.push({ from: next.joined, name: Joined.name, payload: null });
    }
    return these;
  };

  /**
   * Takes from what goes first on the turns as much as fits in `room`
   * bytes, in order, on the tick `now`, and returns its actions and the
   * bytes they take.
   */
  const comings = (
    now: number,
    room: number
  ): { readonly actions: Ordered[]; readonly size: number } => {
    const actions: Ordered[] = [];
    let size = 0;
    while (coming.length > 0) {
      const next = coming[0]!;
      const old =
        "joined" in next && next.joined !== me
          ? members.get(next.joined)
          : undefined;
      const these = announced(next, old);
      let bytes = 0;
      for (const action of these) {
        bytes += known(
          Exit.map(sizeOf(action), ({ size }) => size),
          FRAME
        );
      }
      if (size + bytes > room) {
        break;
      }
      coming.shift();
      size += bytes;
      actions.push(...these);
      if ("joined" in next && next.joined !== me) {
        const { id, joined: peer, watch } = next;
        if (old !== undefined) {
          members.delete(peer);
          loads.delete(peer);
          quit.delete(peer);
          lost.set(peer, { id: old.id, at: calls });
        }
        if (pending.get(peer)?.id === id) {
          pending.delete(peer);
        }
        members.set(peer, {
          id,
          since: now + 1,
          watch,
          heard: now + 1,
          loaded: now + 1,
          sender: sender(),
          last: undefined,
          at: -1,
          pace: undefined,
        });
        saving.push({ peer, id });
      }
    }
    return { actions, size };
  };

  /**
   * What the host does on each tick while it is open, before it runs the
   * tick: it decides on who asked, lets go of who got nowhere, and does what
   * it does once a second, and a few times a second, as `opened` says. A
   * plain generator, which the tick's runs within its own steps.
   */
  const doorway = function* (opened: Door, now: number) {
    // Who asked is decided on beside the ticks, while its peer asks: one
    // that stopped asking for `awayFor` is forgotten, and its `admit` is
    // interrupted. The name's next ask waits until that `admit` has ended.
    const { admit } = opened;
    for (const [peer, ask] of pending) {
      if (ask.admitted) {
        continue;
      }
      const running = admitting.get(peer);
      if (calls - ask.asked >= allowed) {
        pending.delete(peer);
        if (ask.begun && running?.fiber !== undefined) {
          yield* opened.fork(Fiber.interrupt(running.fiber));
        }
        continue;
      }
      if (ask.begun || running !== undefined) {
        continue;
      }
      ask.begun = true;
      const { hello, id, watch } = ask;
      if (admit === undefined) {
        decided.push({ peer, id, exit: Exit.void });
      } else {
        const runs: { fiber: Fiber.Fiber<void> | undefined } = {
          fiber: undefined,
        };
        admitting.set(peer, runs);
        runs.fiber = yield* opened.fork(
          Effect.flatMap(admit({ peer, hello, watch }), (exit) =>
            Effect.sync(() => {
              decided.push({ peer, id, exit });
            })
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (admitting.get(peer) === runs) {
                  admitting.delete(peer);
                }
              })
            )
          )
        );
      }
    }
    // A refusal too long for a frame goes as one with no reason, and the
    // tick dies once the others decided on are answered.
    let tooLong: Error | undefined;
    for (const { exit, id, peer } of decided.splice(0)) {
      const ask = pending.get(peer);
      if (ask?.id !== id || ask.admitted) {
        // Forgotten since.
        continue;
      }
      if (Exit.isSuccess(exit)) {
        ask.admitted = true;
        coming.push({ joined: peer, id, watch: ask.watch });
        continue;
      }
      const error = Exit.findErrorOption(exit);
      const written =
        Option.isNone(error) || opened.refusal === undefined
          ? undefined
          : opened.refusal(error.value);
      const refusal =
        written === undefined || Exit.isFailure(written)
          ? undefined
          : written.value;
      if (refusal !== undefined) {
        const length = refusedLength({ id: MOST_ID, refusal });
        if (Exit.isSuccess(length) && length.value > FRAME) {
          const size = jsonLength(refusal);
          tooLong ??= refusalTooLarge(
            peer,
            size,
            FRAME - (length.value - size)
          );
          refuse(peer, id, undefined);
          continue;
        }
      }
      refuse(peer, id, refusal);
    }
    if (tooLong !== undefined) {
      return yield* Effect.die(tooLong);
    }
    // A peer in the game that got nowhere for `awayFor` has gone: one that
    // loads its save no further by a window, or one whose turns are all
    // older than that.
    for (const [peer, member] of members) {
      const load = loads.get(peer);
      const since =
        load === undefined ? Math.max(member.heard, member.loaded) : load.moved;
      if (now - since >= allowed) {
        drop(peer, member, true);
      }
    }
    // Once a second, what no longer bounds what a name asks or is told.
    if (calls % Math.max(1, Math.round(hz)) === 0) {
      for (const when of [began, answered, told]) {
        for (const [peer, at] of when) {
          if (calls - at >= hz) {
            when.delete(peer);
          }
        }
      }
      for (const [peer, { at }] of refused) {
        if (calls - at >= allowed) {
          refused.delete(peer);
        }
      }
      // Twice as long for an ask it let in: a peer that waits as long as
      // its host, cut off before its save came, may ask again once its host
      // has let it go, and is told it is gone.
      for (const [peer, { at }] of lost) {
        if (calls - at >= 2 * allowed) {
          lost.delete(peer);
        }
      }
      for (const [peer, { at }] of quit) {
        if (calls - at >= allowed) {
          quit.delete(peer);
        }
      }
    }
    // A few times a second, to each peer that runs ahead and spoke since,
    // how early its words came.
    if (calls % report === 0) {
      for (const [peer, member] of members) {
        if (member.pace !== undefined) {
          pacing.push({ peer, pace: member.pace });
          member.pace = undefined;
        }
      }
    }
  };

  /**
   * A tick of the game played alone, which makes no turn and measures
   * nothing for one: what goes first, what its player issued that waited for
   * a turn as it shut, and what it issued since, all on this tick, as an app
   * no host orders runs it.
   */
  const solo = Effect.as(
    Effect.andThen(
      Effect.suspend(() => app.input()),
      Effect.suspend(() => {
        for (const next of coming) {
          for (const action of announced(next, undefined)) {
            reins.deliver(action.name, action.payload, action.from);
          }
        }
        coming.length = 0;
        for (const { action } of own.queue) {
          reins.deliver(action.name, action.payload, me);
        }
        own.queue.length = 0;
        for (const { name, payload } of issued) {
          // A server is in the game for nobody, and the kit alone issues
          // its own.
          if (playing && !kit(name)) {
            reins.deliver(name, payload, me);
          }
        }
        issued.length = 0;
        return reins.tick(delta);
      })
    ),
    true
  );

  /** A tick of the game open to others, as its door says. */
  const together = Effect.gen(function* () {
    // Run only while it is open.
    const opened = door!;
    const now = app.time.tick;
    // The devices first: what the host's own player issues goes on a turn
    // as what the others issue does.
    yield* app.input();
    for (const action of issued.splice(0)) {
      // A server is in the game for nobody, and the kit alone issues its own.
      if (!playing || kit(action.name)) {
        continue;
      }
      // A session writes every payload in its JSON form.
      const sized = yield* Effect.orDie(sizeOf({ from: me, ...action }));
      if (sized.size > ACTIONS) {
        return yield* Effect.die(tooLarge(me, sized));
      }
      own.bytes += sized.size;
      queue(own, sized);
    }
    yield* doorway(opened, now);
    const first = comings(now, ACTIONS);
    // Its own share, then each other peer's, in the order of their names,
    // going round from one further along each turn.
    const round = [
      ...(playing ? [own] : []),
      ...Array.from(members.keys())
        .toSorted(byCode)
        .map((peer) => members.get(peer)!)
        .filter((member) => !member.watch)
        .map((member) => member.sender),
    ];
    const at = round.length === 0 ? 0 : now % round.length;
    const actions = [
      ...first.actions,
      ...share(
        [...round.slice(at), ...round.slice(0, at)],
        ACTIONS - first.size,
        now
      ),
    ];
    // A peer that leaves goes once all it issued is on the turns.
    for (const [peer, member] of members) {
      if (
        member.last !== undefined &&
        member.sender.next >= member.last &&
        member.sender.queue.length === 0
      ) {
        // One that says it has its save as it leaves is sent the turns
        // from the first it is missing: once it is out of the game,
        // nothing else sends them.
        const lacks = missing(member);
        const missed = loaded.some(
          (one) => one.peer === peer && one.id === member.id
        )
          ? lacks
          : [];
        drop(peer, member, false);
        if (member.watch || !handles.has(Left.name)) {
          // Nothing on a turn says it went: this does.
          going.push({ peer });
        } else {
          quit.set(peer, { at: calls, turns: lacks, whole: false });
          parting.push({ peer, missed });
        }
      }
    }
    for (const action of actions) {
      reins.deliver(action.name, action.payload, action.from);
    }
    const exit = yield* Effect.exit(reins.tick(delta));
    if (ended !== undefined) {
      // It left as the tick ran, from a handler or a system, one that read
      // the devices among them: it left once the tick ran, and the tick's
      // turn goes before its farewell.
      ended = app.time.tick;
    }
    if (Exit.isFailure(exit) && app.time.tick === now) {
      return yield* Exit.failCause(exit.cause);
    }
    // A tick that ran is final, failed or not: every peer runs it the same.
    const hash = recorded(app);
    const turn: Turn = {
      tick: now,
      actions,
      ...(hash === undefined
        ? {}
        : { hashChecks: [{ tick: app.time.tick, hash }] }),
    };
    outbox.push(turn);
    if (members.size > 0) {
      kept.set(now, turn);
      forget();
    }
    // A peer that left is owed the turns up to the one that holds its going.
    for (const [peer, owed] of quit) {
      if (!owed.whole) {
        owed.turns.push(turn);
        owed.whole = actions.some(
          (action) => action.from === peer && action.name === Left.name
        );
      }
    }
    // One save, after the tick, for every peer that came in on it.
    if (saving.length > 0) {
      const came = saving;
      saving = [];
      const bytes = Save.encode(yield* Save.make(app));
      const cut: Uint8Array[] = [];
      for (let from = 0; from < bytes.length || from === 0; from += PIECE) {
        cut.push(bytes.subarray(from, from + PIECE));
      }
      for (const { id, peer } of came) {
        if (members.get(peer)?.id === id) {
          loads.set(peer, {
            id,
            tick: app.time.tick,
            pieces: cut,
            have: 0,
            sent: 0,
            at: calls,
            again: calls - hz,
            mark: 0,
            moved: app.time.tick,
          });
        }
      }
    }
    yield* exit;
    return true;
  });

  const tick = Effect.suspend(() => {
    calls++;
    if (ended !== undefined) {
      // Once a second, the names it answered a second ago and more: it
      // answers whoever speaks to it, and keeps none that stopped.
      if (calls % Math.max(1, Math.round(hz)) === 0) {
        for (const [peer, at] of told) {
          if (calls - at >= hz) {
            told.delete(peer);
          }
        }
      }
      return Effect.succeed(false);
    }
    return door === undefined ? solo : together;
  });

  /** The pieces each peer that came in is sent next, within its window. */
  const sendable = (): Effect.Effect<readonly Said[]> => {
    const each: Effect.Effect<readonly Said[]>[] = [];
    for (const [peer, load] of loads) {
      const of = load.pieces.length;
      const sending: Message.Piece[] = [];
      for (; load.sent < Math.min(of, load.have + WINDOW); load.sent++) {
        sending.push({
          id: load.id,
          at: load.sent,
          of,
          tick: load.tick,
          bytes: load.pieces[load.sent]!,
        });
        load.at = calls;
      }
      if (sending.length > 0) {
        each.push(pieces(sending, peer));
      }
    }
    return saying(each);
  };

  const leave = Effect.sync(() => {
    if (ended === undefined) {
      ended = app.time.tick;
      owed = lacking();
      loads.clear();
      members.clear();
      kept.clear();
    }
  });

  /** What carries what the host hears and says while it is open as `opened` says. */
  const wireOf = (opened: Door): Wire => ({
    hear(from, bytes) {
      if (ended !== undefined) {
        // It has no game since, and answers whoever speaks to it so.
        bygone(from, bytes);
        return false;
      }
      // One decoder, the one for the kind the frame says it is.
      const kind = kindOf(bytes);
      switch (kind) {
        case "played": {
          const played = Message.decodePlayed(bytes);
          if (Exit.isFailure(played)) {
            return false;
          }
          took(from, played.value);
          return true;
        }
        case "have": {
          const have = Message.decodeHave(bytes);
          if (Exit.isFailure(have)) {
            return false;
          }
          had(from, have.value);
          return true;
        }
        case "ask": {
          const ask = Message.decodeAsk(bytes);
          if (Exit.isFailure(ask)) {
            return false;
          }
          asked(opened, from, ask.value);
          return true;
        }
        case undefined:
          return false;
        default: {
          const never: never = kind;
          return never;
        }
      }
    },
    outgoing: () =>
      Effect.suspend(() => {
        if (ended !== undefined) {
          if (app.phase === "tick" || app.phase === "input") {
            // It left as a tick runs, or as the devices are read before it:
            // its farewell goes after the tick's turn, once the tick ran.
            return Effect.succeed([]);
          }
          // Once it left, that every peer is gone: to every one, once, to
          // no peer in particular, after every turn before, and to each
          // that speaks to it since, under the ask its word names.
          const tick = ended;
          const gone: { readonly peer?: string; readonly id?: number }[] = said
            ? going
            : [{}, ...going];
          const before = [...owed, turns(outbox)];
          said = true;
          going = [];
          owed = [];
          outbox = [];
          return saying([
            ...before,
            ...gone.map(({ id, peer }) =>
              gones([id === undefined ? { tick } : { tick, id }], peer)
            ),
          ]);
        }
        const sending = outbox;
        const asking = answering;
        const refusal = refusing;
        const gone = going;
        const whole = loaded;
        const parted = parting;
        const paced = pacing;
        outbox = [];
        answering = [];
        refusing = [];
        going = [];
        loaded = [];
        parting = [];
        pacing = [];
        const tick = app.time.tick;
        return saying([
          sendable(),
          ...whole.flatMap(({ id, peer }) => {
            const member = members.get(peer);
            return member?.id === id ? [turns(missing(member), peer)] : [];
          }),
          ...parted.map(({ missed, peer }) => turns(missed, peer)),
          turns(sending),
          ...asking.map((peer) => answers([opened.made], peer)),
          ...refusal.map(({ peer, refused }) => refusals([refused], peer)),
          // To each it doesn't count alone: a word of a name it let in on
          // this call was of the one of that name before.
          ...gone
            .filter(({ peer }) => !members.has(peer))
            .map(({ id, peer }) =>
              gones([{ tick, ...(id === undefined ? {} : { id }) }], peer)
            ),
          ...paced.map(({ pace, peer }) => paces([pace], peer)),
        ]);
      }),
    again: (came) =>
      Effect.suspend(() => {
        const each: Effect.Effect<readonly Said[]>[] = [];
        for (const peer of came) {
          // What it was last answered may be lost too: the same again at
          // once, unless what it said on this call was answered already,
          // whenever the answer before went. One in the game is said
          // nothing of an ask of its name before the one it came in with.
          const member = members.get(peer);
          if (pending.has(peer)) {
            if (answered.get(peer) !== calls) {
              answered.set(peer, calls);
              answering.push(peer);
            }
          } else if (member === undefined) {
            const no = refused.get(peer);
            const letGo = lost.get(peer);
            const owed = quit.get(peer);
            if (no !== undefined) {
              if (answered.get(peer) !== calls) {
                answered.set(peer, calls);
                refusing.push({ peer, refused: no.refused });
              }
            } else if (owed !== undefined) {
              // It left, and the turn that holds its going may be lost
              // too: the turns it hadn't said it has, up to that one.
              each.push(turns(Array.from(owed.turns), peer));
            } else if (letGo !== undefined && told.get(peer) !== calls) {
              told.set(peer, calls);
              going.push({ peer, id: letGo.id });
            }
          }
          if (member === undefined) {
            continue;
          }
          // What was on its way to it is lost: the window again at once.
          const load = loads.get(peer);
          if (load !== undefined) {
            restart(load);
          }
          each.push(turns(missing(member), peer));
        }
        return saying(each);
      }),
    awaits: () => false,
    went: () => undefined,
    leave,
    left: () => ended !== undefined,
    ticksAsItLeaves: false,
  });

  /**
   * Shuts the game that `opened` opened, between two ticks, when what each
   * tick said is sent and nothing waits to be.
   */
  const shutting = (opened: Door): Effect.Effect<readonly Said[]> =>
    Effect.suspend(() => {
      door = undefined;
      const tick = app.time.tick;
      // Each in its game is gone, under the ask it came in with, after the
      // turns it may lack, as is each that left and waits for the turn that
      // holds its going, and each that asks is refused, with no reason.
      const farewell = saying([
        ...lacking(),
        ...Array.from(members, ([peer, { id }]) => gones([{ tick, id }], peer)),
        ...Array.from(quit.keys(), (peer) =>
          gones([{ tick, id: lost.get(peer)!.id }], peer)
        ),
        ...Array.from(pending, ([peer, { id }]) => refusals([{ id }], peer)),
      ]);
      for (const [peer, member] of members) {
        drop(peer, member, true);
      }
      // Who was let in and waits for room on a turn comes in no more.
      for (let at = coming.length - 1; at >= 0; at--) {
        const next = coming[at]!;
        if ("joined" in next && next.joined !== me) {
          coming.splice(at, 1);
        }
      }
      pending.clear();
      // Each that left is told it is gone, and the turn that holds its
      // going is the game's alone: it is owed nothing more.
      quit.clear();
      // An admit that runs ends beside the ticks: the name's next ask, on
      // another opening, waits until it has.
      return Effect.andThen(
        Effect.forEach(admitting.values(), ({ fiber }) =>
          fiber === undefined
            ? Effect.void
            : opened.fork(Fiber.interrupt(fiber))
        ),
        farewell
      );
    });

  const session: Steps<E, HU> = {
    app,
    close: reins.close,
    me,
    get peers() {
      return [
        ...(playing ? [me] : []),
        ...Array.from(members)
          .filter(([, member]) => !member.watch)
          .map(([peer]) => peer),
      ].toSorted(byCode);
    },
    hz,
    delay: 0,
    ahead: 0,
    left: [],
    tick: () => tick,
    drifted: undefined,
    waitingFor: [],
    // It runs every tick first: every one is final.
    get confirmed() {
      return app.time.tick;
    },
    lead: 0,
    stats: {
      get held() {
        let count = own.queue.length + own.ahead.size;
        for (const { sender } of members.values()) {
          count += sender.queue.length + sender.ahead.size;
        }
        return count;
      },
      kept: 0,
      get unheard() {
        return kept.size;
      },
      unanswered: 0,
      rewinds: 0,
      resimulated: 0,
      get saves() {
        return new Set(Array.from(loads.values(), (load) => load.pieces)).size;
      },
    },
    frame: app.frame,
  };
  return {
    session,
    open: (opened) => {
      door = opened;
      allowed = (opened.awayFor / 1000) * hz;
      return { wire: wireOf(opened), shut: shutting(opened) };
    },
    leave,
  };
};

/**
 * How many ticks before its host runs a tick a peer that runs ahead aims for
 * what it says on that tick to come, and how many either way of it the words
 * may come before it runs faster or slower.
 */
const AIM = 1;
const SPAN = 1;

/**
 * An action this peer issued that it hasn't found on a turn: the tick it
 * applied it on, which it `named` to its host, and its payload as its host
 * applies it, in the JSON it is sent in, for a peer that runs ahead.
 */
interface Unsure extends Sized {
  readonly named: number;
  readonly text: string;
}

/**
 * What a peer that joined a host is told of its game: who it is, its host,
 * the ask its host let in, what it was made with, whether it watches, how
 * many ticks it may run past the turns it has, the actions its game handles,
 * and the host's turns that came while it loaded its save.
 *
 * @internal
 */
export interface FollowOptions {
  readonly me: string;
  readonly host: string;
  readonly id: number;
  readonly made: Made;
  readonly watch: boolean;
  readonly ahead: number;
  readonly handles: ReadonlySet<string>;
  readonly turns: ReadonlyMap<number, Turn>;
}

/**
 * A peer that joined a host, from the save its app was made from: it sends
 * its host what its player issued, and runs each turn the host sent, in
 * order, and compares its hashes with the host's.
 *
 * With an `ahead` above 0 it runs up to that many ticks past the first turn
 * it is missing, with what its own player issued for them, and names to its
 * host the tick it applied each action on. It leads its host by as many
 * ticks as its words take to arrive, and one more, as its host says how
 * early they come, so that its host puts each action on the tick it named.
 * A turn that holds what it didn't run a tick with sends it back to before
 * that tick, to run it again. A watcher runs no tick the host hasn't sent.
 *
 * @internal
 */
export const follow = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  options: FollowOptions
): Ordering<E, HU, Dropped> => {
  const { app } = reins;
  const { handles, host, id, made, me, watch } = options;
  // A watcher issues nothing, so it has nothing to see sooner.
  const ahead = watch ? 0 : options.ahead;
  const { hz } = made;
  const delta = 1 / hz;
  // The tick its save is at: it has every turn before, in its world.
  const start = app.time.tick;
  // How far it last said it has the turns.
  let reported = start;
  // It compares its hashes with the host's alone.
  const drift = Drift.make({
    peer: me,
    made,
    peers: [host, me].toSorted(byCode),
    start,
  });
  // The game as it was before each tick it ran unsure of, to go back to.
  const timeline = rollback(reins, delta, (tick, hash) => {
    drift.took(tick, hash);
  });
  // The host's turns that a tick may still run with, by tick, and the first
  // tick it is missing the turn for: it has every one before.
  const turns = new Map<number, Turn>();
  let through = start;
  // What of its own it ran each tick with that it had no turn for, until
  // the turn comes; and the first tick it ran otherwise than its host did.
  const guessed = new Map<number, readonly Unsure[]>();
  let wrong: number | undefined;
  // What this peer issued that it hasn't found on a turn it has yet, and
  // how many of its actions it has found on them: the number of the first.
  const unsure: Unsure[] = [];
  let found = 0;
  // How many of those it has said since it last said them all again, and
  // the bytes they take: no more than its host holds of a peer.
  let sent = 0;
  let out = 0;
  // How many times it was called to tick, ran or not: its clock, which
  // counts a second as its driver does, whether turns come or not.
  let calls = 0;
  // The tick it was at as its last call began: what it says it is at.
  let frontier = start;
  // The call it last said anything to its host at. The call its word of
  // each second was last due at, or it said everything again at. The call
  // it last found an action on a turn or said them all again at. And the
  // call it last heard a turn of its host's at.
  let said = 0;
  let told = 0;
  let resent = 0;
  let spoke = 0;
  // The tick its last word said it was at.
  let saidAt = -1;
  let outbox: Played[] = [];
  // How many ticks past one a call it runs to lead its host as it should,
  // or, below 0, how many calls it runs none on, every other call; and
  // whether it ran none on the last.
  let owed = 0;
  let rested = false;
  // The first tick a word of how early its words come tells it anything
  // of: it changed its pace on the one before. Since which call each such
  // word has said its words come too early, and how early at least.
  let settled = start;
  let calm: { readonly since: number; readonly least: number } | undefined;
  // Per peer that takes it for a host, the call it last answered at, and
  // those to answer next.
  const answered = new Map<string, number>();
  let answering: string[] = [];
  // Whether it leaves, whether its host has taken all it issued, and
  // whether its host no longer counts it. Once its host has taken all it
  // issued, it goes back to the last turn it has before it stops, when it
  // ran past it, `settling`.
  let leaving = false;
  let left = false;
  let settling = false;
  let dropped: Dropped | undefined;
  // The tick of its host's farewell, once its host said it no longer counts
  // it: every turn before it was sent before the farewell, and it runs them
  // and ends there. The call the farewell came at, and whether the channel
  // said its host went from it since.
  let bade: number | undefined;
  let badeAt = 0;
  let went = false;
  // It leaves on the turn that holds `Session.Left` from it, not vanished,
  // for a game that handles it, and otherwise once its host says it no
  // longer counts it with all it issued on the turns it has. On a turn that
  // holds `Session.Left` from it, vanished, its host no longer counts it,
  // whether it leaves or not.
  const waitsForLeft = !watch && handles.has(Left.name);

  /** The first tick it may not be sure of: it ran each before as its host did. */
  const confirmed = (): number =>
    Math.min(app.time.tick, through, wrong ?? Number.POSITIVE_INFINITY);

  /** The bytes an action takes in what it says, at the tick it is at. */
  const cost = ({ named, size }: Unsure): number =>
    ahead > 0 && named < frontier ? size + AGO : size;

  /**
   * Says to the host what it issued from number `first` on, in as many
   * frames as that takes, and how far it has the turns. The frame that ends
   * with the last it issued says so once it leaves. One that runs ahead
   * says the tick it is at, and how many ticks before it each action was
   * applied, when it was.
   */
  const say = (first: number, actions: readonly Unsure[]): void => {
    said = calls;
    reported = through;
    saidAt = frontier;
    let index = 0;
    do {
      let room = FRAME - PLAYED_HEAD;
      let end = index;
      while (end < actions.length && cost(actions[end]!) <= room) {
        room -= cost(actions[end]!);
        end++;
      }
      // Each action fits a frame of its own, as it fits a turn.
      end = Math.max(end, index + 1);
      const last = leaving && first + end >= found + unsure.length;
      outbox.push({
        first: first + index,
        actions: actions
          .slice(index, end)
          .map(({ action: { name, payload }, named }) =>
            ahead > 0 && named < frontier
              ? { name, payload, ago: frontier - named }
              : { name, payload }
          ),
        heard: through,
        ...(ahead > 0 ? { at: frontier } : {}),
        ...(last ? { last: true as const } : {}),
      });
      index = end;
    } while (index < actions.length);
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

  /** Whether a turn holds just what this peer ran its tick with, `mine`. */
  const same = (actions: Turn["actions"], mine: readonly Unsure[]): boolean =>
    actions.length === mine.length &&
    actions.every((action, index) => {
      const { action: guess, text } = mine[index]!;
      return (
        action.from === me &&
        action.name === guess.name &&
        JSON.stringify(action.payload) === text
      );
    });

  /** Takes a turn of its host's. */
  const heard = (turn: Turn): void => {
    const { hashChecks, tick } = turn;
    if (tick < through || turns.has(tick)) {
      return;
    }
    turns.set(tick, turn);
    drift.heard(host, tick, hashChecks ?? []);
    // A tick it ran without it, with other actions than it holds.
    const mine = guessed.get(tick);
    if (mine !== undefined) {
      guessed.delete(tick);
      if (!same(turn.actions, mine)) {
        wrong = Math.min(wrong ?? tick, tick);
      }
    }
    // What of its own the turns it now has in order carry is on a turn,
    // whether it has run them or not, and it sends that no more.
    for (
      let next = turns.get(through);
      next !== undefined;
      next = turns.get(through)
    ) {
      for (const action of next.actions) {
        if (action.from !== me) {
          continue;
        }
        if (!kit(action.name)) {
          out -= sent > 0 ? unsure[0]!.size : 0;
          sent = Math.max(0, sent - 1);
          unsure.shift();
          found++;
          resent = calls;
        } else if (action.name === Left.name && through < app.time.tick) {
          // It ran its going unsure of the turns before: again, sure of
          // them, to stop on it.
          wrong = Math.min(wrong ?? through, through);
        }
      }
      through++;
    }
  };

  /** Takes a word of how early its words come to its host. */
  const paced = ({ early, tick }: Message.Pace): void => {
    // One said of a word from before it last changed its pace says how it
    // was, and one that comes as it changes it, nothing new.
    if (ahead === 0 || owed !== 0 || tick < settled) {
      return;
    }
    if (early < AIM - SPAN) {
      // Late: its host ran the tick, or was about to, so faster at once.
      owed = AIM - early;
      calm = undefined;
    } else if (early > AIM + SPAN) {
      // Early for a second on end: slower, as the earliest of it says.
      const since = calm?.since ?? calls;
      const least = Math.min(calm?.least ?? early, early);
      if (calls - since >= hz) {
        owed = AIM - least;
        calm = undefined;
      } else {
        calm = { since, least };
      }
    } else {
      calm = undefined;
    }
  };

  // The turns that came while it loaded its save, from its save's tick on.
  for (const [at, turn] of options.turns) {
    if (at >= start) {
      heard(turn);
    }
  }

  /**
   * Takes what its player issued since: a watcher is in the game for
   * nobody, a peer that leaves issues nothing more, and the kit alone issues
   * its own actions. It dies on an action too large for a turn.
   */
  const gather = Effect.gen(function* () {
    const fresh = yield* Effect.orDie(
      Effect.forEach(
        issued
          .splice(0)
          .filter((action) => !watch && !leaving && !kit(action.name)),
        (action) => sizeOf({ from: me, ...action })
      )
    );
    const large = fresh.find(({ size }) => size > ACTIONS);
    if (large !== undefined) {
      return yield* Effect.die(tooLarge(me, large));
    }
    for (const sized of fresh) {
      unsure.push({
        ...sized,
        named: app.time.tick,
        text: ahead > 0 ? JSON.stringify(sized.action.payload) : "",
      });
    }
  });

  /**
   * Queues a turn of its host's for the tick the app is at, `sure` when it
   * has every turn before it.
   */
  const apply = (turn: Turn, sure: boolean): void => {
    for (const action of turn.actions) {
      reins.deliver(action.name, action.payload, action.from);
      if (action.from === me && action.name === Left.name) {
        if (
          leaving &&
          (action.payload as { readonly vanished?: unknown } | null)
            ?.vanished === false
        ) {
          // It stops on its going once it ran every tick before it as its
          // host did, and runs it again then if it wasn't.
          if (sure) {
            left = true;
          }
        } else {
          dropped = new Dropped({ peer: me, host });
        }
      }
    }
  };

  /**
   * Runs the tick the app is at: with its host's turn, when it has it, and
   * otherwise with what its player issued for it, or issued before and its
   * host put on none of the turns it has. Succeeds with whether to run on.
   */
  const step: Effect.Effect<boolean, E | Save.Refused> = Effect.suspend(() => {
    const tick = app.time.tick;
    const turn = turns.get(tick);
    if (turn === undefined) {
      const mine = unsure.filter(
        ({ named }) => Math.max(named, through) === tick
      );
      guessed.set(tick, mine);
      return Effect.as(
        timeline.run(false, () => {
          for (const { action, text } of mine) {
            reins.deliver(action.name, JSON.parse(text), me);
          }
        }),
        true
      );
    }
    guessed.delete(tick);
    // It is sure of a tick once it has every turn up to it.
    const sure = tick < through;
    return Effect.map(
      timeline.run(sure, () => apply(turn, sure)),
      () => !left && dropped === undefined
    );
  });

  /**
   * Compares the hashes of the ticks it ran as its host did with its host's,
   * and lets go of what no tick runs with again, up to `compared`: the first
   * tick it may not be sure of, as it last did.
   */
  let compared = start;
  const settle = (): void => {
    const final = confirmed();
    drift.compare(final, app.time.tick);
    // Its own hashes go to nobody: the host has the hashes that count.
    drift.unsent();
    for (; compared < final; compared++) {
      turns.delete(compared);
      guessed.delete(compared);
    }
    timeline.prune(final);
  };

  /** Why it stopped, once it has: its host let go of it, or it drifted. */
  const ended = (): Dropped | Drift.Unlike | Drift.Drifted | undefined =>
    dropped ?? drift.drifted;

  /**
   * The tick it ends on after its host's farewell: the farewell's, or the
   * first it is missing the turn for, when that is before, once no more of
   * them can come: once the channel says its host went from it, or once it
   * was called `hz` times after the farewell came, a second of its driver's,
   * counted in calls and not by a clock. A carrier that keeps order, as a
   * relay's socket does, brings every turn before the farewell, or lost it
   * as it dropped, and a host that left sends nothing again. Over one that
   * doesn't, a turn that comes later than that comes too late: it ends
   * short of its host's last tick, and nothing tells it so.
   */
  const goal = (farewell: number): number =>
    went || calls - badeAt >= hz ? Math.min(farewell, through) : farewell;

  /** Ends it once it stands on the tick it ends on after its host's farewell. */
  const bidden = (): void => {
    if (
      bade !== undefined &&
      dropped === undefined &&
      app.time.tick >= goal(bade)
    ) {
      dropped = new Dropped({ peer: me, host });
    }
  };

  /**
   * Keeps its lead after a call that ran `ran` ticks past the one it began
   * at, `capped` when it stopped at `ahead` ticks past the turns it has.
   */
  const pace = (ran: number, capped: boolean): void => {
    if (owed > 0) {
      // As far ahead as it may: it leads its host by as much as it can.
      owed = capped ? 0 : Math.max(0, owed - Math.max(0, ran - 1));
    } else if (owed < 0) {
      if (ran === 0) {
        owed++;
        rested = true;
      } else {
        rested = false;
        // Behind its host's turns, it has no lead to give up.
        if (app.time.tick <= through) {
          owed = 0;
        }
      }
    }
    if (owed >= 0) {
      rested = false;
    }
    if (ran !== 1 || capped) {
      settled = app.time.tick;
    }
  };

  /**
   * After a second with none of its actions found, says again what its host
   * may not have taken, if its host has sent a turn since: while its host is
   * away, what it says is lost or waits in its room until the socket is
   * back, and it says it all again when its host comes back. And once a
   * second how far it has the turns, so that its host lets go of what it has
   * and knows it is there: on the call a second after the last such word,
   * whatever its player issued between, or as soon as it has a second's
   * more turns, as it catches up. What it said on that call already says
   * it. One that runs ahead says where it is, too, once it runs at its pace
   * again after it changed it, for its host to say how early that comes.
   */
  const speak = (): void => {
    if (unsure.length > 0 && calls - resent >= hz && spoke > resent) {
      again();
    } else if (calls - told >= hz || through - reported >= hz) {
      told = calls;
      if (said < calls) {
        say(found + sent, []);
      }
    } else if (ahead > 0 && saidAt < settled && settled <= frontier) {
      say(found + sent, []);
    }
  };

  /**
   * A call of a peer that runs nothing ahead, as each was before a peer
   * could: it runs the turns it has, in order and sure of each, up to four,
   * and has nothing to go back over, guess or pace, so that it costs what it
   * did then. Succeeds with whether it ran a tick.
   */
  const follows: Effect.Effect<
    boolean,
    E | Drift.Unlike | Drift.Drifted | Save.Refused | Dropped
  > = Effect.gen(function* () {
    calls++;
    bidden();
    const stopped = ended();
    if (stopped !== undefined) {
      return yield* Exit.fail(stopped);
    }
    if (left) {
      return false;
    }
    frontier = app.time.tick;
    yield* app.input();
    yield* gather;
    feed();
    let ran = 0;
    for (
      let turn = turns.get(app.time.tick);
      turn !== undefined &&
      ran < CATCH_UP &&
      drift.drifted === undefined &&
      !left &&
      dropped === undefined &&
      app.time.tick < (bade ?? Number.POSITIVE_INFINITY);
      turn = turns.get(app.time.tick)
    ) {
      const now = app.time.tick;
      apply(turn, true);
      const exit = yield* Effect.exit(reins.tick(delta));
      if (Exit.isFailure(exit) && app.time.tick === now) {
        return yield* Exit.failCause(exit.cause);
      }
      const hash = recorded(app);
      if (hash !== undefined) {
        drift.took(app.time.tick, hash);
      }
      settle();
      ran++;
      yield* exit;
    }
    speak();
    if (drift.drifted !== undefined) {
      return yield* Exit.fail(drift.drifted);
    }
    return ran > 0;
  });

  /**
   * A call of a peer that runs ahead: it goes back first when a turn says
   * it should, runs the turns it has and the ticks past them it may, and
   * keeps its pace. Succeeds with whether it ran a tick.
   */
  const tick: Effect.Effect<
    boolean,
    E | Drift.Unlike | Drift.Drifted | Save.Refused | Dropped
  > = Effect.gen(function* () {
    calls++;
    const stopped = ended();
    if (stopped !== undefined) {
      return yield* Exit.fail(stopped);
    }
    if (left) {
      return false;
    }
    let failed: Exit.Exit<never, E | Save.Refused> | undefined;
    // Ticks it runs again, or turns that made it sure of more of those it
    // ran, have hashes to compare before it runs on.
    const goesBack = settling || wrong !== undefined;
    if (settling || bade !== undefined) {
      // It stops on the turns it has, as its host ran them: on the last, as
      // it leaves, and after its host's farewell on the farewell's tick, so
      // it guesses no tick more, and forgets those it guessed.
      const from = Math.min(wrong ?? through, through);
      wrong = undefined;
      if (from < app.time.tick) {
        failed = yield* timeline.back(
          from,
          Math.min(app.time.tick, through, bade ?? through),
          step
        );
      }
      left = settling;
      bidden();
    } else if (wrong !== undefined) {
      // A turn came for a tick that ran otherwise. Back to before that
      // tick, and forward again with what it has now.
      const from = wrong;
      wrong = undefined;
      failed = yield* timeline.back(from, app.time.tick, step);
    }
    if (goesBack || confirmed() !== compared) {
      settle();
    }
    // Going back may have run the turn its host let go of it on, and found
    // a hash unlike its host's.
    const back = ended();
    if (back !== undefined) {
      return yield* Exit.fail(back);
    }
    if (failed !== undefined) {
      return yield* failed;
    }
    if (left) {
      return false;
    }
    frontier = app.time.tick;
    yield* app.input();
    yield* gather;
    feed();
    // The turns it has, four at most, and, for one that runs ahead, the
    // ticks past them it may run: one a call, more while it leads its host
    // by too little, and none on every other call while by too much. It
    // runs no tick `ahead` or more past the first it is missing the turn
    // for, though it has that tick's turn.
    const most =
      ahead === 0 || bade !== undefined
        ? 0
        : owed < 0
          ? rested
            ? 1
            : 0
          : 1 + Math.min(owed, CATCH_UP - 1);
    let ran = 0;
    let past = 0;
    let capped = false;
    while (
      ran < CATCH_UP &&
      drift.drifted === undefined &&
      !left &&
      dropped === undefined
    ) {
      const now = app.time.tick;
      const turn = turns.get(now);
      if ((turn === undefined && past >= most) || now >= (bade ?? now + 1)) {
        break;
      }
      // Capped only when it stops short of a tick it would run.
      if (now - through >= ahead) {
        capped = ahead > 0;
        break;
      }
      let exit: Exit.Exit<unknown, E | Save.Refused>;
      if (turn !== undefined && now < through) {
        // A tick it is sure of runs with its host's turn alone, as a peer
        // that runs nothing ahead runs each, and keeps nothing to go back
        // to: what it kept of this tick before, `settle` lets go of.
        apply(turn, true);
        exit = yield* Effect.exit(reins.tick(delta));
        const hash = recorded(app);
        if (hash !== undefined) {
          drift.took(app.time.tick, hash);
        }
      } else {
        if (turn === undefined) {
          past++;
        }
        exit = yield* Effect.exit(step);
      }
      if (Exit.isFailure(exit) && app.time.tick === now) {
        return yield* Exit.failCause(exit.cause);
      }
      // Every tick it ran as its host did is compared as soon as it is.
      settle();
      ran++;
      yield* exit;
    }
    if (ahead > 0) {
      pace(ran, capped);
    }
    speak();
    if (drift.drifted !== undefined) {
      return yield* Exit.fail(drift.drifted);
    }
    return ran > 0;
  });

  /**
   * What it has to say since the last call: for its host alone, and what it
   * was made with, and who its host is, for each peer that asks it in.
   */
  const sending = Effect.suspend(() => {
    const playing = outbox;
    const asking = answering;
    outbox = [];
    answering = [];
    return saying([
      plays(playing, host),
      ...asking.map((peer) => answers([made], peer)),
    ]);
  });

  const wire: Wire = {
    hear(from, bytes) {
      if (from !== host) {
        // A peer that asks this one in, which isn't its host: it is told
        // who is, once a second at most.
        if (
          kindOf(bytes) !== "ask" ||
          Exit.isFailure(Message.decodeAsk(bytes))
        ) {
          return false;
        }
        const last = answered.get(from);
        if (last === undefined || calls - last >= hz) {
          answered.set(from, calls);
          answering.push(from);
        }
        return true;
      }
      const turn = Message.decodeTurn(bytes);
      if (Exit.isSuccess(turn)) {
        spoke = calls;
        heard(turn.value);
        return true;
      }
      const pace = Message.decodePace(bytes);
      if (Exit.isSuccess(pace)) {
        paced(pace.value);
        return true;
      }
      const gone = Message.decodeGone(bytes);
      if (Exit.isSuccess(gone)) {
        // Said under another ask, or to one of its name that came in before
        // it, it isn't for it.
        const { id: under, tick } = gone.value;
        const mine = under === undefined ? tick >= start : under === id;
        if (
          mine &&
          !left &&
          !settling &&
          dropped === undefined &&
          bade === undefined
        ) {
          if (leaving && !waitsForLeft && unsure.length === 0) {
            // Once it ran no tick past the turns it has, and each as its
            // host did, it stops where it is.
            if (app.time.tick <= through && wrong === undefined) {
              left = true;
            } else {
              settling = true;
            }
          } else if (leaving) {
            // Its host forgot it as it left: one that waits for the turn
            // that holds its going isn't told when it goes.
            dropped = new Dropped({ peer: me, host });
          } else {
            // Its host no longer counts it: it runs the turns sent before
            // this, and ends.
            bade = tick;
            badeAt = calls;
          }
        }
        return true;
      }
      return false;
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
    // A host that said its farewell says nothing more: it waits for it no
    // longer.
    awaits: (peer) => peer === host && !left && bade === undefined,
    went: (peer) => {
      if (peer === host && bade !== undefined) {
        went = true;
      }
    },
    leave: Effect.suspend(() =>
      leaving
        ? Effect.void
        : // What its player issued before it left goes too.
          Effect.map(gather, () => {
            leaving = true;
            frontier = app.time.tick;
            // How many it issued in all, which the host takes all of first.
            feed();
            say(found + unsure.length, []);
          })
    ),
    left: () => left,
    ticksAsItLeaves: true,
  };

  const session: Steps<E, HU, Dropped> = {
    app,
    close: reins.close,
    me,
    peers: [host, me].toSorted(byCode),
    hz,
    delay: 0,
    ahead,
    get left() {
      return left ? [me] : [];
    },
    tick: () => (ahead === 0 ? follows : tick),
    get drifted() {
      return drift.drifted;
    },
    get waitingFor() {
      // The next tick waits for the turn it is missing once it runs as far
      // past it as it may.
      return left || app.time.tick - through < ahead ? [] : [host];
    },
    get confirmed() {
      return confirmed();
    },
    lead: 0,
    stats: {
      get held() {
        return turns.size;
      },
      get kept() {
        return timeline.kept;
      },
      get unheard() {
        return unsure.length;
      },
      get unanswered() {
        return drift.unanswered;
      },
      get rewinds() {
        return timeline.rewinds;
      },
      get resimulated() {
        return timeline.resimulated;
      },
      saves: 0,
    },
    frame: app.frame,
  };
  return { session, wire };
};
