---
"@arcadekit/three": minor
---

Compose Three.js post-processing with pipeable images. Use `RenderGraph.panel()` and `Draw3D.Camera.add("Eye", { panel })` to draw an outline using the panel's color, depth and camera, and leave the layers over it as they are. Use `RenderGraph.surface()` for effects on the whole frame.

Replace `RenderGraph.define(passes, output)` with `RenderGraph.shader({ uniforms, fragment })` calls. Put image references, numeric values and per-frame callbacks in `uniforms`. Pass the final shader to `Three.configure({ graph })`. Replace manual `RenderGraph.open` calls with a `Browser.surface`. The renderer now owns graph resources.
