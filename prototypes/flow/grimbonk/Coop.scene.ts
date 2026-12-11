/**
 * A run that may join a room. The class is the schema. `CoopLive` is the
 * behaviour, and it is the only place the scene reaches `Rooms`.
 */
import { Effect, Schema } from "effect";

import { Link, Scene } from "../src/index.ts";
import { CoopWorld } from "./Coop.world.ts";
import { HostGone, RoomFull, Rooms } from "./Rooms.ts";

export class Coop extends Scene.Tag("Coop", {
  world: CoopWorld,
  args: { code: Schema.NullOr(Schema.String) },
  rejects: [RoomFull, HostGone],
}) {}

export const CoopLive = Coop.toLayer(
  Effect.gen(function* () {
    const rooms = yield* Rooms;
    return ({ code }) => (code === null ? Link.alone : rooms.join(code));
  })
);
