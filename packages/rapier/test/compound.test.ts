import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { present } from "../../arcadekit/src/internal/kernel/players.js"
import { many, shared } from "../../arcadekit/test/hosting.ts"

/** A pile of dumbbells, whose parts touch each other all the time, and a button that throws one of them up. */
const Hands = Input.actions("Hands", { Toss: Input.button() })
const dumbbell = Body.dynamic({
  shape: Shape.compound([
    { shape: Shape.cylinder(2, 0.12) },
    { shape: Shape.sphere(0.4), position: { x: 0, y: 1, z: 0 } },
    { shape: Shape.sphere(0.4), position: { x: 0, y: -1, z: 0 } }
  ])
})
const slab = Body.fixed({ shape: Shape.box(50, 1, 50) })

class Dumbbell extends Node.Service<Dumbbell>()("Dumbbell", {
  make: Effect.fnUntraced(function*({ index }: { readonly index: number }) {
    const at = { x: index % 4 * 1.2, y: 1 + Math.floor(index / 4) * 1.5, z: 0 }
    const body = yield* Body3D.make(dumbbell, { ...at, angular: { x: 1, y: 0, z: 1 } })
    if (index === 0) yield* Node.connect(Player.anyone.pressed(Hands.Toss), () => body.push({ y: 1 }))
  })
}) {}
class Pile extends Node.Service<Pile>()("Pile", {
  make: Effect.gen(function*() {
    yield* Body3D.make(slab, { x: 0, y: -0.5, z: 0 })
    for (let index = 0; index < 12; index++) yield* Dumbbell.add(`Dumbbell${index}`, { index })
  })
}) {}
const Game = Node.simulation(Pile, { input: [Hands] })

const thrower = Player.Id.make("thrower")
const empty: Input.Frame = { actions: {}, groups: [] }

it.effect("a match of compounds that rolls back has the checkpoints of one that never did", () =>
  Effect.gen(function*() {
    const open = shared(many(Game, { room: "pile", seats: 1 }))
    const source = yield* open
    source.press(thrower, Hands.Toss)
    const toss = JSON.parse(JSON.stringify(source.outgoing(thrower, empty))) as Input.Frame
    // Every sixth tick has a toss that the late match could not guess.
    const frame = (tick: number) => tick % 6 === 1 ? toss : empty

    const clean = yield* open
    const late = yield* open
    for (let tick = 1; tick <= 120; tick++) {
      clean.line.enroll(tick, present([thrower]))
      clean.line.submit(tick, thrower, frame(tick))
      clean.line.advance()
      yield* clean.confirm(tick)

      late.line.enroll(tick, present([thrower]))
      late.line.advance()
      if (tick % 3) continue
      for (const at of [tick - 2, tick - 1, tick]) late.line.submit(at, thrower, frame(at))
      yield* late.confirm(tick)
      assert.equal(late.checkpoint(), clean.checkpoint(), `tick ${tick}`)
    }
    assert.ok(late.progress().rollbacks >= 20)
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a world of compounds restored from a checkpoint keeps simulating the same bytes", () =>
  Effect.gen(function*() {
    const first = yield* Session.run(Game)
    for (let tick = 1; tick <= 60; tick++) yield* first.tick()
    const second = yield* Session.run(Game, { resume: first.checkpoint() })
    for (let tick = 61; tick <= 90; tick++) {
      yield* first.tick()
      yield* second.tick()
      assert.equal(second.checkpoint(), first.checkpoint(), `tick ${tick}`)
    }
  }).pipe(Effect.provide(Rapier3D.layer)))
