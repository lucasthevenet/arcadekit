/**
 * A lobby is where the peers of a game meet before it begins, and agree on
 * who plays, a seed, the game's settings and what each player picked.
 *
 *   const lobby = yield* Lobby.join({
 *     me: "ada",
 *     players: { min: 2, max: 4 },
 *     settings: Schema.Struct({ map: Schema.String }),
 *     pick: Schema.Struct({ hero: Schema.String }),
 *   })
 *   yield* lobby.set({ map: "dunes" })
 *   yield* lobby.pick({ hero: "knight" })
 *   yield* lobby.ready()                      // or lobby.begin(), at once
 *   const start = yield* lobby.start          // { me, others, seed, settings, picks }
 *   const session = yield* Session.make(Duel, { ...start, hz: 60 })
 *   return yield* lobby.connect(session)
 *
 * A lobby listens on the program's `Transport`, and says what it has to say
 * as a `Message.Aside`, which a relay passes on as it passes on a message.
 * Each peer gives a part of the seed, and the seed is a hash of every
 * player's part and pick and the settings, so no one peer chooses it, and
 * peers that start with other settings or picks are found as `Drift.Drifted`
 * on the first tick they compare.
 *
 * A peer may set the settings at any time before the game begins. The
 * settings set last win, the same on every peer, and a change of them takes
 * back every peer's word that it is ready. Each peer picks its own, such as
 * its hero, and every peer sees it. The game begins once each peer in
 * the lobby is ready for the same settings, when `players` lets that many
 * play, or once a peer begins it with `lobby.begin()`, with whoever is in the
 * lobby.
 *
 * The lobby reads what arrives every 20 milliseconds from the moment it is
 * joined until the game begins. `lobby.changes` hands a UI the room as a
 * Stream, each time what it says of the room changes.
 *
 * The session is connected over the lobby's own channel with `lobby.connect`,
 * which hands it what the other players' sessions sent while this one was
 * still in the lobby. A second connection to the transport would open a
 * second socket under the same name, which a relay refuses.
 */
import {
  Cause,
  Data,
  Deferred,
  Effect,
  Exit,
  Queue,
  Random,
  Schema,
  Stream,
} from "effect";
import type { Scope } from "effect";

import { add, addString, finish } from "../Ecs/hash.ts";
import * as Message from "./Message.ts";
import type { Session } from "./Session.ts";
import * as Transport from "./Transport.ts";

/** The topic of a lobby's asides. */
const TOPIC = "arcadekit/Lobby";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** Which settings: the how-manieth change, and the peer that made it. */
const Key = Schema.Struct({ version: Count, by: Schema.String });
type Key = typeof Key.Type;

/** A peer's pick: the how-manieth, and its JSON form. */
const Pick = Schema.Struct({ version: Count, value: Schema.Unknown });
type Pick = typeof Pick.Type;

/** The pick of a peer that hasn't picked. */
const NO_PICK: Pick = { version: 0, value: null };

/**
 * The settings a peer is ready to play with, with whom, and with what each
 * of them picked, in the order of `players`.
 */
const Ready = Schema.Struct({
  key: Key,
  players: Schema.Array(Schema.String),
  picks: Schema.Array(Pick),
});
type Ready = typeof Ready.Type;

/** What a peer says in the lobby, whole, each time it says anything. */
const Word = Schema.Struct({
  /** How many words the peer has said: a later word stands for an earlier. */
  n: Count,
  /** Its part of the seed. */
  part: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: 4_294_967_295 })
  ),
  /** The latest settings it knows of, in their JSON form. */
  settings: Schema.optionalKey(
    Schema.Struct({ key: Key, value: Schema.Unknown })
  ),
  /** Its pick, once it has picked. */
  pick: Schema.optionalKey(Pick),
  /** The settings it is ready to play with, with whom and their picks. */
  ready: Schema.optionalKey(Ready),
  /** Said once the peer has begun, with what it began with as `ready`. */
  begun: Schema.optionalKey(Schema.Literal(true)),
});
type Word = typeof Word.Type;

const readWord = Schema.decodeUnknownExit(Word);

