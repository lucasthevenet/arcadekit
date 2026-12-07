/**
 * The page's bridge to the runs it plays, made of the protocol alone: the
 * views the UI watches, the event it hears and the actions it sends. It
 * names no game, so a test can give the page a game of its own.
 */
import { Arcade } from "@arcadekit/effect-ui";

import { Caught, Hud, Menu, Quit, Start, TogglePause } from "./protocol.ts";

export const Play = Arcade.make("page/Play", {
  Menu,
  Hud,
  Caught,
  Start,
  Quit,
  TogglePause,
});
