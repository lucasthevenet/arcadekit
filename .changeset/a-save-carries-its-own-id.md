---
"arcadekit": minor
---

A save carries its own id, and `Replay.record(app, save)` finds the save by it. `Save.make` gives each save one, so taking a save hashes none of its bytes and costs little more than the snapshot of the world.

The id is the app's token, then a count, as `"9f3a61c204b7e85d-3"`. The app draws its token when it is made, from Effect's `Random` as the caller of `App.make` has it, and taking a save draws nothing, so a game that takes saves plays and hashes as one that takes none. An app made under a seed of Effect's `Random` gives its saves the same ids, and so the same bytes, on every run. That `Random` is Effect's, from `"effect"`: arcadekit's own `Random` has no `withSeed`.

```ts
import { Effect, Random } from "effect";

Effect.gen(function* () {
  const app = yield* App.make(Game, { seed: 1 }).pipe(Random.withSeed("game"));
  return yield* Save.make(app);
});
```

Two apps made under one seed of Effect's `Random` draw one token, and their saves share ids. `Replay.record(app, save)` takes a save of one for the other's save of that id when both say the same tick, and `Replay.verify` is what catches a recording that then doesn't replay. Seed Effect's `Random` around `App.make` where a save's bytes must be the same on every run, as a test or a corpus does, and nowhere else.

`Save.encode` writes format 6, which holds the id. `Save.decode` reads formats 3 to 6, and a save it reads back has the id its header holds: format 6 writes one, and no build wrote one in an earlier format. `Save.fit`, `Save.load`, `App.make` and `Migrate.migrate` keep it in the save they bring up to date.

`Replay.record(app, save)` checks that the save's world says the tick its log has the save at. A save whose bytes were changed after it was taken, keeping its id and its tick, is found, and `Replay.verify` refuses a recording of it that doesn't replay.

**Breaking**

- `Save.Save` has an `id`. Two saves of one game taken at one tick differ by it when one app took both, or two apps made under no seed of Effect's `Random`. Compare their `world` to compare the games.
- A save that a build wrote in a format before 6 has no id when it is read back from its bytes, and `Replay.record(app, save)` no longer finds it, unless it is the save the app began from: the one given to `App.make` or `Save.load`, or the one they fitted from it. A save made by hand as `{ version, world }` is found so too. Any other save with no id dies, a copy of that one among them. Record since a save the app takes, or record all of it with `Replay.record(app)`.
- `Replay.record(app, save)` dies for a save another app took, though it is of the same game at the same tick, unless the app began from it or took a save of the same id at that tick. It recorded one before.
