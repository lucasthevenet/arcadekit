/**
 * What a spectator of the same run may see. The spectator cannot invite
 * anyone: that action is on `Play`, not here.
 */
import { Protocol } from "../src/index.ts";
import { Hud } from "./Play.protocol.ts";

export const Watch = Protocol.define("grimbonk/Watch", { Hud });
