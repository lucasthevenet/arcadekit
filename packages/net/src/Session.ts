/**
 * A session is one peer of a game played on several machines. It makes its
 * app, steps it, and exchanges with the other peers what their players do.
 *
 * Every peer runs the same simulation, and peers exchange only the actions
 * their players issue, each stamped with the tick it applies on. Every peer
 * applies the same actions on the same ticks in the same order, so all of
 * them stay in the same game.
 *
 *   const session = yield* Session.make(Duel, {
 *     me: "ada",
 *     others: ["grace"],
 *     hz: 60,
 *   }).pipe(Seed.withSeed(1))
 *
 *   yield* session.app.enqueue(Move, { dx: 1 })   // applied on every peer
 *
 *   // What Session.connect and a driver usually do for it:
 *   session.receive(message)                  // a message from another peer
 *   yield* session.tick()                     // true if the tick ran, false if it waits
 *   for (const message of session.outgoing()) send(message)
 *
 * Everything that enters the app from outside goes through the session:
 * `session.app.enqueue`, what the input stage reads of the devices, and a UI
 * button. Each goes into this peer's message for the tick `delay` ticks
 * ahead, and every peer applies it on that tick, this one included. A game issues input as it does
 * with one player. What the simulation issues itself with `Actions`, such as
 * a bot's move, isn't sent, since every peer's simulation issues it.
 *
 * `session.app` is an `App.Steered`, with no `tick` and no `dispatch`, since
 * either would advance this peer's game alone.
 *
 * A session runs each tick without waiting for the network, up to `ahead`
 * ticks past what every peer has sent. It predicts that the peers it hasn't
 * heard from did nothing, as they do on most ticks. When a message with
 * actions arrives for a tick that already ran, the session rewinds to before
 * that tick and resimulates with what it now knows. With `ahead: 0` it
 * predicts nothing, and runs a tick only once every peer has sent its actions
 * for it. That is lockstep.
 *
 * Every peer ends on the same game, since each applies every action on the
 * tick it is stamped with, whenever it heard of it. On the way, a peer that
 * runs ahead may see a move accepted that is refused once the message it was
 * missing arrives.
 *
 * Before each uncertain tick, the session captures a moment with
 * `Timeline.capture`. It goes back with `Timeline.rewind` given
 * `{ again: true }`, so the frame and input stages hear an event once however
 * often its tick runs. What the frame stage did of a prediction stays done: a
 * sound for a move that is then refused has played, and a UI has shown its
 * score. A frame system that must show only final ticks checks
 * `session.confirmed`. After each rewind, the change queries of the frame
 * and input stages visit only the entities that the ticks given up or the
 * ticks run again changed, spawned or despawned. A rewind restores only
 * what a save holds. A tick that reads anything else runs differently when
 * it is resimulated, and the peers drift apart.
 * `Session.syncTest` finds such a tick in a test, with no second peer.
 *
 * A session holds no socket and no timer. A channel of a room carries its
 * messages, as the bytes `Message.encode` writes, and `Session.connect` opens
 * one and joins the two:
 *
 *   const room = yield* Room.join({ relay, room: "blue", me: "ada" })
 *   yield* Driver.frames(yield* Session.connect(session, room, { channel: "duel" }))
 *
 * Every message says how far its peer has heard the others, so a session
 * keeps what it sent until every other peer has heard it, and `resend`
 * returns it when a peer comes back after its socket dropped, or comes to the
 * channel late.
 *
 * A session's first message says what it was made with, `Message.Made`. A
 * session that hears another was made otherwise stops with `Drift.Unlike`,
 * and one whose world hashed differently from another's at the same tick
 * stops with `Drift.Drifted`. `Drift` says how they find it.
 *
 * A peer leaves the game with `session.leave`, and the others play on
 * without it. What it issued last applies on its last tick, on every peer:
 *
 *   yield* session.app.enqueue(Leave)   // the game's own action for it
 *   yield* session.leave                // its last message says so
 *
 * With `host`, one peer orders the game instead, a player's or a server's:
 * each other peer sends the host what its player issued, and the host runs
 * each tick with it and sends every peer what the tick held. No peer waits
 * for another, and the host waits for nobody. `Options.host` says how.
 *
 *   const session = yield* Session.make(Duel, {
 *     me: "ada",
 *     others: ["grace", "server"],
 *     host: "server",
 *     hz: 60,
 *   }).pipe(Seed.withSeed(1))
 */
import * as App from "arcadekit/App";
import type { Paced } from "arcadekit/Driver";
import * as Plugin from "arcadekit/Plugin";
import type * as Save from "arcadekit/Save";
import * as Seed from "arcadekit/Seed";
import * as Timeline from "arcadekit/Timeline";
import { Data, Effect, Option } from "effect";
import type { Scope } from "effect";

