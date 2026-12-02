import {
  Component,
  Field,
  Plugin,
  Query,
  Resource,
  System,
  Time,
} from "arcadekit";
/**
 * Things that fall: where they are, how fast they go, and what pulls them
 * down. The other plugins of the demo import what they need of it from
 * here, and nothing from `loops.ts`.
 */
import { Schema } from "effect";

import { fall } from "./loops.ts";

export const Position = Component.define("demo/Position", {
  x: Field.f32,
  y: Field.f32,
});
export const Velocity = Component.define("demo/Velocity", {
  x: Field.f32,
  y: Field.f32,
});
// Toggled often, so it lives in a sparse set and never moves entities around.
export const Frozen = Component.tag("demo/Frozen", { storage: "sparse" });

export const Gravity = Resource.make("demo/Gravity", Schema.Number).pipe(
  Resource.withDefault(-9.81)
);

/** What falls, to read. */
export const Bodies = Query.all(Position, Velocity).pipe(Query.without(Frozen));

/** What falls, to move. */
export const Falling = Bodies.pipe(Query.writes(Position, Velocity));

// The system reads what the loop needs, and the loop does the rest. The
// query excludes Frozen, a sparse tag, so each table arrives as runs of
// consecutive rows that are not frozen: a sparse component filters a raw
// loop, and is not its data.
export const Physics = System.tick("Physics", function* () {
  const gravity = yield* Gravity;
  const { delta } = yield* Time;
  (yield* Query.View(Falling)).eachChunk((start, end, pos, vel) =>
    fall(start, end, pos.x, pos.y, vel.x, vel.y, gravity, delta)
  );
});

export const plugin = Plugin.make("Physics", {
  systems: [Physics],
});
