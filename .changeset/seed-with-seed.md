---
"arcadekit": minor
"@arcadekit/effect-ui": minor
---

A new game takes its seed from `Seed.withSeed`, not from a `seed` option.

```ts
const app = yield * App.make(Duel).pipe(Seed.withSeed(42));
const game = yield * Test.make(Duel).pipe(Seed.withSeed(7));
const session = yield * Session.make(Duel, peers).pipe(Seed.withSeed(seed));
```

A number must be a whole number from 0 to `Number.MAX_SAFE_INTEGER`. A string is hashed to one, and a recording stores that number. `Replay.verify` and `Replay.play` pipe `Seed.withSeed` from the recording.

`App.make` and `Driver` draw a fresh seed when none was given. `Session.make`, `Session.syncTest` and `Test.make` die instead, unless they are given a save. A save is loaded as it is, and a seed given with it is ignored.

Save ids are no longer drawn from Effect's `Random`. An app draws its token from `SecureRandom`. Two apps share tokens only when they are given one `SecureRandom` that repeats its bytes. Provide that, with `Seed.withSeed`, where a save's bytes must be the same on every run.

**Breaking**

- `App.StartOptions` has no `seed`. `Session.make`, `Session.syncTest`, `Test.make`, `Driver.run` and `Driver.start` take none either.
- A new game no longer starts from seed 0 when no seed was given.
- Two apps made under one seed of Effect's `Random` no longer share save ids.
