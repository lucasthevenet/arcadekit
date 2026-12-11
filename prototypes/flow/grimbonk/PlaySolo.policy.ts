import { Effect } from "effect";

import { Game } from "../src/index.ts";
import { Solo } from "./Solo.scene.ts";
import { TitleScreen } from "./Title.scene.ts";
import { ChoseSolo } from "./Title.world.ts";

/** Whenever the title chooses a solo run, play it. The title stops. */
export class PlaySolo extends Game.Policy("PlaySolo", {
  from: TitleScreen,
  on: [ChoseSolo],
  play: Solo,
}) {}

export const PlaySoloLive = PlaySolo.toLayer(Effect.succeed(() => undefined));
