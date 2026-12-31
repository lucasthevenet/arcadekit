import * as Equal from "effect/Equal"
import { Entity } from "arcadekit/ecs"
import { Physics } from "arcadekit/physics"
import { compare, publish, touching } from "./contacts.js"
import { Lands, linkOf, samePiece } from "./lands.js"
import { native as load, type Native } from "./native.js"
import { queries } from "./queries.js"
import { Shapes } from "./shapes.js"
import type { Link, Rows, Snapshot, Solver, Space, Types } from "./space.js"
import { type Room, slotOf, World } from "./world.js"

/** Live worlds one solver keeps. Beyond it, the least recently used one takes on the state that is needed. */
const capacity = 16

/** Bits 23 to 30 of an id tell two bodies apart that had the same slot. The highest bit is Jolt's. */
const idOf = (slot: number, sequence: number) => slot + (sequence & 0xff) * 0x80_0000
const sequenceOf = (id: number) => Math.floor(id / 0x80_0000)

/** The first of 64, 128, 256 and so on that is enough. */
function rounded(least: number) {
  let size = 64
  while (size < least) size *= 2
  return size
}

/** Jolt has an entry for each slot up to the last one, whether a body is there or not. */
function roomFor<T extends Types>(links: readonly Link<T>[], contacts = 0): Room {
  const bodies = rounded(links.reduce((most, { body }) => Math.max(most, slotOf(body) + 1), 0))
  return { bodies, contacts: Math.max(1024, bodies * 8, contacts) }
}

/**
 * Where new bodies go. The index of an entity can be any whole number, and in a long match it only goes up, so it counts
 * around. A slot of the last tick is not given away in this one, because Jolt still has the contacts that were there. In
 * space the first slot is that of the land, also while there is none.
 *
 * Which of two bodies comes first in Jolt changes a little what happens when they meet. So a body never gets a slot by an
 * index that is only a name, because a server and a page can have other names for it.
 */
function slots<T extends Types>(previous: readonly Link<T>[], bodies: number, flat: boolean) {
  const taken = new Set([...flat ? [] : [0], ...previous.map(({ body }) => slotOf(body))]), size = rounded(Math.max(1024, 2 * (previous.length + bodies)))
  return (first: number) => {
    let slot = first % size
    while (taken.has(slot)) slot = (slot + 1) % size
    taken.add(slot)
    return slot
  }
}

/** The links of a tick, and those of the tick before that it has no more. */
function reconcile<T extends Types>(previous: readonly Link<T>[], rows: Rows<T>, flat: boolean, check: (body: T["body"]) => void) {
  const retired = new Map(previous.map(link => [link.entity.index, link]))
  const next: { readonly entity: Entity.Ref; readonly config: T["body"]; readonly old: Link<T> | undefined; readonly inTurn: boolean }[] = []
  rows.forEach(({ entity, body: config, inTurn = false }) => {
    const old = retired.get(entity.index)
    if (old && old.entity.generation === entity.generation && Equal.equals(old.config, config)) retired.delete(entity.index)
    else check(config)
    next.push({ entity: Entity.ref(entity), config, old, inTurn })
  })
  let free: ((first: number) => number) | undefined, last = -1
  const links = next.map(({ entity, config, old, inTurn }): Link<T> => {
    if (old && !retired.has(entity.index)) {
      last = slotOf(old.body)
      return old
    }
    const body = old ? idOf(slotOf(old.body), sequenceOf(old.body) + 1)
      : idOf((free ??= slots(previous, next.length, flat))(inTurn ? last + 1 : entity.index), entity.generation)
    last = slotOf(body)
    return { entity, config, body, collider: body }
  })
  return { links, retired }
}

