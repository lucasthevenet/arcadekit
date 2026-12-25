/**
 * Whole ticks of a scene, with copy-on-write, queries and the commit: one rule that moves every entity.
 *
 * Set `OLD` to the folder of an earlier build of the package to measure its `forEach` and `chunks` beside these. The
 * paths take turns inside one process, so what slows the machine slows them all.
 */
import { strict as assert } from "node:assert"
import { performance } from "node:perf_hooks"
import { pathToFileURL } from "node:url"
import { Effect } from "effect"
import { Behavior, Component, Entity, Field, Query, Scene, Session, System } from "arcadekit"

const Position = Component.make("Position", { x: Field.i32(), y: Field.i32() })
const Velocity = Component.make("Velocity", { x: Field.i32(), y: Field.i32() })

/** One entity at a time. */
const Drift = Behavior.make("Drift", {
  write: [Position], read: [Velocity],
  step: ({ position, velocity }) => {
    position.x += velocity.x
    position.y += velocity.y
  }
})
/** Whole columns at a time. */
const Bulk = Behavior.make("Bulk", {
  write: [Position], read: [Velocity],
  chunk: ({ position, velocity, length }) => {
    for (let i = 0; i < length; i++) {
      position.x[i] = position.x[i]! + velocity.x[i]!
      position.y[i] = position.y[i]! + velocity.y[i]!
    }
  }
})
const Frozen = Behavior.make("Frozen", { suspends: [Drift, Bulk] })
const Movers = Query.make({ read: [Velocity], write: [Position], without: [Frozen] })
/** The same rule over a collection. */
const Sweep = System.make("Sweep", {
  queries: { movers: Movers }, phase: "act",
  step: ({ queries }) => queries.movers.forEach(({ position, velocity }) => {
    position.x += velocity.x
    position.y += velocity.y
  })
})

const at = (i: number) => ({ position: { x: i % 101, y: i % 113 }, velocity: { x: i % 11 - 5, y: i % 13 - 6 } })
const seen = Query.make({ read: [Position] })

interface Path {
  readonly name: string
  /** Its positions stay where they were. */
  readonly still?: boolean
  readonly tick: () => void
  readonly rows: () => readonly { readonly position: { readonly x: number; readonly y: number } }[]
}

const parts = [Position, Velocity] as const
const Drifter = Entity.make("Drifter", { has: [...parts, Drift] })
const Bulky = Entity.make("Bulky", { has: [...parts, Bulk] })
const Swept = Entity.make("Swept", { has: parts })

function drift(count: number): Path {
  const Moving = Scene.simulation({ name: "Moving", entities: [Drifter] })
  const session = Effect.runSync(Session.run(Session.local(Moving.logic({
    init: ({ world }) => { for (let i = 0; i < count; i++) world.spawn(Drifter, at(i)) }
  }))))
  return { name: "behavior, step", tick: () => Effect.runSync(session.tick()), rows: () => session.world(Moving)!.rows(seen) }
}
function bulk(count: number): Path {
  const Moving = Scene.simulation({ name: "Moving", entities: [Bulky] })
  const session = Effect.runSync(Session.run(Session.local(Moving.logic({
    init: ({ world }) => { for (let i = 0; i < count; i++) world.spawn(Bulky, at(i)) }
  }))))
  return { name: "behavior, chunk", tick: () => Effect.runSync(session.tick()), rows: () => session.world(Moving)!.rows(seen) }
}
function sweep(count: number): Path {
  const Moving = Scene.simulation({ name: "Moving", entities: [Swept], systems: [Sweep] })
  const session = Effect.runSync(Session.run(Session.local(Moving.logic({
    init: ({ world }) => { for (let i = 0; i < count; i++) world.spawn(Swept, at(i)) }
  }))))
  return { name: "system, forEach", tick: () => Effect.runSync(session.tick()), rows: () => session.world(Moving)!.rows(seen) }
}

/**
 * Eight rules of different shapes, each with components of its own. V8 treats code that meets many shapes worse than code
 * that meets one, and a game is of the first kind.
 */
const kinds = ["i32", "f32", "f64", "i16"] as const
type Rule = ($: Readonly<Record<string, any>>) => void
const add = (a: { x: number; y: number }, b: { readonly x: number; readonly y: number }) => {
  a.x += b.x
  a.y += b.y
}
const rules: readonly Rule[] = [
  ({ a0, b0 }) => add(a0, b0), ({ a1, b1 }) => add(a1, b1), ({ a2, b2 }) => add(a2, b2), ({ a3, b3 }) => add(a3, b3),
  ({ a4, b4 }) => add(a4, b4), ({ a5, b5 }) => add(a5, b5), ({ a6, b6 }) => add(a6, b6), ({ a7, b7 }) => add(a7, b7)
]
function crowd(count: number): Path {
  const has: Component.Any[] = [Position]
  rules.forEach((step, n) => {
    const field = Field[kinds[n % 4]!]
    const a = Component.make(`A${n}`, { x: field(0), y: field(0) }), b = Component.make(`B${n}`, { x: field(1), y: field(-1) })
    has.push(a, b, Behavior.make(`R${n}`, { write: [a], read: [b], step }))
  })
  const Thing = Entity.make("Thing", { has } as unknown as { has: [typeof Position] })
  const Crowded = Scene.simulation({ name: "Crowded", entities: [Thing] })
  const session = Effect.runSync(Session.run(Session.local(Crowded.logic({
    init: ({ world }) => { for (let i = 0; i < count; i++) world.spawn(Thing, { position: at(i).position }) }
  }))))
  return { name: "8 behaviors", still: true, tick: () => Effect.runSync(session.tick()), rows: () => session.world(Crowded)!.rows(seen) }
}

