import * as V from "vgpu"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { DuelState } from "../../src/fight/model.ts"
import { begin } from "../../src/fight/rules.ts"
import { createWorld } from "../../src/view/world.ts"
import { cuts, darkroom } from "./darkroom.ts"

/** Arcade Kit's painter needs a canvas. Here the test makes the resources and runs the nodes, in the same order. */
interface Settings {
  readonly resolution: () => number
}
interface Resource {
  readonly make: (gpu: V.Gpu) => { dispose(): void }
}
type Run = (context: { frame: V.Frame; gpu: V.Gpu; surface: V.Surface; use: (resource: Resource) => unknown }) => void
const painter = vi.hoisted(() => ({ settings: undefined as Settings | undefined }))
vi.mock("@arcadekit/vgpu", () => ({
  Vgpu: {
    resource: (make: Resource["make"]): Resource => ({ make }),
    configure(settings: Settings) {
      painter.settings = settings
      return { scene: () => ({ make: (view: unknown) => view }) }
    }
  }
}))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const duel = { ...begin({ looks: [0, 1], cpu: [null, null], training: false, quick: true }), phase: "fight" as const }
const size: readonly [number, number] = [1000, 500]

/** A page on a display of 60 Hz, whose graphics card works for `cost` milliseconds on every frame. */
function page() {
  const log: string[] = []
  let time = 1000
  let tick = 0
  vi.spyOn(performance, "now").mockImplementation(() => time)
  const world = createWorld({ onReady: () => log.push("ready"), onFail: () => log.push("failed") })
  const scene = world.view as unknown as { readonly view: (h: unknown, lens: unknown) => readonly [Run, unknown] }
  const made = new Map<V.Gpu, ReturnType<Resource["make"]>>()
  return {
    log, world,
    /** Take a device away, and what was made on it first. */
    lose({ gpu }: Awaited<ReturnType<typeof darkroom>>) {
      made.get(gpu)!.dispose()
      gpu.dispose()
    },
    /** The last tick took both fighters `from` one place `to` another, in metres from their marks. The frame begins it. */
    async frame({ gpu }: Awaited<ReturnType<typeof darkroom>>, { cost = 0, screen = "duel", from = 0, to = 0, element = size } = {}) {
      tick++
      const [a, b] = duel.fighters
      const at = (x: number): DuelState => ({ ...duel, tick, fighters: [{ ...a, x: a.x + x }, { ...b, x: b.x + x }] })
      const then = at(from), now = at(to)
      const view = (alpha: number) => {
        const lerp = (_: unknown, read: (duel: DuelState) => number) => read(then) + alpha * (read(now) - read(then))
        return scene.view({
          props: { match: "1", screen, shake: true, flashes: true }, predicted: { get: () => now, lerp },
          tick, alpha, size: element, effect: () => undefined, frame: (_: string, run: Run) => run
        }, { yaw: 0, pitch: 0, distance: 3, aperture: 0 })
      }
      // Arcade Kit asks a view once when a tick is committed, and nothing is drawn then. The frame comes after it.
      view(1)
      const [run] = view(0)
      const drawn = time + cost
      let submitted = false
      // The queue answers for what it was given so far. Asked before the frame is submitted, it has nothing to wait for.
      gpu.gpu.queue.onSubmittedWorkDone = async () => {
        if (!submitted) return undefined
        for (let i = 0; i < 4; i++) await Promise.resolve()
        time = drawn
        return undefined
      }
      const open = V.frame(gpu)
      const use = (resource: Resource) => {
        if (!made.has(gpu)) made.set(gpu, resource.make(gpu))
        return made.get(gpu)
      }
      run({ frame: open, gpu, surface: { size } as unknown as V.Surface, use })
      submitted = true
      open.submit()
      // Let the queue report, then wait for the display.
      for (let i = 0; i < 12; i++) await Promise.resolve()
      time = 1000 + tick * 1000 / 60
    }
  }
}

