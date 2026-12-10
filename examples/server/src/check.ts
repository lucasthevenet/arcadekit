/**
 * Checks the server against a relay, with 32 players at once: it ticks with
 * nobody in; players pick it from the list, join, leave stones, end on its
 * hash and leave; one comes back to the same world; the crowd plays, and
 * what a tick costs the server is said; stopped and started again from its
 * save, it has the world it had, and a player that comes back finds what it
 * left; and a second server on another room, in the same folder, keeps its
 * own.
 *
 *   bun run --cwd examples/relay start
 *   bun run --cwd examples/server check ws://localhost:8787
 *
 * The relay must take 33 peers in a room, as `examples/relay` does. The
 * servers keep their saves in a temporary folder, which the check removes.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { NodeRuntime, NodeSocket } from "@effect/platform-node";
import { Console, Effect } from "effect";

import { flow } from "./flow.ts";

const relay = process.argv[2];
if (relay === undefined) {
  console.error("usage: check <the relay's address, ws:// or wss://>");
  process.exit(2);
}
// A room of its own for each run, so that two checks do not meet.
const room = `server-${Math.random().toString(36).slice(2, 10)}`;
const folder = mkdtempSync(path.join(tmpdir(), "meadow-"));

const check = Effect.gen(function* () {
  yield* flow({ relay, room, folder, crowd: 32, say: Console.log });
  yield* Console.log(`The server does what a server does, on ${relay}.`);
}).pipe(
  Effect.ensuring(Effect.sync(() => rmSync(folder, { recursive: true })))
);

NodeRuntime.runMain(
  Effect.scoped(check).pipe(
    Effect.provide(NodeSocket.layerWebSocketConstructor)
  )
);
