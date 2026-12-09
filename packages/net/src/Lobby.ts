/**
 * A lobby is where the players of a game a host orders gather between
 * matches: the game's settings, what each player picked and who is ready.
 * It is a plugin of the game, and all it holds is in the game's world, so a
 * save, a recording and a peer that joins have it as they have any state.
 *
 *   const Party = Lobby.plugin({
 *     players: { min: 2, max: 4 },
 *     settings: Schema.Struct({ map: Schema.String }),
 *     pick: Schema.Struct({ hero: Schema.String }),
 *   })
 *   const Arena = App.define({ plugins: [View.plugin, Party, Rules] })
 *
 *   yield* ui.send(Party.Set, { map: "dunes" })
 *   yield* ui.send(Party.Pick, { hero: "knight" })
 *   yield* ui.send(Party.Ready)               // or Party.Begin, at once
 *
 *   // in the game's rules, as the match begins
 *   State.onEnter(Lobby.Phase, "playing", "arena/Spawn", function* () {
 *     const { players, picks, settings } = yield* Singleton.Read(Party.Held)
 *   })
 *   // and as it ends
 *   (yield* State.Setter(Lobby.Phase)).set("gathering")
 *
 * Who is in the lobby is who is in the game: the lobby hears each peer come
 * and go through `Session.Joined` and `Session.Left`, on the same tick on
 * every peer, and hands the game each as an event, `Lobby.Joined` and
 * `Lobby.Left`. A peer that watches, and a server that plays nothing, are in
 * none. A game begun from a save hears `Session.Resumed` on its first tick,
 * and each member the save holds goes, vanished: none is in this game yet.
 *
 * The game gathers in `"gathering"`, the first value of `Lobby.Phase`. A
 * match begins once every member is ready for the settings set last, when
 * `players` lets that many play, or once a member begins it with
 * `Party.Begin`. Each member that plays gives a part of the match's
 * randomness, which the plugin draws and sends for it, and once each that
 * is still in the lobby has, the world's random generator is seeded from
 * those parts and from itself, and the game enters `"playing"`. The game
 * ends a match by entering `"gathering"` again, and the next match is one
 * more change of state.
 */
