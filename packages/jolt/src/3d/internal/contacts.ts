import type { Entity } from "arcadekit/ecs"
import { Physics } from "arcadekit/physics"

export const compare = (a: Entity.Ref, b: Entity.Ref) => a.index - b.index || a.generation - b.generation
export const key = ({ a, b }: { readonly a: Entity.Ref; readonly b: Entity.Ref }) => `${a.index}:${a.generation}/${b.index}:${b.generation}`

/** The pairs that touch after a tick. */
export function touching(contacts: readonly Physics.Contact[]) {
  const pairs = new Map<string, Physics.Contact>()
  for (const contact of contacts) {
    if (contact.phase === "end") pairs.delete(key(contact))
    else pairs.set(key(contact), contact)
  }
  return pairs
}

/** The contacts of a tick, from the pairs that touched before it and what began or ended in it. */
export function publish(before: ReadonlyMap<string, Physics.Contact>, changes: readonly Physics.Contact[], last: number) {
  const changed = new Set(changes.map(key)), all = [...changes]
  for (const [id, { a, b, sensor }] of before) {
    if (!changed.has(id)) all.push(new Physics.Contact({ phase: "stay", a, b, sensor, substep: last }))
  }
  return all.sort((x, y) => x.substep - y.substep || compare(x.a, y.a) || compare(x.b, y.b))
}
