/**
 * The contract a co-op scene needs from outside: a room, joined by a code.
 * The scene declares it. A Layer implements it. A test implements it with
 * a fake.
 */
import type * as Driver from "arcadekit/Driver";
import { Context, Effect, Schema } from "effect";
import type { Scope } from "effect";

export class RoomFull extends Schema.TaggedError<RoomFull>()("RoomFull", {}) {}
export class HostGone extends Schema.TaggedError<HostGone>()("HostGone", {}) {}

export class Rooms extends Context.Service<
  Rooms,
  {
    readonly join: (
      code: string
    ) => Effect.Effect<
      Driver.Paced<RoomFull | HostGone> & Driver.Closes,
      RoomFull | HostGone,
      Scope.Scope
    >;
  }
>()("grimbonk/Rooms") {}
