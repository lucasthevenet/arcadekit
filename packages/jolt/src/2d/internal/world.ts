import * as Equal from "effect/Equal"
import { Vec2 } from "arcadekit/math"
import { Groups, type Joint, type Physics2D, type Shape } from "arcadekit/physics/2d"
import type { Joint as Handle, Native, World as Pointer } from "../../3d/internal/native.js"
import { mass, type Shapes } from "./shapes.js"

type Link = Physics2D.Link
interface Joined { readonly link: Link; readonly parent: Link; readonly joint: Joint.Definition; readonly handle: Handle }
export interface Room { readonly bodies: number; readonly contacts: number }

/** The place in space of a point in the plane. JSON has no -0, and the bytes of the solver do. */
export const flat = ({ x, y }: Vec2.Vec2 = { x: 0, y: 0 }) => [x + 0, y + 0, 0] as const
/** A turn around z. `Math.sin` would differ between browsers. */
export function around(angle: number) {
  const { x, y } = Vec2.fromAngle(angle / 2)
  return [0, 0, y + 0, x + 0] as const
}

const kinds = { fixed: 0, kinematic: 1, dynamic: 2 } as const
const flag = { sensor: 4, canSleep: 8, lockRotation: 16 } as const

/** The links that hold a joint and the bodies they hold it to, in the order of the links. A parent that is gone holds nothing. */
function joints(links: readonly Link[]) {
  if (!links.some(l => l.config.joints?.length)) return []
  const byIndex = new Map(links.map(l => [l.entity.index, l]))
  return links.flatMap(link => (link.config.joints ?? []).flatMap(joint => {
    const parent = byIndex.get(joint.parent.index)
    if (!parent || parent.entity.generation !== joint.parent.generation) return []
    if (parent === link) throw new TypeError("Cannot join a body to itself")
    return [{ link, parent, joint }]
  }))
}

/** A native world and the links behind its bodies. */
export class World {
  readonly pointer: Pointer
  readonly links = new Map<number, Link>()
  /** The shape that each body took. The one of its link is equal, and may be another object after a load. */
  private readonly held = new Map<number, Shape.Shape>()
  private joined: readonly Joined[] = []
  /** Whether Jolt may have the joints in another order than `joined`. */
  private shuffled = false

  constructor(
    private readonly native: Native, private readonly shapes: Shapes,
    readonly settings: Physics2D.Settings, readonly room: Room
  ) {
    const { gravity } = settings
    this.pointer = native.create(room.bodies, room.contacts, ...flat(gravity), 1, 1)
  }

  add(link: Link, { pose, velocity: v }: Pick<Physics2D.Row, "pose" | "velocity">) {
    const { config: c, body } = link, { native } = this
    const shape = this.shapes.take(c.shape)
    native.words.f(
      ...flat(pose), ...around(pose.angle), ...flat(v), 0, 0, v.angular + 0,
      c.friction ?? 0.5, c.restitution ?? 0, c.density ?? 1, c.gravityScale ?? 1, c.linearDamping ?? 0, c.angularDamping ?? 0
    )
    if (c.kind === "dynamic") {
      const { mass: m, inertia } = mass(c.shape)
      native.words.f(m, inertia)
    }
    native.send()
    const flags = kinds[c.kind] | (c.sensor ? flag.sensor : 0) | (c.canSleep ?? true ? flag.canSleep : 0) | (c.lockRotation ? flag.lockRotation : 0)
    if (!native.addBody(this.pointer, body, shape, flags, c.groups ?? Groups.all)) {
      this.shapes.leave(c.shape)
      throw new Error("Jolt has no room for a body")
    }
    this.links.set(link.entity.index, link)
    this.held.set(link.entity.index, c.shape)
  }

  /** What was joined to it wakes up. */
  remove(link: Link) {
    for (const joined of this.joined) {
      if (joined.link !== link && joined.parent !== link) continue
      this.native.wake(this.pointer, (joined.link === link ? joined.parent : joined.link).body)
      this.native.unjoin(this.pointer, joined.handle)
      this.shuffled = true
    }
    this.joined = this.joined.filter(j => j.link !== link && j.parent !== link)
    this.native.removeBody(this.pointer, link.body)
    this.links.delete(link.entity.index)
    this.shapes.leave(this.held.get(link.entity.index)!)
    this.held.delete(link.entity.index)
  }