import type * as Drift from "./Drift.ts";
import * as Message from "./Message.ts";
import type * as Room from "./Room.ts";
import { connection, overlong } from "./Session/connection.ts";
import { CHANNEL } from "./Session/frame.ts";
import { build as buildHosted } from "./Session/host.ts";
import { build as buildPeer } from "./Session/peer.ts";
import { add, addString, finish } from "./Util/hash.ts";

/**
 * Options for a session: how its game starts, as `App.make` takes it, this
 * peer, the others, and how far it sends and runs ahead.
 *
 * @typeParam Me This peer's name, as the compiler knows it, so that
 *   `Session.make` can refuse a name given twice.
 * @typeParam Others The other peers' names, as the compiler knows them.
 * @category Options
 */
export interface Options<
  SV extends Save.Save | undefined = undefined,
  Me extends string = string,
  Others extends readonly string[] = readonly string[],
> extends App.StartOptions<SV> {
  /**
   * This peer's name. Its frame and input systems read it with `yield* Me`,
   * to draw the game from this player's point of view.
   */
  readonly me: Me;
  /**
   * The names of the other peers of the game, in any order. Each peer is
   * given its own name as `me` and every other peer's here, so all of them
   * play with the same names.
   */
  readonly others: Others;
  /**
   * The ticks per second the game runs at, the same on every peer, as
   * `Driver.run` takes it for a game of one.
   */
  readonly hz: number;
  /**
   * The peer that orders the game's actions, one of `me` and `others`, the
   * same on every peer. Without it, or with `undefined`, every peer orders
   * them.
   *
   * Each other peer sends the host alone what its player issued. The host
   * puts each action on the next tick it runs, runs it, and sends every peer
   * what the tick held, so a tick it has sent is final. The host never
   * waits, and no peer waits for another: a peer the host doesn't hear from
   * catches up when it is back, and what its player did meanwhile lands on
   * later ticks. A peer runs no tick the host hasn't sent, so its player
   * sees a move once the host has sent it back, and it takes no `delay` and
   * no `ahead`.
   *
   * A peer runs, on each `tick`, the ticks the host has sent it that it
   * hasn't run, four at most: none when nothing came, one in step, two or
   * three a frame or two late. One far behind runs four for each the host
   * runs, so it catches up three ticks a tick, a second of play in a third
   * of one, and draws its frames all the while. A driver steps it at its
   * `hz`, as any session, and its `lead` is 0, so the driver never slows it
   * down.
   *
   * Each frame it sends is 61,440 bytes at most, so that a relay takes it.
   * A turn carries up to 61,374 bytes of actions, each reckoned as it takes
   * on a turn of its own, so a turn of many small actions, which write
   * their names once, carries fewer. It carries what fits of what came, a
   * share for each peer with something waiting, and the rest goes on the
   * next ticks, each peer's in the order it issued it.
   *
   * A peer sends its host 16 frames at most of what its player issued that
   * it hasn't found on a turn, and more as it finds them. The host holds as
   * much of what one peer sent that isn't on a turn yet, whatever order it
   * arrives in, and takes no more from that peer past it. So it takes all a
   * peer sends, over a wire that holds frames back or brings them twice
   * too, and a player that issues more than a turn carries fills each turn
   * while what it sends is back on a turn before it has 16 frames out. Over
   * a wire slower than that, it fills fewer.
   * A peer sends them again from the first it hasn't found when its host
   * comes back to the channel, and when its host's turns have carried none
   * of them for a second, so what its player issued while its socket was
   * down goes on the turns as fast as they carry it once the socket opens.
   *
   * A peer stops with `Drift.Unlike`, which says who orders the game for
   * each, only on the word of the peer it waits for, never on a third
   * peer's and never on silence. A peer whose host was made with another
   * host, or none, stops on what its host says back: a peer that isn't the
   * host answers what is sent it as to a host with what it was made with,
   * to that peer alone and once a second at most, and a host made with no
   * host sends its messages to every peer. A peer says to its host how far
   * it has the turns when its channel hears the host is on it, and once a
   * second of its driver's ticks, turns or none and whatever its player
   * issues, so one whose answer was lost on a dropped socket stops within a
   * second of the two being on the channel again, and three trips over the
   * wire. A peer made with no host stops when one of its peers sends it a
   * turn. A peer that hears the turns of a peer other than its host runs
   * none of them and plays on, and one whose host never comes fails with
   * `Session.AwayTooLong` after `awayFor`, as one whose host went.
   *
   * The host stops for nobody. So a peer that names itself the host while
   * the others name another orders a game of its own and is never stopped:
   * no peer sends it what its player issued, it waits for nobody, its game
   * holds its own player's actions alone, and its `stats.unheard` grows by
   * one turn each tick, since no peer says it has them. The real host keeps
   * every turn for it too, since it never says how far it has them, so the
   * host's `stats.unheard` grows by one turn each tick as well, as it does
   * for any peer that never comes: a host lets go of no peer yet.
   *
   * A server under Node is a host with no player, and one of the peers all
   * the same: each player names it among its `others`, and the server names
   * every player among its own. The game learns who plays as it does in any
   * session. A handler is told who issued an action, `from`, and refuses
   * one from a peer that doesn't play, the server among them.
   */
  readonly host?: NoInfer<Me | Others[number]> | undefined;
  /**
   * What the game's data is, as the game names it: a hash of its content, or
   * the id of its build. Give it when a tick reads data the world doesn't
   * hold, such as a `Resource` or a level loaded from a file, which two
   * builds of the game could hold differently. Peers given another `alike`
   * stop with `Drift.Unlike`, as peers given another `hz` do. Peers that give
   * none are alike in it.
   */
  readonly alike?: string;
  /**
   * How many ticks pass between issuing an action and applying it, a whole
   * number from 0 up. Each peer can use its own. A message has that long to
   * reach the other peers before they have to wait for it or go back for it.
   *
   * Defaults to 0 for a session that runs ahead, so a player's own move
   * applies on the next tick. A delay of a tick or two spares the other peers
   * a rewind for every move, at the cost of that much input lag for the local
   * player. Defaults to 2 for a session whose `ahead` is 0, which would
   * otherwise wait for the network on every tick.
   */
  readonly delay?: number;
  /**
   * How many ticks the session may run past what every peer has sent.
   * Defaults to 8. A peer that far ahead waits. It is also the furthest a
   * rewind may go back, and the most moments kept for it. With 0, the session
   * plays in lockstep: it never runs ahead, captures nothing and never
   * rewinds.
   */
  readonly ahead?: number;
}

