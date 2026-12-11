/**
 * What a player of a run may see and ask. `Cheat` is not here: an action
 * in no protocol is internal.
 */
import { Action, View } from "arcadekit";
import { Schema } from "effect";

import { Protocol } from "../src/index.ts";

export const Hud = View.define("grimbonk/Hud", { score: 0 });

export const Invite = Action.define("grimbonk/Invite", {
  payload: Schema.Struct({ code: Schema.NullOr(Schema.String) }),
});

export const Play = Protocol.define("grimbonk/Play", { Hud, Invite });
