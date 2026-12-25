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
/** What a rule touches, and the part of it that is not on the entity it runs for. */
interface Reach {
  readonly all: Access
  readonly beyond: Access
}
type Mode = keyof Access

function reachOf(rule: Running, kinds: readonly Kind[]): Reach {
  const nothing = (): Access => ({ reads: new Map(), writes: new Map(), changes: new Map() })
  const all = nothing(), beyond = nothing()
  function touch(mode: Mode, source: Source, where: readonly Kind[], outside: boolean) {
    const shared = source.kind === "Resource"
    for (const access of outside || shared ? [all, beyond] : [all]) {
      const places = access[mode].get(source) ?? new Set()
      for (const place of shared ? ["world" as const] : where) places.add(place)
      access[mode].set(source, places)
    }
  }
  const { name, spec, holder } = rule
  const hosts = holder === undefined ? [] : kinds.filter(kind => kind.possible.has(holder))
  for (const source of spec.read) touch("reads", source, hosts, false)
  for (const source of spec.write) touch("writes", source, hosts, false)
  for (const source of spec.change) touch("changes", source, hosts, false)
  if (holder?.kind === "Struct") touch("writes", holder, hosts, false)
  for (const [alias, query] of Object.entries(spec.queries)) {
    const where = findable(kinds, query)
    // A behavior may look for what another scene has. A system is listed for this one, and the solver may have no bodies yet.
    if (where.length === 0 && spec.role === "system" && spec.phase !== "physics") {
      throw new TypeError(`${name} looks for ${alias}, and no entity of this scene can be one`)
    }
    for (const component of [...query.read, ...query.may, ...query.links]) touch("reads", component, where, true)
    for (const component of query.write) touch("writes", component, where, true)
    for (const component of query.change) touch("changes", component, where, true)
  }
  return { all, beyond }
}

/** What one rule touches that the other touches too, on a kind of entity both can meet. */
const common = (a: Touched, b: Touched) => [...a].flatMap(([source, where]) =>
  [...b.get(source) ?? []].some(kind => where.has(kind)) ? [source as Component | Resource] : [])

const steps = ({ spec }: Running) => spec.step !== undefined || spec.chunk !== undefined

/** One rule that runs before another, and why. */
interface Edge {
  readonly from: Running
  readonly to: Running
  readonly why: string
}

/** Walk back from a rule that waits until one comes up twice. That is a circle, and each link of it has a reason. */
function circle(left: readonly Running[], edges: readonly Edge[]): string {
  const path: Edge[] = []
  for (let at = left[0]!;;) {
    const edge = edges.find(({ from, to }) => to === at && left.includes(from))!
    const start = path.findIndex(({ to }) => to === at)
    if (start >= 0) return path.slice(start).reverse().map(({ why }) => why).join(", and ")
    path.push(edge)
    at = edge.from
  }
}

/** Whatever may run, in the order it was declared. */
function sorted(rules: readonly Running[], edges: readonly Edge[], refuse: (circle: string) => string): readonly Running[] {
  const done: Running[] = []
  for (let left = rules; left.length > 0;) {
    const next = left.find(rule => !edges.some(({ from, to }) => to === rule && left.includes(from)))
    if (!next) throw new TypeError(refuse(circle(left, edges)))
    done.push(next)
    left = left.filter(rule => rule !== next)
  }
  return done
}

/** The orders somebody chose, with `after` and `before`. */
function chosen(rules: readonly Running[]): readonly Edge[] {
  const byName = new Map(rules.map(rule => [rule.name, rule]))
  const place = (rule: Running) => phases.indexOf(rule.spec.phase)
  const edges: Edge[] = []
  function say(first: string, last: string, why: string) {
    const from = byName.get(first), to = byName.get(last)
    // A rule can name one that this scene does not have, such as the bot's in a scene of players.
    if (!from || !to) return
    if (from.spec.role === "own" && to.spec.role === "behavior") {
      throw new TypeError(`${why}, and the own rule of an entity runs after the behaviors of its phase`)
    }
    if (place(from) > place(to)) {
      throw new TypeError(`${first} runs in ${from.spec.phase}, so it cannot come before ${last} in ${to.spec.phase}`)
    }
    edges.push({ from, to, why })
  }
  for (const { name, spec } of rules) {
    for (const earlier of spec.after) say(earlier.name, name, `${name} says it runs after ${earlier.name}`)
    for (const later of spec.before) say(name, later.name, `${name} says it runs before ${later.name}`)
  }
  sorted(rules, edges, circle => `Nothing can run first: ${circle}`)
  return edges
}

