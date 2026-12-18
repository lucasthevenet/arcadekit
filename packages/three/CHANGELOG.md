# @arcadekit/three

## 1.0.0-alpha.3

### Minor Changes

- a186079: Use compiled scene logic directly for local sessions, replay, multiplayer and rendering. Remove the `Simulation` namespace. Install policies and loaders with `Scene.withPolicy` and `Scene.withPreparation`. Supply fixtures with `Scene.withPrepared`.
  
  Replace renderer `game` builders and per-name `views` maps with `scene(root).make({ size, view })`. Use `view(h, model)` on every renderer. Read `h.props`, `h.lerp` and `h.assets` from the helper. Return a mix of native drawing nodes, `h.children` placements and `null` in paint order. Select a view from the model or child status without restarting the instance. Vgpu retains its native `h.draw(key, options, bindings, call)` command.
- d370fe9: Compose Three.js post-processing with pipeable images. Use `RenderGraph.panel()` and `h.camera("eye", { panel })` to draw an outline using the panel's color, depth and camera before overlays. Use `RenderGraph.surface()` for effects on the whole frame.
  
  Replace `RenderGraph.define(passes, output)` with `RenderGraph.shader({ uniforms, fragment })` calls. Put image references, numeric values and per-frame callbacks in `uniforms`. Pass the final shader to `Three.configure({ graph })`. Replace manual `RenderGraph.open` calls with a scoped screen or browser viewport. The renderer now owns graph resources.

### Patch Changes

- Updated dependencies [2bbe38c]
- Updated dependencies [6c63e02]
- Updated dependencies [80bec34]
- Updated dependencies [a186079]
  - arcadekit@1.0.0-alpha.3

## 1.0.0-alpha.2

### Patch Changes

- Updated dependencies [31fe58b]
- Updated dependencies [293f554]
  - arcadekit@1.0.0-alpha.2

## 1.0.0-alpha.1

### Major Changes

- 54ba905: Rebuild Arcadekit on Effect 4 with typed scenes, deterministic simulation and replay. Canvas ships with `arcadekit`. Install the matching version of `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` to use another renderer. Games using the 0.7 API need to migrate. Start with the [Gem Run tutorial](https://arcadekit.dev/start/).

### Patch Changes

- Updated dependencies [54ba905]
- Updated dependencies [4401044]
  - arcadekit@1.0.0-alpha.1
