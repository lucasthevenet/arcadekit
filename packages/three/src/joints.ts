/** The joints of a model in one pose, as a value. Nothing here is drawn. */
import * as T from "three"
import type { Node3D } from "arcadekit"
import { Quat, type Vec3 } from "arcadekit/math"
import { nodesOf, read, type Sample, sampler, write, type Clip } from "./clips.js"
import type { Model } from "./gltf.js"

/** Where a joint goes, in the space of the model. What is left out stays as it is. */
export interface Joint extends Partial<Node3D.Pose> {
  /**
   * How many times as large it is drawn, or that for each axis of the model at rest, for a squash. What is below it neither
   * moves nor changes its size. It has to be above 0.
   */
  readonly stretch?: number | Vec3.Vec3
}

/**
 * The joints of a model at one moment. It is a value, so nothing changes it: `put` and `turn` give another one. Every node
 * that has a name in the glTF file is a joint, whether it has a skin or not. Its name is the one in the file, such as
 * `mixamorig:Head`.
 *
 * All places are in the space of the model, and a rotation counts from the model's own pose. There each joint has
 * `Quat.identity`, whatever axes the file gave it. So the same rotation means the same for every joint.
 */
export interface Joints {
  /** The model that these are the joints of. */
  readonly model: Model
  /**
   * Where a joint is. That is in the space of the node that draws the model, so `Node3D.bind` puts another node into its
   * hand.
   */
  readonly at: (joint: string) => Node3D.Pose
  /**
   * Put joints somewhere. What is below a joint goes along, unless it is listed too. The order in the list does not matter.
   */
  readonly put: (joints: Readonly<Record<string, Joint>>) => Joints
  /**
   * Turn joints further, each around its own axes, which are those of the model at rest. That closes the fingers of a hand.
   * What is below a joint goes along, also when it is turned too.
   */
  readonly turn: (joints: Readonly<Record<string, Quat.Quat>>) => Joints
}

interface Moves extends Sample {
  /** Three numbers for each node, once one is stretched. */
  readonly stretch: Float64Array | undefined
}

/** What all poses of one model share. */
interface Skeleton {
  readonly model: Model
  /** The index of the node above each one, or -1. */
  readonly above: readonly number[]
  readonly find: (name: string) => number
  readonly rest: Posed
  /** How far each node is turned in the model's own pose. A rotation counts from there. */
  readonly turns: readonly T.Quaternion[]
  readonly sample: (clips: readonly Clip[]) => Sample
}

/** Where a node is in the model, without what stretches it. The turn is kept apart, as a matrix with a scale hides it. */
interface Frame {
  readonly matrix: T.Matrix4
  readonly turn: T.Quaternion
}
const origin: Frame = { matrix: new T.Matrix4(), turn: new T.Quaternion() }
const place = new T.Vector3(), size = new T.Vector3(), turned = new T.Quaternion(), goal = new T.Quaternion()
const back = new T.Matrix4(), lean = new T.Matrix4()

function checked(q: Quat.Quat, name: string) {
  const length = Math.hypot(q.x, q.y, q.z, q.w)
  if (!(length > 0 && length < Infinity)) throw new RangeError(`Invalid rotation of joint "${name}"`)
  return goal.set(q.x / length, q.y / length, q.z / length, q.w / length)
}

export class Posed implements Joints {
  /** Worked out when something asks. A joint is written after those above it, so what is in here stays true. */
  readonly #frames: Frame[] = []
  constructor(readonly skeleton: Skeleton, readonly moves: Moves) {}

  get model() { return this.skeleton.model }

