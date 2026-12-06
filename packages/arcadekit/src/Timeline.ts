/**
 * Going back in a game: a moment of it, captured in memory, what the game
 * held then, and the rewind that puts the same app back to it.
 *
 *   const moment = yield* Timeline.capture(app)   // fails with Save.Refused
 *   yield* app.tick(1 / 60)
 *   Timeline.contents(moment)                     // what it held then, read without going back
 *   const next = yield* Timeline.capture(app)
 *   Timeline.difference(moment, next)             // what the tick changed
 *   yield* Timeline.rewind(app, moment)           // the same app, as it was
 *
 * An undo, a search ahead or a rewind mechanic keeps moments, and a session
 * that runs ahead rewinds to them. A tool that shows a game at a tick it has
 * left reads them, and what changed between two of them. A game that never
 * goes back imports none of it. An undo keeps the game's turns with
 * `Timeline.keep`, and goes back one with `Timeline.undo`, or from the
 * game's keys and UI with the action `Timeline.Undo`:
 *
 *   yield* Timeline.keep(app)                     // in Driver.run's ready
 *   yield* Timeline.undo(app)                     // the game before its last turn
 *
 * A test finds a tick that a rewind doesn't run again the same way, with the
 * reins of a steered app: `Timeline.rerun` runs the tick twice from one
 * moment, and names the system after which the two runs differ.
 *
 * A moment holds what a save holds: the world, with the game's time, the
 * actions queued for the next tick and the events waiting to be read, and
 * what change queries haven't visited yet. It holds more: each singleton the
 * game only read, and, with `stages`, where the frame and input stages'
 * change queries had got to. It isn't a save. It holds the queued actions and
 * the events as they are, without encoding them, and it belongs to one app in
 * one run of the program. As a save does, it holds nothing of a `transient`
 * field.
 */
import { Cause, Effect, Exit, Schema } from "effect";
import type { Scope } from "effect";

import * as Action from "./Action.ts";
import { said } from "./ActionIntake.ts";
import type * as App from "./App.ts";
import { Watching, moved, partsOf } from "./App/Parts.ts";
import { GameTime, READER } from "./App/stage.ts";
import { placesOf } from "./Ecs/changes.ts";
import type { SavedChanges } from "./Ecs/changes.ts";
import type { Entity } from "./Ecs/component.ts";
import type { World, Moment as WorldMoment } from "./Ecs/World.ts";
import type { Told } from "./EventOutbox.ts";
import * as Plugin from "./Plugin.ts";
import type { Log, Since } from "./ReplayLog.ts";
import * as Save from "./Save.ts";
import { taking, visitsIn } from "./SaveWorld.ts";
import * as Signal from "./Signal.ts";

/**
 * A game at one moment, held in memory, which `Timeline.capture` returns,
 * `Timeline.rewind` goes back to, `Timeline.contents` reads and
 * `Timeline.difference` compares with another. Only its tick is public. The
 * kit never writes to it, so it holds what the game held then for as long as
 * it is kept, but for the value of a `json` or `ref` field and each payload,
 * which it holds by reference.
 *
 * @category Models
 */
export interface Moment {
  /** The number of ticks run when it was captured. */
  readonly tick: number;
}

/**
 * What capturing and rewinding need of an app. Every app provides it.
 *
 * @category Type-level
 */
export type Game = Pick<App.Any, "phase" | "time">;

/**
 * What a moment holds beyond its tick. Only `capture` makes one, so a moment
 * that is one of these was captured here.
 */
class Held implements Moment {
  constructor(
    readonly tick: number,
    /** The world it is of: a moment goes back to no other. */
    readonly of: World,
    readonly world: WorldMoment,
    /** Where the game was in what the stages between ticks were told. */
    readonly told: Told,
    readonly changes: readonly SavedChanges[],
    /** Whether `changes` holds the frame and input stages' places too. */
    readonly stages: boolean,
    /** Where the game was in its log, which goes back with it. */
    readonly since: Since
  ) {}
}

/** Refuses a call made while the app is running something. */
const between = (app: Game, call: string, rule: string): void => {
  const { phase } = app;
  if (phase !== "idle") {
    throw new Error(
      `Timeline.${call}() was called during ${phase === "input" ? "a run of the input stage" : phase === "handler" ? "an action's handler" : `a ${phase}`}. ${rule}`
    );
  }
};