import * as Action from "arcadekit/Action";
import type * as App from "arcadekit/App";
import type { FieldDef } from "arcadekit/Ecs";
import * as Event from "arcadekit/Event";
import * as Field from "arcadekit/Field";
import * as Plugin from "arcadekit/Plugin";
import { Me, Random, Time } from "arcadekit/Services";
import type { Events, World } from "arcadekit/Services";
import * as Singleton from "arcadekit/Singleton";
import * as State from "arcadekit/State";
import * as System from "arcadekit/System";
import * as View from "arcadekit/View";
import { Effect, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import * as Session from "./Session.ts";
import { add, finish } from "./Util/hash.ts";

/**
 * Where the game is: its players gather in the lobby, or play a match. A
 * game runs its match's systems while it is `"playing"`, spawns the match
 * in a hook of entering it, and ends the match by entering `"gathering"`,
 * as it enters any state:
 *
 *   System.tick("arena/Move", ...).pipe(System.runIf(State.is(Lobby.Phase, "playing")))
 *   (yield* State.Setter(Lobby.Phase)).set("gathering")   // the match is over
 *
 * The lobby asks for `"playing"` itself, at the end of the tick the last
 * part of a match came on, and the game enters it at the start of the next.
 * Coming back to `"gathering"` takes back every member's word that it is
 * ready, keeps the settings, and keeps the picks of those still in the
 * lobby.
 *
 * Every lobby shares it, as it shares `Lobby.Joined` and `Lobby.Left`: each
 * is the same in every game, and a game has one lobby, since the lobby
 * handles `Session.Joined`, which an action has one handler of.
 *
 * @category States
 */
export const Phase = State.define("arcadekit/Lobby.Phase", [
  "gathering",
  "playing",
]);

/**
 * A peer came into the game, as the lobby heard it from `Session.Joined`,
 * on the tick it came in on. It is a member of the lobby from that tick.
 *
 *   for (const { peer } of (yield* Event.Reader(Lobby.Joined)).read()) {
 *     // greet `peer`
 *   }
 *
 * @category Events
 */
export const Joined = Event.define(
  "arcadekit/Lobby.Joined",
  Schema.Struct({ peer: Schema.String })
);

/**
 * A peer went from the game, as the lobby heard it from `Session.Left`: it
 * left, or vanished, as each member the save holds does for a game begun
 * from one, on `Session.Resumed`. It is no member of the lobby from that
 * tick. A player of a match that plays stays one of its players, with its
 * pick, until the match ends: a game takes its things from the match here,
 * or puts a bot in its place. One that goes while the parts come plays no
 * part in the match.
 *
 *   for (const { peer, vanished } of (yield* Event.Reader(Lobby.Left)).read()) {
 *     // a bot plays for `peer`
 *   }
 *
 * @category Events
 */
export const Left = Event.define(
  "arcadekit/Lobby.Left",
  Schema.Struct({ peer: Schema.String, vanished: Schema.Boolean })
);

/**
 * How many peers may play: the fewest and the most, whole numbers from 1.
 *
 *   Lobby.plugin({ players: { min: 2, max: 4 } })
 *
 * @category Models
 */
export interface Players {
  readonly min: number;
  readonly max: number;
}

/**
 * Why the lobby refused an action, or a peer that asked to come in:
 *
 * - `"too few"` or `"too many"`: that many members can't play a match. A
 *   host's `admit` refuses a peer with `"too many"` once the lobby holds
 *   `players.max`, counting each peer it let in that isn't a member yet.
 * - `"no settings"`: nobody has set the settings of a game that takes them.
 * - `"no pick"`: a member hasn't picked, in a game that takes a pick.
 * - `"begun"`: a match has begun, or its parts are being given. A host's
 *   `admit` refuses a peer with it then, with `joinWhilePlaying: false`,
 *   unless it plays the match and comes back.
 * - `"not in the lobby"`: the action came from a peer that isn't a member.
 * - `"not the leader"`: a member that isn't the leader set the settings or
 *   began, with `leader: true`.
 * - `"not asked"`: a part came that the lobby asked nobody for, from a peer
 *   that doesn't play the match or has given one already.
 *
 * A UI hears its player's refusals as it hears any action's:
 *
 *   ui.events(Action.rejected(Party.Begin))   // { error: { reason: "too few" }, ... }
 *
 * @category Errors
 */
export class Refused extends Schema.TaggedError<Refused>()("LobbyRefused", {
  reason: Schema.Literals([
    "too few",
    "too many",
    "no settings",
    "no pick",
    "begun",
    "not in the lobby",
    "not the leader",
    "not asked",
  ]),
}) {}

/**
 * Options for a lobby: how many play, the schemas of the game's settings and
 * of a player's pick, who sets the settings and begins, whether a peer comes
 * in while a match plays, and the lobby's name.
 *
 *   Lobby.plugin({ players: 2, settings: Settings, leader: true })
 *
 * @category Options
 */
export interface Options<
  S extends Schema.Codec<unknown, unknown>,
  P extends Schema.Codec<unknown, unknown>,
  N extends string = "arcadekit/Lobby",
> {
  /**
   * How many peers play a match: a whole number from 1, or the fewest and
   * the most, `{ min: 2, max: 4 }`. A match begins with every member, once
   * that many may play.
   */
  readonly players: number | Players;
  /**
   * The schema of the game's settings, which the world holds in their JSON
   * form. With one, a match begins only once a member has set them. Without
   * one, the settings are `undefined`.
   */
  readonly settings?: S;
  /**
   * The schema of what each member picks for itself, such as its hero or the
   * name it shows. With one, a match begins only once every member has
   * picked. Without one, each pick is `undefined`.
   */
  readonly pick?: P;
  /**
   * Whether only the leader, the member in the lobby longest, sets the
   * settings and begins a match: `false` by default, so that any member
   * does. The leader of a lobby whose leader went is the member in it
   * longest after it.
   */
  readonly leader?: boolean;
  /**
   * Whether `admit` lets a peer come in while a match plays, or while its
   * parts are being given: `true` by default. One that comes in then is a
   * member of the lobby, sees the match as every peer does, and plays the
   * next. A player of the match that comes back under its name after a
   * crash is let in either way.
   */
  readonly joinWhilePlaying?: boolean;
  /**
   * What the lobby makes the name of each thing it adds to the game from:
   * its plugin, `Party.Held`, its actions and its view.
   * `"arcadekit/Lobby"` by default. A save finds what the world holds by its
   * name, so a program of two games, each with a lobby of other settings or
   * picks, gives each its own.
   */
  readonly name?: N;
}

/**
 * What the lobby shows a UI, as `Party.View` holds it: where the game is, who
 * is in the lobby, the settings, the picks, and who the lobby waits for.
 *
 *   Stream.runForEach(ui.changes(Party.View), ({ members, waitingFor }) => ...)
 *
 * @typeParam A The settings.
 * @typeParam P A member's pick.
 * @category Models
 */
export interface Room<A, P> {
  /**
   * `"gathering"`, `"starting"` while the players give their parts, or
   * `"playing"`.
   */
  readonly phase: "gathering" | "starting" | "playing";
  /** The members, the one in the lobby longest first. */
  readonly members: readonly string[];
  /** The member in the lobby longest, or undefined in an empty lobby. */
  readonly leader: string | undefined;
  /** The settings set last, or `undefined` while nobody has set them. */
  readonly settings: A | undefined;
  /**
   * What each member picked, by name: one that hasn't picked has none. A
   * player of a match that went has its pick until the match ends.
   */
  readonly picks: Readonly<Record<string, P>>;
  /** The members ready for the settings set last. */
  readonly ready: readonly string[];
  /**
   * Who the lobby waits for: while gathering, the members that aren't
   * ready, and while starting, the players that haven't given their part.
   */
  readonly waitingFor: readonly string[];
  /** Who plays the match, fixed as it begins: none while gathering. */
  readonly players: readonly string[];
}

/**
 * What a lobby holds in its game's world, as the fields of `Party.Held`.
 *
 *   const { members, players, seed } = yield* Singleton.Read(Party.Held)
 *
 * @typeParam A The settings.
 * @typeParam P A member's pick.
 * @category Models
 */
export type Holding<A, P> = {
  /** The members, the one in the lobby longest first. */
  members: FieldDef<readonly string[], (readonly string[])[]>;
  /** The settings set last, or undefined while nobody has set them. */
  settings: FieldDef<A | undefined, (A | undefined)[]>;
  /**
   * Each member's pick, by name, and while a match plays, that of each of
   * its players that went.
   */
  picks: FieldDef<Readonly<Record<string, P>>, Readonly<Record<string, P>>[]>;
  /** The members ready for the settings set last. */
  ready: FieldDef<readonly string[], (readonly string[])[]>;
  /**
   * Who plays the match: the members as they were asked for their parts,
   * less those that went before the match began. None while gathering. It
   * doesn't change while the match plays.
   */
  players: FieldDef<readonly string[], (readonly string[])[]>;
  /** The lobby's own: the part each player gave when asked last, by name. */
  parts: FieldDef<
    Readonly<Record<string, number>>,
    Readonly<Record<string, number>>[]
  >;
  /** The lobby's own: the tick the players were asked for their parts last. */
  since: FieldDef<number, number[]>;
  /**
   * The tick the match began on, which its seed was mixed on: the game
   * enters `"playing"` on the next. 0 while no match plays. A game that sets
   * `"gathering"` on that next tick keeps the game from entering it, and the
   * lobby begins the match again on that tick, from another seed.
   */
  began: FieldDef<number, number[]>;
  /** The seed of the match, mixed from the parts: 0 before the first. */
  seed: FieldDef<number, number[]>;
};

/**
 * What a match began with, as `Party.match` reads it once a peer is sure
 * the game entered `"playing"` with it: who plays, the seed, the settings,
 * the picks, and the tick it began on. None of it changes while the match
 * plays.
 *
 *   const begun = yield* Party.match(lobby)
 *   if (begun !== undefined) {
 *     // make the match from begun.players and begun.seed
 *   }
 *
 * @typeParam A The settings.
 * @typeParam P A player's pick.
 * @category Models
 */
export interface Begun<A, P> {
  /** Who plays it. */
  readonly players: readonly string[];
  /** The seed the world's random generator was seeded with. */
  readonly seed: number;
  /** The settings it plays with. */
  readonly settings: A | undefined;
  /** Each player's pick, by name. */
  readonly picks: Readonly<Record<string, P>>;
  /** The tick it began on. */
  readonly began: number;
}

/**
 * The session a lobby's game runs in, as `Party.match` reads it: its app,
 * and how many of its ticks are final. It is the session of a game a host
 * orders, `Session.host`, `Session.alone` or `Session.join`: on the host,
 * each tick it ran is final, and on a peer that joined, each it ran with its
 * host's turns.
 *
 *   yield* Party.match(yield* Session.join(Arena, room, options))
 *
 * @category Models
 */
export interface Running {
  /** The app the game runs in, which it reads. */
  readonly app: Pick<App.Any, "read">;
  /**
   * The number of its ticks that are final, as `Session.confirmed` says:
   * ticks 1 to `confirmed` ran as they will stay.
   */
  readonly confirmed: number;
}

/**
 * What a lobby's systems and handlers ask of the game they run in, which
 * provides each: `View.Port` through `View.plugin`, the others itself.
 *
 * @category Type-level
 */
export type Needs =
  | Action.Actions
  | Events
  | System.Locals
  | Me
  | View.Port
  | Random
  | Time
  | World;

/**
 * A lobby's systems, as its plugin lists them, each named from the lobby's
 * `name`: the one that takes back the words of ready as a match ends, the
 * one that begins a match, the one that gives this peer's part, and the one
 * that shows a UI the lobby.
 *
 * @typeParam N The lobby's name.
 * @category Type-level
 */
export type Systems<N extends string> = readonly [
  System.System<never, World, `${N}.Back`, "update", System.Trigger>,
  System.System<never, Random | Time | World, `${N}.Gather`, "update">,
  System.System<
    never,
    Action.Actions | System.Locals | Me | World,
    `${N}.Give`,
    "input"
  >,
  System.System<
    never,
    View.Port | World,
    string,
    "frame",
    System.Trigger | undefined
  >,
];

/**
 * A lobby's handlers, as its plugin lists them: of `Session.Joined`,
 * `Session.Left` and `Session.Resumed`, then of its own actions, each named
 * from the lobby's `name`.
 *
 * @typeParam A The settings.
 * @typeParam P A member's pick.
 * @typeParam N The lobby's name.
 * @category Type-level
 */
export type Handlers<A, P, N extends string> = readonly [
  Action.Handler<
    typeof Session.Joined.name,
    void,
    void,
    Action.InvalidPayload,
    Events | World
  >,
  Action.Handler<
    typeof Session.Left.name,
    { readonly vanished: boolean },
    void,
    Action.InvalidPayload,
    Events | World
  >,
  Action.Handler<
    typeof Session.Resumed.name,
    void,
    void,
    Action.InvalidPayload,
    Events | World
  >,
  Action.Handler<`${N}.Set`, A, void, Action.InvalidPayload | Refused, World>,
  Action.Handler<`${N}.Pick`, P, void, Action.InvalidPayload | Refused, World>,
  Action.Handler<
    `${N}.Ready`,
    void,
    void,
    Action.InvalidPayload | Refused,
    World
  >,
  Action.Handler<
    `${N}.Begin`,
    void,
    void,
    Action.InvalidPayload | Refused,
    Time | World
  >,
  Action.Handler<
    `${N}.Part`,
    { readonly part: number },
    void,
    Action.InvalidPayload | Refused,
    World
  >,
];

/**
 * A lobby of a game, as `Lobby.plugin` makes it: the plugin the game lists,
 * and what a game, a UI and a host use of it.
 *
 *   const Party: Lobby.Lobby<typeof Settings, typeof Hero> = Lobby.plugin({ ... })
 *
 * @typeParam S The schema of the settings.
 * @typeParam P The schema of a member's pick.
 * @typeParam N The lobby's name.
 * @category Models
 */
export interface Lobby<
  S extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  P extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  N extends string = "arcadekit/Lobby",
> extends Plugin.Plugin<
  never,
  Handlers<S["Type"], P["Type"], N>[number],
  never,
  never,
  never,
  Needs,
  Systems<N>,
  N,
  readonly [],
  Systems<N>,
  Handlers<S["Type"], P["Type"], N>
> {
  /** How many may play, the fewest and the most. */
  readonly players: Players;
  /** The singleton of what the lobby holds in the world. */
  readonly Held: Singleton.Singleton<Holding<S["Type"], P["Type"]>>;
  /** Sets the settings, and takes back every member's word that it is ready. */
  readonly Set: Action.Action<`${N}.Set`, S["Type"], Refused>;
  /** Picks the issuing member's own pick. */
  readonly Pick: Action.Action<`${N}.Pick`, P["Type"], Refused>;
  /** Says the issuing member is ready for the settings set last. */
  readonly Ready: Action.Action<`${N}.Ready`, void, Refused>;
  /** Begins a match with every member, ready or not. */
  readonly Begin: Action.Action<`${N}.Begin`, void, Refused>;
  /** Gives the issuing player's part of a match's randomness: the plugin issues it. */
  readonly Part: Action.Action<`${N}.Part`, { readonly part: number }, Refused>;
  /** What the lobby shows a UI, which reads it through its bridge. */
  readonly View: View.View<Room<S["Type"], P["Type"]>>;
  /** What a host and each peer that joins give the session, to say why a join was refused. */
  readonly entry: Session.Entry<undefined, Refused>;
  /**
   * Decides on a peer that asks the host to come in, and holds its place
   * until the session lets it in. A host's own `admit` that does more, such
   * as check a ticket, does what is slow or may refuse first, and calls this
   * last: one that calls it and then waits lets the peer in once its place
   * is no longer held, past `players.max`. Called before the slow part as
   * well, it refuses a peer at once while the lobby is full, and holds the
   * place for the tick the peer asked on and the next.
   */
  readonly admit: <E, HU>(
    asking: Session.Asking<undefined, E, HU>
  ) => Effect.Effect<void, Refused>;
  /**
   * What the match that plays began with, once this peer is sure of the
   * tick after the one it began on, when the game entered `"playing"`:
   * `undefined` before, and while no match plays. Run it between ticks.
   */
  readonly match: (
    running: Running
  ) => Effect.Effect<Begun<S["Type"], P["Type"]> | undefined>;
}

/** The most a part may be: 32 bits. */
const MOST_PART = 4_294_967_295;

/**
 * How many ticks after the one `admit` let a peer in on its host may issue
 * `Session.Joined` from it: the host hands `Session.Joined` over on its next
 * tick, or on the one after when `admit` ended as that tick began. A peer
 * the world holds as no member by then never took its place, or left it.
 */
const TAKEN_BY = 2;

/** Dies for a `players` that isn't a whole number from 1, or a range of them. */
const playersOf = (players: number | Players): Players => {
  const { min, max } =
    typeof players === "number" ? { min: players, max: players } : players;
  if (
    !Number.isSafeInteger(min) ||
    !Number.isSafeInteger(max) ||
    min < 1 ||
    max < min
  ) {
    throw new Error(
      `A lobby's players are a whole number from 1, or a min and a max of them with the min no more than the max, and this one is ${typeof players === "number" ? players : `{ min: ${min}, max: ${max} }`}.`
    );
  }
  return { min, max };
};

/** What the lobby holds in the world, from the schemas of its settings and pick. */
const holding = <A, P>(
  name: string,
  settings: Schema.Codec<A, unknown>,
  pick: Schema.Codec<P, unknown>
): Singleton.Singleton<Holding<A, P>> => {
  const picks: Schema.Codec<
    Readonly<Record<string, P>>,
    unknown
  > = Schema.Record(Schema.String, pick);
  return Singleton.define(
    name,
    {
      members: Field.json<readonly string[]>([]),
      settings: Field.schema<Schema.Codec<A | undefined, unknown>>(
        Schema.UndefinedOr(settings),
        undefined
      ),
      picks: Field.schema(picks, {}),
      ready: Field.json<readonly string[]>([]),
      players: Field.json<readonly string[]>([]),
      parts: Field.json<Readonly<Record<string, number>>>({}),
      since: Field.json<number>(0),
      began: Field.json<number>(0),
      seed: Field.json<number>(0),
    },
    {
      members: [],
      settings: undefined,
      picks: {},
      ready: [],
      players: [],
      parts: {},
      since: 0,
      began: 0,
      seed: 0,
    }
  );
};

/** `record` without `name`. */
const without = <V>(
  record: Readonly<Record<string, V>>,
  name: string
): Readonly<Record<string, V>> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== name));