  /** Make the joints of these links, and keep those that are there. */
  connect(links: readonly Link[]) {
    const wanted = joints(links), { joined, native } = this
    if (!this.shuffled && wanted.length === joined.length && wanted.every((w, i) => w.joint === joined[i]!.joint && w.link === joined[i]!.link && w.parent === joined[i]!.parent)) return
    const old = new Map(joined.map(j => [j.joint, j]))
    this.joined = wanted.map(w => {
      const kept = old.get(w.joint)
      if (kept?.link !== w.link || kept.parent !== w.parent) return { ...w, handle: this.join(w) }
      old.delete(w.joint)
      return kept
    })
    for (const { handle } of old.values()) native.unjoin(this.pointer, handle)
    native.words.u(...this.joined.map(j => j.handle))
    native.send()
    native.orderJoints(this.pointer, this.joined.length)
    this.shuffled = false
  }

  private join({ link, parent, joint: j }: Omit<Joined, "handle">) {
    const { words } = this.native
    const start = (kind: number) => words.u(kind, j.contacts ? 1 : 0).f(...flat(j.parentAnchor), ...flat(j.anchor))
    switch (j.kind) {
      case "fixed": start(0).f(...around(j.rotation ?? 0)); break
      case "revolute": case "prismatic": {
        const [low, high] = j.limits ?? [0, 0], { speed, factor } = j.motor ?? { speed: 0, factor: 0 }
        start(j.kind === "revolute" ? 1 : 2).f(...j.kind === "revolute" ? [0, 0, 1] : flat(j.axis)).u(j.limits ? 1 : 0).f(low, high).u(j.motor ? 1 : 0).f(speed, factor)
        break
      }
      case "rope": start(4).f(j.length); break
      case "spring": start(5).f(j.length, j.stiffness, j.damping); break
      default: {
        const unknown: never = j
        throw new TypeError(`Jolt has no joint ${JSON.stringify(unknown)}`)
      }
    }
    this.native.send()
    return this.native.join(this.pointer, parent.body, link.body)
  }

  save(): Uint8Array {
    const length = this.native.save(this.pointer)
    return new Uint8Array(this.native.memory.buffer, this.native.savedBytes(), length).slice()
  }

  /** Take on the state of a snapshot. Bodies that this world has already stay, and get their state from the bytes. */
  load({ links, bytes }: Physics2D.Snapshot) {
    const next = new Map(links.map(l => [l.entity.index, l]))
    for (const [index, link] of this.links) {
      const other = next.get(index)
      if (!other || other.body !== link.body || !Equal.equals(other.config, link.config)) this.remove(link)
      // Joints are found by the link they are of, so it has to be the same object.
      else this.links.set(index, other)
    }
    this.joined = this.joined.flatMap(j => {
      const link = this.links.get(j.link.entity.index)!, parent = this.links.get(j.parent.entity.index)!
      return [{ ...j, link, parent, joint: link.config.joints![j.link.config.joints!.indexOf(j.joint)]! }]
    })
    for (const link of links) if (!this.links.has(link.entity.index)) this.add(link, origin)
    this.connect(links)
    const { native } = this
    // Room for the bytes may grow the memory, and that takes its buffer away. So ask for it first.
    const at = native.in(Math.ceil(bytes.length / 4) + 1)
    new Uint8Array(native.memory.buffer, at, bytes.length).set(bytes)
    if (!native.load(this.pointer, bytes.length)) throw new Error("The bytes of a Jolt snapshot do not fit its bodies")
  }

  free() {
    this.native.destroy(this.pointer)
    for (const shape of this.held.values()) this.shapes.leave(shape)
    this.held.clear()
  }
}
const origin = { pose: { x: 0, y: 0, angle: 0 }, velocity: { x: 0, y: 0, angular: 0 } }
