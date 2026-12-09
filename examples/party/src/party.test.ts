/**
 * The check of parties and matches, with no page, run against a relay of
 * its own, `Relay.make()` behind a WebSocket server on a port of its own, as
 * `examples/relay` runs one.
 */
import { Relay } from "@arcadekit/net";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { WebSocketServer } from "ws";

import { flow } from "./flow.ts";

/** A relay on this machine, on a port of its own, until the scope closes. */
const relayOnItsOwnPort = Effect.acquireRelease(
  Effect.promise(async () => {
    const relay = Relay.make();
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

describe("a party and its matches", () => {
  it.live(
    "plays alone, gathers a party by its code, looks for a match and stops, plays two matches a matchmaker finds with another party, and ends a match nobody came to",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { url } = yield* relayOnItsOwnPort;
          const said: string[] = [];
          yield* flow({
            relay: url,
            queue: "queue",
            say: (line) => Effect.sync(() => said.push(line)),
          });
          expect(said).toHaveLength(19);
        })
      ),
    30_000
  );
});