// A name the compiler only knows as `string` could be any: left out.
type Named<N extends string> = string extends N ? never : N;

type Twice<
  Me extends string,
  Others extends readonly string[],
  Seen extends string,
  Found,
> = Others extends readonly [
  infer Name extends string,
  ...infer Rest extends readonly string[],
]
  ? [Name] extends [Seen]
    ? Twice<
        Me,
        Rest,
        Seen,
        | Found
        | ([Name] extends [Named<Me>]
            ? `"${Name}" is me, and among the others too. Name only the other peers in others.`
            : `"${Name}" is among the others twice. Every peer has a name of its own: name each other peer once.`)
      >
    : Twice<Me, Rest, Seen | Named<Name>, Found>
  : Found;

/**
 * The names a session is given twice, as a union of messages: this peer's
 * name among the others, or two others with one name. It is `never` when
 * every name is distinct. A name the compiler knows only as `string`, and a
 * list of others that isn't a tuple, are left out. `Session.make` refuses its
 * options with this message, at compile time.
 *
 * @internal
 */
export type Repeated<
  Me extends string,
  Others extends readonly string[],
> = Twice<Me, Others, Named<Me>, never>;

/**
 * What `Session.make` adds to its options: nothing when every name is its
 * own, and otherwise a property nobody can give, whose type is the message.
 */
type Distinct<Me extends string, Others extends readonly string[]> = [
  Repeated<Me, Others>,
] extends [never]
  ? unknown
  : { readonly names: Repeated<Me, Others> };

/**
 * One peer of a multiplayer game, with its app: what a driver steps, and
 * what a channel carries messages for. A driver steps it at its own `hz`,
 * and takes neither `hz` nor `ticks` for it:
 * `Driver.frames(yield* Session.connect(session, room, { channel: "duel" }))`.
 *
 * @typeParam E What a tick of its app can fail with.
 * @typeParam HU The actions its handlers accept.
 * @category Models
 */
export interface Session<E = never, HU = never> extends Paced<
  E | Drift.Unlike | Drift.Drifted | Save.Refused
