---
"@arcadekit/three": minor
"arcadekit": patch
---

Code can pose the joints of a glTF model. `Three.joints(model, clips)` gives them as a value, in the pose of the clips. `at` says where one is, `put` and `turn` move some, and `Three.mixJoints` fades from one pose to another. `Draw3D.Model` takes the result as `joints`, in place of `model` and `clips`:

```ts
const walking = Three.joints(model, clips)
const waving = walking.turn({ "Arm.R": Quat.fromEuler({ roll: 2 }) })
const joints = Three.mixJoints(walking, waving, greeting)
```

All copies of a model now share one `AnimationMixer`. So change `model.scene` only before the model is first drawn, and a clip of your own in `model.animations` can only move places, rotations, scales and morph targets.

[Pose the joints of a model](https://arcadekit.dev/guides/renderers/#pose-the-joints-of-a-model) shows how.
