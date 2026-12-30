import * as Equal from "effect/Equal"
import * as Schema from "effect/Schema"
import { Entity } from "arcadekit/ecs"
import { Physics } from "arcadekit/physics"
import { Body, type Physics3D } from "arcadekit/physics/3d"
import { compare, publish, touching } from "./contacts.js"
import { native as load, type Native } from "./native.js"
import { queries } from "./queries.js"
import { Shapes } from "./shapes.js"
import { type Room, World } from "./world.js"

type Link = Physics3D.Link
type Snapshot = Physics3D.Snapshot

/**
 * Part of every checkpoint: the release of Jolt, and a number to raise when `native/` or this package changes how bodies move,
 * the layout of the bytes or the ids. Pages with another one would go apart, so they refuse each other's checkpoints.
 */
const version = "jolt3d/5.6.0/2"
/** Live worlds one solver keeps. Beyond it, the least recently used one takes on the state that is needed. */
const capacity = 16

/** A node takes any definition, also one that no schema has seen, and Jolt traps on some of them. */
const decode = Schema.decodeUnknownSync(Body.schema)
const checked = new WeakSet<Body.Definition>()
function check(config: Body.Definition) {
  if (checked.has(config)) return
  decode(config)
  checked.add(config)
}

/** Bits 23 to 30 of an id tell two bodies apart that had the same index. The highest bit is Jolt's. */
const idOf = (index: number, sequence: number) => index + (sequence & 0xff) * 0x80_0000
const sequenceOf = (id: number) => Math.floor(id / 0x80_0000)

function roomFor(bodies: number, contacts = 0): Room {
  let size = 64
  while (size < bodies) size *= 2
  return { bodies: size, contacts: Math.max(1024, size * 8, contacts) }
}

/** The links of a tick, and those of the tick before that it has no more. */
function reconcile(previous: readonly Link[], rows: Physics3D.Rows) {
  const prior = new Map(previous.map(link => [link.entity.index, link]))
  const links: Link[] = [], retired = new Map(prior)
  rows.forEach(({ entity, body: config }) => {
    const old = prior.get(entity.index)
    if (old && old.entity.generation === entity.generation && Equal.equals(old.config, config)) {
      retired.delete(entity.index)
      links.push(old)
      return
    }
    check(config)
    const id = idOf(entity.index, old ? sequenceOf(old.body) + 1 : entity.generation)
    links.push({ entity: Entity.ref(entity), config, body: id, collider: id })
  })
  return { links, retired }
}

