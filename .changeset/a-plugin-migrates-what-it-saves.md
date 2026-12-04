---
"arcadekit": minor
---

A plugin migrates what it saves, as a game migrates its own, and arcadekit what the kit saves. `Plugin.make` takes a `version` and `migrations`, as `App.define` does, and a step is given the whole save:

```ts
const Physics = Plugin.make("physics/Physics", {
  version: 1,
  migrations: [
    Migrate.step(0, (save) => {
      save.renameComponent("physics/Speed", Velocity);
    }),
  ],
});
```

A save records the game's `version`, each plugin's by its name in `plugins`, and the kit's in `kit`, a count of arcadekit's own that is 0 and is no version of the package. A load runs the kit's steps, then each plugin's, a plugin after those it depends on, then the game's, each from the version the save holds of it, then fits the save to the game and loads it, in `App.make`, `Save.load` and `Save.fit` alike.

- A plugin a save doesn't list was added since, and its steps don't run.
- A plugin a save lists that the game no longer has is ignored. What it left in the world is refused with `"unknown component"`, unless a step of the game's removes it.
- A save of format 3 or 4, or one made as `{ version, world }`, reads as of the kit's version 0 and each plugin's 0.
- `Save.make` gives a save that holds all three, and so does a load that ran a step. A load that ran none gives back the save it was given. `Save.encode` writes format 5, which an earlier arcadekit refuses with `"newer format"`.
- A refusal's `problem` is as it was, and its message says whose version it is: the kit's, a plugin's or the game's.

**Breaking**

- `Save.fit(game, save)` takes the game's `plugins` with its `version` and `migrations`. A game made with `App.define` passes as it did, and an object of its own gives `plugins: []` when it has none.
- Two saves of the same world by games of other plugins differ in `plugins`, so a test that compares them whole compares them without it, and without their `id`.
- The messages of a save from another version name whose it is: "A game cannot read what a later version of itself wrote" is "An earlier version cannot read what a later one wrote", after the owner whose version it is, and "The migration from version 0 to version 1 failed" is "The migration of the game from version 0 to version 1 failed".