function serve<T extends Types>(native: Native, space: Space<T>): { readonly solver: Solver<T>; readonly close: () => void } {
  const { version } = space, shapes = new Shapes(native, space), lands = new Lands(native)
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
    return attempt(world ?? new World(native, space, shapes, lands, settings, room), world => {
      if (snapshot) world.load(snapshot)
      return world
    })
  }
  function read(settings: T["settings"], snapshot: Snapshot<T>): World<T> {
    alive()
    const world = take(settings, snapshot, roomFor(snapshot.links))
    cache.set(snapshot, world)
    return world
  }

  return {
    solver: {
      version,
      step(settings, previous, rows, dt, ground) {
        alive()
        const { links, retired } = reconcile<T>(previous?.links ?? [], rows, space.flat, check)
        const under = previous?.ground?.pieces ?? [], over = ground?.pieces ?? []
        const came = over.filter(piece => !under.some(one => samePiece(one, piece))), went = under.filter(piece => !over.some(one => samePiece(one, piece)))
        const gone = new Set([...retired.keys(), ...went.map(({ entity }) => entity.index)])
        const before = touching(previous?.contacts ?? []), changes: Physics.Contact[] = [], woken: number[] = []
        for (const [id, { a, b, sensor }] of before) {
          const first = gone.has(a.index), second = gone.has(b.index)
          if (!first && !second) continue
          before.delete(id)
          changes.push(new Physics.Contact({ phase: "end", a, b, sensor, substep: 0 }))
          if (!first || !second) woken.push(first ? b.index : a.index)
        }
        const byIndex = new Map([...links, ...over.map(piece => linkOf<T>(piece))].map(l => [l.entity.index, l]))

        const run = (contacts: number): Snapshot<T> => {
          const world = take(settings, previous, roomFor([...links, ...retired.values()], contacts))
          const count = attempt(world, () => {
            const { words } = native, { pointer } = world
            world.stand(ground)
            for (const index of woken) native.wake(pointer, byIndex.get(index)!.body)
            for (const link of retired.values()) world.remove(link)
            let i = 0
            rows.forEach(row => {
              const link = links[i++]!
              if (!world.links.has(link.entity.index)) world.add(link, space.start(row))
            })
            world.connect(links)
            for (const [grounds, pieces] of [[previous?.ground, went], [ground, came]] as const) for (const { x, z, wide, deep } of pieces) {
              const { cell, origin } = grounds!, from = (n: number) => (n - 1) * cell, to = (n: number) => (n + 1) * cell
              native.stir(pointer, origin.x + from(x), origin.z + from(z), origin.x + to(x + wide), origin.z + to(z + deep))
            }
            i = 0
            rows.forEach(row => {
              if (row.body.kind !== "dynamic" && space.pushed(row)) throw new TypeError("Only dynamic bodies can receive impulses")
              words.u(links[i++]!.body)
              space.send(words, row)
            })
            for (const { a, b } of before.values()) words.u(byIndex.get(a.index)!.body, byIndex.get(b.index)!.body)
            native.send()
            const count = native.step(pointer, links.length, before.size, dt, settings.substeps)
            const again = world.met()
            if (count === -2) throw new RangeError("Expected a finite coordinate")
            return again ? undefined : count
          })
          if (count === undefined) {
            // The world has gone too far already, so another one takes the state of before.
            world.free()
            return run(contacts)
          }
          if (count < 0) {
            const { contacts } = world.room
            world.free()
            return run(contacts * 2)
          }
          const last = finish(world, count)
          const snapshot: Snapshot<T> = { solver: version, bytes: world.save(), links, contacts: last, ground }
          cache.set(snapshot, world)
          return snapshot
        }

        const finish = (world: World<T>, count: number) => {
          const size = links.length * space.size, out = native.floats(size)
          let at = 0
          rows.forEach(row => {
            space.receive(row, out, at)
            at += space.size
          })
          const events = native.integers(size + count * 4)
          for (; at < events.length; at += 4) {
            const [a, b] = [events[at]!, events[at + 1]!].map(id => world.named(id)).sort((x, y) => compare(x.entity, y.entity)) as [Link<T>, Link<T>]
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
          ...queries(native, space, live),
          lines: () => native.floats(native.lines(live().pointer)).slice()
        }
      }
    },
    close() {
      closed = true
      for (const world of cache.values()) world.free()
      cache.clear()
      lands.free()
    }
  }
}

/** Open one solver for all the worlds of a program. */
export const open = async <T extends Types>(space: Space<T>) => serve(await load(), space)
