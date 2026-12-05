---
"arcadekit": minor
"@arcadekit/net": minor
---

What a game played on several machines needs is a package of its own, `@arcadekit/net`, which builds on `arcadekit` as `@arcadekit/three` does, by its entries alone: `import { Session, Transport } from "@arcadekit/net"`, and each module as an entry of its own, `@arcadekit/net/Session`. A game with one player installs none of it, and a relay server imports `@arcadekit/net/Relay`, which imports Effect and nothing else. The modules do what they did.

`arcadekit/App` gives what code that steps an app itself takes it over with, which a session is: `App.build(game, options, me, demand)` makes an app with its reins, `App.Built` and `App.Reins` are their types, and `reins.hash()` is the world's hash, worked out again from every column. `demand` names the maker that must not draw a seed at random, by any name.

**Breaking**

- `arcadekit/Net` is `@arcadekit/net`: `npm install @arcadekit/net`, then `import { Session, Transport } from "@arcadekit/net"`.
- `arcadekit/Net/Drift`, `arcadekit/Net/Lobby`, `arcadekit/Net/Message`, `arcadekit/Net/Relay`, `arcadekit/Net/Session` and `arcadekit/Net/Transport` are `@arcadekit/net/Drift`, `@arcadekit/net/Lobby`, `@arcadekit/net/Message`, `@arcadekit/net/Relay`, `@arcadekit/net/Session` and `@arcadekit/net/Transport`. Their reference pages moved with them, to `/reference/net/…`, and the old addresses lead nowhere.
- The key of the `Transport` service follows its entry: `"@arcadekit/net/Transport.Transport"`. `Relay.anyone` is `Symbol.for("@arcadekit/net/Relay/anyone")`.
