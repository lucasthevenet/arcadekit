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

/** How each node of a model is placed on the one above it, and the weights of its morph targets, mesh by mesh. */
export interface Sample {
  /** Ten numbers for each node: position, quaternion and scale. */
  readonly local: Float64Array
  readonly morphs: readonly (readonly number[])[]
}

/** A model and all below it, the one above always before those below it. */
export function nodesOf(root: T.Object3D) {
  const nodes: T.Object3D[] = []
  root.traverse(node => { nodes.push(node) })
  return nodes
}

/** What a pose changes of a node. A mixer needs no more of one either. */
interface Posable {
  readonly position: T.Vector3
  readonly quaternion: T.Quaternion
  readonly scale: T.Vector3
  readonly morphTargetInfluences?: number[] | undefined
}

export function read(nodes: readonly Posable[]): Sample {
  const local = new Float64Array(nodes.length * 10)
  nodes.forEach(({ position, quaternion, scale }, i) => {
    position.toArray(local, i * 10)
    quaternion.toArray(local, i * 10 + 3)
    scale.toArray(local, i * 10 + 7)
  })
  return { local, morphs: nodes.flatMap(({ morphTargetInfluences: weights }) => weights ? [[...weights]] : []) }
}
export function write(nodes: readonly Posable[], { local, morphs }: Sample) {
  let shape = 0
  nodes.forEach(({ position, quaternion, scale, morphTargetInfluences: weights }, i) => {
    position.fromArray(local, i * 10)
    quaternion.fromArray(local, i * 10 + 3)
    scale.fromArray(local, i * 10 + 7)
    if (weights) morphs[shape++]!.forEach((weight, i) => { weights[i] = weight })
  })
}

/**
 * What a mixer finds of a model: names, places and shapes, and nothing that draws. The quaternions of an `Object3D` work out
 * its Euler angles each time a mixer writes them, and these do not. A track finds a node without a name by its `uuid`.
 */
function puppet(node: T.Object3D, all: Posable[]) {
  const { name, uuid } = node, { geometry, morphTargetInfluences: weights, morphTargetDictionary } = node as Partial<T.Mesh>
  const it = {
    name, uuid, position: new T.Vector3(), quaternion: new T.Quaternion(), scale: new T.Vector3(), children: [] as object[],
    ...weights && { geometry, morphTargetInfluences: [...weights], morphTargetDictionary }
  }
  all.push(it)
  for (const child of node.children) it.children.push(puppet(child, all))
  return it
}

/**
 * Plays clips on a copy that is never drawn. The same clips give the same sample, whatever was asked before, so all copies
 * of a model share one.
 */
export function sampler({ animations, scene }: Model, rest: Sample) {
  const nodes: Posable[] = [], mixer = new T.AnimationMixer(puppet(scene, nodes) as unknown as T.Object3D)
  const actions = new Map<string, T.AnimationAction[]>()

  /** A clip that fades into itself is in the list twice. A mixer has one action for each clip, so the second is a copy. */
  function idle(name: string) {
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

  return (clips: readonly Clip[]): Sample => {
    mixer.stopAllAction()
    // A mixer takes the pose it finds for the model's own.
    write(nodes, rest)
    // Playing in the order of the list mixes in that order.
    for (const { name, time, weight = 1, loop = true } of clips) {
      if (!Number.isFinite(time)) throw new RangeError(`Invalid time of clip "${name}"`)
      if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid weight of clip "${name}"`)
      const action = idle(name).play()
      const { duration } = action.getClip()
      action.weight = weight
      action.time = loop && duration > 0 ? T.MathUtils.euclideanModulo(time, duration) : T.MathUtils.clamp(time, 0, duration)
    }
    mixer.update(0)
    return read(nodes)
  }
}
