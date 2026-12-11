import { Effect } from "effect";

import { Game } from "../src/index.ts";
import { Coop } from "./Coop.scene.ts";
import { Invited } from "./Run.world.ts";
import { Solo } from "./Solo.scene.ts";

/**
 * Whenever a solo run invites someone, play the co-op scene with that
 * code. The solo run stops only once the room has been joined: a full
 * room leaves the player where they were.
 */
export class InviteFriends extends Game.Policy("InviteFriends", {
  from: Solo,
  on: [Invited],
  play: Coop,
}) {}

export const InviteFriendsLive = InviteFriends.toLayer(
  Effect.succeed((invited) => ({ code: invited.code }))
);
