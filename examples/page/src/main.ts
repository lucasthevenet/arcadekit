/**
 * A game in a page: stars fall at sixty ticks a second, a basket catches
 * them, and both are drawn on a canvas once per repaint.
 *
 * The page is built with Effect UI (page.ts). Play starts a run on its
 * canvas, New game starts another on the same canvas, and Leave stops it.
 * Enter starts the level, whose assets are loaded when it starts and let go
 * when it is left with Q. The arrow keys move the basket, and so does the
 * pointer while its button is held. P pauses the game, and Hold stops its
 * ticks from the page while the canvas goes on drawing. A star caught makes
 * a sound, which is the level's, and while the game is played there is
 * music, softer while it is paused.
 *
 *   pnpm --filter @arcadekit/example-page start
 */
import { BrowserHost } from "@effect/ui/html";
// In a game of your own this is "arcadekit/Browser/Browser".
import * as Browser from "arcadekit/Browser/Browser";
import { Layer } from "effect";

import { Sounds } from "./game.ts";
import { Page } from "./page.ts";

// The page is a Layer: Effect UI mounts it, and its canvas hosts the runs.
const Main = BrowserHost.mount(Page, {}, document.querySelector("#app")!);

// Browser.runMain runs it with the page's display, devices and sound around
// the whole UI: the runs follow the page's repaints and play through its
// sound. When the page goes away the UI is unmounted, which stops the run:
// its loop takes its frame request back, its app is closed, what was loaded
// is let go, and nobody listens any more.
Browser.runMain(Layer.launch(Main), {
  // The sheet's files, fetched and decoded for as long as the page lasts,
  // and played once it has been touched. The game plays from it, so without
  // it this does not compile.
  sounds: [Sounds],
});
