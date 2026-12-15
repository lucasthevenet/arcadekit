---
title: "Three.js lighting and render passes"
topics: [three]
---

The Three.js package exports `RenderGraph` alongside `Three`. A pass writes to its own target. The named output writes to the current drawing surface. The adapter renders the entire scene stack into a scene pass, so a shader can process overlays along with the world.

```ts
import { RenderGraph, Three } from "@arcadekit/three"

const graph = RenderGraph.define({
  world: { kind: "scene" },
  grade: { kind: "shader", inputs: { picture: "world" },
    fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(1., .9, .8, 1.); }" }
}, "grade")
const renderer = Three.configure({ graph, shadows: true })
```

The graph checks dependencies and rejects cycles or unused passes. Intermediate targets accept `scale` and `hdr` for half-float color on supporting devices. Shader inputs are sampler uniforms. `resolution` gives this pass's pixel size, `time` gives presentation seconds and the output converts from linear color. Use `castShadow` on lights and meshes, `receiveShadow` on surfaces, and `lit: true` on primitives. `Three.lod(distance, [[0, near], [10, far]])` selects a distance band. Environment maps remain caller-owned.

Run `pnpm run test:lighting` for the WebGL example, `pnpm run test:renderers` for adapter lifetimes and `pnpm run bench:lighting` for graph planning.
