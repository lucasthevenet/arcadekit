---
"arcadekit": minor
---

`Plugin.define` names a plugin once, before it is made. Its `component` defines a component that only the plugin acts on, and its `make` takes what `Plugin.make` takes after the name and makes the same plugin:

```ts
export const Physics = Plugin.define("physics/Physics");
export const Velocity = Physics.component("physics/Velocity", { x: Field.f32 });
export const PhysicsLive = Physics.make({ systems: [Movement] });
```

A game that spawns or adds a velocity and leaves `PhysicsLive` out doesn't compile, with no `Plugin.KeptBy` annotation and no second binding that names the plugin again. A name typed `string` doesn't compile. `Plugin.KeptBy` still marks a tag, a relation, or a component defined elsewhere. `Plugin.Options` and `Plugin.Made` name what `Plugin.make` takes after the name and what it returns.

Nothing breaks: `Plugin.make` and `Plugin.KeptBy` are as they were.