> {
  /**
   * The session's app, which the session steps: its world to read, its
   * `enqueue` for what this peer's player does, its saves and its recordings.
   *
   * `Save.autosave` doesn't take it, since the session may run a tick again.
   * The code that steps the session keeps the game's saves: between two
   * ticks where `confirmed` is the app's `time.tick`, the game stands on a
   * final tick, and `Save.make(session.app)` takes its save.
   */
  readonly app: App.Steered<E, HU>;
  /** This peer's name. */
  readonly me: string;
  /**
   * Every peer of the game, this one too, in the order their actions are
   * applied.
   */
  readonly peers: readonly string[];
  /** The ticks per second it runs at. */
  readonly hz: number;
  /** How many ticks pass between issuing an action and applying it. */
  readonly delay: number;
  /** How many ticks the session may run past what every peer has sent. */
  readonly ahead: number;
  /**
   * The peers that have left the game with `leave`, in order of name: this
   * one once it has, and another once every message it sent has arrived. No
   * tick after a peer's last waits for it.
   */
  readonly left: readonly string[];
  /**
   * Leaves the game. It makes this peer's messages up to its last tick, the
   * tick its next message would be for. The last message says it is the
   * last, and carries what was issued since the message before it. So the
   * game's own action for leaving, enqueued first, applies on that tick on
   * every peer, with this peer as `from`.
   *
   * Once a peer holds every message of one that left, no tick after its
   * last waits for it, and no hash check waits for its hash. The others play
   * on.
   *
   * The session that left runs ticks up to its last. After it, `tick`
   * succeeds with false. It keeps its last messages for `resend` until every
   * other peer has heard them. Leaving again does nothing.
   * `Session.Connected`'s `leave` also waits until the others have heard
   * them.
   *
   * A session a host orders can't leave yet, and dies: close its connection.
   * Its peers come and go as later releases say.
   */
  readonly leave: Effect.Effect<void>;
  /**
   * Receives a message from another peer. Messages may arrive in any order and
   * more than once. It drops a message it already has, and one from a name
   * that isn't a peer of the game. A message with actions for a tick that ran
   * without it makes the next tick go back and run again from there. What a
   * first message says its peer was made with is compared with what this one
   * was made with, whoever sent it.
   */
  readonly receive: (message: Message.Message) => void;
  /**
   * Returns the messages to send to every other peer, and removes them, so
   * the next call returns only newer ones. Every message must arrive, in any
   * order.
   */
  readonly outgoing: () => readonly Message.Message[];
  /**
   * Returns every message this peer has sent that some other peer hasn't said
   * it heard, to send again when a peer joins the room again after its socket
   * dropped, or this one does. It keeps them until every other peer has heard
   * them. A peer drops a message that arrives twice.
   */
  readonly resend: () => readonly Message.Message[];
  /**
   * Runs the next tick if this peer has every peer's message for it, and
   * succeeds with whether it ran. First it runs the input stage, as a driver
   * does before an app's tick, and what the devices issue goes into the
   * message for the tick `delay` ticks ahead. Input issued while the session
   * waits for a peer goes into its next message.
   *
   * A session that runs ahead runs a tick before every message for it is in,
   * up to `ahead` ticks past what every peer has sent. Before that, it goes
   * back over the ticks that a message with actions has since arrived for.
   *
   * The tick simulates `1 / hz` seconds. It fails with a system's error,
   * `Drift.Unlike` once a peer has said it was made otherwise,
   * `Drift.Drifted` once the peers have drifted apart, or `Save.Refused`
   * when the game can't be captured before a tick it runs ahead. The tick
   * doesn't run then.
   */
  readonly tick: () => Effect.Effect<
    boolean,
    E | Drift.Unlike | Drift.Drifted | Save.Refused
  >;
  /** The app's frame stage, for a driver to draw the game with. */
  readonly frame: (alpha: number, delta?: number) => Effect.Effect<void, E>;
  /**
   * Why the session stopped, once it has: a peer was made otherwise than this
   * one, or its world hashed differently from this one's at the same tick.
   * Every later tick fails with it.
   */
  readonly drifted: Drift.Unlike | Drift.Drifted | undefined;
  /**
   * The peers whose message the next tick is still waiting for. In a session
   * a host orders, the host, until its turn for the next tick comes, and
   * nobody on the host.
   */
  readonly waitingFor: readonly string[];
  /**
   * The number of final ticks: every peer's messages for them have arrived, and
   * the game has run with them. Later ticks are predictions, and may be
   * resimulated differently. The frame stage draws and plays every tick as
   * it runs, final or not: a system of it that must show only what is final
   * checks this. In a session a host orders, every tick that ran is final.
   */
  readonly confirmed: number;
  /**
   * How many ticks this peer is ahead of the peer furthest behind it. It is
   * half of how far ahead this peer finds itself by that peer's last message,
   * less how far ahead that peer found itself, so that the time a message
   * takes cancels out. It is below 0 when every other peer is ahead. A driver
   * runs a session's ticks at half their rate while its lead is 2 or more, so
   * that a peer whose clock runs fast neither waits for the others nor makes
   * them go back. It is 0 in a session a host orders.
   */
  readonly lead: number;
  /** What a debug overlay shows of how the session is doing. */
  readonly stats: {
    /**
     * How many messages it holds, its own among them, for ticks that haven't
     * run or aren't final yet.
     */
    readonly held: number;
    /**
     * How many moments the session holds to rewind to: one for each uncertain
     * tick it ran, so never more than `ahead`. Each is a snapshot of the whole
     * world. A tick every peer has already sent actions for isn't captured.
     */
    readonly kept: number;
    /**
     * How many messages this peer keeps that some other peer hasn't heard.
     * In a session a host orders, on the host, the turns it keeps that some
     * peer hasn't said it has; on another peer, the actions its player
     * issued that it hasn't found on a turn. Neither has a bound. One that
     * grows tick after tick on a peer says that its player issues more than
     * the turns carry.
     */
    readonly unheard: number;
    /**
     * How many of its hash checks are waiting for a peer's hash. A hash check
     * that is never answered, because no other peer records one at that tick,
     * is discarded after 600 ticks.
     */
    readonly unanswered: number;
    /** How many times the session has rewound. */
    readonly rewinds: number;
    /** How many ticks the session has resimulated in total. */
    readonly resimulated: number;
  };
  /**
   * Closes the session's app, as `app.close` closes an app. Whatever runs
   * the session closes it. The connection that `Session.connect` makes
   * closes it when the connection is closed.
   */
  readonly close: Effect.Effect<void>;
}

