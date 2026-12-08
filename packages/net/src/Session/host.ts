import type * as App from "arcadekit/App";
import * as Save from "arcadekit/Save";
import { Effect, Exit, Option } from "effect";
import type { Schema } from "effect";

import * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type { Issued, Made, Played, Turn } from "../Message.ts";
import { Dropped, Joined, Left } from "../Session.ts";
import type { Said, Steps, Wire } from "./connection.ts";
import { FRAME, PIECE, playedLength, turnLength } from "./frame.ts";
import { recorded } from "./peer.ts";

/** An action on a turn: who issued it, its name, and its payload. */
type Ordered = Turn["actions"][number];

/**
 * An action on a turn, and the most bytes it takes there. One the kit alone
 * issues, which came in a peer's actions, is `forged`: it counts among what
 * the peer issued, and goes on no turn.
 */
interface Sized {
  readonly action: Ordered;
  readonly size: number;
  readonly forged?: true;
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
 * The most pieces of a save the host sends past what the peer it is for
 * says it has, in order: as many frames as it holds of a peer's actions.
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

/** Whether an action is one the kit alone issues: `Session.Joined` or `Session.Left`. */
const kit = (name: string): boolean =>
  name === Joined.name || name === Left.name;

/** What a decision on a peer that asked to come in says, as the host hears it. */
interface Decided {
  readonly peer: string;
  readonly id: number;
  readonly watch: boolean;
  readonly exit: Exit.Exit<void, unknown>;
}

/**
 * What the host is told of its game: who it is, what its game is, whether
 * its player plays, how long a peer may say nothing, the actions the game
 * handles, how to read a peer's hello and write a refusal, the game's
 * `admit` with all it needs, and how to run it beside the ticks.
 *
 * @internal
 */
export interface HostOptions {
  readonly me: string;
  readonly made: Made;
  readonly plays: boolean;
  readonly awayFor: number;
  readonly handles: ReadonlySet<string>;
  readonly hello: ((said: unknown) => Exit.Exit<unknown, unknown>) | undefined;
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
  readonly fork: (effect: Effect.Effect<void>) => Effect.Effect<void>;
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
  /** The host's call it last said anything at. */
  word: number;
  /** What the host holds of its actions. */
  readonly sender: Sender;
  /** How many actions it issued in all, once it has said it leaves. */
  last: number | undefined;
}

/** A save the host sends a peer that came in, and how far it has it. */
interface Load {
  /** The ask it came in with. */
  readonly id: number;
  /** The save's bytes, in pieces of a frame each. */
  readonly pieces: readonly Uint8Array[];
  /** How many pieces it has said it has, each before them too. */
  have: number;
  /** How many pieces the host has sent it, from the first. */
  sent: number;
  /** The host's call it last sent it a piece at. */
  at: number;
}

/**
 * What the host issues on its turns, in the order it comes: a peer that
 * comes in, or one that goes.
 */
type Coming =
  | {
      readonly joined: string;
      readonly id: number;
      readonly watch: boolean;
    }
  | { readonly left: string; readonly vanished: boolean };

/** What a session a connection steps is, and what carries what it says. */
interface Ordering<E, HU, X = never> {
  readonly session: Steps<E, HU, X>;
  readonly wire: Wire;
}

/**
 * The host: it begins its game alone and lets in the peers that ask, as
 * `admit` says. It puts what each peer in its game issued on the next ticks
 * it runs, once and in the order the peer issued it, as much as a frame
 * carries and a share for each peer with something waiting, runs the tick,
 * and sends every peer what the tick held. It never waits.
 *
 * @internal
 */
export const order = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  options: HostOptions
): Ordering<E, HU> => {
  const { app } = reins;
  const { awayFor, handles, made, me, plays: playing } = options;
  const { hz } = made;
  const delta = 1 / hz;
  // How many of its own calls a peer may say nothing for.
  const allowed = (awayFor / 1000) * hz;
  const own = sender();
  const members = new Map<string, Member>();
  const loads = new Map<string, Load>();
  // What goes first on the next turns: the host itself first, if it plays.
  const coming: Coming[] = playing ? [{ joined: me, id: 0, watch: false }] : [];
  // The peers that asked and are let in on no turn yet, by the ask, and
  // those that asked since the last tick, to run `admit` for.
  const admitting = new Map<string, number>();
  let starting: {
    readonly peer: string;
    readonly id: number;
    readonly watch: boolean;
    readonly hello: unknown;
  }[] = [];
  const decided: Decided[] = [];
  // Per name, the call `admit` last began at for it, the ask last refused
  // and when, and the call it was last answered at, with what it was made
  // with or that it is gone: each once a second at most.
  const began = new Map<string, number>();
  const refused = new Map<
    string,
    { readonly id: number; readonly at: number }
  >();
  const answered = new Map<string, number>();
  const told = new Map<string, number>();
  // Per peer that left and waits for the turn that holds its going, the
  // call it went at: what it says for `awayFor` after isn't a stranger's.
  const quit = new Map<string, number>();
  // The turns some peer in the game hasn't said it has, by tick.
  const kept = new Map<number, Turn>();
  let outbox: Turn[] = [];
  let answering: string[] = [];
  let refusing: { readonly peer: string; readonly refused: Message.Refused }[] =
    [];
  let going: string[] = [];
  // The peers that came in on the tick that runs, for its save.
  let saving: { readonly peer: string; readonly id: number }[] = [];
  let calls = 0;
  // The tick the host left its game at, once it has, and whether it has
  // said so.
  let ended: number | undefined;
  let said = false;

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

  /** Whether `peer` is answered now, once a second at most, by `when`. */
  const due = (when: Map<string, number>, peer: string): boolean => {
    const last = when.get(peer);
    if (last !== undefined && calls - last < hz) {
      return false;
    }
    when.set(peer, calls);
    return true;
  };

  /**
   * Forgets a peer in the game, and issues `Session.Left` from it, for a
   * game that handles it and a peer that played: before `Session.Joined`
   * from its name again, if that waits to go on a turn.
   */
  const drop = (peer: string, member: Member, vanished: boolean): void => {
    members.delete(peer);
    loads.delete(peer);
    quit.delete(peer);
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
    admitting.delete(peer);
    refused.set(peer, { id, at: calls });
    refusing.push({
      peer,
      refused: { id, ...(refusal === undefined ? {} : { refusal }) },
    });
  };

  /** Takes what a peer in the game sends its host. */
  const took = (from: string, played: Played): void => {
    const member = members.get(from);
    if (member === undefined) {
      // Not one of the game: one the host forgot, or a stranger.
      if (!quit.has(from) && due(told, from)) {
        going.push(from);
      }
      return;
    }
    if (played.heard < member.since) {
      // One of its name that came in before it.
      return;
    }
    member.word = calls;
    // It has its save, and its game runs.
    loads.delete(from);
    if (played.heard > member.heard) {
      member.heard = played.heard;
      forget();
    }
    if (member.watch) {
      // Nothing it issues is applied: it goes as soon as it says it leaves.
      if (played.last === true) {
        member.last = member.sender.next;
      }
      return;
    }
    const { actions, first: number } = played;
    if (played.last === true) {
      member.last = number + actions.length;
    }
    const { sender } = member;
    for (const [at, action] of actions.entries()) {
      const numbered = number + at;
      if (member.last !== undefined && numbered >= member.last) {
        break;
      }
      if (numbered < sender.next || sender.ahead.has(numbered)) {
        continue;
      }
      const ordered = { from, ...action };
      const measured: Exit.Exit<Sized, unknown> = kit(action.name)
        ? Exit.succeed({ action: ordered, size: 0, forged: true })
        : sizeOf(ordered);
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
  };

  /** Takes how many pieces of its save a peer that came in has. */
  const had = (from: string, { have, id }: Message.Have): void => {
    const member = members.get(from);
    const load = loads.get(from);
    if (member === undefined || load === undefined || load.id !== id) {
      return;
    }
    member.word = calls;
    if (have >= load.pieces.length) {
      loads.delete(from);
    } else if (have > load.have) {
      load.have = have;
      load.sent = Math.max(load.sent, have);
    } else if (calls - load.at >= hz) {
      // Nothing came of what it was sent for a second: again.
      load.sent = load.have;
    }
  };

  /** Takes a peer's ask to come in. */
  const asked = (from: string, ask: Message.Ask): void => {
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
    if (member !== undefined && member.id === ask.id) {
      // It asks again, having had none of its save yet.
      const load = loads.get(from);
      if (load !== undefined && calls - load.at >= hz) {
        load.sent = load.have;
      }
      return;
    }
    if (admitting.has(from) || refused.get(from)?.id === ask.id) {
      return;
    }
    const last = began.get(from);
    if (last !== undefined && calls - last < hz) {
      return;
    }
    began.set(from, calls);
    admitting.set(from, ask.id);
    let hello: unknown;
    if (options.hello !== undefined) {
      const read = options.hello(ask.hello);
      if (Exit.isFailure(read)) {
        refuse(from, ask.id, undefined);
        return;
      }
      hello = read.value;
    }
    starting.push({ peer: from, id: ask.id, watch: ask.watch === true, hello });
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
      const these: Ordered[] = [];
      let old: Member | undefined;
      if ("left" in next) {
        these.push({
          from: next.left,
          name: Left.name,
          payload: { vanished: next.vanished },
        });
      } else {
        old = next.joined === me ? undefined : members.get(next.joined);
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
      }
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
        }
        if (admitting.get(peer) === id) {
          admitting.delete(peer);
        }
        members.set(peer, {
          id,
          since: now + 1,
          watch,
          heard: now + 1,
          word: calls,
          sender: sender(),
          last: undefined,
        });
        saving.push({ peer, id });
      }
    }
    return { actions, size };
  };

  const tick = Effect.gen(function* () {
    calls++;
    if (ended !== undefined) {
      return false;
    }
    const now = app.time.tick;
    // The devices next: what the host's own player issues goes on a turn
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
    // Who asked since the last tick is decided on beside the ticks.
    const { admit } = options;
    for (const { hello, id, peer, watch } of starting) {
      if (admit === undefined) {
        decided.push({ peer, id, watch, exit: Exit.void });
      } else {
        yield* options.fork(
          Effect.flatMap(admit({ peer, hello, watch }), (exit) =>
            Effect.sync(() => {
              decided.push({ peer, id, watch, exit });
            })
          )
        );
      }
    }
    starting = [];
    for (const { exit, id, peer, watch } of decided.splice(0)) {
      if (Exit.isSuccess(exit)) {
        coming.push({ joined: peer, id, watch });
      } else {
        const error = Exit.findErrorOption(exit);
        const written =
          Option.isNone(error) || options.refusal === undefined
            ? undefined
            : options.refusal(error.value);
        refuse(
          peer,
          id,
          written === undefined || Exit.isFailure(written)
            ? undefined
            : written.value
        );
      }
    }
    // A peer that said nothing for `awayFor` has gone.
    for (const [peer, member] of members) {
      if (calls - member.word >= allowed) {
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
      for (const [peer, at] of quit) {
        if (calls - at >= allowed) {
          quit.delete(peer);
        }
      }
    }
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
        ACTIONS - first.size
      ),
    ];
    // A peer that leaves goes once all it issued is on the turns.
    for (const [peer, member] of members) {
      if (
        member.last !== undefined &&
        member.sender.next >= member.last &&
        member.sender.queue.length === 0
      ) {
        drop(peer, member, false);
        if (member.watch || !handles.has(Left.name)) {
          // Nothing on a turn says it went: this does.
          going.push(peer);
        } else {
          quit.set(peer, calls);
        }
      }
    }
    for (const action of actions) {
      reins.deliver(action.name, action.payload, action.from);
    }
    const exit = yield* Effect.exit(reins.tick(delta));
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
          loads.set(peer, { id, pieces: cut, have: 0, sent: 0, at: calls });
        }
      }
    }
    yield* exit;
    return true;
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

  const wire: Wire = {
    hear(from, bytes) {
      if (ended !== undefined) {
        return false;
      }
      const played = Message.decodePlayed(bytes);
      if (Exit.isSuccess(played)) {
        took(from, played.value);
        return true;
      }
      const have = Message.decodeHave(bytes);
      if (Exit.isSuccess(have)) {
        had(from, have.value);
        return true;
      }
      const ask = Message.decodeAsk(bytes);
      if (Exit.isSuccess(ask)) {
        asked(from, ask.value);
        return true;
      }
      return false;
    },
    outgoing: () =>
      Effect.suspend(() => {
        if (ended !== undefined) {
          // Once it left, that every peer is gone, to every one, once.
          const farewell = said ? [] : [{ tick: ended }];
          said = true;
          return gones(farewell);
        }
        const sending = outbox;
        const asking = answering;
        const refusal = refusing;
        const gone = going;
        outbox = [];
        answering = [];
        refusing = [];
        going = [];
        const tick = app.time.tick;
        return saying([
          sendable(),
          turns(sending),
          ...asking.map((peer) => answers([made], peer)),
          ...refusal.map(({ peer, refused }) => refusals([refused], peer)),
          ...gone.map((peer) => gones([{ tick }], peer)),
        ]);
      }),
    again: (came) =>
      Effect.suspend(() => {
        const each: Effect.Effect<readonly Said[]>[] = [];
        for (const peer of came) {
          const member = members.get(peer);
          if (member === undefined) {
            continue;
          }
          const load = loads.get(peer);
          if (load !== undefined) {
            load.sent = load.have;
          }
          each.push(
            turns(
              Array.from(kept.values()).filter(
                (turn) => turn.tick >= member.heard
              ),
              peer
            )
          );
        }
        return saying(each);
      }),
    awaits: () => false,
    leave: Effect.sync(() => {
      if (ended === undefined) {
        ended = app.time.tick;
        loads.clear();
        members.clear();
        kept.clear();
      }
    }),
    left: () => ended !== undefined,
    ticksAsItLeaves: false,
  };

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
  return { session, wire };
};

