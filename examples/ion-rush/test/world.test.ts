import type { Three } from "@arcadekit/three"
import { afterEach, beforeEach, expect, it, vi } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import * as T from "three"
import { Pilot } from "../src/race/controls.ts"
import { halfWidth } from "../src/race/course.ts"
import { Race } from "../src/race/craft.ts"
import { RaceGame } from "../src/race/race.ts"
import { PilotKeys } from "../src/web/keys.ts"
import { Art } from "../src/world/art.ts"
import { frame } from "../src/world/track.ts"
import { World } from "../src/world/world.ts"
import { graphics } from "./art.ts"

// The world around a race, without a menu, a HUD or a graphics card.
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function* () {
    const frozen = yield* Node.state(false)
    yield* World.add("World", { race: yield* Session.add("Race", RaceGame, { frozen: frozen.get }) })
    return { pause: frozen.set(true), resume: frozen.set(false) }
  })
}) {}
const view = Browser.surface(Page, { size: [1440, 810] })

interface Found {
  readonly shape: Three.Node
  readonly at: T.Matrix4
}
function flat(nodes: readonly Three.Node[], above = new T.Matrix4()): readonly Found[] {
  return nodes.flatMap(node => {
    if (node._tag === "Layer") return flat(node.children)
    if (node._tag === "Fog") return []
    const { position = [0, 0, 0], quaternion = [0, 0, 0, 1] } = node.props
    const own = new T.Matrix4().compose(
      new T.Vector3(...position),
      new T.Quaternion(...quaternion),
      new T.Vector3(1, 1, 1)
    )
    const at = above.clone().multiply(own)
    return node._tag === "Group" ? flat(node.children, at) : [{ shape: node, at }]
  })
}
const spot = ({ at }: Found) => new T.Vector3().setFromMatrixPosition(at)

const open = Effect.gen(function* () {
  const { ships, sparks, fragments, air } = yield* Art
  const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PilotKeys)))
  yield* story.tick()
  yield* story.hold(0, Pilot.Accelerate, true)
  const drawn = (alpha = 1) => flat(story.paint(view, { alpha }) as readonly Three.Node[])
  const mesh = (geometry: T.BufferGeometry, alpha?: number) =>
    drawn(alpha).filter(({ shape }) => "geometry" in shape && shape.geometry === geometry)
  const camera = () => drawn().find(({ shape }) => shape._tag === "Camera")!
  const shift = () => {
    const { shape } = camera()
    if (shape._tag !== "Camera") throw new Error("Expected a camera")
    const [x, y] = shape.props.shift ?? [0, 0]
    return Math.hypot(1440 * x, 810 * y)
  }
  return {
    story,
    camera,
    shift,
    pilot: (alpha?: number) => mesh(ships[0]!.hull.geometry, alpha),
    rivals: () => ships.slice(1).flatMap(({ hull }) => mesh(hull.geometry)),
    sparks: () => mesh(sparks.geometry),
    fragments: () => mesh(fragments.geometry),
    strips: () => drawn().find(({ shape }) => shape._tag === "Point")!.shape,
    air: () => mesh(air.geometry),
    flight: () =>
      Effect.map(
        story.look(Race, race => race.pilot),
        flight => flight!
      )
  }
})

beforeEach(() => {
  const motion = { matches: false }
  vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 810, matchMedia: () => motion })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it.effect("chases the pilot, with the rivals ahead", () =>
  Effect.gen(function* () {
    const { camera, pilot, rivals, story } = yield* open
    yield* story.tick(300)
    expect(pilot()).toHaveLength(1)
    expect(rivals()).toHaveLength(5)
    // The camera looks along -z of its place.
    const seen = (one: Found) => spot(one).applyMatrix4(camera().at.clone().invert())
    const z = seen(pilot()[0]!).z
    expect(z).toBeCloseTo(-9.4, 0)
    for (const rival of rivals()) expect(seen(rival).z).toBeLessThan(z)
  }).pipe(Effect.provide(graphics))
)

it.effect("shakes once when the pilot reaches the rail, even across a pause", () =>
  Effect.gen(function* () {
    const { flight, story, shift } = yield* open
    yield* story.tick(180)
    yield* story.hold(0, Pilot.Left, true)
    for (let i = 0; i < 90 && (yield* flight()).hit === 0; i++) {
      expect(shift()).toBe(0)
      yield* story.tick()
    }
    const impact = yield* flight()
    expect(impact.hit).toBeGreaterThan(0)
    yield* story.click(Page, page => page.pause)
    let most = 0
    for (let i = 0; i < 12; i++) {
      yield* story.tick()
      most = Math.max(most, shift())
    }
    expect(most).toBeGreaterThan(3)
    yield* story.tick(20)
    expect((yield* flight()).hit).toBe(impact.hit)
    expect(shift()).toBe(0)
    yield* story.click(Page, page => page.resume)
    yield* story.tick()
    expect(shift()).toBe(0)
  }).pipe(Effect.provide(graphics))
)

