/**
 * What the page's UI may see of the game, hear from it, and ask of it. The
 * UI imports this module and the canvas it plays on, and nothing else of the
 * game: no component, no system, no world.
 */
// In a game of your own these are "arcadekit/Action", "arcadekit/Event" and
// "arcadekit/View".
import * as Action from "arcadekit/Action";
import * as Event from "arcadekit/Event";
import * as View from "arcadekit/View";
import { Schema } from "effect";

export type PhaseName = "title" | "playing" | "paused";

/** The size of the canvas the game is drawn on. */
export const WIDTH = 480;
export const HEIGHT = 320;

// --- what the UI may see ---------------------------------------------------------
// Each with the value it has before the game has said anything.

/** What the menu is drawn from. It changes when the game starts, pauses or ends. */
export const Menu = View.define("page/Menu", { phase: "title" as PhaseName });

/** What the heads-up display is drawn from. It changes when a star is caught. */
export const Hud = View.define("page/Hud", {
  caught: 0,
  level: "Absent" as "Absent" | "Loading" | "Ready" | "Failed",
});

// --- what the UI may hear -----------------------------------------------------------

/** Stars caught in a tick: a fact the UI hears once, each time. */
export const Caught = Event.define(
  "page/Caught",
  Schema.Struct({ stars: Schema.Int })
);

// --- what the UI may ask for -------------------------------------------------------
// The same actions the keys are bound to: a button is one more way to send one.

export const Start = Action.define("page/Start");
export const Quit = Action.define("page/Quit");
export const TogglePause = Action.define("page/TogglePause");