  #frame(i: number): Frame {
    if (i < 0) return origin
    return this.#frames[i] ??= this.#seen(i)
  }
  #seen(i: number): Frame {
    const above = this.#frame(this.skeleton.above[i]!), { local } = this.moves
    const matrix = new T.Matrix4().compose(place.fromArray(local, i * 10), turned.fromArray(local, i * 10 + 3), size.fromArray(local, i * 10 + 7))
    return { matrix: matrix.premultiply(above.matrix), turn: turned.clone().premultiply(above.turn) }
  }

  readonly at = (joint: string): Node3D.Pose => {
    const i = this.skeleton.find(joint), { matrix: { elements: m }, turn } = this.#frame(i)
    turned.copy(this.skeleton.turns[i]!).conjugate().premultiply(turn)
    return Object.freeze({ x: m[12], y: m[13], z: m[14], rotation: Quat.make(turned.x, turned.y, turned.z, turned.w) })
  }

  /** Those above come first, whatever the order of the list. */
  #listed<A>(joints: Readonly<Record<string, A>>) {
    const listed = Object.entries(joints).map(([name, value]) => ({ name, value, i: this.skeleton.find(name) })).sort((a, b) => a.i - b.i)
    listed.forEach(({ name, i }, n) => {
      if (listed[n - 1]?.i === i) throw new TypeError(`"${listed[n - 1]!.name}" and "${name}" are the same joint`)
    })
    return listed
  }
  #next(stretched = false) {
    const { local, stretch, morphs } = this.moves
    return new Posed(this.skeleton, {
      local: local.slice(), morphs, stretch: stretch?.slice() ?? (stretched ? new Float64Array(this.skeleton.above.length * 3).fill(1) : undefined)
    })
  }

  readonly put = (joints: Readonly<Record<string, Joint>>): Joints => {
    const listed = this.#listed(joints), next = this.#next(listed.some(({ value }) => value.stretch !== undefined))
    const { local, stretch: sizes } = next.moves
    for (const { name, i, value: { x, y, z, rotation, stretch } } of listed) {
      const above = next.#frame(this.skeleton.above[i]!)
      if (x !== undefined || y !== undefined || z !== undefined) {
        const { elements: m } = next.#seen(i).matrix
        place.set(x ?? m[12], y ?? m[13], z ?? m[14])
        if (!Number.isFinite(place.x + place.y + place.z)) throw new RangeError(`Invalid place ${place.toArray().join(", ")} of joint "${name}"`)
        place.applyMatrix4(back.copy(above.matrix).invert()).toArray(local, i * 10)
      }
      if (rotation !== undefined) {
        turned.copy(above.turn).conjugate().multiply(checked(rotation, name)).multiply(this.skeleton.turns[i]!).toArray(local, i * 10 + 3)
      }
      if (stretch !== undefined) {
        const { x, y, z } = typeof stretch === "number" ? { x: stretch, y: stretch, z: stretch } : stretch
        if (![x, y, z].every(n => n > 0 && n < Infinity)) throw new RangeError(`Invalid stretch ${x}, ${y}, ${z} of joint "${name}"`)
        place.set(x, y, z).toArray(sizes!, i * 3)
      }
    }
    return next
  }

  readonly turn = (joints: Readonly<Record<string, Quat.Quat>>): Joints => {
    const listed = this.#listed(joints), next = this.#next(), { local } = next.moves
    for (const { name, i, value } of listed) {
      const rest = this.skeleton.turns[i]!
      turned.copy(rest).conjugate().multiply(checked(value, name)).multiply(rest)
        .premultiply(goal.fromArray(local, i * 10 + 3)).normalize().toArray(local, i * 10 + 3)
    }
    return next
  }

  /** Each joint moves on the one above it, so what they are parts of keeps its length. */
  mix(to: Posed, t: number) {
    if (to.model !== this.model) throw new TypeError("These are the joints of two models")
    if (!(t >= 0)) throw new RangeError(`Invalid part ${t} of a way between joints`)
    if (t === 0) return this
    if (t >= 1) return to
    const part = (from: number, to: number) => from + (to - from) * t
    const local = this.moves.local.map((from, i) => part(from, to.moves.local[i]!))
    for (let i = 3; i < local.length; i += 10) {
      turned.fromArray(this.moves.local, i).slerp(goal.fromArray(to.moves.local, i), t).toArray(local, i)
    }
    const stretched = this.moves.stretch ?? to.moves.stretch
    return new Posed(this.skeleton, {
      local, morphs: this.moves.morphs.map((mesh, i) => mesh.map((from, n) => part(from, to.moves.morphs[i]![n]!))),
      stretch: stretched?.map((_, i) => part(this.moves.stretch?.[i] ?? 1, to.moves.stretch?.[i] ?? 1))
    })
  }
}

/** Only `joints` makes them, so any other object is a mistake. */
export function posed(joints: Joints) {
  if (joints instanceof Posed) return joints
  throw new TypeError("Joints come from Three.joints")
}

/**
 * The name that a node has in the file. GLTFLoader keeps it there when it makes one that three.js can find. An extra of the
 * file that is called `name` can be in its place, and that is no name.
 */
function written({ name, userData: { name: own } }: T.Object3D): string {
  if (typeof own !== "string" || own === "") return name
  const found = T.PropertyBinding.sanitizeNodeName(own)
  return name.startsWith(found) && /^(_\d+)?$/.test(name.slice(found.length)) ? own : name
}

function skeleton(model: Model): Skeleton {
  const nodes = nodesOf(model.scene), indexes = new Map(nodes.map((node, i) => [node, i]))
  const above = nodes.map((node, i) => i === 0 ? -1 : indexes.get(node.parent!)!)
  // The scene is what all joints are in, and what has no name cannot be asked for.
  const names = new Map<string, number[]>()
  nodes.forEach((node, i) => { if (i > 0 && node.name) names.set(written(node), [...names.get(written(node)) ?? [], i]) })
  const turns: T.Quaternion[] = []
  nodes.forEach(({ quaternion }, i) => { turns.push((turns[above[i]!] ?? origin.turn).clone().multiply(quaternion)) })
  const rest = read(nodes)
  let play: ReturnType<typeof sampler> | undefined
  const it: Skeleton = {
    model, above, turns,
    find(name) {
      const [found, twin] = names.get(name) ?? []
      if (twin !== undefined) throw new TypeError(`The model has more than one joint "${name}". Rename one in the file`)
      if (found !== undefined) return found
      throw new TypeError(`Unknown joint "${name}". ${names.size ? `The model has ${[...names.keys()].join(", ")}` : "No joint of the model has a name"}`)
    },
    get rest() { return own },
    sample: clips => (play ??= sampler(model, rest))(clips)
  }
  const own = new Posed(it, { ...rest, stretch: undefined })
  return it
}

