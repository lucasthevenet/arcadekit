/**
 * A hopper: an entity that walks, and teleports when a `Hop` sends it, with
 * the readers that draw it. The tests of where a teleporting entity is drawn
 * share it.
 */
import { Effect, Schema } from "effect";

import {
  Action,
  Commands,
  Component,
  Plugin,
  Query,
  System,
  Transform2d,
} from "../src/index.ts";

const { Position, Teleports } = Transform2d;

export const Hopper = Component.tag("t2/Hopper", {
  requires: [Position, Teleports],
});
export const Hoppers = Query.all(Position, Teleports).pipe(
  Query.with(Hopper),
  Query.writes(Position, Teleports)
);
export const Hop = Action.define("t2/Hop", {
  payload: Schema.Struct({ x: Schema.Number }),
});
export const hop = Action.handler(Hop, function* ({ x }) {
  (yield* Query.View(Hoppers)).each((position, teleports) => {
    position.x = x;
    teleports.count += 1;
  });
});
export const Walk = System.tick("t2/Walk", function* () {
  (yield* Query.View(
    Query.all(Position).pipe(Query.with(Hopper), Query.writes(Position))
  )).each((position) => {
    position.x += 10;
  });
});
export const Arrive = Plugin.make("t2/Arrive", {
  setup: Effect.gen(function* () {
    (yield* Commands.spawns(Hopper)).spawn(Hopper);
  }),
});
/**
 * Two readers that give no distance: where the hopper is drawn, where a
 * camera on it is, and where the world has it in each frame.
 */
export const readers = () => {
  const drawn: number[] = [];
  const camera: number[] = [];
  const is: number[] = [];
  const Hopping = Query.all(Position).pipe(Query.with(Hopper));
  const Draw = System.frame("t2/DrawHopper", function* () {
    const smooth = yield* Transform2d.smooth;
    (yield* Query.View(Hopping)).each((position, entity) => {
      drawn.push(smooth.position(entity, position).x);
      is.push(position.x);
    });
  });
  const Camera = System.frame("t2/CameraOnHopper", function* () {
    const smooth = yield* Transform2d.smooth;
    (yield* Query.View(Hopping)).each((position, entity) => {
      camera.push(smooth.position(entity, position).x);
    });
  });
  return { drawn, camera, is, Draw, Camera };
};
