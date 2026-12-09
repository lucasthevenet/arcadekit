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
 * none.
 *
 * The game gathers in `"gathering"`, the first value of `Lobby.Phase`. A
 * match begins once every member is ready for the settings set last, when
 * `players` lets that many play, or once a member begins it with
 * `Party.Begin`. Each member that plays gives a part of the match's
 * randomness, which the plugin draws and sends for it, and once each has,
 * the world's random generator is seeded from those parts and from itself,
 * and the game enters `"playing"`. The game ends a match by entering
 * `"gathering"` again, and the next match is one more change of state.
 */
import * as Action from "arcadekit/Action";
import * as Event from "arcadekit/Event";
import * as Field from "arcadekit/Field";
import * as Plugin from "arcadekit/Plugin";
import { Me, Random, Time } from "arcadekit/Services";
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
 * The lobby enters `"playing"` itself, once a match's parts are in. Coming
 * back to `"gathering"` takes back every member's word that it is ready, and
 * keeps the settings and the picks.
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
 * left, or vanished. It is no member of the lobby from that tick. A game
 * takes its player's things from a match here, or puts a bot in its place.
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
 *   `players.max`.
 * - `"no settings"`: nobody has set the settings of a game that takes them.
 * - `"no pick"`: a member hasn't picked, in a game that takes a pick.
 * - `"begun"`: a match has begun, or its parts are being given. A host's
 *   `admit` refuses a peer with it while a match plays, with
 *   `joinWhilePlaying: false`.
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
 * of a player's pick, who sets the settings and begins, and whether a peer
 * comes in while a match plays.
 *
 *   Lobby.plugin({ players: 2, settings: Settings, leader: true })
 *
 * @category Options
 */
export interface Options<
  S extends Schema.Codec<unknown, unknown>,
  P extends Schema.Codec<unknown, unknown>,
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
   * Whether `admit` lets a peer come in while a match plays: `true` by
   * default. One that comes in then is a member of the lobby, sees the match
   * as every peer does, and plays the next. A player of the match that comes
   * back under its name after a crash is let in either way.
   */
  readonly joinWhilePlaying?: boolean;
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
  /** What each member picked, by name: one that hasn't picked has none. */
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

/** The most a part may be: 32 bits. */
const MOST_PART = 4_294_967_295;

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
  settings: Schema.Codec<A, unknown>,
  pick: Schema.Codec<P, unknown>
) => {
  const picks: Schema.Codec<
    Readonly<Record<string, P>>,
    unknown
  > = Schema.Record(Schema.String, pick);
  return Singleton.define(
    "arcadekit/Lobby",
    {
      /** The members, the one in the lobby longest first. */
      members: Field.json<readonly string[]>([]),
      /** The settings set last, or undefined while nobody has set them. */
      settings: Field.schema<Schema.Codec<A | undefined, unknown>>(
        Schema.UndefinedOr(settings),
        undefined
      ),
      /** Each member's pick, by name. */
      picks: Field.schema(picks, {}),
      /** The members ready for the settings set last. */
      ready: Field.json<readonly string[]>([]),
      /**
       * Who plays the match: the members as it begins, while their parts
       * come and while it plays. None while gathering.
       */
      players: Field.json<readonly string[]>([]),
      /** The part each player gave when asked last, by name. */
      parts: Field.json<Readonly<Record<string, number>>>({}),
      /** The tick the players were asked for their parts last. */
      since: Field.json<number>(0),
      /** The seed of the match, mixed from the parts: 0 before the first. */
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
      seed: 0,
    }
  );
};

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

const build = <
  S extends Schema.Codec<unknown, unknown>,
  P extends Schema.Codec<unknown, unknown>,