/**
 * Captures a game as it is, to return to with `rewind`, and to read with
 * `contents` without going back. Run it between ticks: it dies during a
 * tick, a stage or a handler. A table, a sparse set or a singleton that did
 * not change since the last capture is shared with the moment before, not
 * copied.
 *
 * With `stages`, the moment also holds where the change queries of the frame
 * and input stages had got to, for a rewind that comes before those stages
 * run again. `Timeline.rerun` runs a tick twice that way. Without it,
 * their change queries visit everything again after a rewind, unless the
 * rewind is to run the same ticks again.
 *
 * Fails with `Save.Refused` when the world can't be captured: a field of an
 * entity's component holds a value that can't be saved, or commands are
 * queued but not applied. It captures a singleton, a queued action and a
 * waiting event as they are, even one that no save can hold.
 *
 * @category Running
 */
export const capture = (
  app: Game,
  options?: { readonly stages?: boolean }
): Effect.Effect<Moment, Save.Refused> =>
  Effect.suspend(() => {
    between(app, "capture", "A game is captured between ticks.");
    return held(app, options?.stages === true);
  });

/** Captures a game as it is, between ticks, as `capture` does. */
const held = (app: Game, stages: boolean): Exit.Exit<Held, Save.Refused> => {
  const { time } = app;
  const { commands, events, log, world } = partsOf(app);
  return Exit.map(
    taking(commands, "capture", () => world._capture()),
    (of) => {
      const places = visitsIn(of);
      return new Held(
        time.tick,
        world,
        of,
        events.mark(),
        // What runs between ticks has everything still to draw, unless it
        // is to draw nothing before the game comes back here.
        stages
          ? places
          : placesOf(places, (reader) => !reader.startsWith(READER)),
        stages,
        log.capture()
      );
    }
  );
};

/**
 * Puts a game back, in place, to a moment `capture` took of it. The app, its
 * world and its services stay the same objects, and hold what they held
 * then. Its log goes back to the length it had. Run it between ticks, with
 * a moment of this app captured since it last loaded a save with `app.load`:
 * it dies otherwise.
 *
 * The game plays on from there, with none of the turns `Timeline.keep` had
 * kept, which are of the game it left. The frame and input stages, and code
 * outside the game that reads an event, hear every event it emits from then
 * on, including one they heard before the rewind. Of the future the rewind
 * gives up, they hear nothing they hadn't read already.
 *
 * With `again`, the game goes back to run the same ticks again with what is
 * now known of them, as a session that runs ahead does. Each of them then
 * hears each event once. An event a tick emits again with the same payload
 * isn't heard twice, and only what the tick now does differently is heard.
 * The two stages' change queries visit what they had yet to visit, and the
 * entities that the future given up or the ticks run again change, spawn or
 * despawn, and no other.
 *
 * **Gotchas**
 *
 * - State kept outside the world, such as a module's variable that a system
 *   reads, stays as it is. `Timeline.rerun` finds a tick that reads such
 *   state.
 * - A `transient` field keeps its value where, since the moment, no loop or
 *   `set` wrote its component and no entity joined or left its table, as in
 *   a table no system touched. Elsewhere it is undefined.
 *
 * @category Running
 */
export const rewind = (
  app: Game,
  moment: Moment,
  options?: { readonly again?: boolean }
): Effect.Effect<void> =>
  Effect.suspend(() => {
    between(app, "rewind", "A game is put back between ticks.");
    const again = options?.again === true;
    putBack(app, moment, again);
    if (again) {
      // A game put back to run the same ticks again has not gone anywhere yet.
      return Effect.void;
    }
    const parts = partsOf(app);
    kept.get(parts.world)?.rewound();
    return moved(parts) ?? Effect.void;
  });

