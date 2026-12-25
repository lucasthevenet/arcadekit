import { describe, expect, it } from "@effect/vitest"
import { Tick } from "arcadekit"
import { Effect } from "effect"
import type { DuelState } from "../src/fight/model.ts"
import { aim } from "../src/render/aim.ts"
import type { Shot } from "../src/render/shot.ts"
import { casts } from "../src/rig/casts.ts"
import { place, type V3 } from "../src/rig/math.ts"
import { between } from "../src/rig/moment.ts"
import { partIndex } from "../src/rig/parts.ts"
import { createFilm } from "../src/view/film.ts"
import { createProjector, type Frame } from "../src/view/projector.ts"
import { bout } from "./bout.ts"
import { enter, hall, type Hall } from "./dojo.ts"

const lens = { yaw: 0.35, pitch: -0.03, distance: 3.6, aperture: 0.012 }
const pelvis = (shot: Shot, seat: 0 | 1) => shot.bodies[seat]!.frames[partIndex.pelvis!]!.at[0]
const middle = (shot: Shot) => (pelvis(shot, 0) + pelvis(shot, 1)) / 2

/** A display that shows a duel. `play` runs one tick of it, and a page whose duel is paused leaves that out. */
function display(duel: () => DuelState, play: () => void) {
  const projector = createProjector()
  const clock = Tick.driver(Tick.fixed(60))
  let time = 1000
  let tick = 0
  let before = duel()
  clock.advance(time)
  return {
    projector,
    frame(ms: number, over: Partial<Frame> & { readonly paused?: boolean } = {}) {
      time += ms
      const { steps, alpha } = clock.advance(time)
      for (let i = 0; i < steps; i++) {
        tick++
        before = duel()
        if (!over.paused) play()
      }
      return projector.show({
        duel: duel(), at: between(before, duel(), alpha), tick, alpha, time: time / 1000, aspect: 16 / 9, match: "1", screen: "duel", shake: true,
        flashes: true, lens, ...over
      })!
    }
  }
}
const watch = (h: Hall) => display(h.state, () => h.story.tick())
/** Everything about the fighters and the camera, to a millionth of a millimetre. */
const pose = ({ bodies, camera }: Shot) =>
  JSON.stringify([bodies, camera], (_, value) => typeof value === "number" ? Number(value.toFixed(9)) : value)
const times = <A>(count: number, make: (i: number) => A) => Array.from({ length: count }, (_, i) => make(i))

describe("a fighter who walks", () => {
  for (const [name, ms] of [
    ["40 frames a second", () => 25], ["50 frames a second", () => 20], ["60 frames a second", () => 1000 / 60],
    ["60 uneven frames a second", (i: number) => 1000 / 60 + (i % 2 ? 0.9 : -0.9)], ["144 frames a second", () => 1000 / 144]
  ] as const) {
    it.effect(`moves evenly at ${name}`, () => Effect.gen(function* () {
      const h = hall(yield* enter())
      h.move(0, 1)
      h.story.tick(12)
      const { frame } = watch(h)
      let before = pelvis(frame(1000 / 60).shot, 0)
      for (let i = 0; i < 24; i++) {
        const passed = ms(i)
        const now = pelvis(frame(passed).shot, 0)
        // The first frames have only one tick to show.
        if (i > 3) expect((now - before) / passed * 1000 / 60).toBeCloseTo(h.fighter(0).vx, 4)
        before = now
      }
    }))
  }
})

describe("a paused game", () => {
  it.effect("stands perfectly still, whatever the display does", () => Effect.gen(function* () {
    const h = hall(yield* enter())
    h.move(0, 1)
    const { frame } = watch(h)
    times(20, () => frame(1000 / 60))
    const held = times(200, () => frame(1000 / 144, { paused: true, screen: "pause" }).shot).slice(3)
    expect(new Set(held.map(pose)).size).toBe(1)
  }))

  it.effect("stops the camera even in the middle of a shake", () => Effect.gen(function* () {
    const h = hall(yield* enter())
    h.meet()
    const { frame } = watch(h)
    h.hold(0, "Heavy")
    const landed = () => h.heard("heavy").length > 0
    while (!landed()) frame(1000 / 60)
    times(3, () => frame(1000 / 60))
    const held = times(60, () => frame(1000 / 60, { paused: true, screen: "pause" }).shot).slice(2)
    expect(new Set(held.map(pose)).size).toBe(1)
  }))

  it.effect("throws nothing new into the air or the water", () => Effect.gen(function* () {
    const h = hall(yield* enter({ looks: [1, 0], training: true }))
    const { frame } = watch(h)
    h.hold(0, "Special")
    while (h.state().shots.length === 0) frame(1000 / 60)
    const flying = times(10, () => frame(1000 / 60).shot).at(-1)!
    expect(flying.drops.some(({ push }) => push < 0)).toBe(true)
    const thrown = ({ sparks }: Shot) => sparks!.gone + sparks!.bursts.length
    frame(1000 / 60, { paused: true })
    const count = thrown(flying)
    for (const shot of times(100, () => frame(1000 / 60, { paused: true, screen: "pause" }).shot)) {
      expect(thrown(shot)).toBe(count)
      for (const { push } of shot.drops) expect(Math.abs(push)).toBe(0)
    }
  }))
})

