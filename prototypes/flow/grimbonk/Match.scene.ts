import { Schema } from "effect";

import { Scene } from "../src/index.ts";
import { MatchEnded, MatchWorld } from "./Match.world.ts";

/** One match. It ends when the world emits `MatchEnded`. */
export class Match extends Scene.Tag("Match", {
  world: MatchWorld,
  args: { room: Schema.String },
  ends: MatchEnded,
}) {}
