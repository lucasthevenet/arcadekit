import * as T from "three"
import { clone } from "three/addons/utils/SkeletonUtils.js"
import type { Clip } from "./clips.js"
import type { Model } from "./gltf.js"
import { joints as jointsOf, type Joints, posed, shower } from "./joints.js"
import { throws } from "./lights.js"
import type { Transform } from "./Three.js"

export interface ModelProps extends Transform {
  /** Animations that make up the pose. Without any the model has its own pose. */
  readonly clips?: readonly Clip[]
  /** Weights of morph targets by name. They win over a clip that moves the same target. */
  readonly morphs?: Readonly<Record<string, number>>
}

/** three.js gives each copied light a new target outside the copy. Aim it at the copy of its old target instead. */
function aim(copy: T.Object3D, original: T.Object3D) {
  const lights: (readonly [copy: T.DirectionalLight | T.SpotLight, target: T.Object3D])[] = []
  const copies = new Map<T.Object3D, T.Object3D>()
  const pair = (copy: T.Object3D, original: T.Object3D) => {
    copies.set(original, copy)
    if (copy instanceof T.DirectionalLight && original instanceof T.DirectionalLight ||
      copy instanceof T.SpotLight && original instanceof T.SpotLight) lights.push([copy, original.target])
    copy.children.forEach((child, i) => pair(child, original.children[i]!))
  }
  pair(copy, original)
  // A target outside the model has no copy, so the light keeps the one it has.
  for (const [light, target] of lights) light.target = copies.get(target) ?? light.target
}

/** Clones own poses, the asset owns shared geometry and materials. */
export function modelCopy(model: Model) {
  const copy = clone(model.scene)
  const show = shower(copy)
  let shown = false
  aim(copy, model.scene)
  const meshes: { mesh: T.Mesh; cast: boolean; receive: boolean; weights: number[] }[] = []
  copy.traverse(child => {
    if (child instanceof T.Mesh) meshes.push({
      mesh: throws(child), cast: child.castShadow, receive: child.receiveShadow,
      weights: child.morphTargetInfluences?.slice() ?? []
    })
  })
  return {
    copy,
    update({ clips, morphs = {}, castShadow, receiveShadow }: ModelProps, joints?: Joints) {
      for (const { mesh, cast, receive, weights } of meshes) {
        mesh.castShadow = castShadow ?? cast
        mesh.receiveShadow = receiveShadow ?? receive
        weights.forEach((weight, i) => { mesh.morphTargetInfluences![i] = weight })
      }
      // A copy that was never given a pose is left alone.
      shown ||= joints !== undefined || clips !== undefined
      if (shown) show(posed(joints ?? jointsOf(model, clips)))
      for (const { mesh } of meshes) {
        for (const [name, index] of Object.entries(mesh.morphTargetDictionary ?? {})) {
          const weight = morphs[name]
          if (weight !== undefined) mesh.morphTargetInfluences![index] = weight
        }
      }
    },
    dispose: () => copy.traverse(child => {
      if (child instanceof T.SkinnedMesh) child.skeleton.dispose()
      if (child instanceof T.InstancedMesh || child instanceof T.Light) child.dispose()
    })
  }
}
