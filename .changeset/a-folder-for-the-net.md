---
"arcadekit": minor
---

What a game played on several machines needs is a folder of modules, `arcadekit/Net`, as Effect lays out its own: `import { Session, Transport } from "arcadekit/Net"`, and each module as an entry of its own, `arcadekit/Net/Session`. A game with one player loads none of it, and a relay server imports `arcadekit/Net/Relay` and no session with it.

What breaks:

- `Session`, `Transport` and `Relay` are no longer exported by `arcadekit`: import them from `arcadekit/Net`. The entries `arcadekit/Session`, `arcadekit/Transport` and `arcadekit/Relay` are `arcadekit/Net/Session`, `arcadekit/Net/Transport` and `arcadekit/Net/Relay`.
- `arcadekit/Netcode` is gone, split by what it held: `Netcode.Message`, `Netcode.Issued`, `Netcode.encode` and `Netcode.decode` are `Message`'s, `Netcode.Drifted` is `Drift.Drifted`, and `Netcode.Peer` is `Peer.Peer`, all from `arcadekit/Net`.
