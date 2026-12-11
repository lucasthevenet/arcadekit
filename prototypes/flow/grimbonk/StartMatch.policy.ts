import { Effect } from "effect";

import { Game } from "../src/index.ts";
import { Match } from "./Match.scene.ts";
import { Party } from "./Party.scene.ts";
import { MatchBegan } from "./Party.world.ts";

/**
 * Whenever a party begins a match, cover the party with the match. The
 * party is set aside, and it is back when the match ends. The policy
 * awaits that. It does not retry.
 */
export class StartMatch extends Game.Policy("StartMatch", {
  from: Party,
  on: [MatchBegan],
  play: Match,
  cover: true,
}) {}

export const StartMatchLive = StartMatch.toLayer(
  Effect.succeed((began) => ({ room: began.room }))
);