/**
 * Which ask this app gave its part for last: the tick the players were asked
 * on, from 1, or 0 before any.
 */
const Given = System.local(() => ({ since: 0 }));

/** The part this peer gives: 32 bits of the app's `SecureRandom`, or of the platform's. */
const drawPart = Effect.flatMap(
  Effect.serviceOption(SecureRandom.SecureRandom),
  Option.match({
    onNone: () => Effect.sync(() => SecureRandom.randomBytesUnsafe(4)),
    onSome: (random) => random.randomBytes(4),
  })
);

/**
 * Makes the lobby of a game, a plugin the game lists in `plugins`, with
 * what a game, a UI and a host use of it on it:
 *
 * - `Party.Held`, the singleton of what it holds: `members`, `settings`,
 *   `picks`, `ready` and `players`, and the match's `seed` and the tick it
 *   `began` on. `parts` and `since` are the lobby's own.
 * - The actions a member's peer issues, each refused with `Lobby.Refused`:
 *   `Party.Set` the settings, `Party.Pick` its own, `Party.Ready` and
 *   `Party.Begin`. `Party.Part` gives a part of a match's randomness, which
 *   the plugin issues itself.
 * - `Party.View`, a view of `Lobby.Room` for a UI, which reads it through
 *   its bridge, `ui.changes(Party.View)`.
 * - `Party.entry` and `Party.admit`, which a host gives `Session.host`,
 *   `Session.alone`'s `open`, and each peer `Session.join`, so that a join
 *   past `players.max` fails with `Session.JoinRefused` carrying
 *   `Lobby.Refused`.
 * - `Party.match`, what the match that plays began with, once a peer is
 *   sure the game entered `"playing"` with it.
 *
 *   const Party = Lobby.plugin({ players: 2, settings: Settings })
 *   const live = yield* Session.host(Duel, room, {
 *     channel: "duel",
 *     hz: 60,
 *     entry: Party.entry,
 *     admit: Party.admit,
 *   }).pipe(Seed.withSeed(1))
 *
 * A member that sets the settings takes back every member's word that it is
 * ready, its own too. A pick takes back none. A match begins at the end of
 * the tick whose actions leave every member ready, as many as `players`
 * lets play, the settings set when the game takes them, and a pick from
 * each member when the game takes one: a peer that comes in on that tick
 * holds it back. `Party.Begin` begins it with whoever is in the lobby, ready
 * or not. Who plays is fixed then: a peer that comes in later is a member,
 * and plays the next match. One that goes while the parts come plays no
 * part in it, and once fewer than `players.min` are left, the lobby gathers
 * again, with those that were ready still ready.
 *
 * The match begins at the end of the tick its last part came on: the
 * world's random generator is seeded from the parts then, so the systems
 * that run after the lobby's on that tick, and every tick after, draw from
 * the match's seed. The game enters `"playing"` on the next tick.
 *
 * **Gotchas**
 *
 * - The lobby is that of a game a host orders: `Session.host`,
 *   `Session.alone` and `Session.join`. In a game every peer orders,
 *   `Session.make`, nobody joins, so the lobby has no member and refuses
 *   every action. Such a match takes what a lobby holds from the game its
 *   players gathered in, with `Party.match`.
 * - It handles `Session.Joined`, `Session.Left` and `Session.Resumed`,
 *   which an action has one handler of: the game hears them as
 *   `Lobby.Joined` and `Lobby.Left`.
 * - The game lists `View.plugin` beside it, which publishes `Party.View`:
 *   without it, the game's type says it needs `View.Port`.
 * - A save finds what the world holds by its name. Two lobbies of other
 *   settings or picks in one program, of two games, each take a `name`.
 * - It throws when `players` isn't a whole number from 1, or a min and a
 *   max of them.
 * - Each player gives its part as the match begins, and the last to give
 *   one has seen the others'. A host stamps who issued each action, so it
 *   can give any part it likes, in any player's name. Every peer checks
 *   every action, but none can check where a part came from.
 *
 * @category Constructors
 */