/** Puts a game back to a moment, between ticks, as `rewind` does. */
const putBack = (app: Game, moment: Moment, again: boolean): void => {
  const { commands, dispatcher, events, log, undrawn, world } = partsOf(app);
  if (!(moment instanceof Held) || moment.of !== world) {
    throw new Error(
      "Timeline.rewind() was given a moment that this app did not capture. A moment is of one app, in one run of the program: to bring a game back from elsewhere, save it and load the save."
    );
  }
  const refused = log.refuses(moment.since);
  if (refused !== undefined) {
    throw new Error(`Timeline.rewind() was given a moment ${refused}`);
  }
  dispatcher.flush();
  // What is queued on the buffer was never part of the world.
  commands.rollback(0);
  world._rewind(
    moment.world,
    moment.changes,
    again && !moment.stages ? (reader) => reader.startsWith(READER) : undefined
  );
  events.rewound(moment.told, again);
  undrawn.rewound(world.singleton(GameTime).tick, again);
  commands.apply();
};

/**
 * Where two runs of one tick first differed, as `Timeline.rerun` found it.
 *
 * @category Models
 */
export interface Differed {
  /** The tick that ran twice. */
  readonly tick: number;
  /**
   * The system after which the world's hash first differed. Undefined when it
   * differed before the first system ran: in the handler of an action queued
   * for the tick, or in a hook of a state.
   */
  readonly system: string | undefined;
}

/**
 * Runs a tick of a steered app, puts the game back to the moment before it,
 * and runs the same tick again from there. It succeeds with where the two
 * runs first differed, or with undefined when they ran the same. It compares
 * the world's hash before the first system and after each one, and names the
 * first system after which the hashes differ, or after which one run went on
 * and the other had failed.
 *
 *   const reins = yield* App.steer(Duel).pipe(Seed.withSeed(1))
 *   yield* reins.app.input()
 *   const differed = yield* Timeline.rerun(reins, 1 / 60)   // undefined, or { tick, system }
 *
 * The rest of the game sees the tick once, as a rewind with `again` has it:
 * the frame and input stages hear each event once and see each change once,
 * and the log holds the tick once. It fails with `Save.Refused` when the game
 * can't be captured, and the tick doesn't run then. A run can fail and still
 * hash as the other did, as when the handler of an action queued for the
 * tick dies, since the tick goes on. When the hashes agree, it fails as the
 * first run did if that run failed, and otherwise as the second did. It
 * succeeds with undefined only when both runs succeeded.
 *
 * **When to use**
 *
 * Use in a test, to find what a tick reads that a rewind doesn't put back:
 * state kept in a service, a plugin or a module, or a value from outside the
 * game, such as `Date.now()`. A session that runs ahead runs such a tick
 * otherwise when it runs it again, and a replay or a load may. It costs a
 * capture of the game, a second run of the tick, and a world hash before the
 * first system and after each one. A tick the reins run themselves costs
 * none of it.
 *
 * **Details**
 *
 * It takes the reins `App.steer` made, since only they run a steered app's
 * tick, and only their `tick` tells it the world's hash. A `tick` that tells
 * it nothing, such as an `app.tick`, runs once, and then it dies. Run it
 * between ticks: it dies anywhere else.
 *
 * @category Running
 */
export const rerun = <E>(
  reins: Pick<App.Reins<E>, "tick"> & { readonly app: Game },
  delta: number
): Effect.Effect<Differed | undefined, E | Save.Refused> =>
  Effect.gen(function* () {
    const { app } = reins;
    between(app, "rerun", "A tick is run twice between ticks.");
    // The world's hash before the first system, and after each one, by
    // where it was taken. A run that failed has none from there on.
    const run = Effect.fnUntraced(function* () {
      const hashes: number[] = [];
      const systems: (string | undefined)[] = [];
      const exit = yield* Effect.exit(
        Effect.provideService(reins.tick(delta), Watching, (system, hash) => {
          hashes.push(hash);
          systems.push(system);
        })
      );
      return { exit, hashes, systems };
    });
    const moment = yield* held(app, true);
    const first = yield* run();
    // A tick of a steered app tells its hash before its first system.
    if (Exit.isSuccess(first.exit) && first.hashes.length === 0) {
      throw new Error(
        "Timeline.rerun() was given a tick that is not its reins'. Give it the reins App.steer returned, whose tick runs the app."
      );
    }
    putBack(app, moment, true);
    const second = yield* run();
    const once = first.hashes;
    const again = second.hashes;
    const length = Math.min(once.length, again.length);
    let at = 0;
    while (at < length && once[at] === again[at]) {
      at++;
    }
    if (at < length || once.length !== again.length) {
      return {
        tick: app.time.tick,
        // Where the two first differ, or where the run that went further
        // went on to and the other did not.
        system: (once.length > again.length ? first : second).systems[at],
      };
    }
    // The runs hashed alike, though one may have failed where a tick goes on.
    yield* Exit.isFailure(first.exit) ? first.exit : second.exit;
    return undefined;
  });

