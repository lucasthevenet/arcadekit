---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
---

Use compiled scene logic directly for local sessions, replay, multiplayer and rendering. Remove the `Simulation` namespace. Install policies and loaders with `Scene.withPolicy` and `Scene.withPreparation`. Supply fixtures with `Scene.withPrepared`.

Replace renderer `game` builders and per-name `views` maps with `scene(root).make({ size, view })`. Place children with `h.children` and paint the parent's own layers with `h.draw`. A nested view inherits the root surface and leases its assets for the lifetime of its scene instance.
