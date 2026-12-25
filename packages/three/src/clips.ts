import * as T from "three"
import type { Model } from "./gltf.js"

/** One animation of a model at one moment. The game keeps the time, so a pause, a replay and a rollback just work. */
export interface Clip {
  /** Name of one of `model.animations`. */
  readonly name: string
  /** Seconds from the start of the clip. */
  readonly time: number
  /**
   * How much of the clip is in the pose, 1 by default. It counts for each thing a clip moves, such as the rotation of
   * one bone. Clips that move the same thing are scaled down when they add up to more than 1. Below 1 the rest comes
   * from the model's own pose.
   */
  readonly weight?: number
  /** Start over after the end, which is the default, or hold the last pose. */
  readonly loop?: boolean
}

/**
 * Poses one copy of a model that nothing has moved yet. The same clips give the same pose, whatever the copy showed
 * before. A copy that was never given clips is left alone.
 */
export function poser({ animations, scene }: Model, copy: T.Object3D) {
  const nodes: (readonly [copy: T.Object3D, original: T.Object3D])[] = []
  const pair = (copy: T.Object3D, original: T.Object3D) => {
    nodes.push([copy, original])
    // glTF animations find an unnamed node by the `uuid` it has in the asset, and a copy has another.
    if (!copy.name) copy.name = original.uuid
    copy.children.forEach((child, i) => pair(child, original.children[i]!))
  }
  pair(copy, scene)
  const actions = new Map<string, T.AnimationAction[]>()
  let mixer: T.AnimationMixer | undefined

  /** A clip that fades into itself is in the list twice. A mixer has one action for each clip, so the second is a copy. */
  function idle(mixer: T.AnimationMixer, name: string) {
    const known = actions.get(name) ?? []
    const free = known.find(action => !action.isScheduled())
    if (free) return free
    const [clip, twin] = animations.filter(clip => clip.name === name)
    if (twin) throw new TypeError(`The model has more than one clip "${name}"`)
    if (!clip) {
      const names = animations.map(clip => clip.name).join(", ")
      throw new TypeError(`Unknown clip "${name}". ${names ? "The model has " + names : "The model has no clips"}`)
    }
    const again = () => new T.AnimationClip(name, clip.duration, clip.tracks, clip.blendMode)
    const action = mixer.clipAction(known.length ? again() : clip)
    actions.set(name, [...known, action])
    return action
  }

  function start() {
    // The bounds of a skinned mesh are those of the first pose it was drawn in, so culling would lose a later one.
    for (const [node] of nodes) if (node instanceof T.SkinnedMesh) node.frustumCulled = false
    return new T.AnimationMixer(copy)
  }

  return (clips: readonly Clip[] | undefined) => {
    if (!clips && !mixer) return
    mixer ??= start()
    mixer.stopAllAction()
    // A mixer takes the pose it finds for the model's own, and a game may have turned a bone since.
    for (const [node, { position, quaternion, scale }] of nodes) {
      node.position.copy(position)
      node.quaternion.copy(quaternion)
      node.scale.copy(scale)
    }
    // Playing in the order of the list mixes in that order.
    for (const { name, time, weight = 1, loop = true } of clips ?? []) {
      if (!Number.isFinite(time)) throw new RangeError(`Invalid time of clip "${name}"`)
      if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid weight of clip "${name}"`)
      const action = idle(mixer, name).play()
      const { duration } = action.getClip()
      action.weight = weight
      action.time = loop && duration > 0 ? T.MathUtils.euclideanModulo(time, duration) : T.MathUtils.clamp(time, 0, duration)
    }
    mixer.update(0)
  }
}