>(
  options: Options<S, P>
) => {
  const players = playersOf(options.players);
  const settingsSchema = (options.settings ?? Schema.Undefined) as S;
  const pickSchema = (options.pick ?? Schema.Undefined) as P;
  const Held = holding<S["Type"], P["Type"]>(settingsSchema, pickSchema);
  const refuse = (reason: Refused["reason"]) => Refused.make({ reason });

  const Set = Action.define("arcadekit/Lobby.Set", {
    payload: settingsSchema,
    error: Refused,
  });
  const Pick = Action.define("arcadekit/Lobby.Pick", {
    payload: pickSchema,
    error: Refused,
  });
  const Ready = Action.define("arcadekit/Lobby.Ready", { error: Refused });
  const Begin = Action.define("arcadekit/Lobby.Begin", { error: Refused });
  const Part = Action.define("arcadekit/Lobby.Part", {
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

  const left = Action.handler(
    Session.Left,
    function* ({ vanished }, { from = "" }) {
      const held = yield* Singleton.Write(Held);
      held.members = held.members.filter((name) => name !== from);
      held.ready = held.ready.filter((name) => name !== from);
      held.picks = Object.fromEntries(
        Object.entries(held.picks).filter(([name]) => name !== from)
      );
      (yield* Event.Emitter(Left)).emit({ peer: from, vanished });
    }
  );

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
  const Gather = System.tick("arcadekit/Lobby.Gather", function* () {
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
    const still = held.players.filter((name) => held.members.includes(name));
    if (!still.every((name) => Object.hasOwn(held.parts, name))) {
      return;
    }
    if (still.length === 0) {
      held.players = [];
      return;
    }
    // From the world's generator too, so that two matches with the same
    // parts draw differently.
    const random = yield* Random;
    let mixed = add(0, random.bits());
    for (const name of still) {
      mixed = add(mixed, held.parts[name]!);
    }
    held.seed = finish(mixed);
    random.seed(held.seed);
    held.players = still;
    (yield* State.Setter(Phase)).set("playing");
  }).pipe(System.runIf(State.is(Phase, "gathering")));

  const Back = State.onTransition(
    Phase,
    { from: "playing", to: "gathering" },
    "arcadekit/Lobby.Back",
    function* () {
      const held = yield* Singleton.Write(Held);
      held.ready = [];
      held.players = [];
    }
  );

  /** Gives this peer's part, once each time its player is asked for one. */
  const Give = System.input("arcadekit/Lobby.Give", function* () {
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

  const Shown = View.define<Room<S["Type"], P["Type"]>>("arcadekit/Lobby", {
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
    held: Singleton.Read<(typeof Held)["component"]["schema"]>,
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
          (name) =>
            held.members.includes(name) && !Object.hasOwn(held.parts, name)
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

  const plugin = Plugin.make("arcadekit/Lobby", {
    systems: [Back, Gather, Give, Show],
    handlers: [joined, left, set, pick, ready, begin, part],
  });

  const entry = Session.entry({ refusal: Refused });

  /**
   * Refuses a peer that asks to come in once the lobby holds `players.max`
   * other members, and while a match plays with `joinWhilePlaying: false`.
   * It lets in a peer that comes to watch.
   */
  const admit = <E, HU>(
    asking: Session.Asking<undefined, E, HU>
  ): Effect.Effect<void, Refused> =>
    Effect.gen(function* () {
      if (asking.watch) {
        return;
      }
      const held = yield* asking.app.read(Singleton.Read(Held));
      const phase = yield* asking.app.read(State.Reader(Phase));
      if (
        options.joinWhilePlaying === false &&
        phase.is("playing") &&
        !held.players.includes(asking.peer)
      ) {
        return yield* refuse("begun");
      }
      if (
        held.members.filter((name) => name !== asking.peer).length >=
        players.max
      ) {
        return yield* refuse("too many");
      }
    });

  return Object.assign(plugin, {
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
  });
};

/**
 * A lobby of a game, as `Lobby.plugin` makes it: the plugin, and its parts.
 *
 *   const Party: Lobby.Lobby<typeof Settings, typeof Hero> = Lobby.plugin({ ... })
 *
 * @typeParam S The schema of the settings.
 * @typeParam P The schema of a member's pick.
 * @category Models
 */
export type Lobby<
  S extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  P extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
> = ReturnType<typeof build<S, P>>;

/**
 * Makes the lobby of a game, a plugin the game lists in `plugins`, with
 * what a game, a UI and a host use of it on it:
 *
 * - `Party.Held`, the singleton of what it holds: `members`, `settings`,
 *   `picks`, `ready`, `players`, the match's `seed`, and the `parts` it was
 *   mixed from.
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
 * and plays the next match.
 *
 * **Gotchas**
 *
 * - The lobby is that of a game a host orders: `Session.host`,
 *   `Session.alone` and `Session.join`. In a game every peer orders,
 *   `Session.make`, nobody joins, so the lobby has no member and refuses
 *   every action. Such a match takes what a lobby holds from the game its
 *   players gathered in.
 * - It handles `Session.Joined` and `Session.Left`, which an action has one
 *   handler of: the game hears them as `Lobby.Joined` and `Lobby.Left`.
 * - The game lists `View.plugin` beside it, which publishes `Party.View`:
 *   without it, the game's type says it needs `View.Port`.
 * - A program makes one lobby. A save names what it holds in the world
 *   `"arcadekit/Lobby"`, and a program that makes two loads a save, and a
 *   peer that joins, with the one made last.
 * - It throws when `players` isn't a whole number from 1, or a min and a
 *   max of them.
 * - Each player gives its part as the match begins, and the last to give
 *   one has seen the others'. A host stamps who issued each action, so it
 *   can give any part it likes. Every peer checks every action, but none
 *   can check where a part came from.
 *
 * @category Constructors
 */
export const plugin = <
  S extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  P extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
>(
  options: Options<S, P>
): Lobby<S, P> => build(options);
