import * as T from "three"
import type { Transform } from "./Three.js"

export type Material = T.Material | T.Material[]

export interface Shape extends Transform {
  readonly color?: number
  readonly lit?: boolean
  readonly roughness?: number
  readonly metalness?: number
  readonly emissive?: number
  /**
   * Below 1, what is behind the shape shows through. three.js draws such shapes in the order of their centers, so the
   * colors of two that overlap may mix in the wrong order.
   */
  readonly opacity?: number
  readonly wireframe?: boolean
}

export function shapeMaterial(lit: boolean) {
  const material = lit ? new T.MeshStandardMaterial() : new T.MeshBasicMaterial()
  return {
    material,
    update(props: Shape) {
      material.color.setHex(props.color ?? 0xffffff)
      material.opacity = props.opacity ?? 1
      if (material.transparent !== (material.opacity < 1)) {
        material.transparent = material.opacity < 1
        material.depthWrite = !material.transparent
        material.needsUpdate = true
      }
      if (material instanceof T.MeshStandardMaterial) {
        material.roughness = props.roughness ?? 1
        material.metalness = props.metalness ?? 0
        material.emissive.setHex(props.emissive ?? 0)
      }
      material.wireframe = props.wireframe ?? false
    }
  }
}