/**
 * One peer of a game that one of its peers orders, its host, as
 * `Session.make` makes it when given `host`: the host itself, or one of the
 * others. It is what a `Session` is, with no `receive`, `outgoing` or
 * `resend`: what it says isn't a `Message.Message`, and only its connection
 * carries it. A driver steps it as it steps a `Session`:
 * `Driver.frames(yield* Session.connect(session, room, { channel: "arena" }))`.
 *
 * @typeParam E What a tick of its app can fail with.
 * @typeParam HU The actions its handlers accept.
 * @category Models
 */
export interface Hosted<E = never, HU = never> extends Omit<
  Session<E, HU>,
  "receive" | "outgoing" | "resend"
> {}

/** Orders text by code unit, which is the same on every machine. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every plugin that `plugins` reach, with the plugins each one needs, each once. */
const reached = (plugins: readonly Plugin.Any[]): Plugin.Any[] => {
  const seen = new Set<Plugin.Any>();
  const visit = (plugin: Plugin.Any): void => {
    if (seen.has(plugin)) {
      return;
    }
    seen.add(plugin);
    for (const needed of plugin.plugins) {
      visit(needed);
    }
  };
  for (const plugin of plugins) {
    visit(plugin);
  }
  return [...seen];
};

/**
 * Returns a hash of what a game simulates, as `Message.Made`'s `game` says:
 * the systems of the tick in the order they run, the hooks of its states, the
 * actions it handles and its version.
 */
const simulates = (
  game: App.Game<App.Systems, App.Handlers, App.Plugins>,
  systemOrder: readonly string[]
): number => {
  // Each list is sorted below, so the order the plugins are reached in
  // changes nothing.
  const plugins = reached(game.plugins);
  const systems = [
    ...plugins.flatMap((plugin) => plugin.systems),
    ...game.systems,
  ];
  const hooks = systems
    .filter((system) => system.trigger !== undefined)
    .map(
      ({ name, trigger }) =>
        `${name}\n${trigger!.state.name}\n${trigger!.on}\n${trigger!.value}`
    )
    .toSorted(byCode);
  const handled = [
    ...plugins.flatMap((plugin) => plugin.handlers),
    ...game.handlers,
  ]
    .map((handler) => handler.action.name)
    .toSorted(byCode);
  let h = add(0, game.version);
  for (const list of [systemOrder, hooks, handled]) {
    h = add(h, list.length);
    for (const name of list) {
      h = addString(h, name);
    }
  }
  return finish(h);
};

/**
 * Makes a session and the app it steps. Every peer of the game makes its
 * session alike: with the same game, the same seed or save, the same
 * `alike`, the same `hz`, the same names and the same `host`, or none.
 * Given a `host`, it makes a `Session.Hosted`, and otherwise a
 * `Session.Session`. Given a `host` the compiler can't tell is there, one
 * that may be `undefined` or a spread that may hold one, it makes either.
 *
 * The session begins at whatever tick its app does, so a game can continue
 * from a save every peer loaded. It fails with what `App.make` fails with.
 *
 * A name given twice, as `me` and among `others` or twice among `others`,
 * does not compile, and the error says which.
 *
 * **Gotchas**
 *
 * - The Effect it returns dies, a defect and not a failure, when the options
 *   can't describe a game: a name given twice that the compiler knows only
 *   as `string`, a `delay` or an `ahead` that isn't a whole number of ticks,
 *   or an `hz` that isn't a finite number above 0. Given a `host`, it dies
 *   when the host isn't one of the peers, when it is given a `delay` or an
 *   `ahead`, and when what it was made with is too much for one frame, which
 *   the host's first turn says: some 300 peers, with names as long as a
 *   relay lets them be.
 * - A session a host orders dies when its player issues an action too large
 *   for a turn alone, which takes more than 61,374 bytes on a turn with the
 *   name of the peer that issued it, and sends nothing of it.
 * - A payload its schema rejects has no JSON form to send. Only the issuing
 *   peer refuses it, and the others never see it.
 * - Each peer is given its own game, seed, `alike`, `hz` and names. Its
 *   first message says what it was made with: what the game simulates, its
 *   `alike`, the `hz`, the names, and the tick the game begins at. In a
 *   session every peer orders, a peer made otherwise stops every peer that
 *   hears it with `Drift.Unlike`, before any of them runs a tick it is sure
 *   of. In one a host orders, the host's first turn says it, and a peer made
 *   otherwise than its host stops with `Drift.Unlike` before it runs a tick,
 *   while the host and the other peers play on: `Options.host` says when a
 *   peer stops. What the game simulates is compared by name: the systems of
 *   the tick in the order they run, the hooks of its states, the actions it
 *   handles, and its version.
 * - Another seed, another save of the same tick, or two systems of one name
 *   that do different things are found by the worlds' hashes instead, as
 *   `Drift.Drifted`: a seed or a save at the hash check every peer takes as
 *   it begins, and a system once it has changed a world.
 *
 * @category Constructors
 */