/**
 * What a game held at a moment: its tick, and its entities, its singletons
 * and its stores, as `app.inspect()` gives them.
 *
 * @category Models
 */
export type Contents = Pick<
  App.Inspection,
  "tick" | "entities" | "singletons" | "stores"
>;

/**
 * Returns what a game held at a moment `Timeline.capture` took: its tick,
 * every live entity with its components, its singletons and what its stores
 * held, as `app.inspect()` gave them then. It makes its objects for the
 * call, but for the value of a `json` or `ref` field, which is the one the
 * moment holds and the game may hold too. A `transient` field is left out,
 * since a moment holds no copy of it.
 *
 *   const moment = yield* Timeline.capture(app)
 *   yield* app.tick(1 / 60)
 *   Timeline.contents(moment).entities         // as they were before the tick
 *
 * It reads the moment alone. The game stays where it is, and plays on as it
 * would have: its hash, its contents and its next ticks are the same. It
 * reads a moment of any app of this program, at any time, even one of a
 * future that a rewind gave up. It throws for a moment that
 * `Timeline.capture` did not take.
 *
 * **When to use**
 *
 * Use to show a game at a tick it has left, as a time machine for a game
 * does, without going back to it. To show what changed between two moments,
 * use `Timeline.difference`, which costs what changed, where two contents
 * cost all the game held at each.
 *
 * @category Running
 */
export const contents = (moment: Moment): Contents => {
  if (!(moment instanceof Held)) {
    throw new Error(
      "Timeline.contents() was given a moment that Timeline.capture did not take. A moment is of one app, in one run of the program."
    );
  }
  return { tick: moment.tick, ...moment.of._contentsAt(moment.world) };
};

/**
 * What a part of a game held at each of two moments: `before` at the first
 * moment given to `Timeline.difference`, and `after` at the second. A side is
 * absent where that moment did not hold the part.
 *
 * @category Models
 */
export interface Change<A> {
  readonly before?: A;
  readonly after?: A;
}

/**
 * What a game held at one moment and not at another, as
 * `Timeline.difference` gives it. Each part is as `Timeline.contents` shows
 * it at its moment, and each list is in order of index.
 *
 * @category Models
 */
export interface Difference {
  /** The tick of each moment. */
  readonly tick: { readonly before: number; readonly after: number };
  /**
   * The entities `after` holds and `before` does not, each with its
   * components as `Timeline.contents(after)` shows them.
   */
  readonly added: Contents["entities"];
  /**
   * The entities `before` holds and `after` does not, each with its
   * components as `Timeline.contents(before)` shows them.
   */
  readonly removed: Contents["entities"];
  /**
   * The entities both hold of which a component differs, each with the
   * components that differ, by name: its table's components in order of
   * name, then its sparse ones. A component the entity gained or lost has
   * one side.
   */
  readonly changed: readonly {
    readonly id: Entity;
    readonly components: Readonly<Record<string, Change<object>>>;
  }[];
  /**
   * The singletons that differ, by name. One that a moment does not hold
   * has no side there.
   */
  readonly singletons: Readonly<Record<string, Change<object>>>;
  /**
   * The stores that differ, by store name: what a save holds of each at
   * `before` and at `after`. One that holds nothing at a moment has no side
   * there.
   */
  readonly stores: Readonly<Record<string, Change<unknown>>>;
}

