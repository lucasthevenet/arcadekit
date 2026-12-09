/**
 * The check of the server, run against a relay of its own, `Relay.make()`
 * behind a WebSocket server on a port of its own, as `examples/relay` runs
 * one.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Relay } from "@arcadekit/net";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { WebSocketServer } from "ws";

import { flow } from "./flow.ts";

/** How many players come at once: as many as the check's. */
const CROWD = 32;

/** A relay on this machine, on a port of its own, until the scope closes. */
const relayOnItsOwnPort = Effect.acquireRelease(
  Effect.promise(async () => {
    // The server and the crowd are in one room.
    const relay = Relay.make({ maxPeers: CROWD + 2 });
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((resolve) => {
      server.on("listening", () => resolve());
    });
    server.on("connection", (socket, request) => {
      const connection = relay.connect(
        request.url ?? "",
        Relay.anyone,
        (data) => socket.send(data)
      );
      if (Exit.isFailure(connection)) {
        socket.close();
        return;
      }
      socket.on("message", (data, isBinary) => {
        const bytes = Array.isArray(data)
          ? Buffer.concat(data)
          : new Uint8Array(data);
        const received = connection.value.receive(
          isBinary ? bytes : new TextDecoder().decode(bytes)
        );
        if (Exit.isFailure(received)) {
          socket.close();
        }
      });
      socket.on("close", () => connection.value.close());
    });
    const { port } = server.address() as { port: number };
    return { url: `ws://127.0.0.1:${port}`, server };
  }),
  ({ server }) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          for (const client of server.clients) {
            client.terminate();
          }
          server.close(() => resolve());
        })
    )
);

/** A folder of its own for the server's save, until the scope closes. */
const folderOfItsOwn = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(path.join(tmpdir(), "meadow-"))),
  (folder) => Effect.sync(() => rmSync(folder, { recursive: true }))
);

describe("the dedicated server", () => {
  it.live(
    `hosts the meadow, keeps it across a restart beside a server of another room, and takes ${CROWD} players at once`,
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { url } = yield* relayOnItsOwnPort;
          const folder = yield* folderOfItsOwn;
          const said: string[] = [];
          yield* flow({
            relay: url,
            room: "meadow",
            folder,
            crowd: CROWD,
            say: (line) => Effect.sync(() => said.push(line)),
          });
          expect(said).toHaveLength(12);
        })
      ),
    30_000
  );
});
