import { Effect } from "effect";

import { Game } from "../src/index.ts";
import { Party } from "./Party.scene.ts";
import { TitleScreen } from "./Title.scene.ts";
import { ChoseParty } from "./Title.world.ts";

/** Whenever the title chooses a party, play it. The title stops. */
export class OpenParty extends Game.Policy("OpenParty", {
  from: TitleScreen,
  on: [ChoseParty],
  play: Party,
}) {}

export const OpenPartyLive = OpenParty.toLayer(Effect.succeed(() => undefined));
