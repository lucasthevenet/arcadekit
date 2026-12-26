import { expect, it, vi } from "@effect/vitest"
import type { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { sceneOf } from "../src/ride/moment.ts"
import { courses } from "../src/road/courses.ts"
import { ground } from "../src/road/ground.ts"
import type { Base } from "../src/world/layer.ts"
import { sub, type Vec } from "../src/world/mesh.ts"
import file from "../src/world/rider/rider.bin?url&inline"
import { riders } from "../src/world/riders.ts"
import type { CarState, RiderState } from "../src/world/scene.ts"
import { themes } from "../src/world/themes.ts"
import { verge } from "../src/world/verge.ts"
import { at, here, met, sharpest } from "./rides.ts"

// Both bodies as the game moves them, on a graphics card that does nothing.

const course = courses.coast
const land = ground(course)
const data = await (await fetch(file)).arrayBuffer()
vi.stubGlobal("fetch", async () => new Response(data))

const device = { createComputePipelineAsync: async () => ({}) }
const kit = new Proxy({}, { get: (_, name) => (name === "device" ? device : () => ({})) })
const base = { kit, scene: async () => ({}), shade: async () => ({}) } as unknown as Base
const site = { course, ground: land, verge: verge(course, themes.coast.roadside) }

const skater = (s: number, u: number, v: number): RiderState => ({
  s, u, v, vu: 0, steer: 0, tuck: 0, slide: 0, side: 1, carve: 0, strain: 0, sway: 0,
  fallen: null, cause: null, finished: null
})
/** Somebody who fell `time` seconds ago at 9 m/s, as the rules slow him down. */
const down = (time: number): RiderState => {
  const slid = Math.min(time, 9 / 11)
  return { ...skater(here + 9 * slid - 5.5 * slid ** 2, 0, 9 - 11 * slid), fallen: time, cause: "rock" }
}
const far = (a: Vec, b: Vec) => Math.hypot(...sub(a, b))

/** Pictures of one ride, 60 in a second unless one takes longer. */
async function open() {
  const both = await riders(base, site, () => [])
  return (player: RiderState, rival: RiderState | null, late = false, cars: readonly CarState[] = [], ride = "one") => {
    both.update({ course, ride, player, rival, cars, props: [], works: null, pace: 1 }, late ? 0.1 : 1 / 60, late)
    return both.now().fallen
  }
}

it.each(["player", "rival"] as const)("the %s who lies still stays there when the other rides over him", async lies => {
  const show = await open()
  const pair = (body: RiderState, other: RiderState) =>
    (lies === "player" ? show(body, other) : show(other, body))[lies]
  for (let i = -20; i < 0; i++) pair(skater(here + (9 * i) / 60, 0, 9), skater(here - 90, 0, 20))
  for (let i = 0; i < 180; i++) pair(down(i / 60), skater(here - 90, 0, 20))
  const from = pair(down(3), skater(here - 90, 0, 20))!.at
  const place = land.near(from[0], from[2])
  let [fast, moved] = [0, 0]
  for (let i = 1; i <= 150; i++) {
    const { at, speed } = pair(down(3 + i / 60), skater(place.s - 8 + i / 3, place.u, 20))!
    fast = Math.max(fast, Math.hypot(...speed))
    moved = Math.max(moved, far(at, from))
  }
  // He feels it, but nobody pushes him along.
  expect(fast).toBeGreaterThan(0.1)
  expect(fast).toBeLessThan(3)
  expect(moved).toBeLessThan(1.5)
})

/** How far the body of the player lies from where the rules have him in the end, along the road and beside it. */
const off = (story: Story.Story) =>
  Effect.gen(function* () {
    const show = yield* Effect.promise(open)
    let body: ReturnType<typeof show>["player"] = null
    for (let i = 0; i < 230; i++) {
      const now = at(story)
      body = show(sceneOf(pick => pick(now), now, course, "one").player, null, i === 0).player
      story.tick()
    }
    const { s, u } = land.near(body!.at[0], body!.at[2])
    const { player } = at(story)
    return { along: Math.abs(s - player.s), beside: Math.abs(u - player.u) }
  })

it.effect("a stone throws him to where the rules have him", () =>
  Effect.gen(function* () {
    for (const [side, tuck, size] of [[-0.3, 0, 0.47], [-0.2, 1, 0.3], [0.2, 0, 0.25], [0.35, 1, 0.47]] as const) {
      const story = yield* met({ u: 0.5, tuck }, [], {}, [{ s: here + 10, u: 0.5 + side, size }])
      const { along, beside } = yield* off(story)
      expect(beside, `beside, from ${side}`).toBeLessThan(0.55)
      expect(along, `along, from ${side}`).toBeLessThan(6)
    }
  })
)

it.effect("a bend turns away from under him as the rules have it", () =>
  Effect.gen(function* () {
    for (const s of sharpest(course.road)) {
      const story = yield* met({ s, u: 0, v: 18, fallen: { ticks: 0, cause: "rock" } }, [], { s: s + 200 })
      const { along, beside } = yield* off(story)
      expect(beside).toBeLessThan(0.8)
      expect(along).toBeLessThan(6)
    }
  })
)

it("beside the road the land alone decides where he ends", async () => {
  const end = async (further: number) => {
    const show = await open()
    let body: ReturnType<typeof show>["player"] = null
    for (let i = 0; i < 150; i++) {
      const rules = down(i / 60)
      body = show({ ...rules, s: rules.s + (further * i) / 150, u: 5 }, null).player
    }
    return body!.at
  }
  expect(await end(4)).toEqual(await end(0))
})

it("a picture that comes late goes on with the same fall, and a new ride does not", async () => {
  const show = await open()
  for (let i = -20; i < 0; i++) show(skater(here + (9 * i) / 60, 0, 9), null)
  const van = (s: number): CarState => ({ id: 1, s, u: 1.2, v: 0, direction: 1, paint: 0, brake: 0 })
  let last = show(down(0), null)
  for (let i = 1; i < 24; i++) last = show(down(i / 60), null, false, [van(here - 40)])
  const { at, speed } = last.player!
  const height = ([x, y, z]: Vec) => y - land.height(x, z)
  const late = show(down(1.2), null, true, [van(here + 1)]).player!
  expect(Math.hypot(...speed)).toBeGreaterThan(3)
  expect(far(late.at, at)).toBeLessThan(1)
  expect(height(late.at)).toBeLessThan(height(at) + 0.05)
  // The van came forty metres closer in the meantime, but it has not hit him with all of that.
  expect(Math.hypot(...late.speed)).toBeLessThan(Math.hypot(...speed) + 1)
  const again = show(down(1.2), null, false, [], "two").player!
  expect(height(again.at)).toBeGreaterThan(height(late.at) + 0.2)
})
