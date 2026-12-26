---
"@arcadekit/three": minor
"arcadekit": minor
---

`h.model` plays the animations of a glTF model. `clips` lists the ones that make up the pose, each with a `time` in seconds, an optional `weight` for blending and `loop: false` to hold the last pose:

```ts
h.model("hero", h.assets.hero, { clips: [
  { name: "Walk", time: seconds, weight: 0.3 },
  { name: "Run", time: seconds, weight: 0.7 }
] })
```

The game keeps the time, so the same state always shows the same pose, also after a rollback.