it.effect("keeps a craft over the track between two ticks", () =>
  Effect.gen(function* () {
    const { flight, pilot, story } = yield* open
    yield* story.tick(400)
    const before = yield* flight()
    yield* story.tick()
    const now = yield* flight()
    for (const alpha of [0, 0.3, 1]) {
      const { at, up } = frame(before.distance + alpha * (now.distance - before.distance))
      const lane = at(before.x + alpha * (now.x - before.x), 0)
      const above = spot(pilot(alpha)[0]!).sub(lane)
      expect(above.dot(up)).toBeCloseTo(above.length(), 5)
      expect(above.length()).toBeGreaterThan(0.9)
      expect(above.length()).toBeLessThan(1.2)
    }
  }).pipe(Effect.provide(graphics))
)

it.effect("loses a rival in the haze", () =>
  Effect.gen(function* () {
    const { rivals, story } = yield* open
    yield* story.hold(0, Pilot.Brake, true)
    yield* story.tick(180)
    expect(rivals()).toHaveLength(5)
    yield* story.tick(600)
    expect(rivals()).toHaveLength(0)
  }).pipe(Effect.provide(graphics))
)

it.effect("streaks past in a boost, and sparks where the rail was hit", () =>
  Effect.gen(function* () {
    const { air, flight, sparks, story } = yield* open
    yield* story.tick(300)
    expect(air()).toHaveLength(0)
    yield* story.press(0, Pilot.Boost)
    yield* story.tick(30)
    expect(air()).toHaveLength(1)
    expect(sparks()).toHaveLength(0)
    yield* story.hold(0, Pilot.Left, true)
    let now = yield* flight()
    for (let i = 0; i < 300 && now.hit === 0; i++) {
      yield* story.tick()
      now = yield* flight()
    }
    expect(now.hit).toBeGreaterThan(0)
    const { at } = frame(now.distance)
    expect(spot(sparks()[0]!).distanceTo(at(-(halfWidth - 0.25), 0.6))).toBeCloseTo(0, 5)
    yield* story.hold(0, Pilot.Left, false)
    yield* story.tick(now.hit)
    expect(sparks()).toHaveLength(0)
  }).pipe(Effect.provide(graphics))
)

it.effect("shows one burst for a pilot collision and retires it as the ships separate", () =>
  Effect.gen(function* () {
    const { story, fragments, sparks, shift } = yield* open
    yield* story.tick(180)
    yield* story.press(0, Pilot.Boost)
    yield* story.tick(60)
    expect(fragments()).toHaveLength(0)
    for (let i = 0; i < 30 && !fragments().length; i++) yield* story.tick()
    expect(fragments()).toHaveLength(1)
    expect(sparks()).toHaveLength(0)
    yield* story.tick(2)
    expect(shift()).toBeGreaterThan(0)
    yield* story.tick(24)
    expect(fragments()).toHaveLength(0)
    expect(shift()).toBe(0)
  }).pipe(Effect.provide(graphics))
)

it.effect("keeps collision effects without camera shake under reduced motion", () =>
  Effect.gen(function* () {
    vi.stubGlobal("window", { ...window, matchMedia: () => ({ matches: true }) })
    const { story, fragments, sparks, shift } = yield* open
    yield* story.tick(180)
    yield* story.press(0, Pilot.Boost)
    yield* story.tick(60)
    for (let i = 0; i < 30 && !fragments().length; i++) yield* story.tick()
    expect(fragments()).toHaveLength(1)
    yield* story.tick(2)
    expect(shift()).toBe(0)

    yield* story.hold(0, Pilot.Left, true)
    for (let i = 0; i < 120 && !sparks().length; i++) yield* story.tick()
    expect(sparks()).toHaveLength(1)
    yield* story.tick(2)
    expect(shift()).toBe(0)
  }).pipe(Effect.provide(graphics))
)

it.effect("turns the strip lights on in the tunnel and off again at the exit", () =>
  Effect.gen(function* () {
    const { story, strips } = yield* open
    const intensity = () => {
      const light = strips()
      if (light._tag !== "Point") throw new Error("Expected a point light")
      return light.props.intensity
    }
    expect(intensity()).toBe(0)
    yield* story.tick(180 + 510)
    expect(intensity()).toBeGreaterThan(0)
    yield* story.tick(120)
    expect(intensity()).toBe(0)
  }).pipe(Effect.provide(graphics))
)

it.effect("keeps the camera and ship moving after the race clock stops", () =>
  Effect.gen(function* () {
    const { story, camera, pilot, flight } = yield* open
    for (let i = 0; i < 120 && !(yield* flight()).finished; i++) yield* story.tick(60)
    const result = yield* flight()
    expect(result.finished).toBe(true)
    // Match Run's results phase. The session is frozen, but display frames continue.
    yield* story.click(Page, page => page.pause)
    const clock = yield* story.look(Race, race => race.clock)
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    for (const reduced of [false, true]) {
      Object.assign(motion, { matches: reduced })
      const eye = spot(camera())
      const hull = spot(pilot()[0]!)
      for (let i = 0; i < 60; i++) {
        yield* story.tick()
        yield* story.display(1 / 60)
      }
      expect(spot(camera()).distanceTo(eye)).toBeGreaterThan(30)
      expect(spot(pilot()[0]!).distanceTo(hull)).toBeGreaterThan(30)
      expect(yield* flight()).toEqual(result)
      expect(yield* story.look(Race, race => race.clock)).toBe(clock)
    }
  }).pipe(Effect.provide(graphics))
)
