---
"arcadekit": minor
---

An app made with neither a seed nor a save draws its seed from Effect's `Random` as the caller of `App.make` has it, after the token of its saves' ids. One seed of Effect's `Random` makes one game, with the same save ids, on every run:

```ts
import { Effect, Random } from "effect";

Effect.gen(function* () {
  const app = yield* App.make(Game).pipe(Random.withSeed("game"));
  return yield* Save.make(app);
});
```

The drawn seed is a whole number from 0 to `Number.MAX_SAFE_INTEGER`, and it is the app's seed wherever one is read: `Replay.record(app)` holds it, and `Replay.verify` begins from it. `Driver.run` and `Driver.start` make their app as `App.make` does. Two apps made one after the other under one seed of Effect's `Random` are two games, since its sequence goes on. An app given a seed or a save draws only its token.

`Session.make`, `Session.syncTest` and `Test.make` begin from seed 0 when given neither: a session's peers must agree on the seed and can't share a draw, and a test is the same game on every run.

**Breaking**

- An app made with no seed no longer begins from seed 0, so it is another game on every run. Give it `{ seed: 0 }` to play the game it played before, or make it under `Random.withSeed` from `"effect"` to play one game on every run.
