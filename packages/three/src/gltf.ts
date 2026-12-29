import * as Effect from "effect/Effect"
import * as T from "three"
import type { GLTF } from "three/addons/loaders/GLTFLoader.js"
import { Asset } from "arcadekit/assets"

export type Model = Pick<GLTF, "scene" | "scenes" | "animations">

function dispose(model: Model) {
  const resources = new Set<{ dispose(): void }>()
  const bitmaps = new Set<ImageBitmap>()
  for (const scene of model.scenes) scene.traverse(object => {
    if (object instanceof T.SkinnedMesh) resources.add(object.skeleton)
    if (object instanceof T.InstancedMesh) resources.add(object)
    if (!(object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points)) return
    resources.add(object.geometry)
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      if (resources.has(material)) continue
      resources.add(material)
      for (const value of Object.values(material)) {
        if (!(value instanceof T.Texture)) continue
        resources.add(value)
        if (typeof ImageBitmap !== "undefined" && value.image instanceof ImageBitmap) bitmaps.add(value.image)
      }
    }
  })
  for (const resource of resources) resource.dispose()
  for (const bitmap of bitmaps) bitmap.close()
}

/**
 * GLTFLoader copies a light that several nodes share, and a node that several scenes share. The target of such a copy
 * stands outside the model. The loader adds the target to a light before anything else, so its copy is the first child.
 */
function aim(scenes: Model["scenes"]) {
  for (const scene of scenes) scene.traverse(object => {
    if (!(object instanceof T.DirectionalLight || object instanceof T.SpotLight)) return
    if (!object.target.parent) object.target = object.children[0]!
  })
}

/**
 * GLTFLoader turns the two nodes that GLTFExporter writes for a pivot into one, with numbers that are not in the file. Clips
 * and joints go by the file, so take that back.
 */
function unpivot(scenes: Model["scenes"]) {
  for (const scene of scenes) scene.traverse(node => {
    if (!node.pivot) return
    node.position.add(node.pivot)
    node.children[0]!.position.copy(node.pivot).negate()
    node.pivot = null
  })
}

async function parse(bytes: Uint8Array): Promise<Model> {
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js")
  const loader = new GLTFLoader()
  // GLTFLoader would otherwise issue requests outside the store's leases and integrity checks.
  loader.register(parser => ({
    name: "arcadekit/embedded",
    async beforeRoot() {
      const { buffers = [], images = [] } = parser.json
      for (const { uri } of [...buffers, ...images]) {
        if (uri !== undefined && !/^data:/i.test(uri)) throw new TypeError("Expected self-contained glTF")
        if (uri !== undefined && typeof ProgressEvent === "undefined") {
          throw new TypeError("Embedded glTF URLs require browser progress events")
        }
      }
    }
  }))
  const { scene, scenes, animations } = await loader.parseAsync(Uint8Array.from(bytes).buffer, "")
  aim(scenes)
  unpivot(scenes)
  return { scene, scenes, animations }
}

const models = Asset.loader<Model>("three/gltf", {
  decode: bytes => Effect.acquireRelease(
    Effect.tryPromise({ try: () => parse(bytes), catch: cause => cause }),
    model => Effect.sync(() => dispose(model))
  )
})

/** Parse a self-contained GLB or embedded glTF once per asset lease group. */
export function gltf(url: string, options?: Asset.Options) {
  return Asset.from(url, models, options)
}
