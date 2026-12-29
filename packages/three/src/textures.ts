/** Pictures for shapes: how one is loaded, and how it goes on beyond its rim. */
import * as Effect from "effect/Effect"
import * as T from "three"
import { Asset } from "arcadekit/assets"

export interface TextureOptions {
  /** Hard pixels, for pixel art. Otherwise they blend. Smaller sizes are used from afar either way. */
  readonly pixels?: boolean
}

/** On which axes a picture goes on beyond its rim. */
export interface Beyond {
  readonly across: boolean
  readonly up: boolean
}

/** three.js says with the texture whether it repeats, so a loaded picture has one for each way that a shape needs. */
const ways = new WeakMap<T.Texture, (to: Beyond) => T.Texture>()

function textureOf(bitmap: ImageBitmap, { pixels }: TextureOptions) {
  const make = ({ across, up }: Beyond) => {
    const texture = new T.Texture(bitmap)
    texture.colorSpace = T.SRGBColorSpace
    texture.anisotropy = 8
    if (pixels) {
      texture.magFilter = T.NearestFilter
      texture.minFilter = T.NearestMipmapLinearFilter
    }
    if (across) texture.wrapS = T.RepeatWrapping
    if (up) texture.wrapT = T.RepeatWrapping
    texture.needsUpdate = true
    return texture
  }
  const once = make({ across: false, up: false }), others = new Map<string, T.Texture>()
  ways.set(once, to => {
    if (!to.across && !to.up) return once
    const key = `${to.across}/${to.up}`, made = others.get(key) ?? make(to)
    others.set(key, made)
    return made
  })
  once.addEventListener("dispose", () => others.forEach(other => other.dispose()))
  return once
}

/** The texture for a shape that shows more than one of a picture, or a part of the next one. */
export function beyond(map: T.Texture, to: Beyond) {
  const way = ways.get(map)
  if (way) return way(to)
  if (to.across && map.wrapS === T.ClampToEdgeWrapping || to.up && map.wrapT === T.ClampToEdgeWrapping) {
    throw new TypeError("The `tile` or `scroll` of a shape goes beyond the rim of its texture. Load it with Three.texture, or set its wrapS and wrapT to RepeatWrapping")
  }
  return map
}

const loaderOf = (options: TextureOptions) => Asset.loader<T.Texture<ImageBitmap>>("three/texture", {
  decode: bytes => Effect.acquireRelease(
    Effect.tryPromise({
      // three.js cannot turn a bitmap over or take the alpha out of its colors, so it is decoded that way.
      try: async () => textureOf(await createImageBitmap(
        new Blob([Uint8Array.from(bytes)]), { imageOrientation: "flipY", premultiplyAlpha: "none" }
      ), options) as T.Texture<ImageBitmap>,
      catch: cause => cause
    }),
    texture => Effect.sync(() => {
      texture.dispose()
      texture.image.close()
    })
  ),
  // The smaller sizes add a third.
  size: ({ image: { width, height } }) => ({ cpuBytes: width * height * 4, gpuBytes: Math.ceil(width * height * 16 / 3) })
})
const soft = loaderOf({}), hard = loaderOf({ pixels: true })

/**
 * A picture for the `map` of a shape, of `Draw3D.Particles` and of a material of your own. Load it with `Node.load`. The
 * asset store owns it, so do not dispose of it. `Asset.texture` is for `Draw2D`.
 */
export function texture(url: string, { pixels, ...options }: TextureOptions & Asset.Options = {}): Asset.Ref<T.Texture> {
  return Asset.from(url, pixels ? hard : soft, options)
}
