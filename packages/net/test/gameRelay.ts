/**
 * A game's relay on Cloudflare, as test/Cloudflare.test.ts deploys it in
 * workerd: three classes of rooms, and the Worker in front of them, which
 * sends each peer on to a room by the address it asked for,
 * `/<rooms>/<room>?peer=<name>`.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Effect, Random } from "effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as Relay from "../src/Relay.ts";
import * as CF from "../src/Relay/Cloudflare.ts";

/** Rooms with the default caps, which prove nothing of who connects. */
export class OpenRooms extends CF.Room("OpenRooms") {}

/** Rooms of two peers at most. */
export class PairRooms extends CF.Room("PairRooms", { maxPeers: 2 }) {}

/** Each session's token, and the one name it lets its holder play under. */
export const Sessions = Cloudflare.KV.Namespace("Sessions");

/**
 * Rooms that prove who connects: a peer with a token is the name its
 * session holds, and one with none a guest, under any free name.
 */
export class ProvenRooms extends CF.Room("ProvenRooms", {
  prove: Effect.gen(function* () {
    const sessions = yield* Cloudflare.KV.ReadNamespace(Sessions);
    return (request: HttpServerRequest) =>
      Effect.gen(function* () {
        const { searchParams } = new URL(request.url, "https://relay");
        const token = searchParams.get("token");
        if (token === null) {
          return Relay.anyone;
        }
        const peer = yield* sessions.get(token).pipe(Effect.orDie);
        if (peer === null) {
          return yield* new Relay.Refused({
            reason: "not your name",
            message: "No session has that token.",
            status: 401,
            code: 1008,
          });
        }
        return peer;
      });
  }).pipe(Effect.provide(Cloudflare.KV.ReadNamespaceBinding)),
}) {}

export default Cloudflare.Worker(
  "Relay",
  // Port 0: a port of the system's choosing, which no other run holds.
  { main: import.meta.url, dev: { port: 0 } },
  Effect.gen(function* () {
    const rooms = {
      open: yield* OpenRooms,
      pairs: yield* PairRooms,
      proven: yield* ProvenRooms,
    };
    const sessions = yield* Cloudflare.KV.ReadWriteNamespace(Sessions);
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const url = new URL(request.url, "https://relay");
        const [, route = "", room = ""] = url.pathname.split("/");
        if (route === "login") {
          // The game's own route: a session for the name asked for.
          const token = String(yield* Random.nextIntBetween(1, 2_147_483_647));
          yield* sessions
            .put(token, url.searchParams.get("peer") ?? "")
            .pipe(Effect.orDie);
          return HttpServerResponse.text(token);
        }
        if (
          !(route === "open" || route === "pairs" || route === "proven") ||
          request.headers.upgrade !== "websocket"
        ) {
          return HttpServerResponse.text(
            "Connect to /<open|pairs|proven>/<room>?peer=<name> with a WebSocket.",
            { status: 426 }
          );
        }
        return yield* rooms[route].getByName(room).fetch(request);
      }),
    };
  }).pipe(Effect.provide(Cloudflare.KV.ReadWriteNamespaceBinding))
);
