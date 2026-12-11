import { Game } from "../src/index.ts";
import { Coop, CoopLive } from "./Coop.scene.ts";
import { InviteFriends, InviteFriendsLive } from "./Invite.policy.ts";
import { Match } from "./Match.scene.ts";
import { OpenParty, OpenPartyLive } from "./OpenParty.policy.ts";
import { Party } from "./Party.scene.ts";
import { PlaySolo, PlaySoloLive } from "./PlaySolo.policy.ts";
import { Solo } from "./Solo.scene.ts";
import { StartMatch, StartMatchLive } from "./StartMatch.policy.ts";
import { TitleScreen } from "./Title.scene.ts";

/**
 * The game. Its layer is given every behaviour that is not already inline:
 * the co-op scene, and each policy.
 */
export class Grimbonk extends Game.Tag("Grimbonk", {
  scenes: [TitleScreen, Solo, Party, Match, Coop],
  home: TitleScreen,
  policies: [PlaySolo, OpenParty, InviteFriends, StartMatch],
}) {}

export const GrimbonkLive = Grimbonk.layer(
  CoopLive,
  PlaySoloLive,
  OpenPartyLive,
  InviteFriendsLive,
  StartMatchLive
);
