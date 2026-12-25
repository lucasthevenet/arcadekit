import type { Any as Component } from "../Component.js"
import type { Any as Resource } from "../Resource.js"
import { findable, type Kind, type Running } from "./catalog.js"
import { phases, type Source } from "./spec.js"

/** Where a rule touches a component: on which kinds of entity. A resource is touched once, in the `"world"`. */
type Touched = Map<Source, Set<Kind | "world">>
interface Access {
  readonly reads: Touched
  readonly writes: Touched
  readonly changes: Touched
}

function accessOf(rule: Running, kinds: readonly Kind[]): Access {
  const access: Access = { reads: new Map(), writes: new Map(), changes: new Map() }
  const touch = (touched: Touched, source: Source, where: readonly Kind[]) => {
    const all = touched.get(source) ?? new Set()
    for (const place of source.kind === "Resource" ? ["world" as const] : where) all.add(place)
    touched.set(source, all)
  }
  const { name, spec, holder } = rule
  const hosts = holder === undefined ? [] : kinds.filter(kind => kind.possible.has(holder))
  for (const source of Object.values(spec.read)) touch(access.reads, source, hosts)
  for (const source of Object.values(spec.write)) touch(access.writes, source, hosts)
  for (const source of Object.values(spec.change)) touch(access.changes, source, hosts)
  if (holder?.kind === "Struct") touch(access.writes, holder, hosts)
  for (const [alias, query] of Object.entries(spec.queries)) {
    const where = findable(kinds, query)
    // A behavior may look for what another scene has. A system is listed for this one, and the solver may have no bodies yet.
    if (where.length === 0 && spec.role === "system" && spec.phase !== "physics") {
      throw new TypeError(`${name} looks for ${alias}, and no entity of this scene can be one`)
    }
    for (const component of Object.values(query.read)) touch(access.reads, component, where)
    for (const component of Object.values(query.write)) touch(access.writes, component, where)
  }
  return access
}

/** What one rule touches that the other touches too, on a kind of entity both can meet. */
const shared = (a: Touched, b: Touched) => [...a].flatMap(([source, where]) =>
  [...b.get(source) ?? []].some(kind => where.has(kind)) ? [source as Component | Resource] : [])

const steps = ({ spec }: Running) => spec.step !== undefined || spec.chunk !== undefined

/**
 * Put the steps of a tick in order.
 *
 * Phases come first. In one phase, `after` and `before` decide. Where they say nothing, a component is written, then
 * changed, then read, and an entity's own rule comes last. Two rules that write the same component of the same entity
 * need an order somebody chose, so they fail here, before the first tick.
 */
export function ordered(rules: readonly Running[], kinds: readonly Kind[]): readonly Running[] {
  const byName = new Map(rules.map(rule => [rule.name, rule]))
  const place = (rule: Running) => phases.indexOf(rule.spec.phase)
  /** The rules somebody said come before each one. */
  const said = new Map(rules.map(rule => [rule, new Set<Running>()]))
  function say(first: string, last: string) {
    const a = byName.get(first), b = byName.get(last)
    // A rule can name one that this scene does not have, such as the bot's in a scene of players.
    if (!a || !b) return
    if (a.spec.role === "own" || b.spec.role === "own") throw new TypeError(`${first} comes before ${last}, and the own rule of an entity always runs last`)
    if (place(a) > place(b)) throw new TypeError(`${first} runs in ${a.spec.phase}, so it cannot come before ${last} in ${b.spec.phase}`)
    said.get(b)!.add(a)
  }
  for (const { name, spec } of rules) {
    for (const earlier of spec.after) say(earlier.name, name)
    for (const later of spec.before) say(name, later.name)
  }
  const earlier = (rule: Running, seen = new Set<Running>()) => {
    for (const one of said.get(rule)!) if (!seen.has(one)) earlier(one, seen.add(one))
    return seen
  }
  const chosen = new Map(rules.map(rule => [rule, earlier(rule)]))
  const looped = rules.find(rule => chosen.get(rule)!.has(rule))
  if (looped) throw new TypeError(`${looped.name} comes before itself. Look at after and before of ${[...chosen.get(looped)!].map(rule => rule.name).join(", ")}`)

  const access = new Map(rules.map(rule => [rule, accessOf(rule, kinds)]))
  return Object.freeze(phases.flatMap(phase => {
    const here = rules.filter(rule => rule.spec.phase === phase && steps(rule))
    const waits = new Map(here.map(rule => [rule, new Set([...chosen.get(rule)!].filter(one => here.includes(one)))]))
    here.forEach((a, i) => here.slice(i + 1).forEach(b => {
      const one = access.get(a)!, other = access.get(b)!
      const settled = chosen.get(a)!.has(b) || chosen.get(b)!.has(a)
      const lasts = [a, b].filter(rule => rule.spec.role === "own")
      if (lasts.length === 1) return void waits.get(lasts[0]!)!.add(lasts[0] === a ? b : a)
      const [disputed] = [...shared(one.writes, other.writes), ...shared(one.changes, other.changes)]
      if (disputed && !settled) {
        throw new TypeError(lasts.length === 2
          ? `${a.name} and ${b.name} both write ${disputed.name} in ${phase}. Move one of them into a system`
          : `${a.name} and ${b.name} both write ${disputed.name} in ${phase}, in no order. ` +
            "Use change in the one that adjusts it, or order them with after")
      }
      if (settled || lasts.length === 2) return
      const first = (x: Access, y: Access) =>
        shared(x.writes, y.changes).length > 0 ? 2 : shared(x.writes, y.reads).length + shared(x.changes, y.reads).length > 0 ? 1 : 0
      const ab = first(one, other), ba = first(other, one)
      if (ab > ba) waits.get(b)!.add(a)
      else if (ba > ab) waits.get(a)!.add(b)
      else if (ab > 0) {
        throw new TypeError(`${a.name} and ${b.name} each read what the other writes in ${phase}. Say which runs first with after`)
      }
    }))
    const done: Running[] = []
    for (let left = here; left.length > 0;) {
      const next = left.find(rule => [...waits.get(rule)!].every(one => done.includes(one)))
      if (!next) {
        throw new TypeError(`${left.map(rule => rule.name).join(", ")} wait for each other in ${phase}. Say which runs first with after`)
      }
      done.push(next)
      left = left.filter(rule => rule !== next)
    }
    return done
  }))
}
