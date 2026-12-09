/**
 * The check of the server, run against a relay of its own: the one
 * `examples/relay` runs, `Relay.make()` behind a WebSocket server, on a port
 * of its own.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { onItsOwnPort } from "../../relay/src/relay.ts";
import { flow } from "./flow.ts";

/** How many players come at once: as many as the check's. */
const CROWD = 32;

/** A folder of its own for the server's save, until the scope closes. */
const folderOfItsOwn = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(path.join(tmpdir(), "meadow-"))),
  (folder) => Effect.sync(() => rmSync(folder, { recursive: true }))
);

describe("the dedicated server", () => {
  it.live(
    `hosts the meadow, keeps it across a restart beside a server of another room, takes ${CROWD} players at once, and refuses a room that is not a plain file name`,
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // The server and the crowd are in one room.
          const relay = yield* onItsOwnPort({ maxPeers: CROWD + 2 });
          const folder = yield* folderOfItsOwn;
          const said: string[] = [];
          yield* flow({
            relay,
            room: "meadow",
            folder,
            crowd: CROWD,
            say: (line) => Effect.sync(() => said.push(line)),
          });
          expect(said).toHaveLength(13);
        })
      ),
    30_000
  );
});
