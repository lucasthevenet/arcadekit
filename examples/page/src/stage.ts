/**
 * The canvas the page's runs play on, as an Effect UI service: the game each
 * run plays, how a run starts, and what the canvas gives every run on it.
 */
import { Arcade } from "@arcadekit/effect-ui";
import { Schema } from "effect";

import { Catch, Screen } from "./game.ts";

export class Stage extends Arcade.Canvas<Stage>()("page/Stage", {
  game: Catch,
  // A run is started with its seed. Another seed is another run, on the same
  // canvas.
  args: Schema.Struct({ seed: Schema.Number }),
  options: ({ seed }) => ({ hz: 60, seed }),
  // The canvas's 2D context, made once and drawn on by every run.
  layer: (canvas) => Screen.layer(canvas),
  // The page's keys and gamepads, and the pointer over the canvas.
  devices: (canvas) => ({
    target: canvas,
    preventDefault: ["ArrowLeft", "ArrowRight", "Space"],
  }),
}) {}