/**
 * How many peers may play: the fewest and the most, whole numbers from 1.
 *
 * @category Models
 */
export interface Players {
  readonly min: number;
  readonly max: number;
}

/**
 * Options for a lobby: this peer's name, how many play, and the schemas of
 * the game's settings and of a player's pick.
 *
 * @category Options
 */
export interface Options<
  S extends Schema.Codec<unknown, unknown>,
  P extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
> {
  /** This peer's name, as its transport says it to the others. */
  readonly me: string;
  /**
   * How many peers play: a whole number from 1, or the fewest and the most,
   * `{ min: 2, max: 4 }`. The game begins with whoever is in the lobby, when
   * that many may play.
   */
  readonly players: number | Players;
  /**
   * The schema of the game's settings, which travel in their JSON form. With
   * one, the game begins only once a peer has set them. Without one, the
   * settings are `undefined`.
   */
  readonly settings?: S;
  /**
   * The schema of what each peer picks for itself, such as its hero or the
   * name it shows, which travels in its JSON form. With one, the game begins
   * only once every player has picked. Without one, each pick is `undefined`.
   */
  readonly pick?: P;
}

/**
 * What a lobby agreed on, the same on every player's peer, in the words
 * `Session.make` takes: `Session.make(Duel, { ...start, hz: 60 })`.
 *
 * @typeParam A The settings.
 * @typeParam P A player's pick.
 * @category Models
 */
export interface Start<A, P = undefined> {
  /** This peer's name. */
  readonly me: string;
  /** Every other player, in order of name. */
  readonly others: readonly string[];
  /**
   * The game's seed: a hash of every player's part of it and pick, and the
   * settings.
   */
  readonly seed: number;
  /** The settings every player is ready for. */
  readonly settings: A;
  /** What each player picked, this one too, by name in order of name. */
  readonly picks: ReadonlyMap<string, P>;
}

/**
 * The room plays a game that began without this peer: the lobby had the
 * players it takes when they were ready, or they began before this peer
 * joined.
 *
 * @category Errors
 */
export class Full extends Data.TaggedError("LobbyFull")<{
  /** The players of that game, as far as this peer heard, in order of name. */
  readonly players: readonly string[];
}> {
  override get message(): string {
    return `${this.players.join(", ")} began a game without this peer, in the room it joined. Join another room.`;
  }
}

/**
 * The lobby can't begin as it is. `reason` names why: `"too few"` or
 * `"too many"` peers are in it for its `players`, `"no settings"`, for a game
 * whose settings nobody has set, or `"no pick"`, for a game that takes a
 * pick that a peer in the lobby hasn't made. Each can pass as the lobby
 * changes.
 *
 * @category Errors
 */
export class Refused extends Data.TaggedError("LobbyRefused")<{
  readonly reason: "too few" | "too many" | "no settings" | "no pick";
  readonly message: string;
}> {}

/**
 * What a lobby says of its room at one moment, as plain data, for a UI to
 * show: what `lobby.members`, `settings`, `picks` and `waitingFor` read.
 *
 * @typeParam A The settings.
 * @typeParam P A player's pick.
 * @category Models
 */
export interface Room<A, P = undefined> {
  /** The peers in the lobby, this one too, in order of name. */
  readonly members: readonly string[];
  /** The settings set last, or `undefined` while nobody has set them. */
  readonly settings: A | undefined;
  /** What each peer in the lobby picked, by name in order of name. */
  readonly picks: ReadonlyMap<string, P | undefined>;
  /** The peers in the lobby that aren't ready for the settings set last. */
  readonly waitingFor: readonly string[];
}

/**
 * A lobby this peer is in, from `Lobby.join`. What it says of the room is
 * what it read last, at most 20 milliseconds ago, until the game begins.
 *
 * @typeParam A The settings.
 * @typeParam P A player's pick.
 * @category Models
 */
