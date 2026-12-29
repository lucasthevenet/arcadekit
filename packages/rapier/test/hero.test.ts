/** A hero as the guide has it: `Scalar.accelerate` for its speed and `slide` for its way, on floors with a grip. */
import { Effect, Option } from "effect"
import { expect, it } from "vitest"
import { Input, Node, Player } from "arcadekit"
import { Scalar } from "arcadekit/math"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { engines } from "./engines.ts"

const player = Player.Id.make("0")
const Walk = Input.actions("Walk", { Move: Input.axis() })
const run: Scalar.Handling = { speed: 6, accelerate: 0.2, brake: 0.1, turn: 0.08 }
const fall: Scalar.Handling = { ...run, accelerate: 0.4, brake: 2 }

interface Ground { readonly x: number; readonly top: number; readonly width: number; readonly grip: number }
class Floor extends Node.Service<Floor>()("Floor", {
  make: Effect.fnUntraced(function*({ x, top, width, grip }: Ground) {
    yield* Body2D.make(Body.fixed({ shape: Shape.box(width, 1) }), { x, y: top - 0.5 })
    return { grip }
  })
}) {}
class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.capsule(0.8, 0.3) }), { x: 0, y: 0.72 })
    const speed = yield* Node.state(0), rise = yield* Node.state(0)
    const grip = yield* Node.state<number | null>(null)
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Player.of(player).read(Walk), dt = yield* Node.delta, on = yield* grip.get
      const x = Scalar.accelerate(yield* speed.get, Move, on === null ? fall : run, dt, on ?? 1)
      const { velocity, grounded, collisions } = yield* body.slide({ x, y: (yield* rise.get) - 20 * dt }, { snap: 0.1 })
      yield* speed.set(velocity.x)
      yield* rise.set(velocity.y)
      const under = collisions.find(hit => hit.normal.y > 0.7)
      const floor = under && Option.getOrUndefined(yield* Node.part(under.node, Floor))
      yield* grip.set(grounded ? floor?.grip ?? on ?? 1 : null)
    }))
    return Effect.all({ x: Effect.map(body.pose.get, ({ x }) => x), speed: speed.get, grip: grip.get })
  })
}) {}
class Hall extends Node.Service<Hall>()("Hall", {
  make: Effect.fnUntraced(function*({ floors, scale = 1 }: { readonly floors: readonly Ground[]; readonly scale?: number }) {
    for (const [i, floor] of floors.entries()) yield* Floor.add(`Floor${i}`, floor)
    yield* Body2D.make(Body.fixed({ shape: Shape.box(1, 20) }), { x: 34, y: 0 })
    return yield* Node.box("World", Node.timeScale(scale), Hero.add("Hero"))
  })
}) {}
const stone = [{ x: 0, top: 0, width: 60, grip: 1 }], ice = [{ x: 0, top: 0, width: 60, grip: 0.1 }]
/** Stone, then ice, then a drop to stone, and a wall at the end of it. */
const course = [{ x: 0, top: 0, width: 16, grip: 1 }, { x: 13, top: 0, width: 10, grip: 0.1 }, { x: 38, top: -3, width: 40, grip: 1 }]
const open = (floors: readonly Ground[], rate = 60, scale = 1) => Story.simulate(Node.simulation(Hall, { input: [Walk], rate }), { props: { floors, scale } })

it.each(engines)("is at full speed after the time that it was given, at any tick rate and in slow motion, on $name", ({ layer }) => Effect.runPromise(Effect.gen(function*() {
  for (const [floors, seconds] of [[stone, 0.2], [ice, 2]] as const) for (const [rate, scale] of [[30, 1], [60, 1], [120, 1], [60, 0.5]] as const) {
    const story = yield* open(floors, rate, scale), ticks = Math.round(seconds * rate / scale)
    // It lands first, so that it knows the floor.
    story.tick(30)
    story.hold(player, Walk.Move, 1)
    story.tick(ticks / 2)
    expect(Math.abs(story.read(hero => hero).speed - 3)).toBeLessThan(0.05)
    story.tick(ticks / 2 - 1)
    // The solver finds the floor a little tilted now and then, which moves the speed by some millimetres per second.
    for (let i = 0; i < 60; i++) {
      story.tick()
      expect(Math.abs(story.read(hero => hero).speed - 6)).toBeLessThan(0.01)
    }
  }
}).pipe(Effect.scoped, Effect.provide(layer))))

it.each(engines)("goes over stone and ice, through the air and into a wall, the same from any checkpoint, on $name", ({ layer }) => Effect.runPromise(Effect.gen(function*() {
  const story = yield* open(course), other = yield* open(course), saved: string[] = [], grips = new Set<number | null>()
  const move = (i: number) => i < 90 ? 1 : i < 120 ? 0 : i < 144 ? -1 : i < 210 ? 1 : i < 240 ? 0 : 1
  for (let i = 0; i < 600; i++) {
    saved.push(story.checkpoint())
    story.hold(player, Walk.Move, move(i))
    story.tick()
    grips.add(story.read(hero => hero).grip)
  }
  expect([...grips]).toEqual(expect.arrayContaining([1, 0.1, null]))
  // The face of the wall is at 33.5, and the hero is 0.3 wide on each side.
  expect(story.read(hero => hero).x).toBeCloseTo(33.19, 1)
  expect(Math.abs(story.read(hero => hero).speed)).toBeLessThan(0.7)
  const end = story.checkpoint()
  for (const at of [0, 45, 89, 119, 200, 260, 300, 400]) {
    other.restore(saved[at]!)
    for (let i = at; i < 600; i++) { other.hold(player, Walk.Move, move(i)); other.tick() }
    expect(other.checkpoint(), `loaded at ${at}`).toBe(end)
  }
}).pipe(Effect.scoped, Effect.provide(layer))))
