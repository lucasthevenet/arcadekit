---
"arcadekit": minor
---

A step of the game renames a plugin with `Migrate.rename`, as it renames a component:

```ts
App.define({
  plugins: [Shipyard], // named "mp/Hangar" in version 2
  version: 3,
  migrations: [Migrate.step(2, [Migrate.rename(Shipyard, "mp/Hangar")])],
});
```

A save lists each plugin's version by the plugin's name. A load reads it under the name the plugin had in the save's version of the game, its name now with the plugin renames of the game's steps from that version on undone, and runs the plugin's steps from there. A plugin that the save doesn't list under that name was added since, so a later version can give the old name to another plugin.

- The renames of plugins in a step happen together, so two can swap names. A step that renames a plugin from two names, or two plugins from one, refuses the save with `"migration failed"`, and so does a rename onto a name the save lists that no rename of the step frees.
- A load that ran a step lists each plugin under its name now. `Migrate.migrate` to a version before the last lists each under its name in that version.
- A refusal of the plugin's version or of its steps names it by both names: `the plugin "mp/Shipyard" listed as "mp/Hangar"`.
- Only the game's version scopes a rename. A step that renames a plugin doesn't compile in a plugin's `migrations`, and `Plugin.make` throws on one.
- A plugin of a library that changes its name needs each game that installs it to write the step, and a game that doesn't skips the plugin's steps with no error. A library keeps its plugin's name.

**Breaking**

- `Migrate.Move` has a tag more, `RenamePlugin`, which a switch over its tags handles.
- `Migrate.Migration` takes the type of its moves, and `Migrate.step` returns `Migrate.Migration` of the moves it is given. A plugin's `migrations` are `Migrate.Migration<Migrate.WorldMove>`, every move but a plugin's rename, and `Migrate.to`, `Migrate.drop`, `Migrate.edit` and `Migrate.rename` of a definition return `Migrate.WorldMove`. A step made from a list typed `Migrate.Move[]` no longer compiles in a plugin's `migrations`: type the list `Migrate.WorldMove[]`.
