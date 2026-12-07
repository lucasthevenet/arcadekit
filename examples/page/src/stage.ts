/**
 * The canvas the page's runs play on: how a run starts, and what the canvas
 * gives every run on it. It is where the game is named.
 */
import { Arcade } from "@arcadekit/effect-ui";
import { Driver, Seed } from "arcadekit";
import { Schema } from "effect";

import { Catch, Screen } from "./game.ts";
import { Play } from "./play.ts";

export const Stage = Arcade.canvas("page/Stage", {
  bridge: Play,
  // A run is started with its seed. Another seed is another run, on the same
  // canvas.
  args: Schema.Struct({ seed: Schema.Number }),
  start: ({ seed }) =>
    Driver.start(Catch, { hz: 60 }).pipe(Seed.withSeed(seed)),
  // The canvas's 2D context, made once and drawn on by every run.
  layer: (canvas) => Screen.layer(canvas),
  // The page's keys and gamepads, and the pointer over the canvas.
  devices: (canvas) => ({
    target: canvas,
    preventDefault: ["ArrowLeft", "ArrowRight", "Space"],
  }),
});
