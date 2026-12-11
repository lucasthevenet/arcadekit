import { Grimbonk, GrimbonkLive } from "../grimbonk/Grimbonk.game.ts";
/** The host. It wears the looks and provides the game's layer. */
import { Host } from "../src/index.ts";
import { MatchLook } from "./Match.look.ts";
import { PartyLook } from "./Party.look.ts";
import { RunLook } from "./Run.look.ts";

export const Battlefield = Host.canvas(Grimbonk, {
  looks: [RunLook, PartyLook, MatchLook],
  layer: GrimbonkLive,
});