/**
 * What a peer that joined a host is told of its game: who it is, its host,
 * what it was made with, whether it watches, the actions its game handles,
 * and the host's turns that came while it loaded its save.
 *
 * @internal
 */
export interface FollowOptions {
  readonly me: string;
  readonly host: string;
  readonly made: Made;
  readonly watch: boolean;
  readonly handles: ReadonlySet<string>;
  readonly turns: ReadonlyMap<number, Turn>;
}

/**
 * A peer that joined a host, from the save its app was made from: it sends
 * its host what its player issued, and runs each turn the host sent, in
 * order, as it has them. It runs no tick the host hasn't sent, and compares
 * its hashes with the host's.
 *
 * @internal
 */
export const follow = <E, HU>(
  reins: App.Reins<E, HU>,
  issued: Issued[],
  options: FollowOptions
): Ordering<E, HU, Dropped> => {
  const { app } = reins;
  const { handles, host, made, me, watch } = options;
  const { hz } = made;
  const delta = 1 / hz;
  // The tick its save is at: it has every turn before, in its world.
  const start = app.time.tick;
  // It compares its hashes with the host's alone.
  const drift = Drift.make({
    peer: me,
    made,
    peers: [host, me].toSorted(byCode),
    start,
  });
  // The host's turns that came before this peer could run them, by tick,
  // and the first tick it is missing the turn for: it has every one before.
  const early = new Map<number, Turn>();
  let through = start;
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
  // Per peer that takes it for a host, the call it last answered at, and
  // those to answer next.
  const answered = new Map<string, number>();
  let answering: string[] = [];
  // Whether it leaves, whether its host has taken all it issued, and
  // whether its host no longer counts it.
  let leaving = false;
  let left = false;
  let dropped: Dropped | undefined;
  // It leaves on the turn that holds `Session.Left` from it, for a game
  // that handles it, and otherwise once its host says it no longer counts it.
  const waitsForLeft = !watch && handles.has(Left.name);

  /**
   * Says to the host what it issued from number `first` on, in as many
   * frames as that takes, and how far it has the turns. The frame that ends
   * with the last it issued says so once it leaves.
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
      const last = leaving && first + end >= found + unsure.length;
      outbox.push({
        first: first + at,
        actions: actions
          .slice(at, end)
          .map(({ action: { name, payload } }) => ({ name, payload })),
        heard: through,
        ...(last ? { last: true as const } : {}),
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

  /** Takes a turn of its host's. */
  const heard = (turn: Turn): void => {
    const { hashChecks, tick: at } = turn;
    if (at >= app.time.tick && !early.has(at)) {
      early.set(at, turn);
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
        if (action.from === me && !kit(action.name)) {
          out -= sent > 0 ? unsure[0]!.size : 0;
          sent = Math.max(0, sent - 1);
          unsure.shift();
          found++;
          resent = calls;
        }
      }
      through++;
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
    unsure.push(...fresh);
  });

  const tick = Effect.gen(function* () {
    calls++;
    if (dropped !== undefined) {
      return yield* Exit.fail(dropped);
    }
    const stopped = drift.drifted;
    if (stopped !== undefined) {
      return yield* Exit.fail(stopped);
    }
    if (left) {
      return false;
    }
    yield* app.input();
    yield* gather;
    feed();
    let ran = 0;
    for (
      let turn = early.get(app.time.tick);
      turn !== undefined &&
      ran < CATCH_UP &&
      drift.drifted === undefined &&
      !left;
      turn = early.get(app.time.tick)
    ) {
      const now = turn.tick;
      early.delete(now);
      for (const action of turn.actions) {
        reins.deliver(action.name, action.payload, action.from);
        if (
          leaving &&
          waitsForLeft &&
          action.from === me &&
          action.name === Left.name
        ) {
          left = true;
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
      ran++;
      yield* exit;
    }
    // After a second with none of its actions found, again what its host
    // may not have taken, if its host has sent a turn since: while its host
    // is away, what it says is lost or waits in its room until the socket is
    // back, and it says it all again when its host comes back. And once a
    // second how far it has the turns, so that its host lets go of what it
    // has and knows it is there: on the call a second after the last such
    // word, whatever its player issued between. What it said on that call
    // already says it.
    if (unsure.length > 0 && calls - resent >= hz && spoke > resent) {
      again();
    } else if (calls - told >= hz) {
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
        if (Exit.isFailure(Message.decodeAsk(bytes))) {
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
      const gone = Message.decodeGone(bytes);
      if (Exit.isSuccess(gone)) {
        // Said to one of its name that came in before it, it isn't for it.
        if (gone.value.tick >= start && !left && dropped === undefined) {
          if (leaving && !waitsForLeft) {
            left = true;
          } else {
            // Its host forgot it, as it left or not: one that waits for
            // the turn that holds its going isn't told when it goes.
            dropped = new Dropped({ peer: me, host });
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
    awaits: (peer) => peer === host && !left,
    leave: Effect.suspend(() =>
      leaving
        ? Effect.void
        : // What its player issued before it left goes too.
          Effect.map(gather, () => {
            leaving = true;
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
    ahead: 0,
    get left() {
      return left ? [me] : [];
    },
    tick: () => tick,
    get drifted() {
      return drift.drifted;
    },
    get waitingFor() {
      return early.has(app.time.tick) || left ? [] : [host];
    },
    // It runs only ticks the host has run: every one is final.
    get confirmed() {
      return app.time.tick;
    },
    lead: 0,
    stats: {
      get held() {
        return early.size;
      },
      kept: 0,
      get unheard() {
        return unsure.length;
      },
      get unanswered() {
        return drift.unanswered;
      },
      rewinds: 0,
      resimulated: 0,
      saves: 0,
    },
    frame: app.frame,
  };
  return { session, wire };
};
