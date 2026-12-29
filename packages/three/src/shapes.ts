/** Boxes, spheres and planes, with a picture on each of their faces. */
import * as T from "three"
import { throws } from "./lights.js"
import { shapeMaterial, type Shape } from "./materials.js"
import { beyond } from "./textures.js"

type Kind = "Box" | "Sphere" | "Plane"
type Size = readonly [width: number, height: number]

const made = {
  Box: () => new T.BoxGeometry(),
  Sphere: () => new T.SphereGeometry(0.5),
  Plane: () => new T.PlaneGeometry()
}
/**
 * How large the faces are, in the order of their corners. A sphere is one face, around it and from pole to pole. Each of
 * these ways counts as a circle as large as the two sizes it leads along are on average.
 */
const faces: { readonly [K in Kind]: (x: number, y: number, z: number) => readonly Size[] } = {
  Box: (x, y, z) => [[z, y], [z, y], [x, z], [x, z], [x, y], [x, y]],
  Sphere: (x, y, z) => [[Math.PI * (x + z) / 2, Math.PI * ((x + z) / 2 + y) / 4]],
  Plane: (x, y) => [[x, y]]
}
const rest = (n: number) => n - Math.floor(n)

/** How wide and high one picture is, or nothing when it is stretched over each face. */
function sizeOf(tile: Shape["tile"], { width, height }: T.Texture): Size | undefined {
  if (tile === undefined) return undefined
  const size = typeof tile === "number" ? [tile, tile * (height / width || 1)] as const : tile
  if (!size.every(n => n > 0 && n < Infinity)) throw new RangeError(`Invalid tile ${tile}`)
  return size
}

export function shapeOf(kind: Kind, lit: boolean) {
  const geometry = made[kind](), look = shapeMaterial(lit)
  const uv = geometry.getAttribute("uv") as T.BufferAttribute, plain = uv.array.slice(), corners = uv.array
  const mesh = throws(new T.Mesh<T.BufferGeometry, T.Material>(geometry, look.material))
  let laid: readonly number[] = [], across = false, up = false
  /** Lay the picture over the corners. They are of this shape alone, so no texture has to be. */
  function lay({ scale = 1, tile, scroll = [0, 0] }: Shape, map: T.Texture) {
    const [right, high] = scroll, size = sizeOf(tile, map)
    if (!(Number.isFinite(right) && Number.isFinite(high))) throw new RangeError(`Invalid scroll ${scroll}`)
    const [x, y, z] = typeof scale === "number" ? [scale, scale, scale] : scale
    const next = [x, y, z, size?.[0] ?? 0, size?.[1] ?? 0, right, high]
    if (next.every((n, i) => n === laid[i])) return
    laid = next
    across = up = false
    const all = faces[kind](Math.abs(x), Math.abs(y), Math.abs(z)), each = corners.length / all.length
    all.forEach(([width, height], face) => {
      let wide = size && width ? width / size[0] : 1
      // Around a sphere it has to end where it began.
      if (kind === "Sphere") wide = Math.max(1, Math.round(wide))
      const tall = size && height ? height / size[1] : 1
      // Without whole pictures, the numbers stay small however far it has moved.
      const u = rest(right * wide / width || 0), v = rest(high * tall / height || 0)
      for (let i = face * each; i < (face + 1) * each; i += 2) {
        corners[i] = plain[i]! * wide - u
        corners[i + 1] = plain[i + 1]! * tall - v
      }
      across ||= wide > 1.000001
      up ||= tall > 1.000001
    })
    uv.needsUpdate = true
  }
  return {
    mesh,
    update(props: Shape) {
      const { map } = props
      // It is still loading.
      if ("map" in props && !map) mesh.visible = false
      if (map) lay(props, map)
      // A picture that fits once ends at its rim, or a line of its lower side would show above it. One that scrolls goes on
      // from the start, because another texture at its first move would be another upload.
      const moves = props.scroll !== undefined
      look.update(props, map && beyond(map, { across: across || moves, up: up || moves }))
    },
    dispose() {
      geometry.dispose()
      look.material.dispose()
    }
  }
}
