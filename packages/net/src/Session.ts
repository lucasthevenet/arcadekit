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
 * One peer may order the game instead, a player's or a server's, its host:
 * each other peer sends the host what its player issued, and the host runs
 * each tick with it and sends every peer what the tick held. No peer waits
 * for another, and the host waits for nobody. The host begins the game
 * with `Session.host` on a room it has, or with `Session.alone` and no room,
 * to play it alone until it opens it to others. Every other peer comes in
 * with `Session.join`, at its first tick or at any later one, and goes when
 * it likes. The game hears it through two actions, `Session.Joined` and
 * `Session.Left`, and a game begun from a save hears through a third,
 * `Session.Resumed`, that none of the players it holds is in it yet. Each
 * other peer runs ahead of the host's turns with what
 * its own player issued, so that its player sees each of its moves on the
 * next tick, and names the tick to the host, which puts the move there. A
 * turn that holds another player's move sends it back, as above.
 *
 *   const live = yield* Session.host(Arena, room, { channel: "arena", hz: 30 })
 *     .pipe(Seed.withSeed(1))
 *   // or alone, from a menu, and opened to others later
 *   const live = yield* Session.alone(Arena, { me: "ada", hz: 30 }).pipe(Seed.withSeed(1))
 *   yield* live.open(room, { channel: "arena" })
 *   // on each other peer
 *   const live = yield* Session.join(Arena, room, { channel: "arena", host: "server", hz: 30 })
 */
import * as Action from "arcadekit/Action";
import * as App from "arcadekit/App";
import type { Paced } from "arcadekit/Driver";
import * as Plugin from "arcadekit/Plugin";
import type * as Save from "arcadekit/Save";
import * as Seed from "arcadekit/Seed";
import * as System from "arcadekit/System";
import * as Timeline from "arcadekit/Timeline";
import {
  Cause,
  Data,
  Effect,
  Exit,
  Option,
  Random,
  Schema,
  Scope,
} from "effect";

import type * as Drift from "./Drift.ts";
import * as Message from "./Message.ts";
import type * as Room from "./Room.ts";
import { connection, hosting, link, overlong } from "./Session/connection.ts";
import type { Host } from "./Session/connection.ts";
import {
  CHANNEL,
  FRAME,
  MOST_ID,
  askLength,
  madeLength,
} from "./Session/frame.ts";
import { follow, order } from "./Session/host.ts";
import type { Door } from "./Session/host.ts";
import { asking, fits } from "./Session/join.ts";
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
   * On a peer that joined a host with `watch`, `enqueue` succeeds, and what
   * it queues goes on no turn: it is applied nowhere.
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
  /**
   * How many ticks the session may run past what every peer has sent. On a
   * peer that joined a host, how many it may run past the turns its host
   * sent, and 0 on the host, which runs each tick once.
   */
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
   * The peers whose message the next tick is still waiting for. In a game a
   * host orders, nobody on the host, and on a peer that joined it, the host,
   * once the peer runs `ahead` ticks past the first turn it is missing,
   * until that turn comes.
   */
  readonly waitingFor: readonly string[];
  /**
   * The number of final ticks: every peer's messages for them have arrived, and
   * the game has run with them. Later ticks are predictions, and may be
   * resimulated differently. The frame stage draws and plays every tick as
   * it runs, final or not: a system of it that must show only what is final
   * checks this. In a game a host orders, every tick the host ran is final.
   * A peer that joined it is sure of each tick it ran with its host's turn,
   * up to the first it ran before the turn came, or ran with other actions
   * than the turn holds. It compares its world's hashes with its host's up
   * to there alone, so a guess its host's turn then undoes never stops it
   * with `Drift.Drifted`.
   */
  readonly confirmed: number;
  /**
   * How many ticks this peer is ahead of the peer furthest behind it. It is
   * half of how far ahead this peer finds itself by that peer's last message,
   * less how far ahead that peer found itself, so that the time a message
   * takes cancels out. It is below 0 when every other peer is ahead. A driver
   * runs a session's ticks at half their rate while its lead is 2 or more, so
   * that a peer whose clock runs fast neither waits for the others nor makes
   * them go back. It is 0 in a game a host orders, so a driver never slows a
   * peer of it down: one that runs ahead of its host keeps its own pace, by
   * what its host says of how early its words come.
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
     * In a game a host orders, on the host, the turns it keeps that some
     * peer in its game hasn't said it has, which a peer that stays silent
     * for `awayFor` no longer holds; on another peer, the actions its player
     * issued that it hasn't found on a turn. One that grows tick after tick
     * on a peer says that its player issues more than the turns carry.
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
    /**
     * How many saves the host of a game keeps for peers that came in and
     * don't have theirs yet: one for each tick such peers came in on. 0 on
     * any other peer.
     */
    readonly saves: number;
  };
  /**
   * Closes the session's app, as `app.close` closes an app. Whatever runs
   * the session closes it. The connection that `Session.connect` makes
   * closes it when the connection is closed.
   */
  readonly close: Effect.Effect<void>;
}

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

/** The names of the actions a game handles, its plugins' among them, sorted. */
const handledBy = (
  game: App.Game<App.Systems, App.Handlers, App.Plugins>
): string[] =>
  [
    ...reached(game.plugins).flatMap((plugin) => plugin.handlers),
    ...game.handlers,
  ]
    .map((handler) => handler.action.name)
    .toSorted(byCode);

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
  const handled = handledBy(game);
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
 * Returns a hash of what a game simulates, as `simulates` does, from the
 * game alone, before an app of it is made: with the systems of the tick,
 * each with its stage, in the order the game and its plugins list them, in
 * place of the order they run in, which follows from it.
 */
const defines = (
  game: App.Game<App.Systems, App.Handlers, App.Plugins>
): number =>
  simulates(
    game,
    [
      ...reached(game.plugins).flatMap((plugin) => plugin.systems),
      ...game.systems,
    ]
      .filter(
        ({ stage, trigger }) =>
          trigger === undefined &&
          stage !== "input" &&
          !System.isFrameStage(stage)
      )
      .map(({ name, stage }) => `${stage}\n${name}`)
  );

/**
 * Makes a session and the app it steps, a peer of a game every peer orders.
 * Every peer of the game makes its session alike: with the same game, the
 * same seed or save, the same `alike`, the same `hz` and the same names.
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
 *   or an `hz` that isn't a finite number above 0.
 * - A payload its schema rejects has no JSON form to send. Only the issuing
 *   peer refuses it, and the others never see it.
 * - Each peer is given its own game, seed, `alike`, `hz` and names. Its
 *   first message says what it was made with: what the game simulates, its
 *   `alike`, the `hz`, the names, and the tick the game begins at. A peer
 *   made otherwise stops every peer that hears it with `Drift.Unlike`, before
 *   any of them runs a tick it is sure of. What the game simulates is compared
 *   by name: the systems of the tick in the order they run, the hooks of its
 *   states, the actions it handles, and its version.
 * - Another seed, another save of the same tick, or two systems of one name
 *   that do different things are found by the worlds' hashes instead, as
 *   `Drift.Drifted`: a seed or a save at the hash check every peer takes as
 *   it begins, and a system once it has changed a world.
 *
 * @category Constructors
 */
export const make = <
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
  Session<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P>
