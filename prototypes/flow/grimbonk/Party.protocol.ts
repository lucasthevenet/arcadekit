/** What a member of a party may see and ask. */
import { Action, View } from "arcadekit";
import { Schema } from "effect";

import { Protocol } from "../src/index.ts";

export const Lobby = View.define("grimbonk/Lobby", {
  phase: "together" as const,
});

export const BeginMatch = Action.define("grimbonk/BeginMatch", {
  payload: Schema.Struct({ room: Schema.String }),
});

export const Party = Protocol.define("grimbonk/Party", { Lobby, BeginMatch });