describe("the automatic picture quality", () => {
  it("goes down on a slow graphics card, and up again on a display of 60 Hz once the card is fast enough", async () => {
    const card = await darkroom()
    const { frame, log } = page()
    while (!log.includes("ready")) {
      await frame(card)
      await new Promise(done => setTimeout(done))
    }
    const width = async (count: number, cost: number, screen = "duel") => {
      for (let i = 0; i < count; i++) await frame(card, { cost, screen })
      return card.size("traced")![0]
    }
    // The large sky is for a card that has shown it can take it.
    expect(card.size("sky")).toEqual([2048, 1024])
    expect(await width(200, 6)).toBe(850)
    expect(card.size("sky")).toEqual([4096, 2048])
    // A photograph takes long, and says nothing about the game.
    expect(await width(100, 40, "photo")).toBe(850)
    expect(await width(200, 30)).toBe(380)
    expect(await width(300, 6)).toBe(850)
  })

  it("does not take the speed of a plain picture for its own", async () => {
    const card = await darkroom()
    const { frame, log, world } = page()
    while (!log.includes("ready")) {
      await frame(card, { cost: 30 })
      await new Promise(done => setTimeout(done))
    }
    for (const [picture, cost, sky] of [["low", 5, [1024, 512]], ["auto", 30, [2048, 1024]]] as const) {
      world.picture = picture
      for (let i = 0; i < 100; i++) await frame(card, { cost })
      expect(card.size("sky")).toEqual(sky)
    }
  })
})

describe("a graphics card that is lost while the shaders compile", () => {
  it("does not fail the game, because another device takes over", async () => {
    const [first, second] = [await darkroom(), await darkroom()]
    const { frame, log, lose } = page()
    // The card goes at once, before a single pipeline is ready.
    const drawn = frame(first)
    lose(first)
    await drawn
    await vi.waitFor(async () => {
      await frame(second)
      expect(log).toContain("ready")
    })
    expect(log).toEqual(["ready"])
  })
})

describe("a cut of the camera", () => {
  it("reaches the picture, although the view was asked before without a frame", async () => {
    const card = await darkroom()
    const { frame, log } = page()
    while (!log.includes("ready")) {
      await frame(card)
      await new Promise(done => setTimeout(done))
    }
    const cut = async (screen: string) => {
      card.take()
      await frame(card, { screen })
      return cuts(card.take(), size)
    }
    await cut("duel")
    expect([await cut("duel"), await cut("title"), await cut("title")]).toEqual([false, true, false])
  })
})

describe("a frame between two ticks", () => {
  it("shows the fighters on their way, and not where the last tick put them", async () => {
    const card = await darkroom()
    const seen = async (step: { readonly from: number; readonly to: number }) => {
      const { frame, world } = page()
      for (let i = 0; i < 60; i++) await frame(card, step)
      return world.project(0, 1)![0]
    }
    const back = await seen({ from: -0.4, to: -0.4 })
    expect(await seen({ from: -0.4, to: 0 })).toBeCloseTo(back, 6)
    expect(await seen({ from: 0, to: 0 })).not.toBeCloseTo(back, 2)
  })
})

describe("the size of the output", () => {
  it("has the pixels of the display, up to the lines of the chosen quality", async () => {
    const card = await darkroom()
    const { frame, world } = page()
    const lines = async (display: number, height: number, picture: "auto" | "low" | "ultra") => {
      vi.stubGlobal("window", { devicePixelRatio: display })
      world.picture = picture
      await frame(card, { element: [height * 16 / 9, height] })
      return Math.round(height * display * painter.settings!.resolution())
    }
    expect(await lines(1, 700, "ultra")).toBe(700)
    expect(await lines(1.5, 700, "ultra")).toBe(1050)
    // A phone has more pixels than anybody can tell apart.
    expect(await lines(3, 400, "ultra")).toBe(800)
    expect(await lines(1, 2160, "ultra")).toBe(1440)
    expect(await lines(2, 1080, "auto")).toBe(1080)
    expect(await lines(2, 1080, "low")).toBe(720)
  })
})
