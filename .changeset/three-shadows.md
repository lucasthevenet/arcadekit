---
"@arcadekit/three": minor
---

Lights say how they throw shadows, and there are spot lights.

```ts
yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 3, 2], intensity: 3, shadow: { reach: 40 } })
yield* Draw3D.SpotLight.add("Torch", { reach: 25, angle: 0.4, intensity: 200, shadow: {} })
```

- The shadows of a sun are around its node, at least as far as `reach`, and go along with it in whole pixels of the map. The sun shines the same way wherever its node is.
- `mapSize`, `softness` and `bias` have defaults that fit each other, so a surface does not darken itself.
- A light with `intensity: 0` does not draw its map again.
- Things throw shadows with both sides, so less light gets in at the foot of a ball, and a plane that faces the light has a shadow.

To migrate, write `from` for the `position` of a `DirectionalLight`. Write `shadow: { reach }` for its `castShadow`, and `shadow: {}` for that of a `PointLight`, which then has to say its `reach`. `shadowSize` is `shadow.mapSize`. A light has no `visible`, so give it an `intensity` of 0. Leave out `shadowBias`, and `shadows: true` in `Three.configure`, which is the default. `Three.Light` is now `Three.AmbientLight`, `Three.DirectionalLight`, `Three.PointLight` and `Three.SpotLight`.
