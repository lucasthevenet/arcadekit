/**
 * The duel's rules: its state, what can happen, what players can ask for,
 * and how the world reacts.
 */
import {
  Action,
  Commands,
  Component,
  EntityId,
  Event,
  Field,
  Message,
  Plugin,
  Query,
  Singleton,
  System,
  World,
} from "arcadekit";
import { Effect, Schema } from "effect";

// --- state ---------------------------------------------------------------------
const Fighter = Component.define("duel/Fighter", {
  player: Field.u8,
  hp: Field.i32,
  energy: Field.i32,
});
export const Name = Component.define("duel/Name", {
  value: Field.json<string>(""),
});
// One per game, not one per entity: whose turn it is.
const Turn = Singleton.define("duel/Turn", { player: Field.u8 }, { player: 1 });

const Fighters = Query.all(Fighter).pipe(Query.writes(Fighter));
export const Standing = Query.all(Name, Fighter);

// --- what can happen -------------------------------------------------------------
// A rule reads these two, so they are messages, which a save holds while they
// wait. Defined with schemas too, so that a message can be written down.
export const Struck = Message.define(
  "duel/Struck",
  Schema.Struct({ target: EntityId, name: Schema.String, amount: Schema.Int })
);
const TurnEnded = Message.define(
  "duel/TurnEnded",
  Schema.Struct({ next: Schema.Literals([1, 2]) })
);
// Only the commentary hears this one, so it is an event.
export const Fell = Event.define(
  "duel/Fell",
  Schema.Struct({ entity: EntityId })
);

// --- what players can ask for ----------------------------------------------------
// Refusals are schemas too, so every peer and a save hold the same one.
class NotYourTurn extends Schema.TaggedError<NotYourTurn>()("NotYourTurn", {
  waitingFor: Schema.Number,
}) {}
class TooTired extends Schema.TaggedError<TooTired>()("TooTired", {
  energy: Schema.Number,
  cost: Schema.Number,
}) {}
class NoSuchFighter extends Schema.TaggedError<NoSuchFighter>()(
  "NoSuchFighter",
  {}
) {}

// Defined with schemas, so a move is checked however it arrives (from this
// program, a save file or the network) and the log can be written as JSON.
// Each declares what its handler may refuse it with.
export const Strike = Action.define("Strike", {
  payload: Schema.Struct({ attacker: EntityId, target: EntityId }),
  error: Schema.Union([NoSuchFighter, NotYourTurn, TooTired]),
});
export const Pass = Action.define("Pass", {
  payload: Schema.Struct({ player: Schema.Literals([1, 2]) }),
  error: NotYourTurn,
});

const STRIKE_COST = 2;
const STRIKE_DAMAGE = 4;

const strike = Action.handler(Strike, function* ({ attacker, target }) {
  const world = yield* World.writes(Fighter);
  const name = world.get(target, Name)?.value ?? "nobody";
  const me = world.get(attacker, Fighter);
  const them = world.get(target, Fighter);
  if (me === undefined || them === undefined) {
    return yield* NoSuchFighter.make({});
  }
  const turn = yield* Singleton.Read(Turn);
  if (me.player !== turn.player) {
    return yield* NotYourTurn.make({ waitingFor: turn.player });
  }
  if (me.energy < STRIKE_COST) {
    return yield* TooTired.make({ energy: me.energy, cost: STRIKE_COST });
  }
  // Every check has passed. Only now does anything change.
  world.set(attacker, Fighter, { energy: me.energy - STRIKE_COST });
  world.set(target, Fighter, { hp: them.hp - STRIKE_DAMAGE });
  (yield* Message.Emitter(Struck)).emit({
    target,
    name,
    amount: STRIKE_DAMAGE,
  });
  return them.hp - STRIKE_DAMAGE;
});

const pass = Action.handler(Pass, function* ({ player }) {
  const turn = yield* Singleton.Write(Turn);
  if (player !== turn.player) {
    return yield* NotYourTurn.make({ waitingFor: turn.player });
  }
  const next = player === 1 ? 2 : 1;
  turn.player = next;
  (yield* Message.Emitter(TurnEnded)).emit({ next });
});

// --- how the world reacts --------------------------------------------------------
const Casualties = System.tick("Casualties", function* () {
  const world = yield* World;
  const commands = yield* Commands;
  for (const { target } of (yield* Message.Reader(Struck)).read()) {
    const fighter = world.get(target, Fighter);
    if (fighter !== undefined && fighter.hp <= 0) {
      commands.despawn(target);
      (yield* Event.Emitter(Fell)).emit({ entity: target });
    }
  }
});

const Rest = System.tick("Rest", function* () {
  const fighters = yield* Query.View(Fighters);
  for (const { next } of (yield* Message.Reader(TurnEnded)).read()) {
    fighters.each((fighter) => {
      if (fighter.player === next) {
        fighter.energy += 2;
      }
    });
  }
});

// --- plugins -----------------------------------------------------------------------
/** The rules of the game, with nothing that talks to the outside world. */
export const Rules = Plugin.make("Rules", {
  // Listed so that a saved game, which names them, can be loaded.
  systems: [Casualties, Rest],
  handlers: [strike, pass],
  // Seats the two fighters. A replay runs it too, and a load doesn't: the
  // save holds them.
  setup: Effect.gen(function* () {
    const commands = yield* Commands.spawns(Name, Fighter);
    commands.spawn(
      Name.of({ value: "Knight" }),
      Fighter.of({ player: 1, hp: 10, energy: 4 })
    );
    commands.spawn(
      Name.of({ value: "Rogue" }),
      Fighter.of({ player: 2, hp: 11, energy: 3 })
    );
  }),
});
