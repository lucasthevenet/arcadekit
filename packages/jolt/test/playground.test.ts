/** The yard as a whole game: a hero who walks, jumps and throws, with saves in the middle. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { PlaygroundGame, Yard } from "./fixtures/playground/playground.ts"
import { random } from "./scene.ts"

const me = "0" as Player.Id
const open = Effect.gen(function*() {
  const story = yield* Story.simulate(PlaygroundGame, { roster: [me] })
  const walk = (x: number, z: number, ticks: number, ...press: (typeof Yard.Jump | typeof Yard.Throw)[]) => {
    story.hold(me, Yard.WalkX, x)
    story.hold(me, Yard.WalkZ, z)
    // A press takes along what is held at that moment, so it comes last.
    for (const button of press) story.press(me, button)
    story.tick(ticks)
  }
  return { story, walk, hero: () => story.read(yard => Effect.flatMap(yard.heroes, ([hero]) => hero!.pose)) }
})

it("climbs stairs, stands on top and stops at a wall of crates", () => Effect.runPromise(Effect.gen(function*() {
  const { walk, hero } = yield* open
  walk(0, 0, 30)
  // Half of a capsule of 1.7 m, and the gap that a slide keeps.
  expect(hero().y).toBeCloseTo(0.86, 1)
  walk(-1, 0, 90)
  walk(0, -1, 100)
  walk(0, 0, 10)
  expect(hero().y).toBeCloseTo(1.8 + 0.86, 1)
  const other = yield* open
  other.walk(0, -1, 260)
  expect(other.hero().z).toBeGreaterThan(-6.5)
  expect(other.hero().z).toBeLessThan(-6)
}).pipe(Effect.scoped, Effect.provide(Jolt3D.layer))))

it.each([1, 2, 3])("plays on the same way from a save, and nothing falls through the hills (%d)", seed => Effect.runPromise(Effect.gen(function*() {
  const first = yield* open, second = yield* open
  const play = ({ walk }: typeof first, seed: number) => {
    const r = random(seed)
    for (let i = 0; i < 15; i++) {
      walk(r.one([-1, 0, 1]), r.one([-1, 0, 1]), 20, r.one([Yard.Jump, Yard.Throw]))
    }
  }
  play(first, seed)
  second.story.restore(first.story.checkpoint())
  play(first, seed + 100)
  play(second, seed + 100)
  expect(second.story.checkpoint()).toBe(first.story.checkpoint())
  const poses = first.story.read(yard => Effect.flatMap(yard.things, all => Effect.all(all.map(thing => thing.pose))))
  // A ball may roll over the edge of the hills, which reach 40 m.
  for (const { x, y, z } of poses) if (Math.max(Math.abs(x), Math.abs(z)) < 40) expect(y).toBeGreaterThan(-3)
}).pipe(Effect.scoped, Effect.provide(Jolt3D.layer))))
