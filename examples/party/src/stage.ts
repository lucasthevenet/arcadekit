/**
 * The canvas the page plays on. A run is the player's program: its own game
 * alone, or a friend's it joined by a code. Another code, or none, is
 * another run on the same canvas. A match the party plays is drawn on it
 * from within the run, so the canvas shows the party or the match, one at a
 * time.
 */
import { Canvas } from "@arcadekit/effect-ui";
import { Console, Layer, Schema } from "effect";

import { Play } from "./play.ts";
import { alone, joined } from "./player.ts";
import type { Played } from "./player.ts";
import { Screen } from "./screen.ts";

export const Stage = Canvas.make("party/Stage", {
  bridge: Play,
  args: Schema.Struct({
    relay: Schema.String,
    queue: Schema.String,
    /** How long a room tries to connect again, in milliseconds, or none for the kit's. */
    reconnectFor: Schema.NullOr(Schema.Number),
    me: Schema.String,
    /** The code of the party joined, or none for the player's own game. */
    join: Schema.NullOr(Schema.String),
    /** How many runs were started, so that one may start again with the same code. */
    count: Schema.Number,
  }),
  start: ({ relay, queue, reconnectFor, me, join }) => {
    const options = {
      relay,
      queue,
      reconnectFor: reconnectFor ?? undefined,
      me,
      // How each match ended for the player, which the check reads.
      told: (played: Played) => Console.log(`played ${JSON.stringify(played)}`),
    };
    return join === null ? alone(options) : joined(options, join);
  },
  // The canvas's 2D context, which the party and the match draw on.
  layer: (canvas) =>
    Layer.succeed(Screen, canvas.getContext("2d") ?? undefined),
  devices: (canvas) => ({ target: canvas, preventDefault: ["Space"] }),
});
