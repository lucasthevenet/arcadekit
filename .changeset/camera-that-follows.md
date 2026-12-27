---
"arcadekit": minor
---

`Draw2D.Camera` follows its node as a game needs it. It can stop at the edges of the world, let the node move a little before it follows, catch up softly and shake. Each value is optional and can be bound.

```ts
const camera = yield* Draw2D.Camera.add("Camera", {
  zoom: 1.5, bounds: { min: { x: 0, y: 0 }, max: { x: 1920, y: 960 } },
  deadZone: { x: 80, y: 60 }, smoothing: 5
})
yield* Node.connect(rover.warped, () => camera.snap)
```

`smoothing` is a rate per second, so a slow display and a fast one show the same. `snap` puts the camera on its node at once, such as after a teleport. `offset` moves the picture after all of that, as in Godot, so a shake is not smoothed and can go past the bounds. `screenToWorld` turns a point of the surface into the point of the world that is shown there. Controls are pressed where the camera shows them. [The guide](https://arcadekit.dev/guides/camera/) shows all of it.