export function make<
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
  Me extends string = string,
  const Others extends readonly string[] = readonly string[],
>(
  game: App.Game<S, H, P>,
  options: Options<SV, Me, Others> & {
    readonly host?: undefined;
  } & Distinct<Me, Others>
): Effect.Effect<
  Session<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P>
>;
export function make<
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
  Me extends string = string,
  const Others extends readonly string[] = readonly string[],
>(
  game: App.Game<S, H, P>,
  options: Options<SV, Me, Others> & {
    readonly host: NoInfer<Me | Others[number]>;
  } & Distinct<Me, Others>
): Effect.Effect<
  Hosted<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P>
>;
export function make<
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
  Me extends string = string,
  const Others extends readonly string[] = readonly string[],
>(
  game: App.Game<S, H, P>,
  options: Options<SV, Me, Others> & Distinct<Me, Others>
): Effect.Effect<
  | Session<App.TickError<S, P>, App.AllHandlers<H, P>>
  | Hosted<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P>
>;
export function make<
  S extends App.Systems,
  H extends App.Handlers,
  P extends App.Plugins,
  SV extends Save.Save | undefined,
>(
  game: App.Game<S, H, P>,
  options: Options<SV>
): Effect.Effect<
  | Session<App.TickError<S, P>, App.AllHandlers<H, P>>
  | Hosted<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P>
> {
  return Effect.suspend(() => {
    // What this peer issued and has not put in a message yet.
    const issued: Message.Issued[] = [];
    return Effect.flatMap(
      seeded(
        "Session.make",
        options,
        App.steer(game, {
          ...options,
          issued: (name, payload) => {
            issued.push({ name, payload });
          },
        })
      ),
      (reins) =>
        // Options that describe no game throw, and the app made for them goes.
        Effect.onError(
          Effect.sync(
            ():
              | Session<App.TickError<S, P>, App.AllHandlers<H, P>>
              | Hosted<App.TickError<S, P>, App.AllHandlers<H, P>> => {
              const told = {
                game: simulates(game, reins.app.systemOrder),
                alike: options.alike,
                me: options.me,
                others: options.others,
                hz: options.hz,
              };
              if (options.host !== undefined) {
                if (
                  options.delay !== undefined ||
                  options.ahead !== undefined
                ) {
                  throw new Error(
                    "A session ordered by a host runs only the ticks its host sent, so it takes no delay and no ahead."
                  );
                }
                return buildHosted(reins, issued, {
                  ...told,
                  host: options.host,
                });
              }
              const ahead = options.ahead ?? 8;
              return buildPeer(reins, issued, {
                ...told,
                // A session that predicts nothing would wait for the network
                // on every tick with no delay.
                delay: options.delay ?? (ahead === 0 ? 2 : 0),
                ahead,
              });
            }
          ),
          () => reins.close
        )
    );
  });
}

/**
 * Makes the app of a maker that starts a new game only from the seed it was
 * given, or from a save. Given neither, it dies and names the maker, since a
 * game from a seed drawn at random plays differently each time it is made.
 */
