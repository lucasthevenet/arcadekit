---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
---

Use compiled scene logic directly for local sessions, replay, multiplayer and rendering. Remove the `Simulation` namespace. Install policies and loaders with `Scene.withPolicy` and `Scene.withPreparation`. Supply fixtures with `Scene.withPrepared`.

Replace renderer `game` builders and per-name `views` maps with `scene(root).make({ size, view })`. Use `view(h, model)` on every renderer. Read `h.props`, `h.lerp` and `h.assets` from the helper. Return a mix of native drawing nodes, `h.children` placements and `null` in paint order. Select a view from the model or child status without restarting the instance. Vgpu retains its native `h.draw(key, options, bindings, call)` command.
