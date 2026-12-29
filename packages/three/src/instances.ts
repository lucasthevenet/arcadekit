import * as T from "three"
import type { Material } from "./materials.js"

export type Write = (matrix: T.Matrix4, index: number) => void

export function instancedMesh(geometry: T.BufferGeometry, material: Material, capacity: number) {
  const mesh = new T.InstancedMesh(geometry, material, capacity)
  const matrix = new T.Matrix4()
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.frustumCulled = false
  return {
    mesh,
    update(count: number, write: Write) {
      mesh.count = count
      for (let i = 0; i < count; i++) {
        write(matrix.identity(), i)
        mesh.setMatrixAt(i, matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    },
    dispose: () => mesh.dispose()
  }
}
