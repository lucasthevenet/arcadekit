---
"arcadekit": minor
---

The folder entry of what several machines play with is spelled `arcadekit/Net`, in the case of the package's other modules, and each of its modules is an entry under it. Their reference pages moved with them, to `/reference/arcadekit/Net/…`, and the old addresses lead nowhere.

**Breaking**

- `arcadekit/net` is `arcadekit/Net`: `import { Session, Transport } from "arcadekit/Net"`.
- `arcadekit/net/Drift`, `arcadekit/net/Lobby`, `arcadekit/net/Message`, `arcadekit/net/Relay`, `arcadekit/net/Session` and `arcadekit/net/Transport` are `arcadekit/Net/Drift`, `arcadekit/Net/Lobby`, `arcadekit/Net/Message`, `arcadekit/Net/Relay`, `arcadekit/Net/Session` and `arcadekit/Net/Transport`.
- The key of the `Transport` service follows its entry: `"arcadekit/Net/Transport.Transport"`.
