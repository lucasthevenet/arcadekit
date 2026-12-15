---
title: "Cameras and viewports"
topics: [camera]
---

```ts
import { Camera2D, Viewport } from "arcadekit/camera"
import { Vec2 } from "arcadekit/math"

const surface = Viewport.make(960, 480)
const left = Viewport.split(surface, 2, 1, 6)[0]!
const camera = Camera2D.make({ viewport: left, center: Vec2.zero, zoom: 2 })
const next = Camera2D.follow(camera, Vec2.make(40, 90), {
  deadZone: Vec2.make(24, 24), response: 0.2
})
const point = next.screenToWorld(Viewport.center(left))
```

Viewports use top-left pixel coordinates and exclude the far edges. Convert client coordinates with `Viewport.pointer(surface, canvas.getBoundingClientRect(), event)` and check `Viewport.contains` before picking. Fit a letterboxed view with `Viewport.fit`. Use `h.camera(key, camera, ...children)` in Canvas panels or `Canvas.withCamera` for custom drawing. Give each view its own camera. Set world `bounds` for follow, use `Camera2D.minimap` to fit a whole region, and sample `Camera2D.shake` on the view using elapsed ticks. Pick against the camera actually displayed.

`Camera3D.make` takes a viewport, eye, target, optional up, positive near and far distances and either a perspective vertical field of view in radians or an orthographic height. It uses right-handed coordinates looking down local −Z. `worldToScreen` includes depth from zero to one inside the frustum. Pass that depth to `screenToWorld` or call `ray(point)` for a normalized picking ray starting at the near plane.

Run `pnpm run test:camera` for touch picking on scaled surfaces and `pnpm run bench:camera` for follow and projection timings.
