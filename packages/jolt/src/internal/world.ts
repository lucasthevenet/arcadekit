import * as Equal from "effect/Equal"
import { Quat, Vec3 } from "arcadekit/math"
import type { Physics } from "arcadekit/physics"
import { Groups } from "arcadekit/physics/3d"
import type { Entity } from "arcadekit/ecs"
import { type Joint as Handle, type Native, type World as Pointer, xyz, xyzw } from "./native.js"
import { type Lands, linkOf, type Made as Land } from "./lands.js"
import type { Shapes } from "./shapes.js"
import type { Joined, Link, Snapshot, Space, Start, Types } from "./space.js"

interface Wanted<T extends Types> { readonly link: Link<T>; readonly parent: Link<T>; readonly joint: Joined<T> }
interface Made<T extends Types> extends Wanted<T> { readonly handle: Handle }
export interface Room { readonly bodies: number; readonly contacts: number }

const kinds = { fixed: 0, kinematic: 1, dynamic: 2 } as const
const flag = { sensor: 4, canSleep: 8, lockRotation: 16, surface: 32 } as const

/** The links that hold a joint and the bodies they hold it to, in the order of the links. A parent that is gone holds nothing. */
function joints<T extends Types>(links: readonly Link<T>[]): readonly Wanted<T>[] {
  if (!links.some(l => l.config.joints?.length)) return []
  const byIndex = new Map(links.map(l => [l.entity.index, l]))
  return links.flatMap(link => (link.config.joints ?? []).flatMap(joint => {
    const parent = byIndex.get(joint.parent.index)
    if (!parent || parent.entity.generation !== joint.parent.generation) return []
    if (parent === link) throw new TypeError("Cannot join a body to itself")
    return [{ link, parent, joint }]
  }))
}

/** The place that Jolt keeps a body at. It is in the low bits of its id. */
export const slotOf = (id: number) => id % 0x80_0000

/** A native world and the links behind its bodies. */
export class World<T extends Types> {
  readonly pointer: Pointer
  readonly links = new Map<number, Link<T>>()
  private readonly slots = new Map<number, Link<T>>()
  /** The shape that each body took. The one of its link is equal, and may be another object after a load. */
  private readonly held = new Map<number, T["shape"]>()
  private joined: readonly Made<T>[] = []
  /** Whether Jolt may have the joints in another order than `joined`. */
  private shuffled = false
  /** What the bodies stand on, and what that is in Jolt. */
  ground: Physics.Ground | undefined
  private land: Land | undefined
  private readonly pieces = new Map<number, Link<T>>()

  constructor(
    private readonly native: Native, private readonly space: Space<T>, private readonly shapes: Shapes<T>,
    private readonly lands: Lands,
    readonly settings: T["settings"], readonly room: Room
  ) {
    const { gravity, lengthUnit } = space.world(settings)
    this.pointer = native.create(room.bodies, room.contacts, ...xyz(gravity), lengthUnit, space.flat ? 1 : 0)
  }

  add(link: Link<T>, { position, rotation, linear, angular }: Start) {
    const { config: c, body } = link, { native, space } = this
    const shape = this.shapes.take(c.shape)
    native.words.f(
      ...xyz(position), ...xyzw(rotation), ...xyz(linear), ...xyz(angular),
      c.friction ?? 0.5, c.restitution ?? 0, c.density ?? 1, c.gravityScale ?? 1, c.linearDamping ?? 0, c.angularDamping ?? 0
    )
    if (space.mass && c.kind === "dynamic") {
      const { mass, inertia } = space.mass(c.shape)
      native.words.f(mass, inertia)
    }
    native.send()
    const flags = kinds[c.kind] | (c.sensor ? flag.sensor : 0) | (c.canSleep ?? true ? flag.canSleep : 0) |
      (c.lockRotation ? flag.lockRotation : 0) | (space.hollow(c.shape) ? flag.surface : 0)
    if (!native.addBody(this.pointer, body, shape, flags, c.groups ?? Groups.all)) {
      this.shapes.leave(c.shape)
      throw new Error("Jolt has no room for a body")
    }
    this.hold(link)
    this.held.set(link.entity.index, c.shape)
  }