/**
 * Returns what a game held at `after` that it did not hold at `before`, and
 * the other way, for two moments `Timeline.capture` took of one app: the
 * entities spawned and those despawned, each with its components, the
 * components that differ of the entities both hold, the singletons that
 * differ and the stores that differ, each with what it was and what it is.
 * Either moment may be the earlier, and the two may be of two futures of
 * the game, one of which a rewind gave up.
 *
 *   const moment = yield* Timeline.capture(app)
 *   yield* app.tick(1 / 60)
 *   const next = yield* Timeline.capture(app)
 *   Timeline.difference(moment, next).changed   // what the tick changed
 *
 * **Details**
 *
 * - An entity is its id, its generation with it: a slot freed and used
 *   again is one entity removed and another added.
 * - A difference is of what `Timeline.contents` shows of each moment: the
 *   entities with their components, the singletons and the stores. Two
 *   values of a part differ where the hash tells them apart: two numbers
 *   when their bits do, with every NaN the same and 0 apart from -0, a
 *   `Field.array` when one of its numbers does, a `json` value when its
 *   plain data does, and a `ref` value when it is another object that its
 *   codec encodes otherwise. A `transient` field is never part of it, since
 *   a moment holds no copy of it.
 * - The hash covers what a difference does not list: the random
 *   generator's state, the ids to come, and whether a singleton was written.
 *   A singleton only read, then written with its initial value, is not
 *   listed.
 * - A difference lists what the hash does not tell apart in two cases. A
 *   singleton that one moment lists and the other does not has one side, so
 *   a first read lists it with its initial value. A store differs when what
 *   a save holds of it does, even one the hash leaves out, such as the
 *   places of the change queries, `arcadekit/changes`.
 * - It costs what changed between the two moments, as a capture costs what
 *   changed since the last. It reads nothing of a component's columns, a
 *   sparse set, a singleton or a store that the two moments share, and of a
 *   table they share only its ids, up to one pass over the ids of the game,
 *   when a sparse component differs of an entity in one.
 *
 * It reads the two moments alone. The game stays where it is, and plays on
 * as it would have: its hash, its contents and its next ticks are the same.
 * It throws for a moment that `Timeline.capture` did not take, and for two
 * moments of two apps. A `json` value that the game wrote into after the
 * capture, so that JSON cannot write it, throws where the difference
 * compares it with another.
 *
 * **When to use**
 *
 * Use to show what a tick changed, as a time machine for a game does when it
 * steps from one tick to the next.
 *
 * @category Running
 */
export const difference = (before: Moment, after: Moment): Difference => {
  if (!(before instanceof Held) || !(after instanceof Held)) {
    throw new Error(
      "Timeline.difference() was given a moment that Timeline.capture did not take. A moment is of one app, in one run of the program."
    );
  }
  if (before.of !== after.of) {
    throw new Error(
      "Timeline.difference() was given moments of two apps. A difference is of two moments of one app."
    );
  }
  return {
    tick: { before: before.tick, after: after.tick },
    ...before.of._differenceAt(before.world, after.world),
  };
};

// --- turns: what an undo goes back to, and a redo forward to ------------------------

/**
 * Asks to go back a turn, in a game whose app `Timeline.keep` keeps. It is an
 * action like any other: a key bound to it in the input stage, or a UI that
 * sends it, issues it, and the rules may enqueue it. The tick that applies it
 * runs, and the app then goes back to where the game was before its last
 * turn. A game lists `Timeline.plugin` to handle it.
 *
 *   yield* ui.send(Timeline.Undo)
 *
 * @category Actions
 */
export const Undo = Action.define("arcadekit/Timeline.Undo");

/**
 * Asks to go forward again a turn that `Timeline.Undo` went back, as
 * `Timeline.redo` does, after the tick that applies it.
 *
 * @category Actions
 */
export const Redo = Action.define("arcadekit/Timeline.Redo");

/** What the rules asked of the app that keeps the game's turns. */
interface Asking {
  readonly to: "undo" | "redo";
}
const Asked = Signal.define(
  "arcadekit/Timeline.Asked",
  Schema.Struct({ to: Schema.Literals(["undo", "redo"]) })
);

/**
 * Handles `Timeline.Undo` and `Timeline.Redo`, so that a game's keys, its UI
 * and its rules can ask for them. A game that lists it and whose app nothing
 * keeps, as a replay or a server, applies them and changes nothing.
 *
 * @category Plugins
 */