> =>
  Effect.suspend(() => {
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
            (): Session<App.TickError<S, P>, App.AllHandlers<H, P>> => {
              const ahead = options.ahead ?? 8;
              return buildPeer(reins, issued, {
                game: simulates(game, reins.app.systemOrder),
                alike: options.alike,
                me: options.me,
                others: options.others,
                hz: options.hz,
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
 * same for a session every peer orders and for a peer of a game a host
 * orders, which `Session.host` and `Session.join` return, and has no
 * `receive`, `outgoing` or `resend`, since it says what the session says
 * itself.
 *
 * @typeParam E What a tick of its app can fail with.
 * @typeParam HU The actions its handlers accept.
 * @typeParam X What else its tick can fail with: `Session.Dropped` on a
 *   peer that joined a host.
 * @category Models
 */
export interface Connected<E = never, HU = never, X = never> extends Omit<
  Session<E, HU>,
  "receive" | "outgoing" | "resend" | "tick" | "leave"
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
    | E
    | Drift.Unlike
    | Drift.Drifted
    | Save.Refused
    | AwayTooLong
    | Room.Closed
    | X
  >;
  /**
   * The peers the channel has said went from it, or from the room, and that
   * haven't come back, in order of name. The session waits for them, for as
   * long as `awayFor` says, so tell the player. A peer that left the game
   * with `leave` isn't waited for, and isn't among them. In a game a host
   * orders, a peer waits for its host alone, and the host waits for nobody.
   * A name that isn't among `peers`, and isn't waited for, drops out of them
   * on the first tick that finds it away for `awayFor`.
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
   *
   * A peer of a game a host orders says to its host that what it sends is
   * its last, and runs its ticks as they come until the host has taken all
   * of it: until it runs the turn that holds `Session.Left` from it, for a
   * game that handles it, or until the host says it no longer counts it,
   * for one that doesn't. It succeeds with true once it has, so that what
   * it issued before it is on the turns, before its going. A peer cut off
   * as that turn was on its way is sent it again when it is back on its
   * channel, with the turns before it that it hadn't said it has: its host
   * keeps them for its own `awayFor` after the peer went. One that ran
   * ahead of its host stands then just after the last tick it ran as its
   * host did: the tick that holds its going, for a game that handles it,
   * and otherwise the last turn it has. The ticks it guessed past that one
   * never happened, and are gone from its world. False means the
   * peer did not hear the host do it within `awayFor`: the host may still
   * have. It is false too when the `Session.Left` it runs says it vanished:
   * the host had let it go. Its tick after that runs nothing. A host that
   * forgot it while it was away says so when it hears it, and then it
   * succeeds with false at once, and its tick fails with `Session.Dropped`.
   *
   * The host's `leave` ends the game for every peer: it tells each that it no
   * longer counts it, after every turn it sent, and succeeds with true. Each
   * peer runs those turns, its ticks succeeding, and stands on the tick the
   * farewell names, the host's last, with the host's world there. Its tick
   * after that fails with `Session.Dropped`, as does the `Session.join` of one
   * still coming in. A peer that is leaving itself stops where it is instead,
   * as its own `leave` says, and one that lost a turn for good ends short of
   * it, as `Session.Dropped` says. One that runs ahead goes back to the turns
   * it has first: the ticks it guessed past them never happen, and what its
   * player issued that the host put on no turn never happens either. Called
   * from a handler or a system, it says its farewell as that tick ends, after
   * the tick's turn: the host's last tick is the one after it. Its own tick
   * after that runs nothing, and tells each peer that speaks to it the same,
   * once a second at most. So tick it on, or close it: a host that left, stays
   * on its channel and isn't ticked answers nothing, and a peer that missed its
   * word waits for it. Nobody takes its place. Closing it, or letting its room
   * go, right after `leave` loses none of the farewell: the room sends what was
   * said first.
   */
  readonly leave: Effect.Effect<boolean>;
  /**
   * Closes the session it connected and its channel, so the others on it
   * hear that this peer went, after all it said before. The room stays
   * open, for whatever the program does in it next. Closing the scope the
   * connection was made in does the same, and closing it again does
   * nothing. `Driver.run` closes it when it ends. A `tick` or a `leave` after
   * it dies, and says the connection is closed. Close it between ticks: a
   * tick it is closed in dies.
   *
   * A host's `close` says no farewell: each peer runs the turns it has, and
   * waits for its host, as for one whose socket dropped, until it fails with
   * `Session.AwayTooLong` after its `awayFor`. To end the game at once for
   * every peer, on the host's last tick, `leave` first.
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
   * own.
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
 * named here. In a game a host orders, a peer fails with it when its host is
 * away, and `Session.join` when its host says nothing for its `awayFor`: the
 * host answers each ask of a peer it decides on, once a second. The host
 * never does.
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
 * relay vouched for.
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
  session: Session<E, HU>,
  room: Room.Room,
  options: ConnectOptions
): Effect.Effect<Connected<E, HU>, never, Scope.Scope> =>
  connection(session, room.channel(options.channel), options.awayFor);

/**
 * The action the host of a game issues when a peer comes into it, from that
 * peer, on the tick it comes in on. Every peer applies it on that tick, as
 * any action on a turn, so a handler of the game spawns the player's own
 * things there, and every peer spawns them alike:
 *
 *   Action.handler(Session.Joined, function* (_, { from }) { ... })
 *
 * The host issues it only for a game that handles it, and for none that
 * comes to watch. A host that plays issues it from itself on its first
 * tick. No other peer can issue it: the host drops one that comes in a
 * peer's actions, and a session drops one its own player issues. What a
 * player chooses as it comes in, a team or a skin, is an action of the
 * game's own, which it issues once it is in.
 *
 * @category Actions
 */
export const Joined = Action.define("arcadekit/Session.Joined");

/**
 * The action the host of a game issues when a peer goes from it, from that
 * peer: once the peer has left with `leave` and its last actions are on the
 * turns, after them, with `vanished: false`; or once it got nowhere for
 * `awayFor`, comes in again under its name after a crash, or its host shut
 * the game to others, with `vanished: true`. A handler of the game takes the
 * player's things away there, or puts a bot in its place. The host issues it
 * only for a game that handles it, for a peer that came into its game, not
 * to watch, whether the game handles `Session.Joined` too or not, and no
 * other peer can issue it.
 *
 * @category Actions
 */
export const Left = Action.define("arcadekit/Session.Left", {
  payload: Schema.Struct({
    /** Whether the peer went without leaving: it got nowhere for too long. */
    vanished: Schema.Boolean,
  }),
});

/**
 * The action the host of a game begun from a save, with `Session.alone` or
 * `Session.host`, issues from itself on its first tick, before its own
 * `Session.Joined`. The save holds the players of the game it was taken in,
 * and none of them is in this one yet: a handler of the game takes their
 * things away there, as on `Session.Left`, vanished, and each that comes in
 * again is a newcomer.
 *
 *   Action.handler(Session.Resumed, function* () { ... })
 *
 * The host issues it only for a game that handles it, whether its player
 * plays or not, on the turn every peer runs, so a recording plays it back. A
 * game begun with no save hears none, and so does a peer that joins, which
 * is sent a save but not begun from one. No other peer can issue it: the
 * host drops one that comes in a peer's actions, and a session drops one its
 * own player issues.
 *
 * @category Actions
 */
export const Resumed = Action.define("arcadekit/Session.Resumed");

/**
 * What the host of a game asks of a peer that comes to it, `hello`, and what
 * it may refuse it with, `refusal`, as `Session.entry` makes them. The host
 * and every peer that joins it give the same one.
 *
 * @typeParam Hello What a peer says as it asks to come in.
 * @typeParam Refusal What the host may refuse it with.
 * @category Models
 */
export interface Entry<Hello = undefined, Refusal = never> {
  /** Checks what a peer says as it asks, and converts it to and from JSON. */
  readonly hello: Schema.Codec<Hello, unknown>;
  /** Checks a refusal, and converts it to and from JSON. */
  readonly refusal: Schema.Codec<Refusal, unknown>;
}

/**
 * Describes what the host of a game asks of a peer that comes to it, and
 * what it may refuse it with, for the host's `admit` and for `Session.join`.
 * Only a game that asks something of a newcomer, or refuses one with errors
 * of its own, needs one.
 *
 *   const Entry = Session.entry({
 *     hello: Schema.Struct({ ticket: Schema.String }),
 *     refusal: Schema.Union([Full, Banned]),
 *   })
 *
 * Without `hello` a peer says nothing as it asks, and without `refusal` the
 * host's `admit` can't refuse it. Each goes over the wire in its JSON form,
 * in a frame a relay takes: a hello takes about 61,400 bytes at most, less
 * what the game's `alike` takes, and a refusal 61,419. `Session.join` dies
 * before it asks with a longer hello. The host refuses with no reason a peer
 * whose refusal is longer, and its tick dies once it has answered the other
 * asks it decided on. Each death says how long the hello or refusal is and
 * the most it may be. Say a ticket, or a code the host looks up.
 *
 * @category Constructors
 */
export function entry<
  H extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  Rf extends Schema.Codec<unknown, unknown> = typeof Schema.Never,
>(options: {
  readonly hello?: H;
  readonly refusal?: Rf;
}): Entry<H["Type"], Rf["Type"]>;
export function entry(options: {
  readonly hello?: Schema.Codec<unknown, unknown>;
  readonly refusal?: Schema.Codec<unknown, unknown>;
}): Entry<unknown, unknown> {
  return {
    hello: Schema.toCodecJson(options.hello ?? Schema.Undefined),
    refusal: Schema.toCodecJson(options.refusal ?? Schema.Never),
  };
}

/**
 * A peer that asks the host of a game to let it in, as the host's `admit`
 * is told of it.
 *
 * @typeParam Hello What it said as it asked, as the entry describes it.
 * @typeParam E What a tick of the host's app can fail with.
 * @typeParam HU The actions the host's handlers accept.
 * @category Models
 */
export interface Asking<Hello = undefined, E = never, HU = never> {
  /** The peer's name, which the room vouches for. */
  readonly peer: string;
  /** What it said as it asked, as `entry.hello` describes it. */
  readonly hello: Hello;
  /** Whether it comes to watch: it is in the game for nobody. */
  readonly watch: boolean;
  /** The host's app, to read its world: the round may have begun. */
  readonly app: App.Steered<E, HU>;
}

/**
 * Options for a game a host begins alone: how it starts, as `App.make` takes
 * it, the host's name, how many ticks a second, and whether its player
 * plays.
 *
 * @category Options
 */
export interface AloneOptions<
  SV extends Save.Save | undefined = undefined,
> extends App.StartOptions<SV> {
  /**
   * The host's name: the `from` of what its player issues, and what its
   * frame and input systems read with `yield* Me`. A room the game is opened
   * on knows the host by it.
   */
  readonly me: string;
  /** The ticks per second the game runs at, as every peer that joins gives it. */
  readonly hz: number;
  /**
   * Whether the host's own player is in the game, `true` by default: it is
   * from the first tick, on which the host issues `Session.Joined` from
   * itself, after `Session.Resumed` for a game begun from a save. A server
   * gives `false`, and is in the game for nobody: what its app issues is
   * dropped.
   */
  readonly plays?: boolean;
}

/**
 * Options for opening a game a host orders to others: the channel of the
 * room it is played on, what the game's data is, how long a peer may get
 * nowhere, and who comes in.
 *
 * @typeParam Hello What a peer says as it asks to come in.
 * @typeParam Refusal What `admit` may refuse it with.
 * @typeParam R What `admit` needs, which opening the game needs in its
 *   place.
 * @category Options
 */
export interface OpenOptions<
  Hello = undefined,
  Refusal = never,
  R = never,
  E = never,
  HU = never,
> {
  /**
   * The name of the channel of the room the game is played on, the same on
   * the host and every peer that joins it. It takes 1,024 bytes at most, so
   * that a relay takes each frame said on it.
   */
  readonly channel: string;
  /**
   * What the game's data is, as `Options.alike` says. A peer that joins with
   * another is refused with `Drift.Unlike`. It goes in a frame beside the
   * host's name, so that a relay takes it: it takes about 61,400 bytes at
   * most, less what the name takes.
   */
  readonly alike?: string;
  /**
   * How long, in milliseconds of the host's ticks, a peer in its game may
   * get nowhere before the host issues `Session.Left` from it, vanished, and
   * forgets it: say nothing, or have no more of its save, a window of 16
   * pieces, or of the turns. 60,000 by default. A peer says how far it has
   * the turns once a second however little it plays, so one that gets
   * nowhere has gone. One that was away for less than `awayFor` less a
   * second and a trip there and back catches up when it is back, and one
   * that was coming in, less two trips there and back: give it more than
   * that, or the host forgets peers that are there.
   *
   * It is also how long the host waits for a peer that asks to come in and
   * stops asking before it interrupts `admit` for it, and how long it
   * remembers a refusal after it last heard the ask.
   */
  readonly awayFor?: number;
  /**
   * What the host asks of a peer that comes, and what it may refuse it with.
   * Without it a peer says nothing as it asks, and `admit` can't refuse it.
   */
  readonly entry?: Entry<Hello, Refusal>;
  /**
   * Decides whether to let in a peer that asks: it succeeds to let it in,
   * and fails with what `entry.refusal` describes to refuse it. The refusal
   * goes to that peer alone, whose `Session.join` fails with
   * `Session.JoinRefused`. Without it, every peer that asks comes in.
   *
   * It runs beside the host's ticks, outside the game, and may take its
   * time and do what the game's handlers can't, such as ask a matchmaker
   * about a ticket. No tick waits for it. The host runs one at a time for a
   * name, and one a second at most for a name however often it asks, and
   * issues `Session.Joined` on the first tick after it succeeds. A peer that
   * is refused may ask again. A refused peer leaves nothing in the game or
   * its recordings.
   *
   * The peer asks again once a second with the same ask while it runs, and
   * the host answers each that it is there, so the peer waits as long as it
   * takes. The host answers a copy of an ask it decided on as it did, and
   * runs it once: the same refusal, until it has heard none for `awayFor`.
   * It says its last answer again, unasked, to a peer that is back on its
   * channel and isn't in its game, since the one before may be lost with
   * what was on its way.
   * Once the peer has stopped asking for `awayFor`, as a join that is
   * interrupted stops at once, the host interrupts it and forgets the ask,
   * and the name is free on the tick after it has ended. One the game made
   * uninterruptible ends when it returns, and an ask of its name waits until
   * then: one that never returns holds its name for good. One that lets in a
   * peer that stopped asking just before comes in all the same: the host
   * issues `Session.Joined` from it, then `Session.Left`, vanished, within
   * `awayFor`.
   *
   * One that dies refuses the peer with no reason, a `Session.JoinRefused`
   * whose `refusal` is undefined, and the host logs the defect. One that
   * runs as the host shuts its game is interrupted.
   */
  readonly admit?: (
    asking: Asking<NoInfer<Hello>, E, HU>
  ) => Effect.Effect<void, NoInfer<Refusal>, R>;
}

/**
 * Options for the host of a game made for its room: how its game starts, as
 * `App.make` takes it, how many ticks a second, whether its player plays,
 * and what opening the game takes, as `Session.alone` and `open` take them.
 *
 * @typeParam Hello What a peer says as it asks to come in.
 * @typeParam Refusal What `admit` may refuse it with.
 * @typeParam R What `admit` needs, which `Session.host` needs in its place.
 * @category Options
 */
export interface HostOptions<
  SV extends Save.Save | undefined = undefined,
  Hello = undefined,
  Refusal = never,
  R = never,
  E = never,
  HU = never,
>
  extends App.StartOptions<SV>, OpenOptions<Hello, Refusal, R, E, HU> {
  /** The ticks per second the game runs at, as every peer that joins gives it. */
  readonly hz: number;
  /** Whether the host's own player is in the game, as `AloneOptions.plays` says. */
  readonly plays?: boolean;
}

/**
 * The connection of the host of a game, which `Session.alone` begins with no
 * room and `Session.host` begins open on one: what a driver steps, and the
 * door the game opens to others by, and shuts again. The app is the same
 * object open or alone, and the game goes on through both: the same world,
 * the same entities, and its ticks counted on.
 *
 *   const live = yield* Session.alone(Arena, { me: "ada", hz: 30 }).pipe(Seed.withSeed(1))
 *   yield* live.open(room, { channel: "arena" })  // a friend may come in
 *   yield* live.shut                              // alone again
 *
 * Alone, it is a host with nobody else in its game: `peers` is its own
 * player, `waitingFor` and `away` are empty, every tick is `confirmed`, and
 * `stats` count nothing of others.
 *
 * What uses the game's channel, or changes it, takes its turn, one at a
 * time: a tick open to others, and an `open`, a `shut`, a `leave` or a
 * `close` called between ticks or from another fiber, as a page's button
 * is. Each waits for the one before it, a tick in flight among them, and
 * returns once done: when `open` returns, the game is open, and when `shut`
 * returns, it is shut. One of those four interrupted as it waits for its
 * turn does nothing, and once it has its turn it runs whole.
 *
 * The game's own code, a handler or a system, can't wait for a turn, and an
 * `open` or a `shut` it calls uses no channel: it returns at once, and says
 * where the game is to be, which `room` shows from then. The
 * game's ticks make it so. A tick that begins with the game open to others,
 * or to be, has the turn, and makes what its own code asks as it ends. A
 * tick that begins with the game played alone, and to stay so, uses no
 * channel and waits for no turn: what its own code asks, as what a frame
 * drawn between ticks asks, the next tick makes before it runs, at the
 * latest. Another call's turn shuts what is to be shut as it ends, and
 * opens nothing the game's own code asked for. A `leave` or a `close` that
 * the game's own code calls runs at once, in the app's run. The `leave`
 * ends the game there, and its farewell goes once the tick it is called in
 * has run, after that tick's turn. The `close` closes the connection there:
 * the tick it is called in dies of it when the game is open to others, or
 * is to be, and each tick after it dies.
 *
 * @typeParam E What a tick of its app can fail with.
 * @typeParam HU The actions its handlers accept.
 * @typeParam X What else its tick can fail with: `Room.Closed`, for a game
 *   `Session.host` made for its room.
 * @category Models
 */
export interface Hosting<E = never, HU = never, X = never> extends Omit<
  Connected<E, HU>,
  "tick"
> {
  /**
   * Hands the game what arrived on its channel, if it is open, runs its
   * tick, and sends what it produced, as a host's tick does. It succeeds
   * with true once the tick ran, and with false once its player left. It
   * fails with what a tick of its app fails with, with `Save.Refused` when a
   * peer comes in and the game can't be saved for it, and, for a game
   * `Session.host` made, with `Room.Closed` once the room it is open on
   * closes for good. A host waits for nobody and never drifts, and a room
   * that closes for good under a game `Session.alone` began leaves it alone:
   * none of that fails its tick.
   */
  readonly tick: () => Effect.Effect<boolean, E | Save.Refused | X>;
  /**
   * The room the game is open to others on, or undefined while it is played
   * alone: before `open`, after `shut` and `close`, and, for a game
   * `Session.alone` began, once the room it was open on closed for good. A
   * page reads it between ticks, to offer to invite a friend, or to close
   * the party.
   *
   *   live.room === undefined ? "Invite a friend" : "Close the party"
   *
   * It says where the game is to be: once each call has returned, where it
   * is. An `open` or a `shut` that a handler or a system calls shows in it
   * at once, though the game's ticks make it so: the tick it is called in
   * as it ends, or the next before it runs.
   */
  readonly room: Room.Room | undefined;
  /**
   * Opens the game to others on a channel of `room`, which it opens. From
   * then on every peer that asks comes in with `Session.join`, as into any
   * game a host orders, as `admit` says, with a save of the game as it is
   * then: the app goes on as it was, and `open` saves and loads nothing. It
   * says nothing until a peer asks, and a peer that asked before comes in
   * as soon as its join hears the channel open: it asks at once, and the
   * host lets it in on the tick it hears it, as `admit` says.
   *
   *   yield* live.open(room, { channel: "party" })
   *
   * The game is open on `room` until `shut`, and the room must last as long:
   * a tick after the room is let go dies, as its channel's calls do. A party
   * shorter than the game shuts before its room goes.
   *
   *   yield* Effect.scoped(
   *     Effect.gen(function* () {
   *       const room = yield* Room.join({ relay, room: "blue", me: "ada" })
   *       yield* live.open(room, { channel: "party" })
   *       yield* partyIsOver  // the page's "Close the party"
   *       yield* live.shut    // before the room goes
   *     })
   *   )
   *
   * Once the room's socket closes for good, a game `Session.alone` began
   * goes on alone: the tick that finds it lets go of every peer, as `shut`
   * does, saying nothing, and closes the channel, and the game may be opened
   * again, on another room. A game `Session.host` made fails its tick with
   * `Room.Closed` then, on its first room and on each it is opened on later:
   * `shut` lets it go on alone.
   *
   * Called between ticks or from another fiber, it waits for its turn, and
   * returns once the game is open. Called from a handler or a system, it
   * returns at once, and opens nothing itself. Called in a tick played
   * alone, or in a frame, the game opens before its next tick runs. Called
   * after a `shut` in a tick of a game open to others, it opens as that tick
   * ends, after the shut: a handler moves the party to another channel or
   * room so, in one tick.
   *
   * **Gotchas**
   *
   * - It dies when `room.me` isn't the name the game was begun with, `me`:
   *   the room carries the host's actions under the room's name.
   * - It dies when the channel's name takes more than 1,024 bytes, and when
   *   its `alike` makes what it says it was made with take more than a
   *   frame, about 61,400 bytes less what `me` takes, as `Session.host`
   *   does.
   * - It dies on a game that is open already, or is to be, as `room` says
   *   when it is called and again when its turn comes; on a connection that
   *   was closed; and on a game its player left with `leave`, which nobody
   *   can come into.
   * - One that a handler or a system calls opens the channel later, and the
   *   tick that opens it dies when the room can't: it has a channel of that
   *   name open already, say, which the call couldn't know. That is the tick
   *   it was called in, as it ends, or the next, before it runs. The game
   *   goes on alone after, and may be opened again.
   * - Its player's action too large for a turn alone, more than 61,374
   *   bytes with its name, kills the tick it lands on once the game is open:
   *   one issued since it opened, or one issued alone that no tick played
   *   alone ran before it opened.
   */
  readonly open: <Hello = undefined, Refusal = never, R = never>(
    room: Room.Room,
    options: OpenOptions<Hello, Refusal, R, E, HU>
  ) => Effect.Effect<void, never, R>;
  /**
   * Shuts the game to others, and goes on alone: it tells each peer in its
   * game that it no longer counts it, as the host's `leave` does, and issues
   * `Session.Left` from each, vanished, on its next tick, for a game that
   * handles it. It refuses with no reason each peer that asks, and closes
   * the channel, so the others on the room hear that it went from it. Then
   * the game may be opened again, on the same room or another. Shutting a
   * game played alone does nothing.
   *
   *   yield* live.shut
   *
   * Each peer runs every turn the host sent before the farewell, its ticks
   * succeeding, and stands on the tick the farewell names, with the host's
   * world there, as after the host's `leave`. Its tick after that fails with
   * `Session.Dropped`. As after `leave`, a peer that is leaving itself stops
   * where it is, and one that lost a turn for good ends short of it, as
   * `Session.Dropped` says. One that is cut off as the game is shut, or whose
   * channel says the host went before the farewell arrives, fails with
   * `Session.AwayTooLong` after its `awayFor` instead.
   *
   * Called between ticks or from another fiber, it waits for its turn, and
   * returns once the game is shut: the channel is closed whatever the farewell
   * met on its way, a room let go or closed for good among it, and the room may
   * be let go then, which sends what was said first. Called from a handler or a
   * system, it returns at once, `room` is undefined from then, and the game
   * shuts as the tick ends: the tick sends all it made, then the farewell.
   * Called from a frame drawn between ticks, it shuts before the next tick
   * runs, at the latest. A `shut` after an `open` in one tick undoes it, and
   * nothing opens.
   *
   * **Gotchas**
   *
   * - A handler or a system that shuts the game must not let its room go in
   *   the same tick: the game shuts only as the tick ends, and the tick dies
   *   when it sends on the channel then, as any channel used after its room
   *   is let go does. The game is shut all the same, and may be opened
   *   again.
   */
  readonly shut: Effect.Effect<void>;
}

/**
 * Begins a game a host orders, with no room, and returns the connection a
 * driver steps: its player plays it alone until `open` lets others in. It
 * opens no channel and says nothing. The game is the one `Session.host`
 * begins, with the same plugin and handlers: the host issues
 * `Session.Joined` from itself on its first tick, and its player's actions
 * go on its ticks as with others.
 *
 *   const live = yield* Session.alone(Arena, { me: "ada", hz: 30 }).pipe(Seed.withSeed(1))
 *   yield* Driver.frames(live)
 *   // later, from the page's "Invite a friend"
 *   yield* live.open(room, { channel: "arena" })
 *
 * A tick played alone puts all its player issued on that tick, however
 * much, where a host open to others puts on the next ticks what a turn
 * can't carry. It runs the app's tick, and makes no turn and measures
 * nothing for one: it costs what a tick of `App.make`'s app costs, and a
 * few per cent more. On the machine it was measured on, a game of 1,000
 * entities, two systems and an action from its player on each tick took
 * 35.5 µs a tick alone, 34.5 µs under `App.make`, and 92 µs open with
 * nobody in. A game that is never opened to others is simpler with
 * `Driver.run(game)`.
 *
 * It fails as `App.make` fails.
 *
 * **Gotchas**
 *
 * - The Effect it returns dies when its `hz` isn't a finite number above 0,
 *   and when it is given no seed and no save.
 * - A tick played alone runs an action of any size that its player issued
 *   before it. Once the game is open, one too large for a turn alone, more
 *   than 61,374 bytes with its name, kills the tick it lands on, as on
 *   `Session.host`'s: one issued since it opened, or one issued alone that
 *   no tick played alone ran before `open`.
 *
 * @category Running
 */
export const alone = <
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
>(
  game: App.Game<S, H, P>,
  options: AloneOptions<SV>
): Effect.Effect<
  Hosting<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P> | Scope.Scope
> =>
  Effect.map(
    begin("Session.alone", game, options, false),
    // A host waits for nobody and never drifts, and a game begun alone goes
    // on alone when its room closes for good: its tick fails with none of
    // what a connection's does but its app's and a save's.
    (live): Hosting<App.TickError<S, P>, App.AllHandlers<H, P>> =>
      live as Hosting<App.TickError<S, P>, App.AllHandlers<H, P>>
  );

/**
 * Begins the game a host orders, alone, as `maker`, and returns its
 * connection. A game made `forGood` for its room fails with `Room.Closed`
 * once that room closes for good: any other goes on alone.
 */
const begin = <
  S extends App.Systems,
  H extends App.Handlers,
  P extends App.Plugins,
  SV extends Save.Save | undefined,
>(
  maker: string,
  game: App.Game<S, H, P>,
  options: AloneOptions<SV>,
  forGood: boolean
): Effect.Effect<
  Host<App.TickError<S, P>, App.AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P> | Scope.Scope
> =>
  Effect.gen(function* () {
    type E = App.TickError<S, P>;
    type HU = App.AllHandlers<H, P>;
    const { hz, me } = options;
    yield* hertz(hz);
    // What the host's player issued and has not put on a tick yet.
    const issued: Message.Issued[] = [];
    const defined = defines(game);
    // Nothing an interruption could slip between the app and its closing:
    // the app is made as interruptibly as the caller runs, and its close is
    // the connection's before anything can interrupt it.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const reins = yield* restore(
          seeded(
            maker,
            options,
            App.steer(game, {
              ...options,
              issued: (name, payload) => {
                issued.push({ name, payload });
              },
            })
          )
        );
        const hosted = order(reins, issued, {
          me,
          hz,
          plays: options.plays ?? true,
          handles: new Set(handledBy(game)),
          resumed: options.save !== undefined,
        });
        const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
        const door = <Hello, Refusal, R>(
          opening: OpenOptions<Hello, Refusal, R, E, HU>
        ): Effect.Effect<Door, never, R> =>
          Effect.gen(function* () {
            const { admit, alike, channel, entry: given } = opening;
            yield* relayed(channel);
            const made: Message.Made = {
              ...(alike === undefined ? {} : { alike }),
              game: defined,
              hz,
              host: me,
            };
            // What it was made with, as it answers a peer that asks.
            yield* fitting(alike, [madeLength(made)]);
            const services = yield* Effect.context<R>();
            return {
              made,
              awayFor: opening.awayFor ?? 60_000,
              hello:
                given === undefined
                  ? undefined
                  : (said) =>
                      Schema.decodeUnknownExit(
                        Schema.fromJsonString(given.hello)
                      )(
                        said === undefined
                          ? undefined
                          : new TextDecoder().decode(said)
                      ),
              refusal:
                given === undefined
                  ? undefined
                  : (refusal) =>
                      Schema.encodeUnknownExit(given.refusal)(refusal),
              admit:
                admit === undefined
                  ? undefined
                  : ({ hello, peer, watch }) =>
                      Effect.exit(
                        Effect.provideContext(
                          admit({
                            peer,
                            hello: hello as Hello,
                            watch,
                            app: reins.app,
                          }),
                          services
                        ).pipe(
                          // The peer is refused with no reason, and the
                          // defect is the game's to see.
                          Effect.tapCause((cause) =>
                            Cause.hasDies(cause)
                              ? Effect.logError(
                                  `The host's admit died deciding on "${peer}", which is refused`,
                                  cause
                                )
                              : Effect.void
                          )
                        )
                      ),
              fork: (effect) => Effect.forkIn(effect, scope),
            };
          });
        return yield* hosting(hosted, scope, door, forGood);
      })
    );
  });

/**
 * Begins a game this peer orders, its host, on a channel of a room it opens,
 * and returns the connection a driver steps: the one `Session.alone`
 * returns, opened at once on `room`, which may be shut, played alone, and
 * opened again. Every other peer comes into it with `Session.join`,
 * whenever it likes. `me` is `room.me`. Made for its room, its tick fails
 * with `Room.Closed` once the room it is open on closes for good, this one
 * or one it is opened on later, where a game begun alone goes on alone.
 *
 *   const live = yield* Session.host(Arena, room, { channel: "arena", hz: 30 })
 *     .pipe(Seed.withSeed(1))
 *   yield* Driver.frames(live)
 *
 * Each other peer sends the host alone what its player issued. The host puts
 * each action on the next tick it runs, runs it, and sends every peer what
 * the tick held, so a tick it has sent is final. The host never waits, and
 * no peer waits for another: a peer the host doesn't hear from catches up
 * when it is back within the host's `awayFor`, less a second and a trip
 * there and back, and what its player did meanwhile lands on later ticks.
 *
 * When `admit` lets a peer in, the host issues `Session.Joined` from it on
 * its next tick, takes a save of its game after that tick, and sends it to
 * that peer alone, in pieces of one frame each, then every turn after it. The
 * pieces go no more than 16 frames ahead of what the peer says it has, so
 * that a save of megabytes doesn't fill the relay at once. One save serves
 * every peer that came in on that tick, and the host keeps it until each has
 * it, or is gone. A peer that comes in again under its name, after a crash,
 * goes first: the host issues `Session.Left` from it, vanished, then
 * `Session.Joined`.
 *
 * Each frame it says is 61,440 bytes at most, so that a relay takes it. A
 * turn carries up to 61,374 bytes of actions, each reckoned as it takes on a
 * turn of its own, so a turn of many small actions, which write their names
 * once, carries fewer. It carries what fits of what came, a share for each
 * peer with something waiting, and the rest goes on the next ticks, each
 * peer's in the order it issued it. It holds 16 frames at most of what one
 * peer sent that isn't on a turn yet, whatever order it arrives in, and
 * takes no more from that peer past it.
 *
 * It fails as `App.make` fails, and needs what `admit` needs.
 *
 * **Gotchas**
 *
 * - The Effect it returns dies when its `hz` isn't a finite number above 0,
 *   when its channel's name takes more than 1,024 bytes, and when its
 *   `alike` makes what it says it was made with take more than a frame:
 *   about 61,400 bytes, less what its name takes. On all but `hz`, it has
 *   made its app, and closes it as it dies.
 * - Its tick dies when its player issues an action too large for a turn
 *   alone, more than 61,374 bytes with its name, and puts nothing of it on a
 *   turn.
 * - A peer that comes in costs the host a save of its game, on the tick
 *   after its `Session.Joined`, and the host's tick fails with
 *   `Save.Refused` when the game can't be saved.
 * - The host keeps the turns a peer in its game hasn't said it has, for
 *   (ceil(P / 16) + 1) times `awayFor` at most, where P is the pieces its
 *   save takes: the peer has a window of 16 more pieces within each
 *   `awayFor` as it loads, then the turns within `awayFor`, or it goes. It
 *   sends one peer the window of its save again once a second at most, so a
 *   peer that gets nowhere is sent 2 + `awayFor` / 1000 windows of 16 frames
 *   at most before it goes.
 * - Its tick dies when `admit` refuses a peer with what takes more than a
 *   frame, 61,419 bytes in its JSON form, and says the peer and the size.
 *   It refuses that peer with no reason, and answers the other asks it
 *   decided on that tick, before it dies.
 *
 * @category Running
 */
export const host = <
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
  Hello = undefined,
  Refusal = never,
  R = never,
>(
  game: App.Game<S, H, P>,
  room: Room.Room,
  options: HostOptions<
    SV,
    Hello,
    Refusal,
    R,
    App.TickError<S, P>,
    App.AllHandlers<H, P>
  >
): Effect.Effect<
  Hosting<App.TickError<S, P>, App.AllHandlers<H, P>, Room.Closed>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P> | Scope.Scope | R
> =>
  Effect.gen(function* () {
    const live = yield* begin(
      "Session.host",
      game,
      { ...options, me: room.me },
      true
    );
    yield* Effect.onError(live.open(room, options), () => live.close);
    // A host waits for nobody and never drifts: its tick fails with its
    // app's and a save's, and with Room.Closed, made for its room as it is.
    return live as Hosting<
      App.TickError<S, P>,
      App.AllHandlers<H, P>,
      Room.Closed
    >;
  });

/**
 * Options for a peer that joins a game a host orders: the channel, the host,
 * and what the game is, as the host gives them, and how much its app checks
 * of itself, as `App.make` takes it.
 *
 * @typeParam Hello What it says as it asks to come in.
 * @typeParam Refusal What the host may refuse it with.
 * @category Options
 */
export interface JoinOptions<Hello = undefined, Refusal = never> extends Omit<
  App.StartOptions,
  "save"
> {
  /** The name of the channel the host plays on. */
  readonly channel: string;
  /** The host's name in the room. */
  readonly host: string;
  /** The ticks per second the game runs at, as the host gives it. */
  readonly hz: number;
  /**
   * What the game's data is, as the host gives it. It goes in its ask beside
   * its hello, which has what it doesn't take, and takes as many bytes at
   * most as the host's.
   */
  readonly alike?: string;
  /** The host's entry, if it has one. */
  readonly entry?: Entry<Hello, Refusal>;
  /**
   * What it says as it asks to come in, as `entry.hello` describes it. It
   * takes none without an entry.
   */
  readonly hello?: NoInfer<Hello>;
  /**
   * Whether it comes to watch: it is sent the save and every turn, and is
   * in the game for nobody. The host issues no `Session.Joined` and no
   * `Session.Left` from it, and what its app issues is dropped, applied
   * nowhere: its `enqueue` succeeds all the same.
   */
  readonly watch?: boolean;
  /**
   * How many ticks it may run past the first turn of its host's it is
   * missing, with what its own player issued for them, so that its player
   * sees each of its moves on the next tick. 8 by default, which puts each
   * move on the tick it names while its words and its host's turns take 8
   * ticks or less there and back, from the tick each is sent on to the tick
   * the other end reads it: 267 ms at 30 ticks a second. The slowest trip
   * counts, not the average. It is also the furthest a turn sends it back,
   * and the most moments it keeps for that, whatever order the turns come
   * in. With 0 it runs only the turns its host sent, captures nothing and
   * never goes back. A watcher runs only those, whatever it is given.
   */
  readonly ahead?: number;
  /**
   * How long, in milliseconds, it waits for its host: for a word as it
   * asks, which the host says once a second, for the next piece of its
   * save, and, once it is in, while its host is away. 60,000 by default.
   * Give it more than a second and a trip there and back.
   */
  readonly awayFor?: number;
}

/** What `Session.join` takes but its options: a `hello` when the entry asks one. */
type Greeting<Hello> = undefined extends Hello
  ? unknown
  : { readonly hello: NoInfer<Hello> };

/**
 * Joins a game a host orders, on a channel of a room it opens, and returns
 * the connection a driver steps once it is in. `me` is `room.me`.
 *
 *   const live = yield* Session.join(Arena, room, { channel: "arena", host: "server", hz: 30 })
 *   yield* Driver.frames(live)
 *
 * It asks the host to let it in, the same ask once a second until its save
 * comes, and the host answers each while it decides. Once the host's
 * `admit` lets it in, the host issues `Session.Joined` from it and sends it
 * a save of the game from after that tick, in pieces, then every turn. It
 * makes its app from the save and succeeds once it is loaded, with its host
 * on the channel. Its recordings begin from that save. Interrupted, it asks
 * no more at once.
 *
 * Then it sends its host alone what its player issued: no more than 16
 * frames of what it hasn't found on a turn, more as it finds them, and all
 * of it again when its host comes back to the channel, or a second after its
 * host's turns last carried any of it. It says how far it has the turns once
 * a second, whatever its player issues.
 *
 * It runs up to `ahead` ticks past the first turn of its host's it is
 * missing, 8 by default, with what its own player issued for them, so that
 * its player sees each of its moves on the next tick, as with one player. It
 * names to its host the tick it applied each action on, and leads its host
 * by as many ticks as its words take to arrive and one more, as its host
 * says how early they come, so that its host puts each action on the tick
 * it named. It runs one tick a `tick` as a rule, two or more while it gains
 * a lead, none on every other one while it gives one up, and four at most,
 * its host's turns first. A turn that holds what it didn't run that tick
 * with, another player's move most often, sends it back to before that
 * tick, and it runs the ticks since again, as a session every peer orders
 * does. When its words and its host's turns take more than `ahead` ticks
 * there and back, from the tick each is sent on to the tick the other end
 * reads it, its moves come too late for the ticks it named: its host puts
 * each on the next tick it runs, and the peer goes back for it. The slowest
 * trip counts: over a wire that held each frame 1 to 6 ticks at random, 487
 * to 509 of 600 moves came too late. A recording of it holds its host's
 * turns up to `confirmed`, and its own guesses past it, as it ran them, and
 * plays back alone with `Replay.verify`.
 *
 * With `ahead: 0` it runs no tick the host hasn't sent, so its player sees a
 * move once the host has sent it back, and runs on each `tick` four at most
 * of the turns it has: one in step, two or three a frame or two late, four
 * for each the host runs when far behind, drawing its frames all the while.
 * Its `lead` is 0 either way, so a driver never slows it down. A world whose
 * hash differs from its host's at a tick it is sure of, by `confirmed`,
 * stops it with `Drift.Drifted`, and its host is gone when its tick fails
 * with `Session.Dropped` or `Session.AwayTooLong`.
 *
 * It fails with `Session.JoinRefused` when the host refuses it, with
 * `Drift.Unlike` when the host's game is another, runs at another `hz` or
 * with another `alike`, or when the peer it asked isn't the host, with
 * `Session.AwayTooLong` when the host says nothing and no piece comes for
 * `awayFor`, with `Session.Dropped` when the host let it in and let it go
 * before its save came, or left its game before it was in, and with
 * `Save.LoadRefused` when the save doesn't load. It fails as `App.make` does
 * too.
 *
 * **Gotchas**
 *
 * - The Effect it returns dies when its `hz` isn't a finite number above 0,
 *   when its `ahead` isn't a whole number of ticks, 0 or more, when its
 *   channel's name takes more than 1,024 bytes, and, before it sends
 *   anything, when its `alike` makes its ask, or what it says it was made
 *   with, take more than a frame, about 61,400 bytes less what its host's
 *   name takes, and when its hello makes an ask of more than a frame: about
 *   61,400 bytes in its JSON form, less what `alike` takes.
 * - Its tick dies when its player issues an action too large for a turn
 *   alone, and sends nothing of it.
 * - A peer that runs ahead captures its game before each tick it runs
 *   without its host's turn, and runs ticks again when it goes back, as a
 *   session every peer orders does. Its tick fails with `Save.Refused` on a
 *   game a save can't capture, and a game that reads what a save doesn't
 *   hold runs again otherwise and stops it with `Drift.Drifted`:
 *   `Session.syncTest` finds such a tick. Join such a game with `ahead: 0`,
 *   and one whose tick costs too much to run several times a frame.
 * - It waits on the clock for the host's answer and the save, so a test that
 *   joins with a `TestClock` moves the clock while the host ticks.
 *
 * @category Running
 */
export const join = <
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  Hello = undefined,
  Refusal = never,
>(
  game: App.Game<S, H, P>,
  room: Room.Room,
  options: JoinOptions<Hello, Refusal> & Greeting<Hello>
): Effect.Effect<
  Connected<App.TickError<S, P>, App.AllHandlers<H, P>, Dropped>,
  | JoinRefused<Refusal>
  | Drift.Unlike
  | AwayTooLong
  | Dropped
  | Save.LoadRefused
  | Room.Closed
  | Plugin.ErrorOf<P[number]>,
  App.External<S, H, P> | Scope.Scope
> =>
  Effect.gen(function* () {
    const { channel, host: by, hz } = options;
    yield* within(channel, hz);
    const ahead = options.ahead ?? 8;
    if (!Number.isSafeInteger(ahead) || ahead < 0) {
      return yield* Effect.die(
        new Error(
          `How far a peer of a host runs ahead is a whole number of ticks, 0 or more, and this one is ${ahead}.`
        )
      );
    }
    const awayFor = options.awayFor ?? 60_000;
    const { entry: given } = options;
    const made: Message.Made = {
      ...(options.alike === undefined ? {} : { alike: options.alike }),
      game: defines(game),
      hz,
      host: by,
    };
    const hello =
      given === undefined
        ? undefined
        : new TextEncoder().encode(
            yield* Effect.orDie(
              Schema.encodeUnknownEffect(Schema.fromJsonString(given.hello))(
                options.hello
              )
            )
          );
    const bare: Message.Ask = {
      // A number of its own for this ask, which a crash doesn't repeat.
      id: yield* Random.nextIntBetween(0, 2_147_483_647),
      game: made.game,
      hz,
      ...(made.alike === undefined ? {} : { alike: made.alike }),
      ...(options.watch === true ? { watch: true as const } : {}),
    };
    // Its ask, and what it was made with, as it answers a peer that asks.
    yield* fitting(options.alike, [
      askLength({ ...bare, id: MOST_ID }),
      madeLength(made),
    ]);
    const ask: Message.Ask = {
      ...bare,
      ...(hello === undefined ? {} : { hello }),
    };
    yield* fits(room.me, ask);
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    // The channel closes when joining fails, or is interrupted.
    return yield* Effect.onExit(
      Effect.gen(function* () {
        const opened = yield* Scope.provide(room.channel(channel), scope);
        const loaded = yield* asking(opened, ask, {
          me: room.me,
          host: by,
          made,
          awayFor,
          refusal: (said) =>
            given === undefined
              ? undefined
              : Exit.match(Schema.decodeUnknownExit(given.refusal)(said), {
                  onFailure: () => undefined,
                  onSuccess: (refusal) => refusal,
                }),
        });
        const issued: Message.Issued[] = [];
        const reins = yield* App.steer(game, {
          ...(options.hashEvery === undefined
            ? {}
            : { hashEvery: options.hashEvery }),
          ...(options.verifyFrames === undefined
            ? {}
            : { verifyFrames: options.verifyFrames }),
          save: loaded.save,
          me: room.me,
          issued: (name, payload) => {
            issued.push({ name, payload });
          },
        });
        return yield* Effect.onError(
          Effect.gen(function* () {
            const { session, wire } = follow(reins, issued, {
              me: room.me,
              host: by,
              id: ask.id,
              made,
              watch: options.watch ?? false,
              ahead,
              handles: new Set(handledBy(game)),
              turns: loaded.turns,
            });
            // Run before the channel closes, since it was added after it
            // opened.
            yield* Scope.addFinalizer(scope, session.close);
            return yield* link(session, wire, opened, scope, awayFor);
          }),
          () => reins.close
        );
      }),
      (exit) => (Exit.isFailure(exit) ? Scope.close(scope, exit) : Effect.void)
    );
  });

/**
 * Dies when a game a host orders can't be played on `channel`: a name of
 * more than `CHANNEL` bytes, which a relay takes no frame on.
 */
const relayed = (channel: string): Effect.Effect<void> =>
  Effect.suspend(() => {
    const length = overlong(channel);
    return length === undefined
      ? Effect.void
      : Effect.die(
          new Error(
            `The channel of a game a host orders has a name of ${CHANNEL} bytes at most, so that a relay takes each of its frames, and "${channel.slice(0, 16)}…" takes ${length} bytes. Give it a shorter name.`
          )
        );
  });

/** Dies when `hz` isn't a finite number above 0: no game runs at it. */
const hertz = (hz: number): Effect.Effect<void> =>
  hz > 0 && Number.isFinite(hz)
    ? Effect.void
    : Effect.die(
        new Error(
          `A game's hz is the ticks a second it runs at, more than 0, and this one is ${hz}.`
        )
      );

/** Dies when a game a host orders can't be played on `channel` at `hz`. */
const within = (channel: string, hz: number): Effect.Effect<void> =>
  Effect.andThen(relayed(channel), hertz(hz));

/**
 * Dies when the game's `alike` makes a frame it goes in take more than a
 * frame, `lengths` saying how many bytes each takes with it, and says how
 * long it is and the most it may be.
 */
const fitting = (
  alike: string | undefined,
  lengths: readonly Exit.Exit<number, unknown>[]
): Effect.Effect<void> =>
  Effect.suspend(() => {
    const longest = Math.max(
      0,
      ...lengths.map((length) => (Exit.isSuccess(length) ? length.value : 0))
    );
    if (alike === undefined || longest <= FRAME) {
      return Effect.void;
    }
    const size = new TextEncoder().encode(alike).length;
    return Effect.die(
      new Error(
        `The game's alike takes ${size} bytes, and ${FRAME - (longest - size)} at most, so that a relay takes each frame it goes in. Give it a hash of the game's data, or the id of its build.`
      )
    );
  });

/**
 * The host of a game refused to let this peer in, as `Session.join` fails
 * with: its `admit` failed, or died, or the host shut its game to others
 * as it decided. The host and every other peer of its game go on as
 * before, and the peer may join again.
 *
 * @typeParam E What the host may refuse a peer with, as its entry describes
 *   it.
 * @category Errors
 */
export class JoinRefused<E> extends Data.TaggedError("SessionJoinRefused")<{
  /** The host that refused it. */
  readonly host: string;
  /**
   * Why, as `entry.refusal` describes it. Undefined when the host said no
   * reason this peer's entry reads: its entry is another, it took nothing
   * that this peer said as it asked, or its `admit` died.
   */
  readonly refusal: E | undefined;
}> {
  override get message(): string {
    return `"${this.host}" refused to let this peer into its game${this.refusal === undefined ? ", and said no reason this peer's entry reads" : ""}.`;
  }
}

/**
 * The host of a game no longer counts this peer in it, as the tick of a peer
 * that joined it fails with: it got nowhere for longer than the host's
 * `awayFor`, so the host issued `Session.Left` from it, vanished, or the host
 * ended the game with `leave`, or shut it to others with `shut`.
 * `Session.join` fails with it when the host let the peer in and let it go
 * before its save came. The peer can join again, as a newcomer.
 *
 * The host says it after every turn it sent before, and names the tick it is
 * about to run: its last, as it leaves or shuts. It tells a peer it let go so
 * when it next hears from it. The peer runs every turn before that tick first,
 * its ticks succeeding, and stands on it, its world the host's there: its tick
 * after that fails. A peer let go that never speaks again is told nothing, and
 * runs the host's turns on. A game that handles `Session.Left` ends a peer let
 * go on the turn that holds its going, vanished, which it runs. One that runs
 * ahead goes back to the turns it has: what it guessed past them, and what its
 * player issued that the host put on no turn, never happens. A turn it lacks
 * for good, lost as its socket dropped, ends it on the first tick it is missing
 * the turn for, short of the host's last, once its channel says the host went,
 * or once it was ticked `hz` times after the word: a second of the game,
 * counted in its ticks and not by a clock. Over a carrier that keeps order, as
 * a relay's socket does, every turn sent before the word has come by then, or
 * was lost as the socket dropped. Over one that doesn't, a turn sent before the
 * word that comes after those ticks comes too late: the peer has ended short of
 * the host's last tick, and nothing tells it so. Once it has the word it waits
 * for its host no more, and never fails with `Session.AwayTooLong`.
 *
 * It fails `Session.join` too when the host left its game before the peer
 * was in. A peer takes a host's word that its game is over for the game it
 * asked to come into, so the host of a game that ended begins the next on a
 * channel of another name: a peer that asks into one begun on the same
 * channel may hear the end of the one before, and fail with this.
 *
 * @category Errors
 */
export class Dropped extends Data.TaggedError("SessionDropped")<{
  /** This peer. */
  readonly peer: string;
  /** Its host. */
  readonly host: string;
}> {
  override get message(): string {
    return `"${this.host}" no longer counts "${this.peer}" in its game: it got nowhere for too long, or the host left. Join again with Session.join.`;
  }
}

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
