import { RenderGraph, Three } from "@arcadekit/three"
import { glow } from "../examples/lighting-three.ts"
Three.configure({ shadows: true, graph: glow })
// @ts-expect-error unknown output
RenderGraph.define({ main: { kind: "scene" } }, "missing")
// @ts-expect-error references an unknown dependency
RenderGraph.define({ post: { kind: "shader", inputs: { map: "absent" }, fragment: "" } }, "post")
// @ts-expect-error invalid render pass
RenderGraph.define({ world: { kind: "light" } }, "world")