describe("a photograph", () => {
  const key = ({ shot, photo }: ReturnType<ReturnType<typeof watch>["frame"]>) => JSON.stringify([photo, shot.camera])

  it.effect("keeps one camera and one subject until somebody moves the lens", () => Effect.gen(function* () {
    const h = hall(yield* enter())
    h.move(0, 1)
    const { frame } = watch(h)
    times(20, () => frame(1000 / 60))
    const held = times(300, () => frame(1000 / 144, { paused: true, screen: "photo" }))
    expect(new Set(held.map(key)).size).toBe(1)
    const turned = frame(1000 / 144, { paused: true, screen: "photo", lens: { ...lens, yaw: 0.4 } })
    expect(key(turned)).not.toBe(key(held[0]!))
    expect(turned.photo!.subject).toBe(held[0]!.photo!.subject)
  }))

  it.effect("looks at the fighters it shows, although a match over the network goes on", () => Effect.gen(function* () {
    const h = hall(yield* enter())
    const { frame } = watch(h)
    times(5, () => frame(1000 / 60))
    h.move(0, -1)
    const taken = times(90, () => frame(1000 / 60, { screen: "photo" }))
    expect(new Set(taken.map(key)).size).toBe(1)
    expect(h.fighter(0).x).toBeLessThan(pelvis(taken[0]!.shot, 0) - 0.5)
    expect(taken.at(-1)!.shot.camera.target[0]).toBeCloseTo(middle(taken.at(-1)!.shot), 6)
  }))

  it("looks at the fighters of the replay when it is taken over the result", () => {
    const states = bout()
    let at = states.length - 400
    const { frame, projector } = display(() => states[at]!, () => {
      if (at < states.length - 1) projector.record(states[++at]!)
    })
    while (at < states.length - 1) frame(1000 / 60)
    for (let i = 0; i < 4; i++) {
      times(70, () => frame(1000 / 60, { screen: "results" }))
      const { shot, photo } = frame(1000 / 60, { screen: "photo" })
      expect(photo).toBeDefined()
      expect(shot.camera.target[0]).toBeCloseTo(middle(shot), 6)
    }
  })
})

describe("the title", () => {
  it("keeps the fighters under the name of the game through a whole match", { timeout: 60_000 }, () => {
    // The name ends 14.6 units from the top and 62.4 units from the left. The picture is 100 units wide.
    const name = { right: 0.624, bottom: 14.6 / 56.25 }
    const aspect = 16 / 9
    const film = createFilm()
    let highest = 0
    const hidden: string[] = []
    for (const duel of bout()) {
      const [a, b] = duel.fighters
      const { bodies, camera } = film.shoot({
        duel, alpha: 1, at: [a, b], step: 1 / 60, seconds: duel.tick / 60, screen: "title", aspect
      })
      const { point } = aim(camera, aspect)
      if (duel.phase !== "ready" && duel.phase !== "fight") continue
      highest = Math.max(highest, a.y, b.y)
      for (const { look, frames } of bodies) {
        for (const corner of corners(look)) {
          const [x, y] = point(place(frames[partIndex.head!]!, corner)).uv
          if (x < name.right && y < name.bottom) hidden.push(`tick ${duel.tick}: ${x.toFixed(2)}, ${y.toFixed(2)}`)
        }
      }
    }
    expect(highest).toBeGreaterThan(1.5)
    expect(hidden).toEqual([])
  })
})
/** The corners of the box around a head, with its crest. */
function corners(look: 0 | 1): V3[] {
  const { centre, half } = casts[look].boxes.head
  return times(8, i => [
    centre[0] + (i & 1 ? 1 : -1) * half[0], centre[1] + (i & 2 ? 1 : -1) * half[1], centre[2] + (i & 4 ? 1 : -1) * half[2]
  ])
}