export const plugin = <
  S extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  P extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  const N extends string = "arcadekit/Lobby",
>(
  options: Options<S, P, N>
): Lobby<S, P, N> => {
  // The compiler checks a plugin's systems and handlers against each other
  // by their names, and can't for names made from `N`: it checks those of
  // the lobby named by default, which differ from each other as any lobby's
  // do.
  const name = (options.name ?? "arcadekit/Lobby") as "arcadekit/Lobby";
  const players = playersOf(options.players);
  const settingsSchema = (options.settings ?? Schema.Undefined) as S;
  const pickSchema = (options.pick ?? Schema.Undefined) as P;
  const Held = holding<S["Type"], P["Type"]>(name, settingsSchema, pickSchema);
  const refuse = (reason: Refused["reason"]) => Refused.make({ reason });

  const Set = Action.define(`${name}.Set`, {
    payload: settingsSchema,
    error: Refused,
  });
  const Pick = Action.define(`${name}.Pick`, {
    payload: pickSchema,
    error: Refused,
  });
  const Ready = Action.define(`${name}.Ready`, { error: Refused });
  const Begin = Action.define(`${name}.Begin`, { error: Refused });
  const Part = Action.define(`${name}.Part`, {
    payload: Schema.Struct({
      part: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: MOST_PART })
      ),
    }),
    error: Refused,
  });

  type Held = Singleton.Write<typeof Held>;

  /** Why the members can't play a match as the lobby is, if they can't. */
  const unready = (held: Held): Refused["reason"] | undefined => {
    if (held.members.length < players.min) {
      return "too few";
    }
    if (held.members.length > players.max) {
      return "too many";
    }
    if (options.settings !== undefined && held.settings === undefined) {
      return "no settings";
    }
    if (
      options.pick !== undefined &&
      held.members.some((name) => !Object.hasOwn(held.picks, name))
    ) {
      return "no pick";
    }
    return undefined;
  };

  /** Refuses what a peer that isn't a member, or a match that began, can't do. */
  const asMember = (
    held: Held,
    from: string | undefined,
    leads: boolean
  ): Refused["reason"] | undefined => {
    if (from === undefined || !held.members.includes(from)) {
      return "not in the lobby";
    }
    if (leads && options.leader === true && held.members[0] !== from) {
      return "not the leader";
    }
    return held.players.length > 0 ? "begun" : undefined;
  };

  /** Asks every member for its part: they play the match. */
  const ask = (held: Held, tick: number): void => {
    held.players = held.members;
    held.parts = {};
    held.since = tick;
  };

  const joined = Action.handler(Session.Joined, function* (_, { from = "" }) {
    const held = yield* Singleton.Write(Held);
    if (!held.members.includes(from)) {
      held.members = [...held.members, from];
    }
    (yield* Event.Emitter(Joined)).emit({ peer: from });
  });

  /** Takes `peer` out of the lobby, as it goes from the game. */
  const goes = (held: Held, peer: string): void => {
    held.members = held.members.filter((name) => name !== peer);
    held.ready = held.ready.filter((name) => name !== peer);
    // A player of a match that began keeps its place and its pick until the
    // match ends. One that goes before plays no part in it.
    if (held.began === 0) {
      held.players = held.players.filter((name) => name !== peer);
      held.parts = without(held.parts, peer);
      held.picks = without(held.picks, peer);
    }
  };

  const left = Action.handler(
    Session.Left,
    function* ({ vanished }, { from = "" }) {
      goes(yield* Singleton.Write(Held), from);
      (yield* Event.Emitter(Left)).emit({ peer: from, vanished });
    }
  );

  // The members of the game a save was taken in are none of this one's:
  // each goes, vanished.
  const resumed = Action.handler(Session.Resumed, function* () {
    const held = yield* Singleton.Write(Held);
    const emitter = yield* Event.Emitter(Left);
    for (const peer of held.members) {
      goes(held, peer);
      emitter.emit({ peer, vanished: true });
    }
  });

  const set = Action.handler(Set, function* (settings, { from }) {
    const held = yield* Singleton.Write(Held);
    const refused = asMember(held, from, true);
    if (refused !== undefined) {
      return yield* refuse(refused);
    }
    held.settings = settings;
    held.ready = [];
  });

  const pick = Action.handler(Pick, function* (chosen, { from = "" }) {
    const held = yield* Singleton.Write(Held);
    const refused = asMember(held, from, false);
    if (refused !== undefined) {
      return yield* refuse(refused);
    }
    held.picks = { ...held.picks, [from]: chosen };
  });

  const ready = Action.handler(Ready, function* (_, { from = "" }) {
    const held = yield* Singleton.Write(Held);
    const refused = asMember(held, from, false);
    if (refused !== undefined) {
      return yield* refuse(refused);
    }
    if (!held.ready.includes(from)) {
      held.ready = [...held.ready, from];
    }
  });

  const begin = Action.handler(Begin, function* (_, { from }) {
    const held = yield* Singleton.Write(Held);
    const refused = asMember(held, from, true) ?? unready(held);
    if (refused !== undefined) {
      return yield* refuse(refused);
    }
    ask(held, (yield* Time).tick);
  });

  const part = Action.handler(Part, function* ({ part }, { from = "" }) {
    const held = yield* Singleton.Write(Held);
    // While a match plays, each of its players has given its part.
    if (!held.players.includes(from) || Object.hasOwn(held.parts, from)) {
      return yield* refuse("not asked");
    }
    held.parts = { ...held.parts, [from]: part };
  });

  /**
   * Begins a match once every member is ready and may play, and enters
   * `"playing"` once each player still in the lobby has given its part.
   */
  const Gather = System.tick(`${name}.Gather`, function* () {
    const held = yield* Singleton.Write(Held);
    if (held.players.length === 0) {
      if (
        held.members.every((name) => held.ready.includes(name)) &&
        unready(held) === undefined
      ) {
        ask(held, (yield* Time).tick);
      }
      return;
    }
    // Too few are left of those asked: the lobby gathers again.
    if (held.players.length < players.min) {
      held.players = [];
      held.parts = {};
      return;
    }
    if (!held.players.every((name) => Object.hasOwn(held.parts, name))) {
      return;
    }
    // From the world's generator too, so that two matches with the same
    // parts draw differently.
    const random = yield* Random;
    let mixed = add(0, random.bits());
    for (const name of held.players) {
      mixed = add(mixed, held.parts[name]!);
    }
    held.seed = finish(mixed);
    held.began = (yield* Time).tick;
    random.seed(held.seed);
    (yield* State.Setter(Phase)).set("playing");
  }).pipe(System.runIf(State.is(Phase, "gathering")));

  const Back = State.onTransition(
    Phase,
    { from: "playing", to: "gathering" },
    `${name}.Back`,
    function* () {
      const held = yield* Singleton.Write(Held);
      held.ready = [];
      held.players = [];
      held.began = 0;
      held.picks = Object.fromEntries(
        Object.entries(held.picks).filter(([name]) =>
          held.members.includes(name)
        )
      );
    }
  );

  /** Gives this peer's part, once each time its player is asked for one. */
  const Give = System.input(`${name}.Give`, function* () {
    const me = yield* Me;
    const held = yield* Singleton.Read(Held);
    const given = yield* System.Kept(Given);
    if (
      me === undefined ||
      given.since === held.since ||
      !held.players.includes(me) ||
      Object.hasOwn(held.parts, me)
    ) {
      return;
    }
    given.since = held.since;
    const bytes = yield* drawPart;
    const part = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
    (yield* Action.Actions).enqueue(Part, { part });
  });

  const Shown = View.define<Room<S["Type"], P["Type"]>>(name, {
    phase: "gathering",
    members: [],
    leader: undefined,
    settings: undefined,
    picks: {},
    ready: [],
    waitingFor: [],
    players: [],
  });

  /** What the lobby shows: of any settings and picks, which hold no singleton read whole. */
  const show = (
    held: Singleton.Read<Holding<unknown, unknown>>,
    playing: boolean
  ): Room<unknown, unknown> => {
    const base = {
      members: held.members,
      leader: held.members[0],
      settings: held.settings,
      picks: held.picks,
      ready: held.ready,
      players: held.players,
    };
    if (playing) {
      return { ...base, phase: "playing", waitingFor: [] };
    }
    if (held.players.length > 0) {
      return {
        ...base,
        phase: "starting",
        waitingFor: held.players.filter(
          (name) => !Object.hasOwn(held.parts, name)
        ),
      };
    }
    return {
      ...base,
      phase: "gathering",
      waitingFor: held.members.filter((name) => !held.ready.includes(name)),
    };
  };

  const Show = View.publish(
    Shown as View.View<Room<unknown, unknown>>,
    function* () {
      return show(
        yield* Singleton.Read(Held),
        (yield* State.Reader(Phase)).is("playing")
      );
    }
  );

  const made = Plugin.make(name, {
    systems: [Back, Gather, Give, Show],
    handlers: [joined, left, resumed, set, pick, ready, begin, part],
  });

  const entry = Session.entry({ refusal: Refused });

  // Per host's app, each peer `admit` let in that the world held as no
  // member yet, and the tick it let it in on. A host's own: a server of
  // many rooms hosts each with an app of its own.
  const letIn = new WeakMap<object, Map<string, number>>();

  /**
   * Refuses a peer that asks to come in once the lobby holds `players.max`
   * other members, counting those it let in that aren't members yet, and
   * while a match begins or plays with `joinWhilePlaying: false`. It lets in
   * a peer that comes to watch.
   */
  const admit = <E, HU>(
    asking: Session.Asking<undefined, E, HU>
  ): Effect.Effect<void, Refused> =>
    Effect.gen(function* () {
      if (asking.watch) {
        return;
      }
      const held = yield* asking.app.read(Singleton.Read(Held));
      if (
        options.joinWhilePlaying === false &&
        held.players.length > 0 &&
        !held.players.includes(asking.peer)
      ) {
        return yield* refuse("begun");
      }
      const tick = asking.app.time.tick;
      const coming = letIn.get(asking.app) ?? new Map<string, number>();
      letIn.set(asking.app, coming);
      for (const [peer, at] of coming) {
        if (held.members.includes(peer) || tick >= at + TAKEN_BY) {
          coming.delete(peer);
        }
      }
      const others = [...held.members, ...coming.keys()].filter(
        (name) => name !== asking.peer
      );
      if (others.length >= players.max) {
        return yield* refuse("too many");
      }
      coming.set(asking.peer, tick);
    });

  const match = (running: Running) =>
    Effect.map(running.app.read(Singleton.Read(Held)), (held) =>
      // The game enters "playing" on the tick after the one the match
      // began on, unless an action on that tick keeps it from entering.
      held.began === 0 || running.confirmed <= held.began
        ? undefined
        : {
            players: held.players,
            seed: held.seed,
            settings: held.settings,
            picks: held.picks,
            began: held.began,
          }
    );

  const lobby: Lobby<S, P> = Object.assign(made, {
    players,
    Held,
    Set,
    Pick,
    Ready,
    Begin,
    Part,
    View: Shown,
    entry,
    admit,
    match,
  });
  return lobby as Lobby<S, P, N>;
};
