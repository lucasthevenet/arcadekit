import type { Base, Layer } from "./layer.ts"
import type { Vec } from "./mesh.ts"
import code from "./shaders/wires.wgsl?raw"

/** A wire between two hooks. `sag` is how far its middle hangs below the straight line, all in metres. */
export interface Wire {
  readonly start: Vec
  readonly end: Vec
  readonly radius: number
  readonly sag: number
}

const segments = 24

/** Wires are thinner than a pixel. Each is a ribbon that faces the camera, and fades instead of falling apart. */
export async function wires(base: Base, list: readonly Wire[]): Promise<Layer> {
  if (!list.length) return {}
  const spans = base.kit.vertices(
    "wires",
    new Float32Array(list.flatMap(({ start, end, radius, sag }) => [...start, radius, ...end, sag]))
  )
  const pipeline = await base.scene({
    label: "wires",
    code,
    cull: "none",
    topology: "triangle-strip",
    buffers: [
      {
        arrayStride: 32,
        stepMode: "instance",
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x4" },
          { shaderLocation: 1, offset: 16, format: "float32x4" }
        ]
      }
    ],
    blend: {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "zero", dstFactor: "one" }
    }
  })
  return {
    clear: pass => {
      pass.setPipeline(pipeline)
      pass.setVertexBuffer(0, spans)
      pass.draw((segments + 1) * 2, list.length)
    }
  }
}
