/**
 * What it costs to make every entity of a world a scene of its own.
 *
 * `scenes` is a field of residents: each one reads its place, turns at the edge, puts its speed and is moved by one
 * system. `rows` is the same field as plain rows that two systems drive, which is how a crowd should be written.
 * `news` is the field with one resident in fifty telling the field something on each tick, and `volley` one where as
 * many shots are spawned as free themselves. Each number is the median of one tick.
 *
 * Run with `node bench/scene-residents.ts`.
 */
import assert from "node:assert/strict"
import { Effect, Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

const Place = Component.struct("Place", { x: Field.f32() })
const Speed = Component.struct("Speed", { x: Field.f32() })
const Row = Component.tag("Row")
const edge = 50
const turned = (x: number, speed: number) => Math.abs(x) > edge ? -Math.sign(x) * Math.abs(speed) : speed

const Turn = System.define("Turn", { phase: Phase.intent, query: Query.make({ read: { place: Place }, write: { speed: Speed }, with: [Row] }) })
  .make(({ rows }) => { rows.forEach(row => { row.speed.x = turned(row.place.x, row.speed.x) }) })
const Move = System.define("Move", { phase: Phase.motion, query: Query.make({ read: { speed: Speed }, write: { place: Place } }) })
  .make(({ rows }) => { rows.forEach(row => { row.place.x += row.speed.x }) })
const ground = World.define({ components: [Place, Speed, Row], systems: [Turn, Move] })

class News extends Message.make("News") {}
const start = (key: number) => ({ place: { x: key % edge }, speed: { x: key % 2 ? 0.5 : -0.5 } })

const Mob = Scene.simulation({
  name: "Mob", key: Schema.Int, within: ground, parts: { place: Place, speed: Speed }, emits: [News],
  props: Schema.Struct({ chatty: Schema.Boolean })
})
const MobLogic = Mob.logic({
  parts: ({ key }) => start(key),
  step($) {
    const next = $.put({ speed: { x: turned($.parts.place.x, $.parts.speed.x) } })
    return $.props.chatty && ($.key + $.tick) % 50 === 0 ? next.emit(new News()) : next
  }
})
const Shot = Scene.simulation({
  name: "Shot", key: Schema.Int, within: ground, parts: { place: Place, speed: Speed }, model: Schema.Struct({ left: Schema.Int })
})
const ShotLogic = Shot.logic({
  init: () => ({ left: 20 }),
  parts: ({ key }) => start(key),
  step: $ => $.model.left === 0 ? $.free() : $.evolve({ left: n => n - 1 })
})

const Pit = Scene.simulation({ name: "Pit", world: ground, model: Schema.Struct({ news: Schema.Int }) })
const scenes = (count: number, chatty: boolean) => Pit.logic({
  uses: [Mob], init: () => ({ news: 0 }),
  children: () => ({ mobs: Array.from({ length: count }, (_, key) => Scene.child(MobLogic, { key, props: { chatty } })) }),
  on: { Mob: { News: $ => $.evolve({ news: n => n + 1 }) } }
})
const mob = Prefab.make("Mob", { place: Place, speed: Speed, row: Row })
const rows = (count: number) => Pit.logic({
  init({ world }) {
    for (let key = 0; key < count; key++) world.spawn(mob, start(key))
    return { news: 0 }
  }
})
const volley = (count: number) => Pit.logic({
  uses: [Shot], init: () => ({ news: 0 }), children: () => ({ shots: Scene.many(ShotLogic) }),
  step($) {
    let next = $.evolve({})
    for (let i = 0; i < count / 21; i++) next = next.spawn(Shot)
    return next
  }
})

function median(logic: ReturnType<typeof rows>, check: (session: Session.Running) => void = () => {}) {
  const session = Effect.runSync(Session.run(Session.local(logic)))
  const times: number[] = []
  for (let tick = 0; tick < 120; tick++) {
    const from = performance.now()
    Effect.runSync(session.tick())
    if (tick >= 40) times.push(performance.now() - from)
  }
  check(session)
  return Number(times.sort((a, b) => a - b)[times.length >> 1]!.toFixed(3))
}

const table = [50, 200, 1000].map(count => ({
  count,
  scenes: median(scenes(count, false) as never, session => assert.equal(session.world(Pit)!.size, count)),
  news: median(scenes(count, true) as never, session => assert.equal(session.model(Pit)!.news, 120 * count / 50)),
  volley: median(volley(count) as never),
  rows: median(rows(count))
}))
console.log(JSON.stringify({ unit: "ms per tick", table }, undefined, 2))