  private hold(link: Link<T>) {
    this.links.set(link.entity.index, link)
    this.slots.set(slotOf(link.body), link)
  }

  /** The link of the body that Jolt calls by this id. */
  named(id: number): Link<T> {
    return (this.pieces.get(id) ?? this.slots.get(slotOf(id)))!
  }

  /** The body or the piece of the ground that an entity is, if it is the same entity still. */
  find({ index, generation }: Entity.Ref): Link<T> | undefined {
    const link = this.links.get(index) ?? [...this.pieces.values()].find(({ entity }) => entity.index === index)
    return link?.entity.generation === generation ? link : undefined
  }

  /** Put the bodies on another ground, or on none. */
  stand(ground: Physics.Ground | undefined) {
    const land = ground && this.lands.of(ground, this.ground)
    if (land !== this.land && !this.native.stand(this.pointer, land?.id ?? 0)) throw new Error("Jolt has no room for the land")
    this.land = land
    if (ground === this.ground) return
    this.ground = ground
    this.pieces.clear()
    for (const piece of ground?.pieces ?? []) {
      const link = linkOf<T>(piece)
      this.pieces.set(link.body, link)
    }
  }
  /**
   * Make the land that a step or a question came near for the first time. If there was any, what came of the step or the
   * question is wrong, and it has to be done again.
   */
  met(): boolean {
    return this.ground !== undefined && this.lands.fill(this.ground, this.land!)
  }

  /** What was joined to it wakes up. */
  remove(link: Link<T>) {
    for (const joined of this.joined) {
      if (joined.link !== link && joined.parent !== link) continue
      this.native.wake(this.pointer, (joined.link === link ? joined.parent : joined.link).body)
      this.native.unjoin(this.pointer, joined.handle)
      this.shuffled = true
    }
    this.joined = this.joined.filter(j => j.link !== link && j.parent !== link)
    this.native.removeBody(this.pointer, link.body)
    this.links.delete(link.entity.index)
    this.slots.delete(slotOf(link.body))
    this.shapes.leave(this.held.get(link.entity.index)!)
    this.held.delete(link.entity.index)
  }

  /** Make the joints of these links, and keep those that are there. */
  connect(links: readonly Link<T>[]) {
    const wanted = joints<T>(links), { joined, native } = this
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

  private join({ link, parent, joint }: Wanted<T>) {
    const { words } = this.native, j = this.space.joint(joint)
    const start = (kind: number) => words.u(kind, j.contacts ? 1 : 0).f(...xyz(j.parentAnchor ?? Vec3.zero), ...xyz(j.anchor ?? Vec3.zero))
    switch (j.kind) {
      case "fixed": start(0).f(...xyzw(j.rotation ?? Quat.identity)); break
      case "revolute": case "prismatic": {
        const [low, high] = j.limits ?? [0, 0], { speed, factor } = j.motor ?? { speed: 0, factor: 0 }
        start(j.kind === "revolute" ? 1 : 2).f(...xyz(j.axis)).u(j.limits ? 1 : 0).f(low, high).u(j.motor ? 1 : 0).f(speed, factor)
        break
      }
      case "spherical": start(3); break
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
  load({ links, bytes, ground }: Snapshot<T>) {
    this.stand(ground)
    const next = new Map(links.map(l => [l.entity.index, l]))
    for (const [index, link] of this.links) {
      const other = next.get(index)
      if (!other || other.body !== link.body || !Equal.equals(other.config, link.config)) this.remove(link)
      // Joints are found by the link they are of, so it has to be the same object.
      else this.hold(other)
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
const origin: Start = { position: Vec3.zero, rotation: Quat.identity, linear: Vec3.zero, angular: Vec3.zero }