export interface Lobby<A, P = undefined> {
  /** This peer's name. */
  readonly me: string;
  /** How many peers may play. A number given for it is both the min and the max. */
  readonly players: Players;
  /** The peers in the lobby, this one too, in order of name. */
  readonly members: readonly string[];
  /** The settings set last, or `undefined` while nobody has set them. */
  readonly settings: A | undefined;
  /**
   * What each peer in the lobby picked, this one too, by name in order of
   * name: `undefined` for one that hasn't picked.
   */
  readonly picks: ReadonlyMap<string, P | undefined>;
  /** The peers in the lobby that aren't ready for the settings set last. */
  readonly waitingFor: readonly string[];
  /**
   * Sets the game's settings, for every peer. It takes back every peer's
   * word that it is ready, this one's too. It dies once the game has begun.
   */
  readonly set: (settings: A) => Effect.Effect<void, Transport.Closed>;
  /**
   * Picks this peer's own, such as its hero, for every peer to see. A later
   * pick stands for an earlier, and takes back no peer's word that it is
   * ready. It dies once the game has begun.
   */
  readonly pick: (pick: P) => Effect.Effect<void, Transport.Closed>;
  /**
   * Says that this peer is ready to play with the settings set last, and
   * with the peers in the lobby. It dies once the game has begun.
   */
  readonly ready: () => Effect.Effect<void, Transport.Closed>;
  /**
   * Begins the game now, with the peers in the lobby and the settings set
   * last, whether they are ready or not, and tells the others, who begin with
   * the same. It fails with `Lobby.Refused` when the lobby can't begin as it
   * is. Once the game has begun, it does nothing.
   */
  readonly begin: () => Effect.Effect<void, Transport.Closed | Refused>;
  /**
   * Waits until the game begins, and succeeds with what the players agreed.
   * Run again, it succeeds with the same. It fails with `Lobby.Full` when the
   * players began without this peer.
   */
  readonly start: Effect.Effect<Start<A, P>, Transport.Closed | Full>;
  /**
   * Calls `listener` at once, then each time what `members`, `settings`,
   * `picks` or `waitingFor` returns changes, until the game begins, and
   * returns a function that unsubscribes. A listener that throws when the
   * lobby changes makes `lobby.start` die with what it threw, after every
   * other listener has been called. One that throws at once throws to the
   * caller, and isn't subscribed.
   */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * The room now, then the room each time what it says changes, until the
   * game begins, or can't, when the Stream ends. A reader that is behind
   * gets the room as it is last.
   *
   *   Stream.runForEach(lobby.changes, (room) => show(room.members))
   */
  readonly changes: Stream.Stream<Room<A, P>>;
  /**
   * Connects a session made from the start over the lobby's channel, as
   * `Transport.connect` connects one over a transport. It dies before the
   * start, and for a session whose names aren't the start's.
   */
  readonly connect: <E, HU>(
    session: Session<E, HU>,
    options?: Transport.ConnectOptions
  ) => Effect.Effect<Transport.Connected<E, HU>>;
}

/** Orders keys: the later change, and between two of one count, by name. */
const later = (a: Key, b: Key): boolean =>
  a.version !== b.version ? a.version > b.version : a.by > b.by;

const same = (a: Key, b: Key): boolean =>
  a.version === b.version && a.by === b.by;

const sameNames = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((name, at) => name === b[at]);

/** Whether two lists name the same picks, each by its how-manieth. */
const samePicks = (a: readonly Pick[], b: readonly Pick[]): boolean =>
  a.length === b.length &&
  a.every((pick, at) => pick.version === b[at]?.version);

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Joins the lobby of the room this peer's transport reaches, and listens on
 * the transport in the current scope. The settings and a pick need a JSON
 * form.
 *
 * **Gotchas**
 *
 * - Peers that join or leave in the moment the last player says it is
 *   ready can see two lobbies. Every player that begins does so with the
 *   same names, seed and settings as the first: a player says what it began
 *   with as it begins, and a peer that hears it begins with the same, or
 *   fails with `Lobby.Full` when it isn't among them. A player says it
 *   again whenever a peer speaks in the lobby or joins the room, for as long
 *   as its connection is open, so a peer that lost the first saying begins
 *   on the next one: once the player hears it, and it hears the player.
 * - Two peers that call `lobby.begin()` in the moment a peer joins or leaves
 *   can begin with other players, and their sessions stop with
 *   `Drift.Unlike`. A game lets one peer begin, such as the one that opened
 *   the room.
 * - A second `Transport.connect` on the program's transport opens a second
 *   socket under this peer's name, which a relay refuses: connect with
 *   `lobby.connect`.
 *
 * @category Constructors
 */