/**
 * Put the steps of a tick in order.
 *
 * Phases come first. In one phase, `after` and `before` decide. Where they say nothing, a component is written, then
 * changed, then read, and an entity's own rule comes last. Two rules that write the same component of the same entity
 * need an order somebody chose, so they fail here, before the first tick.
 */
export function ordered(rules: readonly Running[], kinds: readonly Kind[]): readonly Running[] {
  const said = chosen(rules)
  const earlier = (rule: Running, seen = new Set<Running>()) => {
    for (const { from, to } of said) if (to === rule && !seen.has(from)) earlier(from, seen.add(from))
    return seen
  }
  const before = new Map(rules.map(rule => [rule, earlier(rule)]))
  const reach = new Map(rules.map(rule => [rule, reachOf(rule, kinds)]))

  /** What two rules both touch. When one makes the other sleep, they never run on one entity. */
  function meeting(a: Running, b: Running) {
    const one = reach.get(a)!, other = reach.get(b)!
    const apart = a.spec.suspends.some(rule => rule === b.holder) || b.spec.suspends.some(rule => rule === a.holder)
    return (x: Mode, y: Mode) => apart
      ? [...common(one.beyond[x], other.all[y]), ...common(one.all[x], other.beyond[y])]
      : common(one.all[x], other.all[y])
  }

  /** What has to run first of two rules in one phase. */
  function between(a: Running, b: Running): readonly Edge[] {
    for (const [from, to] of [[a, b], [b, a]] as const) {
      if (!before.get(to)!.has(from)) continue
      const direct = said.find(edge => edge.from === from && edge.to === to)
      return [direct ?? { from, to, why: `after and before put ${from.name} ahead of ${to.name}` }]
    }
    const lasts = [a, b].filter(rule => rule.spec.role === "own")
    if (lasts.length === 1) {
      const [to] = lasts as [Running], from = to === a ? b : a
      return [{ from, to, why: `the own rule of ${to.name} runs after ${from.name}` }]
    }
    const met = meeting(a, b), { phase } = a.spec
    const [disputed] = [...met("writes", "writes"), ...met("changes", "changes")]
    if (disputed) {
      throw new TypeError(lasts.length === 2
        ? `${a.name} and ${b.name} both write ${disputed.name} in ${phase}. Say which runs first with after`
        : `${a.name} and ${b.name} both write ${disputed.name} in ${phase}, in no order. ` +
          "Use change in the one that adjusts it, or order them with after")
    }
    if (lasts.length === 2) return []
    const ahead = (from: Running, to: Running, first: ReturnType<typeof meeting>) => {
      const [changed] = first("writes", "changes")
      if (changed) return { rank: 2, edge: { from, to, why: `${from.name} writes ${changed.name}, which ${to.name} changes` } }
      const [read] = first("writes", "reads")
      if (read) return { rank: 1, edge: { from, to, why: `${from.name} writes ${read.name}, which ${to.name} reads` } }
      const [adjusted] = first("changes", "reads")
      if (adjusted) return { rank: 1, edge: { from, to, why: `${from.name} changes ${adjusted.name}, which ${to.name} reads` } }
      return undefined
    }
    const ab = ahead(a, b, met), ba = ahead(b, a, (x, y) => met(y, x))
    if (ab && ba && ab.rank === ba.rank) {
      throw new TypeError(`Nothing can run first in ${phase}: ${ab.edge.why}, and ${ba.edge.why}. Say which runs first with after`)
    }
    const [first] = [ab, ba].filter(one => one !== undefined).sort((x, y) => y.rank - x.rank)
    return first ? [first.edge] : []
  }

  return Object.freeze(phases.flatMap(phase => {
    const here = rules.filter(rule => rule.spec.phase === phase && steps(rule))
    const edges = here.flatMap((a, i) => here.slice(i + 1).flatMap(b => between(a, b)))
    return sorted(here, edges, circle => `Nothing can run first in ${phase}: ${circle}. Say which runs first with after`)
  }))
}