const skeletons = new WeakMap<Model, Skeleton>()

/**
 * The joints of a model in the pose of these clips, or in its own pose without any. Move some of them with `put` and `turn`,
 * and give what comes out to `Draw3D.Model`. Only a page can do this, because a game never loads a model.
 *
 * The same clips give the same joints. So work them out anew for each frame from what the game shows, and a pause, a replay
 * and a rollback just work.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Quat, Scalar } from "arcadekit/math"
 * import { Draw3D, Three } from "@arcadekit/three"
 *
 * // The gun turns on its base, by an angle that the game has.
 * export class TurretView extends Node.Service<TurretView>()("TurretView", {
 *   make: Effect.fn(function*(turret: { readonly yaw: Node.Reading<number> }) {
 *     const model = yield* Node.load(Three.gltf("/turret.glb"))
 *     const yaw = Node.between(turret.yaw, Scalar.lerpAngle)
 *     yield* Draw3D.Model.add("Turret", {
 *       joints: Effect.map(Effect.all([model, yaw]), ([model, yaw]) =>
 *         model && Three.joints(model).turn({ Gun: Quat.fromEuler({ yaw }) }))
 *     })
 *   })
 * }) {}
 * ```
 *
 * @category Models
 * @since 1.0.0-alpha.3
 */
export function joints(model: Model, clips?: readonly Clip[]): Joints {
  let known = skeletons.get(model)
  if (!known) skeletons.set(model, known = skeleton(model))
  return clips ? new Posed(known, { ...known.sample(clips), stretch: undefined }) : known.rest
}

/**
 * The pose this far from one to another, both of the same model. 0 is the first and 1 the second. Joints turn the short way
 * and limbs keep their length, so it fades a pose in and out over the clips.
 *
 * @example
 * ```ts
 * import type { Quat } from "arcadekit/math"
 * import { Three } from "@arcadekit/three"
 *
 * // `interest` goes from 0 to 1 while something is worth a look.
 * export const looking = (walking: Three.Joints, rotation: Quat.Quat, interest: number) =>
 *   Three.mixJoints(walking, walking.put({ Head: { rotation } }), interest)
 * ```
 *
 * @category Models
 * @since 1.0.0-alpha.3
 */
export const mixJoints = (from: Joints, to: Joints, t: number): Joints => posed(from).mix(posed(to), t)

/** Puts the joints of one copy of a model where they are in a pose. */
export function shower(copy: T.Object3D) {
  // These are the nodes of the model. A page can hang others on the copy later.
  const nodes = nodesOf(copy), leaning = new Set<T.Object3D>()
  let shown = false
  return ({ skeleton: { above, turns }, moves }: Posed) => {
    // The bounds of a skinned mesh are those of the first pose it was drawn in, so culling would lose a later one.
    if (!shown) for (const node of nodes) if (node instanceof T.SkinnedMesh) node.frustumCulled = false
    shown = true
    write(nodes, moves)
    for (const node of leaning) node.matrixAutoUpdate = true
    leaning.clear()
    const { stretch } = moves
    /** What stretches a node, seen along its own axes, or what takes that back. */
    const along = (i: number, undo: boolean) => {
      size.fromArray(stretch!, i * 3)
      if (undo) size.set(1 / size.x, 1 / size.y, 1 / size.z)
      if (size.x === size.y && size.y === size.z) return back.makeScale(size.x, size.y, size.z)
      return back.makeRotationFromQuaternion(turned.copy(turns[i]!).conjugate()).scale(size).multiply(lean.makeRotationFromQuaternion(turns[i]!))
    }
    const plain = (i: number) => i < 0 || [0, 1, 2].every(axis => stretch![i * 3 + axis] === 1)
    if (stretch) nodes.forEach((node, i) => {
      if (plain(i) && plain(above[i]!)) return
      // Take back what stretches the joint above. That can lean this one over, which only a matrix can say.
      if (node.matrixAutoUpdate) leaning.add(node)
      node.matrixAutoUpdate = false
      node.updateMatrix()
      if (!plain(i)) node.matrix.multiply(along(i, false))
      if (!plain(above[i]!)) node.matrix.premultiply(along(above[i]!, true))
      node.matrixWorldNeedsUpdate = true
    })
  }
}
