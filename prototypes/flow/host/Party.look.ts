import { Frame, System } from "arcadekit";

import { PartyWorld } from "../grimbonk/Party.world.ts";
import { Look } from "../src/index.ts";
import { drawn } from "./Run.look.ts";

const DrawParty = System.frame("host/DrawParty", function* () {
  yield* Frame;
  drawn.party += 1;
});

export const PartyLook = Look.of(PartyWorld, { systems: [DrawParty] });