export const plugin = Plugin.make("arcadekit/Timeline", {
  handlers: [
    Action.handler(Undo, function* () {
      (yield* Signal.Emitter(Asked)).emit({ to: "undo" });
    }),
    Action.handler(Redo, function* () {
      (yield* Signal.Emitter(Asked)).emit({ to: "redo" });
    }),
  ],
});

/**
 * What keeping a game's turns needs of an app: an app that ticks by itself.
 * A steered app, as `App.steer` makes it, has no `tick`, and a turn it went
 * back would move the game behind the back of the code that holds its reins.
 *
 * @category Type-level
 */
export type Kept = Pick<App.Any, "phase" | "time" | "tick">;

/** The turns of an app that `keep` keeps. */
class Turns {
  /** The game before each turn, the last one last. */
  readonly back: Held[] = [];
  /** The game after each turn that was gone back, the next one last. */
  readonly ahead: Held[] = [];
  /**
   * The game where it last stood still, between two ticks, once it was
   * captured: when something from outside arrived since, or the game went
   * back or forward to it. A tick at rest captures nothing.
   */
  private standing: Held | undefined;
  /** How long the log was, and how many saves it had loaded, when it stood still. */
  private logLength: number;
  private loads: number;

  private readonly app: Kept;
  private readonly log: Log;
  private readonly last: number;
  private readonly asked: { readonly read: () => readonly Asking[] };

  constructor(
    app: Kept,
    last: number,
    asked: { readonly read: () => readonly Asking[] }
  ) {
    this.app = app;
    this.log = partsOf(app).log;
    this.last = last;
    this.asked = asked;
    this.standing = this.take();
    this.logLength = this.standing.since.logLength;
    this.loads = this.standing.since.loads;
  }

  /** Captures the game where it stands, before something from outside arrives. */
  arriving(): void {
    this.standing ??= this.take();
  }

  /** Gives up every turn, of the game a rewind from outside left. */
  rewound(): void {
    this.back.length = 0;
    this.ahead.length = 0;
    this.standing = undefined;
  }

  private take(): Held {
    const taken = held(this.app, false);
    if (Exit.isFailure(taken)) {
      throw new Error(
        `Timeline.keep could not keep a turn of the game: ${said(Cause.squash(taken.cause))} A game whose turns are kept holds only what can be saved.`
      );
    }
    return taken.value;
  }

  /** Goes back or forward a turn, and says whether there was one to go to. */
  go(to: "undo" | "redo"): boolean {
    const [from, into] =
      to === "undo" ? [this.back, this.ahead] : [this.ahead, this.back];
    const next = from.pop();
    if (next === undefined) {
      return false;
    }
    into.push(this.standing ?? this.take());
    putBack(this.app, next, false);
    this.standing = next;
    this.logLength = next.since.logLength;
    return true;
  }

  /**
   * The game has moved, by a tick, a dispatched action, a load or a rewind:
   * it goes where the rules asked, or, for a turn of moves from outside, the
   * game as it stood before the turn is kept to go back to and the turns
   * ahead are given up. A load gives up every turn, and a tick with no move
   * none.
   */
  moved(): void {
    let went = false;
    for (const { to } of this.asked.read()) {
      went = this.go(to) || went;
    }
    if (went) {
      return;
    }
    const { log } = this;
    if (this.loads !== log.loads) {
      this.back.length = 0;
      this.ahead.length = 0;
    } else if (
      // A move from outside that the rules took, which captured the game
      // before it when it arrived.
      this.standing !== undefined &&
      log.entries
        .slice(this.logLength)
        .some(
          (entry) =>
            !Action.isHashCheck(entry) &&
            entry.refused === undefined &&
            entry.name !== Undo.name &&
            entry.name !== Redo.name
        )
    ) {
      this.back.push(this.standing);
      if (this.back.length > this.last) {
        this.back.shift();
      }
      this.ahead.length = 0;
    }
    this.standing = undefined;
    this.logLength = log.entries.length;
    this.loads = log.loads;
  }
}

/** The turns kept of each app's world. */
const kept = new WeakMap<object, Turns>();