export const join = <
  S extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
  P extends Schema.Codec<unknown, unknown> = typeof Schema.Undefined,
>(
  options: Options<S, P>
): Effect.Effect<
  Lobby<S["Type"], P["Type"]>,
  Transport.Closed,
  Transport.Transport | Scope.Scope
> =>
  Effect.gen(function* () {
    const { me } = options;
    const players: Players =
      typeof options.players === "number"
        ? { min: options.players, max: options.players }
        : { min: options.players.min, max: options.players.max };
    if (
      !Number.isSafeInteger(players.min) ||
      !Number.isSafeInteger(players.max) ||
      players.min < 1 ||
      players.max < players.min
    ) {
      return yield* Effect.die(
        new Error(
          `A lobby's players are a whole number from 1, or a min and a max of them with the min no more than the max, and this one is ${typeof options.players === "number" ? options.players : `{ min: ${players.min}, max: ${players.max} }`}.`
        )
      );
    }
    const codec = Schema.toCodecJson(options.settings ?? Schema.Undefined);
    const needsSettings = options.settings !== undefined;
    const pickCodec = Schema.toCodecJson(options.pick ?? Schema.Undefined);
    const readPick = Schema.decodeUnknownExit(pickCodec);
    const needsPicks = options.pick !== undefined;
    const listener = yield* Transport.listen;
    const part = yield* Random.nextIntBetween(0, 4_294_967_295);

    // What every other peer said last, by name.
    const heard = new Map<string, Word>();
    // Every settings anyone said, in JSON form, by key.
    const values = new Map<string, unknown>([["0:", undefined]]);
    const named = (key: Key): string => `${key.version}:${key.by}`;
    let current: Key = { version: 0, by: "" };
    let mine: Key | undefined;
    // This peer's pick.
    let own = NO_PICK;
    let said = 0;
    // What this peer began with, and the start it made of it, once it has.
    let begun: Ready | undefined;
    let started: Start<S["Type"], P["Type"]> | undefined;
    // What lobby.start ends with: the start, or why there is none.
    const decided = Deferred.makeUnsafe<
      Start<S["Type"], P["Type"]>,
      Transport.Closed | Full
    >();
    // What the players' sessions sent before this one began, for its own.
    const held: Message.Message[] = [];
    // The players heard playing, and asked what they began with.
    const asked = new Set<string>();
    // Who hears of a change, and what the getters read when they last did.
    const listeners = new Set<() => void>();
    let shown = "";

    const members = (): string[] => [me, ...heard.keys()].toSorted(byName);

    const decoded = (key: Key): S["Type"] => {
      const value = Schema.decodeUnknownExit(codec)(values.get(named(key)));
      // Each value was checked when it arrived.
      return Exit.isSuccess(value) ? value.value : undefined;
    };

    const pickOf = (name: string): Pick =>
      name === me ? own : (heard.get(name)?.pick ?? NO_PICK);

    /** Whether a pick that arrived is one the game takes. */
    const fits = (pick: Pick): boolean =>
      pick.version === 0 || Exit.isSuccess(readPick(pick.value));

    const picked = (pick: Pick): P["Type"] => {
      if (pick.version === 0) {
        return undefined;
      }
      const value = readPick(pick.value);
      // Each pick was checked when it arrived.
      return Exit.isSuccess(value) ? value.value : undefined;
    };

    const waitingFor = (): string[] =>
      members().filter((name) => {
        const theirs = name === me ? mine : heard.get(name)?.ready?.key;
        return theirs === undefined || !same(theirs, current);
      });

    /** What the getters read, in a form to compare. */
    const looks = (): string =>
      JSON.stringify([
        members().map((name) => [name, pickOf(name).version]),
        named(current),
        waitingFor(),
      ]);

    /** Calls every listener, once what the getters read has changed. */
    const notify = Effect.sync(() => {
      const now = looks();
      if (now === shown) {
        return;
      }
      shown = now;
      // Every listener hears of it, even if one of them throws.
      let failure: { readonly error: unknown } | undefined;
      // Copied first: a listener may stop itself, or start another.
      for (const listener of Array.from(listeners)) {
        try {
          listener();
        } catch (error) {
          failure ??= { error };
        }
      }
      if (failure !== undefined) {
        throw failure.error;
      }
    });

    const word = (): Word => {
      const all = members();
      return {
        n: said++,
        part,
        ...(current.version === 0
          ? {}
          : { settings: { key: current, value: values.get(named(current)) } }),
        ...(own.version === 0 ? {} : { pick: own }),
        ...(mine === undefined
          ? {}
          : { ready: { key: mine, players: all, picks: all.map(pickOf) } }),
      };
    };

    const say = Effect.suspend(() =>
      listener.send({ from: me, topic: TOPIC, body: word() })
    );

    /** Says what this peer began with, for a peer that hasn't heard it. */
    const sayBegun = Effect.suspend(() => {
      if (begun === undefined) {
        return Effect.void;
      }
      const { key } = begun;
      const body: Word = {
        n: said++,
        part,
        ...(key.version === 0
          ? {}
          : { settings: { key, value: values.get(named(key)) } }),
        ...(own.version === 0 ? {} : { pick: own }),
        ready: begun,
        begun: true,
      };
      return listener.send({ from: me, topic: TOPIC, body });
    });

    const adopt = (key: Key, value: unknown): void => {
      values.set(named(key), value);
      if (later(key, current)) {
        current = key;
      }
    };

    /** The start of a game, or undefined while a player's part is unheard. */
    const startOf = ({
      key,
      players: names,
      picks,
    }: Ready): Start<S["Type"], P["Type"]> | undefined => {
      let h = 0;
      for (const [at, name] of names.entries()) {
        const theirs = name === me ? part : heard.get(name)?.part;
        if (theirs === undefined) {
          return undefined;
        }
        h = add(addString(h, name), theirs);
        h = addString(h, JSON.stringify(picks[at]?.value ?? null));
      }
      h = addString(h, JSON.stringify(values.get(named(key)) ?? null));
      return {
        me,
        others: names.filter((name) => name !== me),
        seed: finish(h),
        settings: decoded(key),
        picks: new Map(
          names.map((name, at) => [name, picked(picks[at] ?? NO_PICK)])
        ),
      };
    };

    /** Begins the game with what it is given, if it can, and says so. */
    const beginWith = (ready: Ready | undefined) =>
      Effect.suspend(() => {
        const start =
          ready === undefined || started !== undefined
            ? undefined
            : startOf(ready);
        if (start === undefined) {
          return Effect.void;
        }
        begun = ready;
        started = start;
        Deferred.doneUnsafe(decided, Exit.succeed(start));
        return sayBegun;
      });

    /** Why the game can't begin with these players, if it can't. */
    const unready = (all: readonly string[]): Refused | undefined => {
      const who = `${all.join(", ")} ${all.length === 1 ? "is" : "are"} in the lobby`;
      if (all.length < players.min) {
        return new Refused({
          reason: "too few",
          message: `${who}, and the game begins with ${players.min} players at least. Begin once more have joined.`,
        });
      }
      if (all.length > players.max) {
        return new Refused({
          reason: "too many",
          message: `${who}, and the game begins with ${players.max} players at most. Begin once some have left.`,
        });
      }
      if (needsSettings && current.version === 0) {
        return new Refused({
          reason: "no settings",
          message:
            "Nobody has set the game's settings. Set them with lobby.set, then begin.",
        });
      }
      const unpicked = all.filter((name) => pickOf(name).version === 0);
      if (needsPicks && unpicked.length > 0) {
        return new Refused({
          reason: "no pick",
          message: `${unpicked.join(", ")} ${unpicked.length === 1 ? "hasn't" : "haven't"} picked. Begin once each player has picked with lobby.pick.`,
        });
      }
      return undefined;
    };

    /** What every peer in the lobby is ready for, once it is the same. */
    const agreed = (): Ready | undefined => {
      const all = members();
      if (
        mine === undefined ||
        !same(mine, current) ||
        unready(all) !== undefined
      ) {
        return undefined;
      }
      // Each pick by its how-manieth, which only grows: two peers that each
      // saw the other ready for the same ones begin with the same.
      const picks = all.map(pickOf);
      for (const name of all) {
        const theirs = name === me ? undefined : heard.get(name)?.ready;
        if (
          name !== me &&
          (theirs === undefined ||
            !same(theirs.key, current) ||
            !sameNames(theirs.players, all) ||
            !samePicks(theirs.picks, picks))
        ) {
          return undefined;
        }
      }
      return { key: current, players: all, picks };
    };

    /** Reads what arrived, and begins the game once it is decided. */
    const poll = Effect.gen(function* () {
      let changed = false;
      // A player that says it began, the first by name.
      let told: Ready | undefined;
      for (const arrived of yield* listener.receive()) {
        if ("topic" in arrived) {
          if (arrived.topic !== TOPIC || arrived.from === me) {
            continue;
          }
          const read = readWord(arrived.body);
          if (Exit.isFailure(read)) {
            continue;
          }
          const said = read.value;
          if (
            (said.pick !== undefined && !fits(said.pick)) ||
            (said.ready !== undefined && !said.ready.picks.every(fits))
          ) {
            continue;
          }
          if (said.settings !== undefined) {
            const value = Schema.decodeUnknownExit(codec)(said.settings.value);
            if (Exit.isFailure(value)) {
              continue;
            }
            adopt(said.settings.key, said.settings.value);
          }
          if (said.begun === true && said.ready !== undefined) {
            told ??= said.ready;
          }
          const before = heard.get(arrived.from);
          if (before === undefined || said.n > before.n) {
            heard.set(arrived.from, said);
            // A peer heard for the first time hears this one's word, and a
            // ready word names every pick.
            changed ||=
              before === undefined ||
              (said.pick ?? NO_PICK).version !==
                (before.pick ?? NO_PICK).version;
          }
        } else if ("from" in arrived) {
          held.push(arrived);
          // A player whose session plays, and that hasn't said with whom it
          // began, says it once this peer speaks.
          if (!asked.has(arrived.from)) {
            asked.add(arrived.from);
            changed = true;
          }
        } else if ("joined" in arrived) {
          changed = true;
        } else if (heard.delete(arrived.left)) {
          changed = true;
        }
      }
      if (changed) {
        // A newcomer hears this peer, and a ready word names who is here now.
        yield* say;
      }
      if (
        started === undefined &&
        told !== undefined &&
        !told.players.includes(me)
      ) {
        return yield* new Full({ players: told.players });
      }
      yield* beginWith(told ?? agreed());
      yield* notify;
    });

    /** Reads what arrives until the game begins, or can't. */
    const reading = Effect.gen(function* () {
      while (started === undefined) {
        yield* poll;
        if (started === undefined) {
          yield* Effect.sleep("20 millis");
        }
      }
    });

    const open = (what: string): Effect.Effect<void> =>
      started === undefined
        ? Effect.void
        : Effect.die(
            new Error(
              `${what} after the game began. The lobby is done once lobby.start has succeeded: change the game through its session.`
            )
          );

    // A peer already here learns of this one, and says its own word.
    yield* say;
    shown = looks();
    yield* reading.pipe(
      // lobby.start fails with what stopped the reading, or is interrupted
      // with it when the lobby's scope closes first.
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : Deferred.failCause(decided, exit.cause)
      ),
      Effect.forkScoped
    );

    const room = (): Room<S["Type"], P["Type"]> => ({
      members: members(),
      settings: current.version === 0 ? undefined : decoded(current),
      picks: new Map(members().map((name) => [name, picked(pickOf(name))])),
      waitingFor: waitingFor(),
    });

    return {
      me,
      players,
      get members() {
        return members();
      },
      get settings() {
        return current.version === 0 ? undefined : decoded(current);
      },
      get picks() {
        return new Map(members().map((name) => [name, picked(pickOf(name))]));
      },
      get waitingFor() {
        return waitingFor();
      },
      set: (settings) =>
        Effect.andThen(
          open("lobby.set was called"),
          Effect.suspend(() => {
            const value = Schema.encodeUnknownExit(codec)(settings);
            if (Exit.isFailure(value)) {
              return Effect.die(Cause.squash(value.cause));
            }
            adopt({ version: current.version + 1, by: me }, value.value);
            mine = undefined;
            return Effect.andThen(say, notify);
          })
        ),
      pick: (pick) =>
        Effect.andThen(
          open("lobby.pick was called"),
          Effect.suspend(() => {
            const value = Schema.encodeUnknownExit(pickCodec)(pick);
            if (Exit.isFailure(value)) {
              return Effect.die(Cause.squash(value.cause));
            }
            own = { version: own.version + 1, value: value.value };
            return Effect.andThen(say, notify);
          })
        ),
      ready: () =>
        Effect.andThen(
          open("lobby.ready was called"),
          Effect.suspend(() => {
            mine = current;
            return say.pipe(
              Effect.andThen(beginWith(agreed())),
              Effect.andThen(notify)
            );
          })
        ),
      begin: () =>
        Effect.suspend((): Effect.Effect<void, Transport.Closed | Refused> => {
          // The game has begun, or began without this peer.
          if (Deferred.isDoneUnsafe(decided)) {
            return Effect.void;
          }
          const all = members();
          const refused = unready(all);
          return refused === undefined
            ? beginWith({ key: current, players: all, picks: all.map(pickOf) })
            : Effect.fail(refused);
        }),
      start: Deferred.await(decided),
      subscribe: (listener) => {
        // As the lobby has it now, before the listener is kept: one that
        // throws here is not subscribed.
        listener();
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      changes: Stream.callback(
        (queue) => {
          // What the room looked like when it was last handed.
          let told: string | undefined;
          const tell = (): void => {
            const now = looks();
            if (now !== told) {
              told = now;
              Queue.offerUnsafe(queue, room());
            }
          };
          return Effect.acquireRelease(
            Effect.sync(() => {
              tell();
              listeners.add(tell);
            }),
            () =>
              Effect.sync(() => {
                listeners.delete(tell);
              })
          ).pipe(
            // The room changes no more once the game has begun, or can't:
            // the room it began with is the last.
            Effect.andThen(Effect.exit(Deferred.await(decided))),
            Effect.andThen(Effect.sync(tell)),
            Effect.andThen(Queue.end(queue))
          );
        },
        { bufferSize: 1, strategy: "sliding" }
      ),
      connect: (session, connectOptions) =>
        Effect.suspend(() => {
          if (started === undefined) {
            return Effect.die(
              new Error(
                "lobby.connect was called before the game began. Make the session with what lobby.start succeeds with, then connect it."
              )
            );
          }
          const names = [started.me, ...started.others].toSorted(byName);
          if (session.me !== me || !sameNames(session.peers, names)) {
            return Effect.die(
              new Error(
                `lobby.connect was given a session of ${session.peers.join(", ")} as "${session.me}", and the lobby began with ${names.join(", ")} as "${me}". Make the session with what lobby.start succeeds with.`
              )
            );
          }
          let first = true;
          const handed: Transport.Listener = {
            send: listener.send,
            receive: () =>
              Effect.flatMap(listener.receive(), (arrived) => {
                const given = first ? [...held, ...arrived] : arrived;
                first = false;
                // A peer that speaks in the lobby, or joins the room, may
                // not have heard what this one began with.
                const asked = arrived.some((one) =>
                  "topic" in one
                    ? one.topic === TOPIC && one.from !== me
                    : "joined" in one
                );
                return asked
                  ? Effect.as(sayBegun, given)
                  : Effect.succeed(given);
              }),
          };
          return Transport.connect(session, connectOptions).pipe(
            Effect.provide(Transport.layer(handed))
          );
        }),
    };
  });
