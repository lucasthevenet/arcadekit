/**
 * A page that plays its own game from the first frame, opens it to friends
 * as a party, and plays the matches a matchmaker finds for the party.
 *
 * Its player plays alone until Open a party opens the game on a room named
 * by a code, or Join takes it to a friend's party by its code. The leader
 * sets the map, each member picks a color and says it is ready, and the
 * leader asks the matchmaker for a match. The match plays on the same
 * canvas, Space to run, and once it is over the party gathers again.
 *
 *   bun run --cwd examples/relay start
 *   bun run --cwd examples/party matchmaker ws://localhost:8787
 *   bun run --cwd examples/party start
 *
 * Open the page as two players, and two more, with `?me=` in its address.
 */
import { BrowserHost } from "@effect/ui/html";
// In a game of your own this is "arcadekit/Browser/Browser".
import * as Browser from "arcadekit/Browser/Browser";
import { Layer } from "effect";

import { Page } from "./page.ts";

const Main = BrowserHost.mount(Page, {}, document.querySelector("#app")!);

// A party's game and its match go on while the page is hidden: the other
// players wait for this one's ticks.
Browser.runMain(Layer.launch(Main), { whenHidden: "play" });
