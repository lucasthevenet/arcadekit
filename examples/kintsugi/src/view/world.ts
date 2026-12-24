import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Quality } from "arcadekit/quality"
import { Duel } from "../fight/duel.ts"
import type { DuelState } from "../fight/model.ts"
import type { Settings } from "../game/game.ts"
import { createScreen } from "../render/screen.ts"
import type { Quality as Detail } from "../render/renderer.ts"
import type { Camera, Shot } from "../render/shot.ts"
import { orbit } from "./camera.ts"
import { createFilm } from "./film.ts"
import { TheatreLogic } from "./theatre.ts"

const tiers = {
  low: { scale: 0.38, sky: [1024, 512] },
  medium: { scale: 0.55, sky: [2048, 1024] },
  high: { scale: 0.72, sky: [4096, 2048] },
  ultra: { scale: 1, sky: [4096, 2048] }
} satisfies Record<string, Detail>

/** Created once per page. It owns the ray tracer; Arcade Kit mounts and draws the view. */
export function createWorld() {
  let picture: Settings["picture"] = "auto"
  const adaptive = Quality.adaptive({ scales: [0.38, 0.46, 0.55, 0.64, 0.72, 0.85], window: 20, budgetMs: 17.5 })
  const listeners = new Set<() => void>()
  let aspect = 16 / 9
  let camera: Camera | undefined
  let still: Shot | undefined
  let posing = false
  const screen = createScreen({
    quality: () => picture === "auto" ? { scale: adaptive.resolution(), sky: tiers.high.sky } : tiers[picture],
    size(canvas) {
      aspect = Math.max(0.2, canvas.clientWidth / Math.max(1, canvas.clientHeight))
      // The output never needs more than 1440 lines; the tracer's own scale handles the rest.
      const ratio = Math.min(window.devicePixelRatio || 1, 2, 1440 / Math.max(1, canvas.clientHeight))
      return [Math.max(1, Math.round(canvas.clientWidth * ratio)), Math.max(1, Math.round(canvas.clientHeight * ratio))]
    },
    onReady: () => listeners.forEach(tell => tell())
  })
  let film = createFilm()
  let before: DuelState | undefined
  let now: DuelState | undefined
  let began = 0
  let last = 0
  const view = screen.builder.scene(TheatreLogic).make({
    size: [1280, 720],
    view(h, lens) {
      // What the player sees, which a rollback may still correct.
      const duel = h.predicted.get(Duel)
      const time = performance.now() / 1000
      if (duel && duel !== now) {
        // Time that runs backwards by more than a rollback is a new match, and a new film.
        if (!now || duel.tick < now.tick - 60) {
          film = createFilm()
          began = time
          last = time
          before = duel
        } else {
          before = duel.tick > now.tick ? now : duel
        }
        now = duel
      }
      if (now && before) {
        const [then, current] = [before, now]
        const spot = (seat: 0 | 1) => ({
          x: then.fighters[seat].x + (current.fighters[seat].x - then.fighters[seat].x) * h.alpha,
          y: then.fighters[seat].y + (current.fighters[seat].y - then.fighters[seat].y) * h.alpha
        })
        const at = [spot(0), spot(1)] as const
        if (h.props.screen === "photo" && still) {
          // A photograph holds the moment: the pose, the water and the light stop, and only the camera moves.
          const target = [(at[0].x + at[1].x) / 2, 1.05, 0] as const
          camera = { ...still.camera, eye: orbit(target, lens.yaw, lens.pitch, lens.distance), target, roll: 0, fov: 0.62 }
          const cut = !posing
          posing = true
          screen.show({ ...still, camera, cut, step: 0, drops: [] }, { subject: String(current.tick), focus: lens.distance, aperture: lens.aperture })
        } else {
          still = film.shoot({
            duel: current, alpha: h.alpha, at, step: Math.min(0.1, time - last), seconds: time - began, screen: h.props.screen, aspect
          })
          still = { ...still, cut: still.cut || posing }
          posing = false
          camera = still.camera
          screen.show(still)
        }
        last = time
      }
      return [h.effect("present", screen.present.shader, screen.present.bindings)]
    }
  })
  return {
    view,
    get live() {
      return screen.live
    },
    set picture(next: Settings["picture"]) {
      picture = next
    },
    /** Where a point of the fight is in the picture, from the top left in 0..1. */
    project(x: number, y: number): readonly [number, number] | undefined {
      if (!camera) return
      const { eye, target, fov } = camera
      const view = Camera3D.make({
        viewport: Viewport.make(aspect, 1), eye: Vec3.make(...eye), target: Vec3.make(...target), near: 0.05, far: 100,
        projection: { kind: "perspective", fov }
      })
      const point = view.worldToScreen(Vec3.make(x, y, 0))
      return [point.x / aspect, point.y]
    },
    /** Paths per pixel of the photograph so far, or 0 outside photo mode. */
    get exposed() {
      return screen.exposed
    },
    /** Tell the quality controller how long the last frame took. */
    sample: (ms: number) => adaptive.sample(ms),
    whenReady(tell: () => void) {
      if (screen.live) tell()
      else listeners.add(tell)
    }
  }
}
export type World = ReturnType<typeof createWorld>
