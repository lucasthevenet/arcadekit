---
"arcadekit": minor
---

A component that requires a `Timer.Lifetime`, or any component a plugin keeps, needs that plugin too: naming it in `Commands.spawns` requires `Plugin.Installed` of the plugin, whether it requires the kept component bare or with a value, at any depth. Before, a game that spawned it and left out `Timer.plugin` compiled, and the entity was never despawned. A component's definition carries the plugins that keep it and what it requires, in a fifth type parameter, and `KeepersOf` reads them.

**Breaking**

- `Plugin.KeptBy` takes the component as well as the plugin's name, and is the component marked. A game writes `Plugin.KeptBy<typeof Def, "physics/Physics">` where it wrote `typeof Def & Plugin.KeptBy<"physics/Physics">`. A value of the component, as `Velocity.of({ x: 1 })`, is marked too.
- A game that spawns or adds a component that requires a lifetime lists `Timer.plugin` among its plugins, itself or through one of them.
