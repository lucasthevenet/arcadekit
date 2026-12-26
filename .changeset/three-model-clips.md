---
"@arcadekit/three": minor
"arcadekit": minor
---

`Draw3D.Model` plays the animations of a glTF model. `clips` lists the ones that make up the pose, each with a `time` in seconds, an optional `weight` for blending and `loop: false` to hold the last pose:

```ts
const model = yield* Node.load(Three.gltf("/hero.glb"))
yield* Draw3D.Model.add("Hero", {
  model,
  clips: Effect.map(Node.between(hero.seconds), time => [
    { name: "Walk", time, weight: 0.3 }, { name: "Run", time, weight: 0.7 }
  ])
})
```

The game keeps the time, so the same state always shows the same pose, also after a rollback.
