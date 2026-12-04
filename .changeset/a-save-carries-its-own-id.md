---
"arcadekit": minor
---

A save carries its own id, and `Replay.record(app, save)` finds the save by it. `Save.make` gives each save one, so taking a save hashes none of its bytes and costs little more than the snapshot of the world.

The id is a token the app draws the first time it takes a save, then the count of saves it took, as `"9f3a61c204b7e85d-3"`. The token comes from Effect's `Random` as the caller of `Save.make` has it, never from the game's own generator, so a game that takes saves plays and hashes as one that takes none. Under a seed of Effect's `Random`, the id, and so the save's bytes, are the same on every run.

```ts
Effect.gen(function* () {
  return yield* Save.make(app).pipe(Random.withSeed("game"));
});
```

`Save.encode` writes format 6, which holds the id. `Save.decode` reads formats 3 to 6, and a save read back from format 6 has its id. `Save.fit`, `Save.load`, `App.make` and `Migrate.migrate` keep it in the save they bring up to date.

`Replay.record(app, save)` checks that the save's world says the tick the save of its id was taken at. A save whose bytes were changed after it was taken, keeping its id and its tick, is found, and `Replay.verify` refuses a recording of it that doesn't replay.

**Breaking**

- `Save.Save` has an `id`. Two saves of one game taken at one tick differ by it, those of two apps as well. Compare their `world` to compare the games.
- A save of a format before 6 read back from its bytes has no id, and `Replay.record(app, save)` no longer finds it, unless it is the save the app began from: the one given to `App.make` or `Save.load`, or the one they fitted from it. A save made by hand as `{ version, world }` is found so too. Any other save with no id dies. Record since a save the app takes, or record all of it with `Replay.record(app)`.
- `Replay.record(app, save)` dies for a save another app took, though it is of the same game at the same tick. It recorded one before.
