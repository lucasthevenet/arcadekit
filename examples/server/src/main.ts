/**
 * Runs the server until it is stopped, against a relay that takes a few
 * dozen peers in a room, such as `examples/relay`:
 *
 *   bun run --cwd examples/relay start
 *   bun run --cwd examples/server start ws://localhost:8787
 *
 * It hosts the meadow in the room "meadow" of that relay, or the room given
 * after the address, and keeps its save in the folder it is started in, the
 * working directory, in a file named after its room: `meadow.save` in
 * `examples/server` with the lines above. Two servers on two rooms started
 * in one folder keep two saves, and a room whose name is not a plain file
 * name is refused as it starts. It says as it starts whether it began from
 * its save, and at which tick, or began a new world.
 *
 * Every ten seconds it says how many players are in and what a tick costs.
 * Stopped, with Ctrl-C, it writes its save, ends the game for the players in
 * it, and leaves the room.
 */
import { NodeRuntime, NodeSocket } from "@effect/platform-node";
import { Console, Effect, Schedule } from "effect";

import { inMeadow } from "./game.ts";
import { serve } from "./server.ts";

const relay = process.argv[2] ?? "ws://localhost:8787";
const room = process.argv[3] ?? "meadow";
const folder = process.cwd();

const main = Effect.gen(function* () {
  const server = yield* serve({ relay, room, folder });
  yield* Console.log(
    `The server hosts the meadow in the room ${room} of ${relay}.`
  );
  yield* Console.log(
    server.began === undefined
      ? `It began a new world: there is no ${server.file} to begin from. It keeps its save there.`
      : `It began from its save, ${server.file}, at tick ${server.began}.`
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
  Effect.scoped(main).pipe(
    // A room `serve` refuses is said in a sentence, and the server exits 2.
    Effect.catchTag("ServerNotAFileName", (refused) =>
      Effect.andThen(
        Console.error(refused.message),
        Effect.sync(() => {
          process.exitCode = 2;
        })
      )
    ),
    Effect.provide(NodeSocket.layerWebSocketConstructor)
  )
);