/** The turns `keep` keeps of an app, or a defect that says it keeps none. */
const turnsOf = (app: Game, call: string): Turns => {
  const turns = kept.get(partsOf(app).world);
  if (turns === undefined) {
    throw new Error(
      `Timeline.${call}() was called on an app whose turns nothing keeps. Keep them with Timeline.keep(app), as Driver.run's ready can.`
    );
  }
  return turns;
};

/**
 * Keeps the turns of a game, for an undo: the game as it was before each
 * turn, for as long as the scope it runs in lasts. A turn is what a tick or a
 * dispatched action did with what came from outside: a move of the player's,
 * by a key, a UI or `app.enqueue`. A move the rules refuse changes nothing,
 * and is no turn.
 *
 *   const run = yield* Driver.start(Puzzle, { hz: 60, ticks: "whenNeeded" })
 *   yield* Timeline.keep(run.app)
 *   yield* Timeline.undo(run.app)      // or, from the game's keys and UI, Timeline.Undo
 *
 * **Details**
 *
 * - It captures the game as `Timeline.capture` would when a move arrives,
 *   before the tick or the dispatch that applies it, which costs what
 *   changed since the last capture. A tick with no move captures nothing.
 * - It keeps the `last` turns, 100 by default, and lets go of older ones.
 * - Going back a turn keeps the game as it was, for `Timeline.redo` to go
 *   forward to, until the next move: a move, a load or a rewind gives up
 *   every turn ahead. A tick with no move gives up none, so a game that ticks
 *   by itself keeps its redo as a game that ticks only when needed does.
 * - `app.load` and `Timeline.rewind` give up every turn kept, since they are
 *   of the game the load replaced or the rewind left.
 *
 * **Gotchas**
 *
 * - A steered app, as `App.steer` makes it, can't be kept: it has no `tick`,
 *   and going back would move the game behind the back of the code that
 *   holds its reins.
 * - A redo goes to the game as it was at the undo, and gives up the ticks
 *   run since, as an undo gives up those run since the turn. What moves at
 *   rest, such as a running timer, is as it was at the undo.
 *
 * @category Running
 */
export const keep = (
  app: Kept,
  options?: { readonly last?: number }
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    between(
      app,
      "keep",
      "The turns of a game are kept from between two ticks."
    );
    const { after, before, events, world } = partsOf(app);
    if (kept.has(world)) {
      throw new Error(
        "Timeline.keep() was called on an app whose turns are kept already. Keep them once."
      );
    }
    const last = options?.last ?? 100;
    if (!Number.isSafeInteger(last) || last < 1) {
      throw new Error(
        `Timeline.keep() was given ${last} turns to keep: a whole number from 1 up.`
      );
    }
    const turns = new Turns(app, last, events.handle(Asked));
    const step = (): undefined => {
      turns.moved();
    };
    const arriving = () => {
      turns.arriving();
    };
    kept.set(world, turns);
    after.add(step);
    before.add(arriving);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        after.delete(step);
        before.delete(arriving);
        kept.delete(world);
      })
    );
  });

/**
 * Goes back a turn of a game whose turns `Timeline.keep` keeps: the game is
 * as it was before its last turn, in place, and succeeds with whether there
 * was a turn to go back. Run it between ticks: it dies anywhere else, and on
 * an app whose turns nothing keeps.
 *
 * It goes back as `Timeline.rewind` does, and the log goes back with it, so a
 * recording holds the turns that are left and replays to the game as it is.
 * A game's keys and its UI ask for it with `Timeline.Undo`.
 *
 * @category Running
 */
export const undo = (app: Game): Effect.Effect<boolean> =>
  Effect.sync(() => {
    between(app, "undo", "A turn is gone back between ticks.");
    return turnsOf(app, "undo").go("undo");
  });

/**
 * Goes forward again a turn that `Timeline.undo` went back, and succeeds with
 * whether there was one: the game is as it was before the undo, its time
 * and its log with it, and the ticks run since are given up. Run it between
 * ticks, before the next move: a move, a load or a rewind gives up every
 * turn ahead, and a tick with no move gives up none.
 *
 * @category Running
 */
export const redo = (app: Game): Effect.Effect<boolean> =>
  Effect.sync(() => {
    between(app, "redo", "A turn is gone forward between ticks.");
    return turnsOf(app, "redo").go("redo");
  });
