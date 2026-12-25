import { describe, expect, it } from "@effect/vitest"
import { frame, type Surface } from "vgpu"
import { begin } from "../../src/fight/rules.ts"
import { enough } from "../../src/render/photo.ts"
import { Renderer } from "../../src/render/renderer.ts"
import type { Shot } from "../../src/render/shot.ts"
import { createFilm } from "../../src/view/film.ts"
import { cuts, darkroom } from "./darkroom.ts"

const duel = { ...begin({ looks: [0, 1], cpu: [null, null], training: false, quick: true }), phase: "fight" as const }
const screen = [1280, 720] as const
const surface = { size: screen } as unknown as Surface
const large = { scale: 0.85, sky: [4096, 2048] } as const
const lens = { subject: "1", focus: 3, aperture: 0.01 }

async function studio() {
  const room = await darkroom()
  const renderer = new Renderer(room.gpu, large)
  await renderer.ready
  const film = createFilm()
  let tick = 0
  const shoot = (hz = 60) => {
    tick += 60 / hz
    return film.shoot({
      duel: { ...duel, tick, phaseTick: tick }, alpha: 0, at: [{ x: -0.6, y: 0 }, { x: 0.6, y: 0 }], step: 1 / hz,
      seconds: tick / 60
    })
  }
  /** Draw a frame, and tell what it took. */
  const draw = async (shot: Shot, photo?: typeof lens) => {
    room.take()
    frame(room.gpu, open => renderer.render(open, shot, surface, photo))
    // The uniforms of a pass are sent together, a moment later.
    await Promise.resolve()
    return room.take()
  }
  return { ...room, renderer, shoot, draw }
}
type Taken = Awaited<ReturnType<Awaited<ReturnType<typeof studio>>["draw"]>>

/** The length of the step that the lake takes. `ripples.wgsl` reads it behind the damping and the spread. */
const rippled = ({ writes }: Taken) => writes.flatMap(sent => sent.flatMap((_, i) =>
  Math.abs(sent[i]! - 0.992) < 1e-6 && Math.abs(sent[i + 1]! - 0.42) < 1e-6 ? [sent[i + 3]!] : []))

describe("the renderer", () => {
  it("keeps the settled picture when only the traced size changes", async () => {
    const { draw, shoot, renderer, size } = await studio()
    expect(cuts(await draw(shoot()), screen)).toBe(true)
    expect(cuts(await draw(shoot()), screen)).toBe(false)
    renderer.quality = { ...large, scale: 0.5 }
    expect(cuts(await draw(shoot()), screen)).toBe(false)
    expect(size("traced")).toEqual([640, 360])
  })

  it("moves the lake in time, on any display", async () => {
    const { draw, shoot } = await studio()
    for (const hz of [30, 60, 120, 144]) {
      await draw(shoot(hz))
      const [step] = rippled(await draw(shoot(hz)))
      expect(step! * hz).toBeCloseTo(60, 3)
    }
  })

  it("paints a smaller sky as soon as the picture setting asks for one", async () => {
    const { draw, shoot, renderer, size } = await studio()
    await draw(shoot())
    const usual = (await draw(shoot())).passes
    renderer.quality = { ...large, sky: [1024, 512] }
    expect((await draw(shoot())).passes).toBeGreaterThan(usual)
    expect(size("sky")).toEqual([1024, 512])
    expect((await draw(shoot())).passes).toBe(usual)
  })

  it("draws the strokes of both hands on a display of 240 Hz, and ends the last one", async () => {
    const { draw, shoot } = await studio()
    // A hand leaves up to 750 points in an Art. The number tells the end of a stroke from everything else.
    const stroke = (tip: number) => ({
      gold: true, seed: 1, width: 0.1,
      points: Array.from({ length: 750 }, (_, i) => ({ at: [i === 749 ? tip : 10 + i / 749, 1, 0] as const, age: 0 }))
    })
    const { writes } = await draw({ ...shoot(), ribbons: [stroke(1001), stroke(1002)] })
    const points = writes.find(sent => sent.includes(1001))!
    const [first, second] = [points.indexOf(1001), points.indexOf(1002)]
    const [floats, name] = [12, 6]
    expect([points[first + name], points[second + name], points[second + floats + name]]).toEqual([1, 2, 0])
  })

  it("gives back everything it made, also what it made for a photograph", async () => {
    const { draw, shoot, renderer, held } = await studio()
    const still = shoot()
    for (let i = 0; i < 50 && !renderer.exposed; i++) await draw(still, lens)
    expect(renderer.exposed).toBeGreaterThan(0)
    expect(held()).toContain("scene")
    expect(held().length).toBeGreaterThan(20)
    renderer.dispose()
    expect(held()).toEqual([])
    expect(renderer.live).toBe(false)
  })

  it("rests once a photograph is finished, and gives its memory back after it", { timeout: 30_000 }, async () => {
    const { draw, shoot, renderer, size } = await studio()
    const still = shoot()
    for (let i = 0; i < 50 && !renderer.exposed; i++) await draw(still, lens)
    expect([size("photo0"), size("photo1")]).toEqual([screen, screen])
    while (renderer.exposed < enough) expect((await draw(still, lens)).passes).toBeGreaterThan(0)
    expect((await draw(still, lens)).passes).toBe(0)
    // Another lens is another photograph.
    expect((await draw(still, { ...lens, aperture: 0.02 })).passes).toBeGreaterThan(0)
    expect(renderer.exposed).toBe(1)
    await draw(shoot())
    expect([size("photo0"), size("photo1")]).toEqual([[8, 8], [8, 8]])
  })
})