const seeded = <A, E, R>(
  maker: string,
  start: App.StartOptions<Save.Save | undefined>,
  making: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  start.save === undefined
    ? Effect.flatMap(Seed.Seed, (seed) =>
        Option.isSome(seed)
          ? making
          : Effect.die(
              new Error(
                `${maker} was given no seed and no save. Pipe Seed.withSeed(seed) around it.`
              )
            )
      )
    : making;

/**
 * A session connected to a channel of a room: the session, which a driver
 * steps, and who the channel has said is away. A program that runs it with
 * `Driver.run` is handed it in `ready`, and reads from it what a player is
 * shown: its app, `waitingFor`, `away`, `drifted` and `confirmed`. It is the
 * same for both kinds of session, and has no `receive`, `outgoing` or
 * `resend`, since it says what the session says itself.
 *
 * @typeParam E What a tick of its app can fail with.
 * @typeParam HU The actions its handlers accept.
 * @category Models
 */
export interface Connected<E = never, HU = never> extends Omit<
  Hosted<E, HU>,
  "tick" | "leave"
> {
  /**
   * Hands the session what arrived on the channel, runs the session's tick,
   * and sends what it produced. It succeeds with whether the session's tick
   * ran. It fails with what the session's tick fails with, with
   * `Session.AwayTooLong` when a peer stayed away for longer than `awayFor`,
   * and with `Room.Closed` once the room's socket has closed for good. Once
   * this peer has left, it no longer fails with `Session.AwayTooLong`.
   */
  readonly tick: () => Effect.Effect<
    boolean,
    E | Drift.Unlike | Drift.Drifted | Save.Refused | AwayTooLong | Room.Closed
  >;
  /**
   * The peers the channel has said went from it, or from the room, and that
   * haven't come back, in order of name. The session waits for them, for as
   * long as `awayFor` says, so tell the player. A peer that left the game
   * with `leave` isn't waited for, and isn't among them. In a session a host
   * orders, only the host is waited for, and it is among them from the
   * first tick until it first comes to the channel. The host waits for
   * nobody.
   */
  readonly away: readonly string[];
  /**
   * Leaves the game, as the session's `leave` does, and sends this peer's
   * last messages. Then it listens until every other peer has heard them, at
   * the session's `hz`, and sends them again to a peer that comes back to
   * the channel after its socket dropped. It succeeds with whether every
   * other peer heard them.
   *
   * It waits for as long as a peer may be away, `awayFor`. A peer that
   * hasn't heard them by then waits for this one, and its game ends with
   * `Session.AwayTooLong`. It stops waiting when the connection is closed,
   * or the room's socket closes for good.
   *
   *   yield* connected.app.enqueue(Leave)  // the game's own action for it
   *   yield* connected.leave               // then close it, or end the run
   */
  readonly leave: Effect.Effect<boolean>;
  /**
   * Closes the session it connected, then its channel, so the others on it
   * hear that this peer went. The room stays open, for whatever the program
   * does in it next. Closing the scope the connection was made in does the
   * same, and closing it again does nothing. `Driver.run` closes it when it
   * ends. A `tick` or a `leave` after it dies, and says the connection is
   * closed.
   */
  readonly close: Effect.Effect<void>;
}

/**
 * Options for a session connected to a channel.
 *
 * @category Options
 */
export interface ConnectOptions {
  /**
   * The name of the channel of the room the session plays on, which the
   * connection opens and closes. Each session in a room has a name of its
   * own. A session a host orders plays on one of 1,024 bytes at most, so
   * that a relay takes each of its frames, and dies given a longer one.
   */
  readonly channel: string;
  /**
   * How long a peer may be away, in milliseconds of the connection's ticks,
   * before a tick fails with `Session.AwayTooLong`. Defaults to 60,000,
   * longer than a room's `reconnectFor`, so a peer that is connecting again
   * is waited for. With 0 a tick fails as soon as a peer goes.
   */
  readonly awayFor?: number;
}

/**
 * Peers went from the session's channel, or from the room, and did not come
 * back within `awayFor`. The tick that finds it fails with this error and
 * its driver stops, instead of the game waiting for ever for peers that are
 * gone. A peer that left the game with `leave` is not waited for, and isn't
 * named here. In a session a host orders, a peer fails with it when its host
 * is away, or never came, and the host never does.
 *
 * @category Errors
 */
export class AwayTooLong extends Data.TaggedError("SessionAwayTooLong")<{
  /** The peers that stayed away too long, in order of name. */
  readonly peers: readonly string[];
  /** How long, in milliseconds, a peer was allowed to be away. */
  readonly awayFor: number;
}> {
  override get message(): string {
    return `${this.peers.join(", ")} stayed away longer than ${this.awayFor} ms, so the game cannot go on.`;
  }
}

/**
 * Connects a session to a channel of a room, which it opens, and returns what
 * a driver steps in the session's place. Each tick of the result passes the
 * session every message that has arrived on the channel, runs the session's
 * tick, and sends what the session produced, whether the tick ran, waited or
 * failed. So a session that stops because the peers drifted apart tells the
 * others first.
 *
 *   yield* Driver.frames(yield* Session.connect(session, room, { channel: "duel" }))
 *
 * When the channel says a peer came to it, as one that opened it late or
 * came back after its socket dropped, the session sends again what some
 * peer hasn't heard. A peer the channel says went from it is in `away` until
 * it comes back. A tick that finds a peer away for as long as
 * `options.awayFor` fails with `Session.AwayTooLong`, naming every such
 * peer, so the driver stops. A peer that left the game with `leave` is never
 * away.
 *
 * It reads each message from the bytes `Message.encode` writes, and drops
 * what isn't one, and a message that names another sender than the one the
 * relay vouched for. A `Session.Hosted` says the bytes
 * `Message.encodePlayed` writes to its host alone, and the host says the
 * bytes `Message.encodeTurn` writes to every peer.
 *
 * The connection stands in for the session, and holds its channel, which it
 * opens in a scope of its own. Its `close` closes the session and the
 * channel, and so does closing the scope it was made in, whichever comes
 * first. The room stays open. So the others on the channel hear that this
 * peer went, however its connection ends: one that never said `leave` is
 * away, then `Session.AwayTooLong`. `Driver.run` closes it when it ends.
 * Each session is given a channel of its own: two sessions in one room play
 * on two names. It dies, as `room.channel` does, when the room has a channel
 * of that name open.
 *
 * @category Running
 */
export const connect = <E, HU>(
  session: Session<E, HU> | Hosted<E, HU>,
  room: Room.Room,
  options: ConnectOptions
): Effect.Effect<Connected<E, HU>, never, Scope.Scope> =>
  Effect.suspend(() => {
    const { channel } = options;
    const length = overlong(session, channel);
    return length === undefined
      ? connection(session, room.channel(channel), options.awayFor)
      : Effect.die(
          new Error(
            `The channel of a session a host orders has a name of ${CHANNEL} bytes at most, so that a relay takes each of its frames, and "${channel.slice(0, 16)}…" takes ${length} bytes. Give it a shorter name.`
          )
        );
  });

/**
 * A tick ran differently the second time from the same moment, as
 * `Session.syncTest` found. It is a defect in the game. The tick read
 * something a rewind doesn't put back, so a session that runs ahead would
 * resimulate it differently from how its peers ran it.
 *
 * @category Errors
 */
export class RewindDiverged extends Data.TaggedError("SessionRewindDiverged")<{
  /** The tick that ran differently. */
  readonly tick: number;
  /**
   * The system after which the world's hash first differed. Undefined when it
   * differed before the first system ran: in the handler of an action queued
   * for the tick, or in a hook of a state.
   */
  readonly system: string | undefined;
}> {
  override get message(): string {
    const where =
      this.system === undefined
        ? "before its first system ran, in the handler of an action queued for it or in a hook of a state"
        : `after system "${this.system}" ran`;
    return `Tick ${this.tick} ran differently the second time from the same moment: the world's hash was not the same ${where}. It read something a rewind doesn't put back, so a session that runs ahead would run it again differently from its peers. Look for state kept outside the world, in a service, a plugin's own variable or a module, or for a value from outside the game, such as Date.now() or Math.random(). Keep it in the world: in a component, a singleton or a state.`;
  }
}

/**
 * A session of one, from `Session.syncTest`, that runs each tick twice, with
 * its app. A test steps it by hand or with a driver.
 *
 * @typeParam E What a tick of its app can fail with.
 * @typeParam HU The actions its handlers accept.
 * @category Models
 */
export interface SyncTest<E = never, HU = never> {
  /** The app it steps, as a session's is. */
  readonly app: App.Steered<E, HU>;
  /**
   * Runs the input stage, then the tick twice from the same moment. It fails
   * with `RewindDiverged` when the two runs differ. When they ran the same,
   * it fails as the first run did if that run failed, and otherwise as the
   * second did, with what the game's systems fail with. It fails with
   * `Save.Refused` when the game can't be captured before the tick, and the
   * tick doesn't run then.
   */
  readonly tick: (
    delta: number
  ) => Effect.Effect<void, E | Save.Refused | RewindDiverged>;
  /** The app's frame stage, as `app.frame` runs it. */
  readonly frame: (alpha?: number, delta?: number) => Effect.Effect<void, E>;
  /**
   * How many ticks it has run twice, the same way both times and without
   * failing.
   */
  readonly checked: number;
  /** Closes its app, as `app.close` closes an app. */
  readonly close: Effect.Effect<void>;
}

/** Steps an app with its reins, each tick twice. */
const twice = <E, HU>(reins: App.Reins<E, HU>): SyncTest<E, HU> => {
  const { app } = reins;
  let checked = 0;
  const tick = Effect.fnUntraced(function* (delta: number) {
    yield* app.input();
    const differed = yield* Timeline.rerun(reins, delta);
    if (differed !== undefined) {
      return yield* new RewindDiverged(differed);
    }
    checked++;
  });
  return {
    app,
    tick,
    frame: app.frame,
    get checked() {
      return checked;
    },
    close: reins.close,
  };
};

/**
 * Makes a session of one that checks that each tick of a game runs the same
 * when a rewind runs it again, as in a session that runs ahead. It runs the
 * input stage, then each tick twice from the same moment with
 * `Timeline.rerun`, which compares the world's hash before the first system
 * and after each one. `tick` fails with `RewindDiverged`, naming the first
 * system after which the hashes differ.
 *
 *   const test = yield* Session.syncTest(Duel).pipe(Seed.withSeed(1))
 *   for (let i = 0; i < 600; i++) yield* test.tick(1 / 60)
 *
 * The rest of the game sees each tick once. The frame and input stages hear
 * each event once and see each change once, and the action log and the
 * recording hold the tick once. An action enqueued on `test.app` is queued
 * for the next tick, as in an app that isn't a session's.
 *
 * **When to use**
 *
 * Use in a test, to find what a tick reads that a rewind doesn't put back:
 * state kept in a service, a plugin or a module, or a value from outside the
 * game. In a real session, such a read shows only once two peers drift apart.
 * Each tick costs a capture of the game, a rewind, a second run of the tick
 * and a world hash per system.
 *
 * @category Constructors
 */
export const syncTest = <
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
>(
  game: App.Game<S, H, P>,
  start?: App.StartOptions<SV>
): Effect.Effect<
  SyncTest<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P>
> => {
  const given: App.StartOptions<SV> = start ?? {};
  // With nothing given to receive them, the actions enqueued from outside
  // are queued for the next tick, as on an app that nothing steers.
  return Effect.map(
    seeded("Session.syncTest", given, App.steer(game, given)),
    twice
  );
};
