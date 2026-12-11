/** What the title screen's page may see and ask. */
import { Action, View } from "arcadekit";

import { Protocol } from "../src/index.ts";

export const Menu = View.define("grimbonk/Menu", {
  phase: "title" as const,
});

export const PlaySolo = Action.define("grimbonk/PlaySolo");
export const OpenParty = Action.define("grimbonk/OpenParty");

export const Title = Protocol.define("grimbonk/Title", {
  Menu,
  PlaySolo,
  OpenParty,
});
