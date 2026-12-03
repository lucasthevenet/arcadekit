---
"arcadekit": minor
---

A plugin gives the names it had with `Migrate.was`, and a load runs its migrations from the version a save holds under one of them. A plugin pipes:

```ts
const Physics = Plugin.make("physics/Physics", { version: 2, migrations }).pipe(
  Migrate.was("physics/Motion")
);
```

A save records each plugin's version by the plugin's name, so a renamed plugin read as added since, and none of its steps ran. Every other rename is a move of a step, but a load finds a plugin's version by the plugin's name, so no step of the plugin can rename the plugin. The plugin gives the name it had on its definition instead.

- `Migrate.was(name)` takes a plugin alone, and returns the plugin given with `name` added to its `formerNames`. A game or a plugin that took the plugin before holds it still. A plugin renamed twice pipes it once for each name it had.
- A load reads a plugin's version under its name now when the save lists it, and otherwise under the first name `Migrate.was` gave it, in the order given, that the save lists. It runs the plugin's steps from that version, a dependency's ahead of the plugin's. A plugin listed under none of its names was added since, and its steps don't run.
- A load that runs no step leaves the save's list of plugins as given. A load that runs a step, and `Save.make`, list each plugin under its name now.
- The plugin's name now throws where it is piped. `App.make` dies, and `Save.fit` throws, for a name a plugin had that is another plugin's name, or that two plugins had.
- No save holds the names `Migrate.was` gives.

**Breaking**

- `Plugin.Plugin` gains `formerNames` and `pipe`, so an object literal typed as a plugin no longer compiles.
