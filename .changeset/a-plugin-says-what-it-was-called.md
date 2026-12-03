---
"arcadekit": minor
---

A plugin gives the names it had with `Migrate.was`, and a load runs its migrations from the version a save holds under one of them. A plugin pipes:

```ts
const Physics = Plugin.make("physics/Physics", { version: 2, migrations }).pipe(
  Migrate.was("physics/Motion")
);
```

A save records each plugin's version by the plugin's name, so a renamed plugin read as added since, and none of its steps ran. `Migrate.rename` cannot rename a plugin: a load needs the plugin's name to find which of its steps to run.

- `Migrate.was(name)` is piped on a plugin and on nothing else. It returns a new plugin, with `name` added to its `formerNames`, and leaves the plugin given as it was. A plugin renamed twice pipes it once for each name it had.
- A load looks for the plugin's version under its name now, then under each name it had, in the order they were piped, and takes the first the save lists. The order matters only for a save that lists two of the names it had. The load runs the plugin's steps from that version, a dependency's ahead of the plugin's, and a refusal of those steps names the plugin by its name now and by the name the save lists it under. A plugin listed under none of its names was added since, and its steps don't run.
- Keep `Migrate.was` for as long as a save written under the old name may be loaded. Only `Save.make`, and a load that ran a step, write the name now: the save `Save.fit` returns from a load that ran no step, and a recording of an app such a load made, still list the old one.
- `Migrate.was` throws, where the plugin is piped, when given the plugin's own name. `App.define` does not check the names. `App.make` and `Session.make` die, and `Save.fit` throws, when a name a plugin had is the name of another plugin of the game, a dependency included, or when two plugins of the game had the same name.

**Breaking**

- `Plugin.Plugin` gains `formerNames` and `pipe`. An object literal typed as a plugin no longer compiles, and a plugin object without `formerNames` makes `App.make` die and `Save.fit` throw. Make every plugin with `Plugin.make`.
