import { Frame, System } from "arcadekit";

import { MatchWorld } from "../grimbonk/Match.world.ts";
import { Look } from "../src/index.ts";
import { drawn } from "./Run.look.ts";

const DrawMatch = System.frame("host/DrawMatch", function* () {
  yield* Frame;
  drawn.match += 1;
});

export const MatchLook = Look.of(MatchWorld, { systems: [DrawMatch] });
