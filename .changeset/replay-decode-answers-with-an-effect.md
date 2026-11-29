---
"arcadekit": minor
---

`Replay.decode` follows `Replay.encode` and returns an Effect, which fails with the `Replay.Invalid` its `Exit` carried. It does its work when the Effect runs, not when it is called.

**Breaking**

- `Replay.decode(bytes)` returned an `Exit`: it is `yield* Replay.decode(bytes)`, and `yield* Effect.exit(Replay.decode(bytes))` is the `Exit` it returned. `Exit.isSuccess(Replay.decode(bytes))` no longer compiles.
