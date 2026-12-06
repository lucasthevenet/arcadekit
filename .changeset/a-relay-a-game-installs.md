---
"@arcadekit/net": minor
---

A game that plays online installs its relay with `@arcadekit/net`, in place of a copy of `examples/relay-cloudflare`. `@arcadekit/net/Relay/Cloudflare` gives `Relay`, which makes the class of a relay's rooms: a Durable Object per room, declared with [Alchemy](https://alchemy.run), that admits peers and passes on their messages as `Relay.join` and `Relay.forward` do. A game extends it with a class of its own, with the caps of `Relay.Options`, and writes the Worker that sends each peer on to its room:

```ts
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Relay } from "@arcadekit/net/Relay/Cloudflare";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";

export class GameRelay extends Relay("GameRelay", { maxPeers: 16 }) {}

export default Cloudflare.Worker(
  "Relay",
  { main: import.meta.url },
  Effect.gen(function* () {
    const rooms = yield* GameRelay;
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const { pathname } = new URL(request.url, "https://relay");
        const room = pathname.split("/").findLast((part) => part !== "") ?? "";
        return yield* rooms.getByName(room).fetch(request);
      }),
    };
  })
);
```

A game that proves who connects passes `prove` beside the caps: an Effect, which may take the game's bindings, that returns the check a room runs on each request.

`alchemy` and `@alchemy.run/cloudflare` are optional peers: a game that hosts no relay installs neither, and no other entry of `@arcadekit/net` imports them. Nothing breaks.