/** The same scene on an earlier build, which has another API and so no types here. */
async function earlier(folder: string) {
  // The path is known only when this runs.
  const load = (file: string) => import(pathToFileURL(`${folder}/dist/${file}`).href)
  const core = await load("index.js"), ecs = await load("ecs/index.js")
  const { Component, Field, Phase, Prefab, Query, System, World } = ecs
  const xy = () => ({ x: Field.i32(), y: Field.i32() })
  const p = Component.struct("Position", xy()), v = Component.struct("Velocity", xy()), frozen = Component.tag("Frozen")
  const query = Query.make({ read: { v }, write: { p }, without: [frozen] })
  const each = System.define("Drift", { phase: Phase.motion, query }).make(({ rows }: any) => {
    rows.forEach(({ p, v }: any) => {
      p.x += v.x
      p.y += v.y
    })
  })
  const chunks = System.define("Bulk", { phase: Phase.motion, query }).make(({ rows }: any) => {
    rows.chunks(({ p, v, length }: any) => {
      for (let i = 0; i < length; i++) {
        p.x[i] = p.x[i] + v.x[i]
        p.y[i] = p.y[i] + v.y[i]
      }
    })
  })
  const thing = Prefab.make("Particle", { p, v })
  const seenBy = (session: any, scene: unknown, query: unknown) => () =>
    session.world(scene).rows(query).map(({ p }: any) => ({ position: p }))
  const path = (name: string, system: unknown) => (count: number): Path => {
    const world = World.define({ components: [p, v, frozen], systems: [system] })
    const Moving = core.Scene.simulation({ name: "Moving", world })
    const session = Effect.runSync(core.Session.run(core.Session.local(Moving.logic({
      init({ world }: any) {
        for (let i = 0; i < count; i++) world.spawn(thing, { p: at(i).position, v: at(i).velocity })
        return {}
      }
    }))) as any) as any
    return { name, tick: () => Effect.runSync(session.tick()), rows: seenBy(session, Moving, query) }
  }
  function crowd(count: number): Path {
    const components: any[] = [p], systems: any[] = [], layout: any = { p }, values: any = {}
    for (let n = 0; n < 8; n++) {
      const field = Field[kinds[n % 4]!]
      const a = Component.struct(`A${n}`, { x: field(), y: field() }), b = Component.struct(`B${n}`, { x: field(), y: field() })
      components.push(a, b)
      layout[`a${n}`] = a
      layout[`b${n}`] = b
      values[`a${n}`] = { x: 0, y: 0 }
      values[`b${n}`] = { x: 1, y: -1 }
      systems.push(System.define(`R${n}`, { phase: Phase.gameplay, query: Query.make({ read: { b }, write: { a } }) })
        .make(({ rows }: any) => {
          rows.forEach(({ a, b }: any) => {
            a.x += b.x
            a.y += b.y
          })
        }))
    }
    const thing = Prefab.make("Thing", layout)
    const Crowded = core.Scene.simulation({ name: "Crowded", world: World.define({ components, systems }) })
    const session = Effect.runSync(core.Session.run(core.Session.local(Crowded.logic({
      init({ world }: any) {
        for (let i = 0; i < count; i++) world.spawn(thing, { ...values, p: at(i).position })
        return {}
      }
    }))) as any) as any
    const look = Query.make({ read: { p } })
    return { name: "old 8 systems", still: true, tick: () => Effect.runSync(session.tick()), rows: seenBy(session, Crowded, look) }
  }
  return [path("old forEach", each), path("old chunks", chunks), crowd]
}

const paths = [...process.env.OLD ? await earlier(process.env.OLD) : [], drift, sweep, bulk, crowd]
const percentile = (times: readonly number[], p: number) =>
  +times.toSorted((a, b) => a - b)[Math.ceil(times.length * p) - 1]!.toFixed(3)

const rounds = Number(process.env.ROUNDS ?? 3), warm = 40, ticks = 120
for (const count of [10_000, 100_000]) {
  for (let round = 1; round <= rounds; round++) {
    const running = paths.map(make => ({ ...make(count), times: [] as number[] }))
    for (let tick = -warm; tick < ticks; tick++) {
      running.reverse()
      for (const path of running) {
        const start = performance.now()
        path.tick()
        if (tick >= 0) path.times.push(performance.now() - start)
      }
    }
    for (const { rows, still } of running) {
      const all = rows(), moved = still ? 0 : warm + ticks
      assert.equal(all.length, count)
      all.forEach(({ position }, i) => {
        assert.equal(position.x, i % 101 + moved * (i % 11 - 5))
        assert.equal(position.y, i % 113 + moved * (i % 13 - 6))
      })
    }
    console.table(running.toSorted((a, b) => a.name < b.name ? 1 : -1).map(({ name, times }) =>
      ({ count, round, name, p50ms: percentile(times, 0.5), p95ms: percentile(times, 0.95) })))
  }
}
