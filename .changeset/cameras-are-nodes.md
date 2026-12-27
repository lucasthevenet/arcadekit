---
"arcadekit": minor
"@arcadekit/gpu": patch
"@arcadekit/pixi": patch
"@arcadekit/three": minor
"@arcadekit/vgpu": patch
---

`Draw2D.Camera` and `Draw3D.Camera` do everything that a camera does. Add one to a node, and it follows that node with `smoothing` and an `offset`. In the plane it also keeps to its `limits`, waits for its `drag` margins, and shows all of a world with `zoom: "fit"`. It is in the same place whether the display shows 30, 60 or 144 frames per second.

```ts
const camera = yield* Draw2D.Camera.add("Camera", { zoom: 1.5, limits: park, smoothing: "200 millis", drag: 0.2 })
yield* Node.connect(rover.crashed, () => camera.shake({ amplitude: 14, duration: "500 millis" }))
```

- `camera.makeCurrent` changes the camera of a picture while playing, and the one before it takes over when it is gone.
- `camera.screenToWorld`, `camera.worldToScreen`, `camera.visible`, `camera.ray` and `camera.frustum` answer for the picture that the player saw, also at a limit and while it shakes.
- `Browser.pointer` is where the pointer is on the surface of a node.
- `Draw2D.viewport` makes a node a picture in a part of the surface, for a split screen or a small map.
- `Mat4` has `lookAt`, `perspective` and `orthographic`.

**Breaking:** `arcadekit/camera` is gone, with `Camera2D`, `Camera3D` and `Viewport`. So are `Canvas.withCamera`, `h.camera` and `Visibility`. [Migration](https://arcadekit.dev/guides/migration/#cameras) lists each old name beside its replacement.
