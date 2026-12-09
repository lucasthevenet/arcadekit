/**
 * The page's bridge to the party's game: the views the UI watches, and the
 * actions it sends. The match is drawn on the same canvas, and the page reads
 * nothing of it.
 */
import { Bridge } from "@arcadekit/effect-ui";

import { GoOnline, Party, Status, StopLooking } from "./party.ts";

export const Play = Bridge.make("party/Play", {
  Status,
  Lobby: Party.View,
  GoOnline,
  StopLooking,
  Set: Party.Set,
  Pick: Party.Pick,
  Ready: Party.Ready,
});
