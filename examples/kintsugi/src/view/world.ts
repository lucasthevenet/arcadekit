import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Quality } from "arcadekit/quality"
import { Duel } from "../fight/duel.ts"
import type { DuelState } from "../fight/model.ts"
import type { Settings } from "../game/game.ts"
import { TheatreLogic } from "../game/theatre.ts"
import type { Quality as Detail } from "../render/renderer.ts"
import { createScreen } from "../render/screen.ts"
import type { Camera } from "../render/shot.ts"
import type { Spot } from "../rig/moment.ts"
import { createProjector } from "./projector.ts"

/** `lines` limits the height of the output. The tracer renders fewer pixels than that, by its scale. */
const tiers = {
  low: { scale: 0.42, sky: [1024, 512], lines: 720 },
  medium: { scale: 0.55, sky: [2048, 1024], lines: 900 },
  high: { scale: 0.75, sky: [4096, 2048], lines: 1080 },
  ultra: { scale: 1, sky: [4096, 2048], lines: 1440 }
} satisfies Record<string, Detail & { readonly lines: number }>

/**
 * The scale of the `auto` setting. It is fed with the milliseconds that the graphics card worked on a frame, and not
 * with the time between two frames: that one is never shorter than the display allows, so it would never go up again.
 * The budget leaves the browser a part of the sixtieth of a second.
 */
const budget = { scales: [0.38, 0.46, 0.55, 0.64, 0.72, 0.85], window: 20, budgetMs: 14 }

/**
 * A whole sky is painted at once, four times as many points for the large one. A slow graphics card would stand still for
 * that, so `auto` paints it only after this many quick frames in a row.
 */
const proof = 60

interface Watchers {
  /** The pipelines are compiled and the next frame shows the lake. */
  readonly onReady?: () => void
  /** The device is there, but it cannot draw this. */
  readonly onFail?: (cause: unknown) => void
}

/** Created once per page. It owns the ray tracer; Arcade Kit mounts and draws the view. */
export function createWorld(watchers: Watchers = {}) {
  let picture: Settings["picture"] = "auto"
  const adaptive = Quality.adaptive(budget)
  let swift = 0
  /** The canvas in CSS pixels. */
  let size: readonly [number, number] = [1280, 720]
  const aspect = () => Math.max(0.2, size[0] / Math.max(1, size[1]))
  let camera: Camera | undefined
  const projector = createProjector()
  const screen = createScreen({
    ...watchers,
    quality: () => picture === "auto"
      ? { scale: adaptive.resolution(), sky: tiers[swift >= proof ? "high" : "medium"].sky }
      : tiers[picture],
    onCost(ms) {
      if (picture !== "auto") return
      adaptive.sample(ms)
      if (swift < proof) swift = ms < budget.budgetMs / 2 ? swift + 1 : 0
    },
    // The output has the pixels of the display, but no more than two for one of the page, and no more lines than that.
    resolution() {
      const { lines } = tiers[picture === "auto" ? "high" : picture]
      const ratio = window.devicePixelRatio || 1
      return Math.min(ratio, 2, lines / Math.max(1, size[1])) / ratio
    }
  })
  const view = screen.builder.scene(TheatreLogic).make({
    size: "fill",
    view(h, lens) {
      size = h.size
      const duel = h.predicted.get(Duel)
      // After a rollback a fighter glides on from where the player saw it, and in a pause it stands still.
      const spot = (seat: 0 | 1, last: Spot): Spot => ({
        x: h.predicted.lerp(Duel, ({ fighters }) => fighters[seat].x) ?? last.x,
        y: h.predicted.lerp(Duel, ({ fighters }) => fighters[seat].y) ?? last.y
      })
      const at = duel && [spot(0, duel.fighters[0]), spot(1, duel.fighters[1])] as const
      const frame = { ...h.props, duel, at, tick: h.tick, alpha: h.alpha, lens }
      screen.show(() => {
        const next = projector.show({ ...frame, time: performance.now() / 1000, aspect: aspect() })
        if (next) camera = next.shot.camera
        return next
      })
      return [h.effect("present", screen.present.shader, screen.present.bindings)]
    }
  })
  return {
    view,
    set picture(next: Settings["picture"]) {
      picture = next
    },
    /** Where a point of the fight is in the picture, from the top left in 0..1. */
    project(x: number, y: number): readonly [number, number] | undefined {
      if (!camera) return
      const { eye, target, fov } = camera
      const view = Camera3D.make({
        viewport: Viewport.make(aspect(), 1), eye: Vec3.make(...eye), target: Vec3.make(...target), near: 0.05, far: 100,
        projection: { kind: "perspective", fov }
      })
      const point = view.worldToScreen(Vec3.make(x, y, 0))
      return [point.x / aspect(), point.y]
    },
    /** Paths per pixel of the photograph so far, or 0 outside photo mode. */
    get exposed() {
      return screen.exposed
    },
    /** Keep a confirmed tick for the replay of the last blow. */
    record: (duel: DuelState) => projector.record(duel)
  }
}
export type World = ReturnType<typeof createWorld>
