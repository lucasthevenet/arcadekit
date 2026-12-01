---
"arcadekit": minor
"@arcadekit/three": minor
---

`Transform3d.define(name, { precision })` and `Transform2d.define` make a transform of the game's own, whose position, rotation and scale are 32-bit or 64-bit floats. It has a `Position`, `Rotation`, `Scale`, `Teleports` and `smooth`, each component named after it, as `"game/Place.Position"`, and its numbers are saved, hashed, replayed and rewound at that precision. Its `smooth` blends as 32-bit floats, as `Transform3d.smooth` does. `Transform3d.Transform` and `Transform2d.Transform` are their types. Each module is one, of 32-bit floats, its components named and stored as before.

```ts
export const Place = Transform3d.define("game/Place", { precision: "f64" });
const Enemy = Component.tag("game/Enemy", { requires: [Place.Position] });

Three.instances(Three.batch("game/Enemies", { geometry, material }), {
  of: Enemy,
  transform: Place,
  smooth: true,
});
```

`Three.instances` and `Three.objects` draw a kind of such a transform, as they draw one of `Transform3d` or `Transform2d`. An object is placed at every bit of a 64-bit position.

**Breaking**

- `Three.TransformOf<O>` is the transform whose `Position` `of` requires, each of its parts named after it, in place of the two modules' types. A helper's body that reads anything of its `transform` but `Position`, `Rotation`, `Scale`, `Teleports` and `smooth`, such as `axisAngle`, no longer compiles. One that passes it on does.
