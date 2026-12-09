/**
 * Runs the server until it is stopped, against a relay that takes a few
 * dozen peers in a room, such as `examples/relay`:
 *
 *   bun run --cwd examples/relay start
 *   bun run --cwd examples/server start ws://localhost:8787
 *
 * It hosts the meadow in the room "meadow" of that relay, or the room given
 * after the address, and keeps its save in `meadow.save` beside this
 * package. Every ten seconds it says how many players are in and what a tick
 * costs. Stopped, with Ctrl-C, it writes its save, ends the game for the
 * players in it, and leaves the room.
 */
import { NodeRuntime, NodeSocket } from "@effect/platform-node";
import { Console, Effect, Schedule } from "effect";

import { inMeadow } from "./game.ts";
import { serve } from "./server.ts";

const relay = process.argv[2] ?? "ws://localhost:8787";
const room = process.argv[3] ?? "meadow";

const main = Effect.gen(function* () {
  const server = yield* serve({ relay, room, file: "meadow.save" });
  yield* Console.log(
    `The server hosts the meadow in the room ${room} of ${relay}`
  );
  const report = Effect.gen(function* () {
    const meadow = yield* server.between(inMeadow(server.app));
    const took = server.took();
    const mean = took.reduce((sum, ms) => sum + ms, 0) / took.length;
    yield* Console.log(
      `tick ${server.app.time.tick}: ${meadow.bodies.length} players in, ${meadow.stones.length} stones, a tick took ${mean.toFixed(2)} ms (${Math.max(...took).toFixed(2)} at worst)`
    );
  });
  yield* Effect.all(
    [server.run, Effect.schedule(report, Schedule.spaced("10 seconds"))],
    { concurrency: "unbounded" }
  );
});

NodeRuntime.runMain(
  Effect.scoped(main).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor))
);
