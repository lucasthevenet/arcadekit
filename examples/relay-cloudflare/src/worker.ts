/**
 * A game's relay: its rooms, a class that extends the relay of
 * @arcadekit/net, and the Worker in front of them, which sends each peer on
 * to the room its address names, `/rooms/<room>?peer=<name>`.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Relay } from "@arcadekit/net/Relay/Cloudflare";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

// One Durable Object per room. Anyone may take any free name: a game that
// proves who connects passes `prove` beside the caps.
export class GameRelay extends Relay("GameRelay", { maxPeers: 16 }) {}

export default Cloudflare.Worker(
  "Relay",
  { main: import.meta.url },
  Effect.gen(function* () {
    const rooms = yield* GameRelay;
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        if (request.headers.upgrade !== "websocket") {
          return HttpServerResponse.text(
            "This is a relay for arcadekit games. Connect to /rooms/<room>?peer=<name> with a WebSocket.",
            { status: 426 }
          );
        }
        // One object per room, by the room's name: the last part of the path.
        const { pathname } = new URL(request.url, "https://relay");
        const room = pathname.split("/").findLast((part) => part !== "") ?? "";
        return yield* rooms.getByName(room).fetch(request);
      }),
    };
  })
);
