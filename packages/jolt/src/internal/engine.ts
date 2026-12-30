import * as Equal from "effect/Equal"
import { Entity } from "arcadekit/ecs"
import { Physics } from "arcadekit/physics"
import { compare, key, publish, touching } from "./contacts.js"
import { native as load, type Native } from "./native.js"
import { queries } from "./queries.js"
import { Shapes } from "./shapes.js"
import type { Link, Rows, Snapshot, Solver, Space, Types } from "./space.js"
import { type Room, World } from "./world.js"

/** Live worlds one solver keeps. Beyond it, the least recently used one takes on the state that is needed. */
const capacity = 16

/** Bits 23 to 30 of an id tell two bodies apart that had the same index. The highest bit is Jolt's. */
const idOf = (index: number, sequence: number) => index + (sequence & 0xff) * 0x80_0000
const sequenceOf = (id: number) => Math.floor(id / 0x80_0000)

function roomFor(bodies: number, contacts = 0): Room {
  let size = 64
  while (size < bodies) size *= 2
  return { bodies: size, contacts: Math.max(1024, size * 8, contacts) }
}

/** The links of a tick, and those of the tick before that it has no more. */
function reconcile<T extends Types>(previous: readonly Link<T>[], rows: Rows<T>, check: (body: T["body"]) => void) {
  const prior = new Map(previous.map(link => [link.entity.index, link]))
  const links: Link<T>[] = [], retired = new Map(prior)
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

function serve<T extends Types>(native: Native, space: Space<T>): { readonly solver: Solver<T>; readonly close: () => void } {
  const { version } = space, shapes = new Shapes(native, space)
  // A native world is only a cache of the snapshot it was read from or stepped to, least recently used first.
  const cache = new Map<Snapshot<T>, World<T>>()
  let closed = false

  /** A node takes any definition, also one that no schema has seen, and Jolt traps on some of them. */
  const checked = new WeakSet<T["body"]>()
  function check(config: T["body"]) {
    if (checked.has(config)) return
    space.checkBody(config)
    checked.add(config)
  }

  const alive = () => {
    if (closed) throw new Error("Jolt scope has closed")
  }
  function attempt<A>(world: World<T>, use: (world: World<T>) => A): A {
    try {
      return use(world)
    } catch (error) {
      native.words.take()
      world.free()
      throw error
    }
  }
  /** A world with the state of a snapshot. The caller puts it in the cache, or moves it on. */
  function take(settings: T["settings"], snapshot: Snapshot<T> | undefined, least: Room): World<T> {
    const live = snapshot && cache.get(snapshot)
    if (live) {
      cache.delete(snapshot)
      if (live.room.bodies >= least.bodies && live.room.contacts >= least.contacts) return live
      live.free()
    }
    // Every contact in the bytes takes more than 32 of them.
    const room = { bodies: least.bodies, contacts: Math.max(least.contacts, snapshot ? Math.ceil(snapshot.bytes.length / 32) : 0) }
    let world: World<T> | undefined
    if (cache.size >= capacity) {
      const [oldest, spare] = cache.entries().next().value!
      cache.delete(oldest)
      const fits = spare.settings === settings && spare.room.bodies >= room.bodies && spare.room.contacts >= room.contacts
      if (fits && snapshot) world = spare
      else spare.free()
    }
    return attempt(world ?? new World(native, space, shapes, settings, room), world => {
      if (snapshot) world.load(snapshot)
      return world
    })
  }
  function read(settings: T["settings"], snapshot: Snapshot<T>): World<T> {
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
        const { links, retired } = reconcile<T>(previous?.links ?? [], rows, check)
        const before = touching(previous?.contacts ?? []), changes: Physics.Contact[] = [], woken: number[] = []
        const byIndex = new Map(links.map(l => [l.entity.index, l]))
        /** Pairs of bodies that are built anew and may go on touching. */
        const rebuilt = new Map<string, Physics.Contact>()
        for (const [id, contact] of before) {
          const { a, b, sensor } = contact
          const first = retired.has(a.index), second = retired.has(b.index)
          if (!first && !second) continue
          before.delete(id)
          const one = byIndex.get(a.index), two = byIndex.get(b.index)
          if (one?.entity.generation === a.generation && two?.entity.generation === b.generation && !!(one.config.sensor || two.config.sensor) === sensor) rebuilt.set(id, contact)
          else changes.push(new Physics.Contact({ phase: "end", a, b, sensor, substep: 0 }))
          if (!first || !second) woken.push(first ? b.index : a.index)
        }

        const run = (contacts: number): Snapshot<T> => {
          const world = take(settings, previous, roomFor((links.at(-1)?.entity.index ?? 0) + 1, contacts))
          const count = attempt(world, () => {
            const { words } = native, { pointer } = world
            for (const index of woken) native.wake(pointer, byIndex.get(index)!.body)
            for (const link of retired.values()) world.remove(link)
            let i = 0
            rows.forEach(row => {
              const link = links[i++]!
              if (!world.links.has(link.entity.index)) world.add(link, space.start(row))
            })
            world.connect(links)
            i = 0
            rows.forEach(row => {
              if (row.body.kind !== "dynamic" && space.pushed(row)) throw new TypeError("Only dynamic bodies can receive impulses")
              words.u(links[i++]!.body)
              space.send(words, row)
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
          const snapshot: Snapshot<T> = { solver: version, bytes: world.save(), links, contacts: last }
          cache.set(snapshot, world)
          return snapshot
        }

        const finish = (count: number) => {
          const size = links.length * space.size, out = native.floats(size)
          let at = 0
          rows.forEach(row => {
            space.receive(row, out, at)
            at += space.size
          })
          const events = native.integers(size + count * 4)
          for (; at < events.length; at += 4) {
            const [a, b] = [events[at]!, events[at + 1]!].map(id => byIndex.get(id % 0x80_0000)!).sort((x, y) => compare(x.entity, y.entity)) as [Link<T>, Link<T>]
            const contact = new Physics.Contact({
              phase: events[at + 2] ? "begin" : "end", a: a.entity, b: b.entity,
              sensor: !!(a.config.sensor || b.config.sensor), substep: events[at + 3]!
            }), id = key(contact)
            // The solver sees new bodies meet.
            if (rebuilt.delete(id)) before.set(id, contact)
            else changes.push(contact)
          }
          for (const { a, b, sensor } of rebuilt.values()) changes.push(new Physics.Contact({ phase: "end", a, b, sensor, substep: 0 }))
          return publish(before, changes, settings.substeps - 1)
        }
        return run(0)
      },
      restore(settings, snapshot) {
        const live = () => read(settings, snapshot)
        live()
        return {
          ...queries(native, space, live),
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

/** Open one solver for all the worlds of a program. */
export const open = async <T extends Types>(space: Space<T>) => serve(await load(), space)
