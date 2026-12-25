import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { crown, halfWidth, place } from "../road/road.ts"
import type { Base, Layer } from "./layer.ts"
import { cross, sub, unit, type Vec } from "./mesh.ts"
import code from "./shaders/road.wgsl?raw"

/** The road and the land around it. */
export async function land(base: Base, course: Course, _ground: Ground): Promise<Layer> {
  const { kit } = base
  const { road, profile } = course
  const across = [-60, -40, -28, -20, -15, -11, -8, -6, -5, -4.2, -3.75, -3.7, -2.5, -1.2, 0, 1.2, 2.5, 3.7, 3.75, 4.2, 5, 6, 8, 11, 15, 20, 28, 40, 60]
  const rows = Math.floor(road.length / 2)
  const points: Vec[][] = Array.from({ length: rows }, (_, r) =>
    across.map(u => place(road, r * 2, u, Math.abs(u) <= halfWidth ? crown(u) : profile(r * 2, u)))
  )
  const data = new Float32Array(rows * across.length * 8)
  points.forEach((row, r) =>
    row.forEach((p, c) => {
      const du = sub(row[Math.min(across.length - 1, c + 1)]!, row[Math.max(0, c - 1)]!)
      const ds = sub(points[Math.min(rows - 1, r + 1)]![c]!, points[Math.max(0, r - 1)]![c]!)
      data.set([...p, ...unit(cross(du, ds)), r * 2, across[c]!], (r * across.length + c) * 8)
    })
  )
  const indices: number[] = []
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < across.length - 1; c++) {
      const a = r * across.length + c
      indices.push(a, a + 1, a + across.length, a + 1, a + across.length + 1, a + across.length)
    }
  }
  const vertices = kit.vertices("road", data)
  const index = kit.indices("road", new Uint32Array(indices))
  const buffers: GPUVertexBufferLayout[] = [
    {
      arrayStride: 32,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x2" }
      ]
    }
  ]
  const [solid, shade] = await Promise.all([
    base.scene({ label: "road", code, buffers }),
    base.shade({ label: "road", code, buffers })
  ])
  const run = (pass: GPURenderPassEncoder, pipeline: GPURenderPipeline) => {
    pass.setPipeline(pipeline)
    pass.setVertexBuffer(0, vertices)
    pass.setIndexBuffer(index, "uint32")
    pass.drawIndexed(indices.length)
  }
  return {
    cast: (pass, map) => {
      if (map !== "body") run(pass, shade)
    },
    solid: pass => run(pass, solid)
  }
}