function open(native: Native): { readonly solver: Physics3D.Solver; readonly close: () => void } {
  const shapes = new Shapes(native)
  // A native world is only a cache of the snapshot it was read from or stepped to, least recently used first.
  const cache = new Map<Snapshot, World>()
  let closed = false

  const alive = () => {
    if (closed) throw new Error("Jolt scope has closed")
  }
  function attempt<A>(world: World, use: (world: World) => A): A {
    try {
      return use(world)
    } catch (error) {
      world.free()
      throw error
    }
  }
  /** A world with the state of a snapshot. The caller puts it in the cache, or moves it on. */
  function take(settings: Physics3D.Settings, snapshot: Snapshot | undefined, least: Room): World {
    const live = snapshot && cache.get(snapshot)
    if (live) {
      cache.delete(snapshot)
      if (live.room.bodies >= least.bodies && live.room.contacts >= least.contacts) return live
      live.free()
    }
    // Every contact in the bytes takes more than 32 of them.
    const room = { bodies: least.bodies, contacts: Math.max(least.contacts, snapshot ? Math.ceil(snapshot.bytes.length / 32) : 0) }
    let world: World | undefined
    if (cache.size >= capacity) {
      const [oldest, spare] = cache.entries().next().value!
      cache.delete(oldest)
      const fits = spare.settings === settings && spare.room.bodies >= room.bodies && spare.room.contacts >= room.contacts
      if (fits && snapshot) world = spare
      else spare.free()
    }
    return attempt(world ?? new World(native, shapes, settings, room), world => {
      if (snapshot) world.load(snapshot)
      return world
    })
  }
  function read(settings: Physics3D.Settings, snapshot: Snapshot): World {
    alive()
    const world = take(settings, snapshot, roomFor((snapshot.links.at(-1)?.entity.index ?? 0) + 1))
    cache.set(snapshot, world)
    return world
  }

  return {
    solver: {
      version,
      step(settings, previous, rows, dt) {
        alive()
        const { links, retired } = reconcile(previous?.links ?? [], rows)
        const before = touching(previous?.contacts ?? []), changes: Physics.Contact[] = [], woken: number[] = []
        for (const [id, { a, b, sensor }] of before) {
          const first = retired.has(a.index), second = retired.has(b.index)
          if (!first && !second) continue
          before.delete(id)
          changes.push(new Physics.Contact({ phase: "end", a, b, sensor, substep: 0 }))
          if (!first || !second) woken.push(first ? b.index : a.index)
        }
        const byIndex = new Map(links.map(l => [l.entity.index, l]))

        const run = (contacts: number): Snapshot => {
          const world = take(settings, previous, roomFor((links.at(-1)?.entity.index ?? 0) + 1, contacts))
          const count = attempt(world, () => {
            const { words } = native, { pointer } = world
            for (const index of woken) native.wake(pointer, byIndex.get(index)!.body)
            for (const link of retired.values()) world.remove(link)
            let i = 0
            rows.forEach(row => {
              const link = links[i++]!
              if (!world.links.has(link.entity.index)) world.add(link, { pose: { ...row.pose, ...upright(row.pose) }, velocity: row.velocity })
            })
            world.connect(links)
            i = 0
            rows.forEach(({ pose: p, velocity: v, impulse: j, body, pace = 1 }: Physics3D.Row) => {
              if (body.kind !== "dynamic" && (j.x || j.y || j.z || j.angularX || j.angularY || j.angularZ)) {
                words.take()
                throw new TypeError("Only dynamic bodies can receive impulses")
              }
              upright(p)
              words.u(links[i++]!.body).f(
                p.x, p.y, p.z, p.qx, p.qy, p.qz, p.qw, v.x, v.y, v.z, v.angularX, v.angularY, v.angularZ,
                j.x, j.y, j.z, j.angularX, j.angularY, j.angularZ, pace
              )
            })
            for (const { a, b } of before.values()) words.u(byIndex.get(a.index)!.body, byIndex.get(b.index)!.body)
            native.send()
            const count = native.step(pointer, links.length, before.size, dt, settings.substeps)
            if (count === -2) throw new RangeError("Expected a finite coordinate")
            return count
          })
          if (count < 0) {
            const { contacts } = world.room
            world.free()
            return run(contacts * 2)
          }
          const last = finish(count)
          const snapshot: Snapshot = { solver: version, bytes: world.save(), links, contacts: last }
          cache.set(snapshot, world)
          return snapshot
        }

        const finish = (count: number) => {
          const size = links.length * 13, out = native.floats(size)
          let at = 0
          rows.forEach(({ pose, velocity, impulse }) => {
            pose.x = out[at++]!
            pose.y = out[at++]!
            pose.z = out[at++]!
            pose.qx = out[at++]!
            pose.qy = out[at++]!
            pose.qz = out[at++]!
            pose.qw = out[at++]!
            velocity.x = out[at++]!
            velocity.y = out[at++]!
            velocity.z = out[at++]!
            velocity.angularX = out[at++]!
            velocity.angularY = out[at++]!
            velocity.angularZ = out[at++]!
            impulse.x = impulse.y = impulse.z = 0
            impulse.angularX = impulse.angularY = impulse.angularZ = 0
          })
          const events = native.integers(size + count * 4)
          for (; at < events.length; at += 4) {
            const [a, b] = [events[at]!, events[at + 1]!].map(id => byIndex.get(id % 0x80_0000)!).sort((x, y) => compare(x.entity, y.entity)) as [Link, Link]
            changes.push(new Physics.Contact({
              phase: events[at + 2] ? "begin" : "end", a: a.entity, b: b.entity,
              sensor: !!(a.config.sensor || b.config.sensor), substep: events[at + 3]!
            }))
          }
          return publish(before, changes, settings.substeps - 1)
        }
        return run(0)
      },
      restore(settings, snapshot) {
        const live = () => read(settings, snapshot)
        live()
        return {
          ...queries(native, live),
          lines: () => native.floats(native.lines(live().pointer)).slice()
        }
      }
    },
    close() {
      closed = true
      for (const world of cache.values()) world.free()
      cache.clear()
    }
  }
}

/** Jolt needs a rotation with a length. `Body.rotation` throws for one without. */
function upright(pose: Body.Pose) {
  if (!(pose.qx || pose.qy || pose.qz || pose.qw)) Body.rotation(pose)
  return pose
}

export const start = async () => open(await load())
