/**
 * `Relay.make()` behind a WebSocket server of ws: what `main.ts` runs on its
 * port, and what the tests of `examples/server` and `examples/party` each
 * run on a port of its own.
 */
import { Relay } from "@arcadekit/net";
import { Effect, Exit, Option } from "effect";
import { WebSocketServer } from "ws";

/**
 * Hands each socket that connects to `server` to `relay`, and says with
 * `say` who comes, who goes and whom it refuses.
 */
export const carry = (
  server: WebSocketServer,
  relay: Relay.Server,
  say?: (line: string) => void
) => {
  server.on("connection", (socket, request) => {
    const connection = relay.connect(request.url ?? "", Relay.anyone, (data) =>
      socket.send(data)
    );
    if (Exit.isFailure(connection)) {
      const refused = Option.getOrUndefined(Exit.findErrorOption(connection));
      say?.(`refused: ${refused?.message}`);
      socket.close(refused?.code, refused?.reason);
      return;
    }
    const { member } = connection.value;
    say?.(`${member.peer} is in ${member.room}`);
    socket.on("message", (data, isBinary) => {
      // What ws hands over: a buffer, an ArrayBuffer, or its fragments.
      const bytes = Array.isArray(data)
        ? Buffer.concat(data)
        : new Uint8Array(data);
      const received = connection.value.receive(
        isBinary ? bytes : new TextDecoder().decode(bytes)
      );
      if (Exit.isFailure(received)) {
        const refused = Option.getOrUndefined(Exit.findErrorOption(received));
        say?.(`closed ${member.peer}: ${refused?.message}`);
        socket.close(refused?.code, refused?.reason);
      }
    });
    socket.on("close", () => {
      connection.value.close();
      say?.(`${member.peer} has left ${member.room}`);
    });
  });
};

/**
 * A relay on this machine, on a port of its own, with `options`, until the
 * scope closes: its address, `ws://127.0.0.1:<port>`. Given `port`, it
 * listens on that one, as a relay started again where one stopped does.
 */
export const onItsOwnPort = (options?: Relay.Options, port = 0) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.promise(async () => {
        const server = new WebSocketServer({ port, host: "127.0.0.1" });
        // A port that is taken fails here, where its caller can see it.
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.once("listening", () => {
            server.off("error", reject);
            resolve();
          });
        });
        carry(server, Relay.make(options));
        return server;
      }),
      (server) =>
        Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              for (const client of server.clients) {
                client.terminate();
              }
              server.close(() => resolve());
            })
        )
    ),
    (server) => {
      // A server listening on a host and a port has an address of both.
      const { port: listening } = server.address() as {
        readonly port: number;
      };
      return `ws://127.0.0.1:${listening}`;
    }
  );
