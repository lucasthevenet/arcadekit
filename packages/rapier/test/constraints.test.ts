import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Node } from "arcadekit"
import { type Component, Entity, Query, type Resource, World } from "arcadekit/ecs"
import { Body, Joint, Physics2D, Shape } from "arcadekit/physics/2d"
import { engines } from "./engines.ts"
import { Story } from "arcadekit/testing"

const parent = { index: 0, generation: 1 }
const all = Query.make({ read: Body.parts })
/** A game that is one world. */
const studio = <C extends Component.Any, R extends Resource.Any>(
  world: World.World<C, R>, setup: (world: World.Writer<C, R>) => undefined
) => Node.simulation(Node.Service<{ readonly Studio: true }>()("Studio", {
  make: () => Effect.map(World.add("World", world, setup), held => held.view)
}))

it("joint rules reject invalid axes, limits, stiffness, anchors and body IDs", () => {
  assert.throws(() => Joint.prismatic({ parent, axis: { x: 0, y: 0 } }))
  assert.throws(() => Joint.revolute({ parent, limits: [1, -1] }))
  assert.throws(() => Joint.spring({ parent, stiffness: 0, damping: 1, length: 2 }))
  assert.throws(() => Joint.rope({ parent, length: 1, anchor: { x: NaN, y: 0 } }))
  assert.throws(() => Joint.fixed({ parent: { ...parent, generation: 0 } }))
  assert.throws(() => Joint.revolute({ parent, motor: { speed: 1, factor: -1 } }))
})

it.effect.each(engines)("revolute joints survive a body rebuild and rollback but never follow a recycled slot, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const p = Physics2D.define({ substeps: 2 })
    const pin = Body.fixed({ shape: Shape.circle(0.1) })
    const Pinned = Node.simulation(Node.Service<{ readonly Pinned: true }>()("Pinned", {
      make: Effect.fnUntraced(function*() {
        const held = yield* World.add("World", World.define(p), world => {
          const anchor = world.spawn(Body.prefab, Body.at(pin, { x: 0, y: 0 }))
          world.spawn(Body.prefab, Body.at(Body.dynamic({
            shape: Shape.circle(0.2), joints: [Joint.revolute({ parent: anchor, anchor: { x: -2, y: 0 } })]
          }), { x: 2, y: 0 }))
        })
        const ticks = yield* Node.state(0)
        yield* Node.process(Effect.gen(function*() {
          yield* ticks.update(n => n + 1)
          const tick = yield* ticks.get
          yield* held.change(world => {
            if (tick === 11) {
              world.set(world.rows(all)[0]!.entity, Body.Config, Body.fixed({ shape: Shape.circle(0.2) }))
            }
            if (tick === 61) world.despawn(world.rows(all)[0]!.entity)
            if (tick === 62) world.spawn(Body.prefab, Body.at(pin, { x: 7, y: 0 }))
          })
        }))
        return held.view
      })
    }))
    const live = yield* Story.simulate(Pinned)
    live.tick(30)
    const copy = yield* Story.simulate(Pinned)
    copy.restore(live.checkpoint())
    for (let i = 31; i <= 150; i++) {
      live.tick()
      copy.tick()
      assert.equal(copy.checkpoint(), live.checkpoint())
      if (i === 59) {
        const { x, y } = live.read(view => view).rows(all)[1]!.pose
        assert.ok(Math.abs(Math.hypot(x, y) - 2) < 0.002)
      }
    }
    const [newPin, ball] = live.read(view => view).rows(all)
    assert.equal(newPin!.entity.generation, 2)
    assert.ok(ball!.pose.y < -5)
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("kinematic motion detects floor and wall, ignores sensors and can filter an obstacle, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const p = Physics2D.define()
    const Walk = studio(World.define(p), world => {
      world.spawn(Body.prefab, Body.at(Body.kinematic({ shape: Shape.circle(.5) }), { x: 0, y: .51 }))
      world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(10, 1) }), { x: 0, y: -.5 }))
      world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(1, 3) }), { x: 2, y: 1 }))
      world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(.1, 3), sensor: true }), { x: 1, y: 1 }))
    })
    const story = yield* Story.simulate(Walk)
    story.tick()
    const saved = story.checkpoint()
    const world = story.read(view => view)
    const frame = world.resource(p.frame)
    const [hero, floor, wall] = world.rows(all).map(r => Entity.ref(r.entity))
    const result = Option.getOrThrow(frame.moveCharacter(hero!, { x: 3, y: -.1 }, { snap: .2 }))
    assert.ok(result.grounded)
    assert.ok(Math.abs(result.movement.x - .99) < .01)
    assert.ok(result.collisions.some(c => c.entity.index === wall!.index))
    const free = Option.getOrThrow(frame.moveCharacter(hero!, { x: 3, y: 0 }, { exclude: wall! }))
    assert.ok(Math.abs(free.movement.x - 3) < .001)
    const falling = Option.getOrThrow(frame.moveCharacter(hero!, { x: 3, y: -1 }, { exclude: [floor!, wall!] }))
    assert.ok(Math.abs(falling.movement.x - 3) < .001 && Math.abs(falling.movement.y + 1) < .001)
    assert.deepEqual(frame.moveCharacter(hero!, { x: 3, y: -.1 }, { snap: .2, exclude: [] }).pipe(Option.getOrThrow), result)
    assert.ok(Option.isNone(frame.moveCharacter({ ...hero!, generation: 7 }, { x: 1, y: 0 })))
    assert.throws(() => frame.moveCharacter(floor!, { x: 1, y: 0 }))
    assert.throws(() => frame.moveCharacter(hero!, { x: 1, y: 0 }, { snap: -1 }))
    const restored = yield* Story.simulate(Walk)
    restored.restore(saved)
    assert.deepEqual(
      restored.read(view => view).resource(p.frame).moveCharacter(hero!, { x: 3, y: -.1 }, { snap: .2 }).pipe(Option.getOrThrow),
      result
    )
    assert.equal(story.checkpoint(), saved)
  }).pipe(Effect.provide(layer)))
