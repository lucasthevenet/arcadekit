---
"@arcadekit/relay-cloudflare": minor
---

A game that plays online installs its relay, `@arcadekit/relay-cloudflare`, in place of a copy of `examples/relay-cloudflare`: a Worker, the front door every peer connects to, and a Durable Object per room, which calls `@arcadekit/net/Relay`. A game that needs nothing more writes only its `alchemy.run.ts`:

```ts
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Relay } from "@arcadekit/relay-cloudflare/alchemy";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

export default Alchemy.Stack(
  "my-game",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const relay = yield* Relay();
    return { url: relay.url };
  })
);
```

A game that proves who connects, or answers more requests, writes a main module of its own, exports `relay({ prove, routes })` as its default and `RelayRoom` beside it, and passes it as `Relay("Relay", { main, env })`. The front door hands the room the name `prove` gave in a header it sets or removes on every request, so a peer cannot set it.

A game that wants other caps for its rooms than the defaults of `Relay.Options` exports a `RelayRoom` of its own from the same main module, a class that extends `Room` and sets its `options`:

```ts
import { Room, relay } from "@arcadekit/relay-cloudflare";

export class RelayRoom extends Room {
  static override readonly options = { maxPeers: 16 };
}

export default relay();
```

The package takes `@arcadekit/net` as a peer, so the relay a game deploys runs the `Relay` its pages run. A release of `@arcadekit/net` that breaks its messages releases this package with the new range, and the relay changes once the game deploys it again.
