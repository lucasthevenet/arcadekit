/**
 * The game the server hosts: a meadow where each player has a body while it
 * is in, and leaves stones that stay when it goes. The server keeps the
 * meadow in a save, so a player that comes back finds its stones, and so does
 * the server when it starts again.
 */
import { Session } from "@arcadekit/net";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Query,
  Singleton,
} from "arcadekit";
import { Effect, Schema } from "effect";

/** A player's body, there while the player is in the game. */
export const Body = Component.define("meadow/Body", {
  who: Field.json<string>(""),
});
/** A stone a player left, which stays when the player goes. */
export const Stone = Component.define("meadow/Stone", {
  by: Field.json<string>(""),
  x: Field.i32,
  y: Field.i32,
});
/** How many times the server began the meadow again from its save. */
export const Runs = Singleton.define(
  "meadow/Runs",
  { resumed: Field.i32 },
  { resumed: 0 }
);

const Bodies = Query.all(Body);
const Stones = Query.all(Stone);

/** A player leaves a stone in the meadow. */
export const Place = Action.define("meadow/Place", {
  payload: Schema.Struct({ x: Schema.Int, y: Schema.Int }),
});

const place = Action.handler(Place, function* ({ x, y }, { from = "" }) {
  (yield* Commands.spawns(Stone)).spawn(Stone.of({ by: from, x, y }));
});

// A body comes with its player and goes with it, on the same tick on every
// peer.
const joined = Action.handler(Session.Joined, function* (_, { from = "" }) {
  (yield* Commands.spawns(Body)).spawn(Body.of({ who: from }));
});
const left = Action.handler(Session.Left, function* (_, { from }) {
  const commands = yield* Commands;
  (yield* Query.View(Bodies)).each((body, entity) => {
    if (body.who === from) {
      commands.despawn(entity);
    }
  });
});
// Begun again from its save, the server has nobody in its game yet: the
// bodies of the run before go, and the stones stay.
const resumed = Action.handler(Session.Resumed, function* () {
  const commands = yield* Commands;
  (yield* Query.View(Bodies)).each((_, entity) => {
    commands.despawn(entity);
  });
  (yield* Singleton.Write(Runs)).resumed += 1;
});

export const Meadow = App.define({
  handlers: [place, joined, left, resumed],
});

/**
 * What is in the meadow, read between two ticks: whose bodies, each stone as
 * who left it where, and how many times it was begun again from its save.
 */
export const inMeadow = (app: Pick<App.Any, "read">) =>
  Effect.gen(function* () {
    const bodies: string[] = [];
    const stones: string[] = [];
    (yield* app.read(Query.View(Bodies))).each((body) => {
      bodies.push(body.who);
    });
    (yield* app.read(Query.View(Stones))).each((stone) => {
      stones.push(`${stone.by} at ${stone.x},${stone.y}`);
    });
    const { resumed } = yield* app.read(Singleton.Read(Runs));
    return { bodies: bodies.toSorted(), stones: stones.toSorted(), resumed };
  });
