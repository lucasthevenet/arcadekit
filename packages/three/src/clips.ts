import * as T from "three"
import type { Model } from "./gltf.js"

/** One animation of a model at one moment. The game keeps the time, so a pause, a replay and a rollback just work. */
export interface Clip {
  /** Name of one of `model.animations`. */
  readonly name: string
  /** Seconds from the start of the clip. */
  readonly time: number
  /** Share in the pose, 1 by default. A sum above 1 is scaled down. Below 1 the rest comes from the model's own pose. */
  readonly weight?: number
  /** Start over after the end, which is the default, or hold the last pose. */
  readonly loop?: boolean
}

/** glTF animations find an unnamed node by the `uuid` it has in the asset. A copy gets it as a name before it changes. */
export function label(copy: T.Object3D, original: T.Object3D) {
  if (!copy.name) copy.name = original.uuid
  copy.children.forEach((child, i) => label(child, original.children[i]!))
}

/** Pose one copy of a model. The same clips give the same pose, whatever the copy showed before. */
export function poser({ animations }: Model, copy: T.Object3D) {
  const mixer = new T.AnimationMixer(copy)
  const actions = new Map<string, T.AnimationAction[]>()
  // The bounds of a skinned mesh are those of the first pose it was drawn in, so culling would lose a later one.
  copy.traverse(child => { if (child instanceof T.SkinnedMesh) child.frustumCulled = false })

  /** A clip that fades into itself is in the list twice. A mixer has one action for each clip, so the second is a copy. */
  function idle(name: string) {
    const known = actions.get(name) ?? []
    const free = known.find(action => !action.isScheduled())
    if (free) return free
    const clip = animations.find(clip => clip.name === name)
    if (!clip) {
      const names = animations.map(clip => clip.name).join(", ")
      throw new TypeError(`Unknown clip "${name}". ${names ? "The model has " + names : "The model has no clips"}`)
    }
    const action = mixer.clipAction(known.length ? new T.AnimationClip(name, clip.duration, clip.tracks) : clip)
    actions.set(name, [...known, action])
    return action
  }

  return (clips: readonly Clip[]) => {
    // Stopping puts the model's own pose back, and playing in the order of the list mixes in that order.
    mixer.stopAllAction()
    for (const { name, time, weight = 1, loop = true } of clips) {
      if (!Number.isFinite(time)) throw new RangeError(`Invalid time of clip "${name}"`)
      if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid weight of clip "${name}"`)
      const action = idle(name).play()
      const { duration } = action.getClip()
      action.weight = weight
      action.time = loop && duration > 0 ? T.MathUtils.euclideanModulo(time, duration) : T.MathUtils.clamp(time, 0, duration)
    }
    mixer.update(0)
  }
}
