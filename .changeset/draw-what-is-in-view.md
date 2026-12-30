---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
---

A node that no camera shows is not asked what it draws, in the plane and in space. You write nothing for that. A crowd of which most is out of view costs less in each frame, and the picture stays the same, with every shadow that falls into it. What is out of view is made once, so a cut to it does not stutter.

Text, particles, `paint`, `Draw3D.Instances` and `joints` have no size to go by. Give a node that has them bounds. That also saves the most for shapes whose size is bound to the game:

```ts
yield* Draw2D.bounds(Bounds2.make(Vec2.make(-40, -30), Vec2.make(40, 16)))
```

- `Draw2D.onScreen(box)` and `Draw3D.onScreen(box)` tell a node of the page whether some of a box is in view, with `now`, `entered` and `left`. `Node.active(screen.now)` lets particles rest while nobody sees them.
- `Draw3D.range({ from: 0, to: 40 })` draws a node only that far from the camera, so a simple model can take over far away. Both stay loaded.
- **Changed:** `story.paint` leaves out what is out of view, except for the first time. A test that reads such shapes needs `Draw2D.bounds("everywhere")` on the page. So does a scene that you also draw from another camera in `beforeRender`, such as a mirror.

See [Draw only what is in view](https://arcadekit.dev/guides/quality/#draw-only-what-is-in-view).
