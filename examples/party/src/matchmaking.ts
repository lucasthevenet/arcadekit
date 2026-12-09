/**
 * The stub matchmaker under Node, for pages a person plays: it puts two
 * parties that want the same map in one match, and orders each match it
 * makes with a referee of its own, until stopped. It ends by itself, with
 * `Room.Closed`, once its relay has been gone for thirty seconds: start it
 * again after the relay.
 *
 *   bun run --cwd examples/relay start
 *   bun run --cwd examples/party matchmaker ws://localhost:8787
 *
 * The second argument is its room on the relay, `queue` by default, as the
 * page's `?queue=` is.
 */
import { NodeRuntime, NodeSocket } from "@effect/platform-node";
import { Console, Effect } from "effect";

import { matchmaker } from "./matchmaker.ts";

const relay = process.argv[2] ?? "ws://localhost:8787";
const queue = process.argv[3] ?? "queue";

NodeRuntime.runMain(
  Effect.scoped(
    Effect.andThen(
      Console.log(`The matchmaker hears tickets in ${queue} on ${relay}.`),
      matchmaker({ relay, queue }, ({ room, map, winner, tick, hash }) =>
        Console.log(
          `${room}: ${winner === "" ? "nobody won, with no runner in the race" : `the ${winner} team won`} on the ${map}, on tick ${tick} and hash ${hash}`
        )
      )
    )
  ).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor))
);
