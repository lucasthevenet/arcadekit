import type * as Entity from "../../ecs/Entity.js"
import { Contact } from "./definition.js"
import type { Binding } from "./bodies.js"

export interface Queue {
  readonly drainCollisionEvents: (callback: (a: number, b: number, begin: boolean) => void) => void
  readonly free: () => void
}

export const compare = (a: Entity.Ref, b: Entity.Ref) => a.index - b.index || a.generation - b.generation
const key = ({ a, b }: Contact) => `${a.index}:${a.generation}/${b.index}:${b.generation}`
const pairOrder = (x: Contact, y: Contact) => compare(x.a, y.a) || compare(x.b, y.b)

/** Preserve short-lived pairs within a tick, including a begin and end in different substeps. */
export function collect(previous: readonly Contact[], colliders: ReadonlyMap<number, Binding>, retired: ReadonlySet<number>) {
  const active = new Map<string, Contact>()
  const events: Contact[] = []
  const started = new Set<string>()
  for (const event of previous) {
    if (event.phase === "end") active.delete(key(event))
    else active.set(key(event), event)
  }

  // Deleted or reconfigured colliders no longer have a valid handle in the new map.
  for (const [id, { a, b, sensor }] of active) {
    if (!retired.has(a.index) && !retired.has(b.index)) continue
    active.delete(id)
    events.push(new Contact({ phase: "end", a, b, sensor, substep: 0 }))
  }
  return {
    drain(queue: Queue, substep: number) {
      queue.drainCollisionEvents((left, right, begin) => {
        const first = colliders.get(left)
        const second = colliders.get(right)
        if (!first || !second) return
        const [a, b] = compare(first.entity, second.entity) < 0
          ? [first.entity, second.entity] : [second.entity, first.entity]
        const sensor = !!(first.config.sensor || second.config.sensor)
        const event = new Contact({ phase: begin ? "begin" : "end", a, b, sensor, substep })
        const id = key(event)
        if (begin === active.has(id)) return
        if (begin) {
          started.add(id)
          active.set(id, event)
        } else {
          active.delete(id)
        }
        events.push(event)
      })
    },
    finish(last: number) {
      for (const [id, { a, b, sensor }] of active) {
        if (!started.has(id)) events.push(new Contact({ phase: "stay", a, b, sensor, substep: last }))
      }
      return events.sort((a, b) => a.substep - b.substep || pairOrder(a, b))
    }
  }
}
