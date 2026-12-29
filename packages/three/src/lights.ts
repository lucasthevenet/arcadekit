import * as T from "three"
import type { Transform } from "./Three.js"

export interface Light extends Transform {
  readonly shadowBias?: number
  readonly shadowSize?: number
  readonly color?: number
  readonly intensity?: number
}

export function lightOf(kind: "Ambient" | "Directional" | "Point") {
  const light = kind === "Ambient" ? new T.AmbientLight()
    : kind === "Point" ? new T.PointLight() : new T.DirectionalLight()
  return {
    light,
    update(props: Light) {
      light.color.setHex(props.color ?? 0xffffff)
      light.intensity = props.intensity ?? 1
      if (!(light instanceof T.AmbientLight)) {
        const size = props.shadowSize ?? 512
        if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("Invalid shadow resolution")
        light.shadow.bias = props.shadowBias ?? 0
        if (light.shadow.mapSize.x !== size) {
          light.shadow.map?.dispose()
          light.shadow.map = null
          light.shadow.mapSize.set(size, size)
        }
      }
      if (kind === "Directional" && !props.position) light.position.y = 1
    },
    dispose: () => light.dispose()
  }
}
