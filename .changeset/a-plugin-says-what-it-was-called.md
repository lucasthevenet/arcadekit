---
"arcadekit": minor
---

A plugin gives the names it had before with `Migrate.was`, as a component, an event, an action and a state do, and a load runs its migrations from the version a save holds under one of them. A plugin pipes:

```ts
const Dock = Plugin.make("hangar/Dock", {
  version: 3,
  migrations: [stepFrom0, stepFrom1, stepFrom2],
}).pipe(Migrate.was("hangar/Bay"));
```

- `Migrate.was(...names)` piped to a plugin returns the one given, of its type, with those names beside any it had, in its `was`. A game or a plugin that took it before holds it still.
- A load reads a plugin's version under its name now when the save lists it, and otherwise under the first of its old names, in the order `Migrate.was` gave them, that the save lists. It runs the plugin's steps from that version. A plugin's dependencies are read the same way. A save that lists the plugin under none of them is of a game that didn't have it, and its steps don't run.
- A load that runs no step leaves the save's list of plugins as given, so it lists the plugin under the name it had, and a later load of that save finds it again. A load or a `Save.fit` that runs a step, and `Save.make`, list each plugin under its name now.
- A plugin's rename changes nothing in the world, so `Save.fit` returns no change for it and the app warns of none.
- A plugin's own name throws where it is piped. `App.define` throws for a name a plugin had that is another plugin's name, and for a name that two plugins had, among every plugin it reaches.
- No save holds the list of names `Migrate.was` was given, and neither the world's hash nor a session's hash of the game reads it.

**Breaking**

- `App.define` throws for two different plugins of one name, which `App.make` threw for. The compiler refuses such a list already, so only a list it can't read meets it.
- `Plugin.Plugin` gains `was` and `pipe`, so an object literal typed as a plugin no longer compiles.
