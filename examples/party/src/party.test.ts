/**
 * The check of parties and matches, with no page, run against a relay of
 * its own: the one `examples/relay` runs, `Relay.make()` behind a WebSocket
 * server, on a port of its own.
 */
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { onItsOwnPort } from "../../relay/src/relay.ts";
import { flow } from "./flow.ts";

describe("a party and its matches", () => {
  it.live(
    "plays alone, gathers a party by its code, stops looking as another party asks, heard in either order, plays two matches a matchmaker finds with another party, and ends a match nobody came to",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const relay = yield* onItsOwnPort();
          const said: string[] = [];
          yield* flow({
            relay,
            queue: "queue",
            say: (line) => Effect.sync(() => said.push(line)),
          });
          expect(said).toHaveLength(20);
        })
      ),
    30_000
  );
});
