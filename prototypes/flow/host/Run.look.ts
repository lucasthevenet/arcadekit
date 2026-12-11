/** How a solo run is drawn. The scene does not name it. */
import { Frame, System } from "arcadekit";

import { RunWorld } from "../grimbonk/Run.world.ts";
import { Look } from "../src/index.ts";

export const drawn = { run: 0, party: 0, match: 0 };

const DrawRun = System.frame("host/DrawRun", function* () {
  yield* Frame;
  drawn.run += 1;
});

export const RunLook = Look.of(RunWorld, { systems: [DrawRun] });
