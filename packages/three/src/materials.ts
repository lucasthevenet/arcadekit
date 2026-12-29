import * as T from "three"
import type { Transform } from "./Three.js"

export type Material = T.Material | T.Material[]

export interface Shape extends Transform {
  /** The color of all of it. With a `map` it tints that, so leave it out to see the picture as it is. */
  readonly color?: number
  /**
   * The picture on each face, such as what `Node.load(Three.texture("/crate.png"))` gives. Without a value it is still
   * loading, and the shape is not drawn. A texture that you made stays yours, with its own settings.
   */
  readonly map?: T.Texture | undefined
  /**
   * Repeat the picture over each face, from its lower left corner. This is how large one of them is, in the units of
   * `scale`: how wide, and as high as keeps its proportions, or the width and height. So the same `tile` fits a floor, a
   * wall and every side of a box. Around a sphere it is made to fit a whole number of times. Without it, one picture is
   * stretched over each face.
   */
  readonly tile?: number | readonly [width: number, height: number]
  /**
   * How far the picture has moved over each face, to the right and up as you look at it, in the units of `scale`. It
   * comes in again on the other side. This is a distance and no speed, so bind it to a state that the game adds to.
   */
  readonly scroll?: readonly [right: number, up: number]
  /**
   * What the clear parts of the `map` do. With `"cut"` a pixel is there or it is not, which is right for leaves and fences,
   * because they then also hide each other. With `"blend"` half-clear parts mix with what is behind them, as an `opacity`
   * below 1 does for all of it. It is `"cut"` unless this says otherwise.
   */
  readonly alpha?: "cut" | "blend"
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
  /**
   * For what lies on something else at the same place, such as a mark on the ground: what has more is seen, wherever the
   * camera is. A whole number of steps from 0 to 8, and 0 is the default. So give the ground nothing, its stripes 1 and the
   * stains on them 2.
   *
   * Only which one is seen changes, and not where a shape is or what shadow it throws. It also shows through what is just in
   * front of it, so give no more than it needs. It does nothing for a `wireframe`, because WebGL moves no lines.
   */
  readonly above?: number
}

export function shapeMaterial(lit: boolean) {
  // How a cut shape fades: all of it by its opacity, however much of a pixel is there.
  const evenly = {
    blendSrc: T.ConstantAlphaFactor, blendDst: T.OneMinusConstantAlphaFactor,
    blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor
  }
  const material = lit ? new T.MeshStandardMaterial(evenly) : new T.MeshBasicMaterial(evenly)
  return {
    material,
    update(props: Shape, map: T.Texture | undefined) {
      const opacity = props.opacity ?? 1, cuts = map !== undefined && props.alpha !== "blend"
      const mixes = opacity < 1 || map !== undefined && !cuts
      material.color.setHex(props.color ?? 0xffffff)
      // A film needs another shader than a still, so every change of the picture counts, and not only the first.
      if (material.transparent !== mixes || material.map !== (map ?? null)) {
        material.transparent = mixes
        material.depthWrite = !mixes
        material.needsUpdate = true
      }
      material.map = map ?? null
      // The limit is for the picture alone. If the opacity came into it, parts of the shape or of its shadow would change
      // at once when it begins to fade.
      material.alphaTest = cuts ? 0.5 : 0
      material.opacity = cuts ? 1 : opacity
      material.blendAlpha = opacity
      material.blending = cuts && mixes ? T.CustomBlending : T.NormalBlending
      if (material instanceof T.MeshStandardMaterial) {
        material.roughness = props.roughness ?? 1
        material.metalness = props.metalness ?? 0
        material.emissive.setHex(props.emissive ?? 0)
      }
      material.wireframe = props.wireframe ?? false
      const above = props.above ?? 0
      if (!Number.isInteger(above) || above < 0 || above > 8) {
        throw new RangeError(`\`above\` counts steps, a whole number from 0 to 8, and this is ${above}. It is no length`)
      }
      material.polygonOffset = above !== 0
      // Below 0 is nearer. The first one is how much the depth changes from pixel to pixel, and the second is for rounding.
      material.polygonOffsetFactor = -above
      material.polygonOffsetUnits = -2 * above
    }
  }
}
