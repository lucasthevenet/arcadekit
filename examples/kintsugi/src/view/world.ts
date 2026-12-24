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
import { createTape } from "./replay.ts"
import { TheatreLogic } from "./theatre.ts"

/** `lines` limits the height of the output. The tracer renders fewer pixels than that, by its scale. */
const tiers = {
  low: { scale: 0.42, sky: [1024, 512], lines: 720 },
  medium: { scale: 0.55, sky: [2048, 1024], lines: 900 },
  high: { scale: 0.75, sky: [4096, 2048], lines: 1080 },
  ultra: { scale: 1, sky: [4096, 2048], lines: 1440 }
} satisfies Record<string, Detail & { readonly lines: number }>

/** Lightning brighter than this is heard. */
const loud = 0.25

export interface Watchers {
  /** The pipelines are compiled and the next frame shows the lake. */
  readonly onReady?: () => void
  /** The device is there, but it cannot draw this. */
  readonly onFail?: (cause: unknown) => void
  /** Lightning was seen over a duel, 0 to 1 bright. */
  readonly onLightning?: (power: number) => void
}

/** Created once per page. It owns the ray tracer; Arcade Kit mounts and draws the view. */
export function createWorld({ onReady, onFail, onLightning }: Watchers = {}) {
  let picture: Settings["picture"] = "auto"
  const adaptive = Quality.adaptive({ scales: [0.38, 0.46, 0.55, 0.64, 0.72, 0.85], window: 20, budgetMs: 17.5 })
  let aspect = 16 / 9
  let camera: Camera | undefined
  let still: Shot | undefined
  let posing = false
  const tape = createTape()
  let replay: ReturnType<typeof tape.replay>
  const screen = createScreen({
    quality: () => picture === "auto" ? { scale: adaptive.resolution(), sky: tiers.high.sky } : tiers[picture],
    size(canvas) {
      aspect = Math.max(0.2, canvas.clientWidth / Math.max(1, canvas.clientHeight))
      const { lines } = tiers[picture === "auto" ? "high" : picture]
      const ratio = Math.min(window.devicePixelRatio || 1, 2, lines / Math.max(1, canvas.clientHeight))
      return [Math.max(1, Math.round(canvas.clientWidth * ratio)), Math.max(1, Math.round(canvas.clientHeight * ratio))]
    },
    ...onReady && { onReady },
    ...onFail && { onFail }
  })
  let film = createFilm()
  let before: DuelState | undefined
  let now: DuelState | undefined
  let began = 0
  let last = 0
  let match = ""
  let changed = false
  let storm = 0
  const view = screen.builder.scene(TheatreLogic).make({
    size: [1280, 720],
    view(h, lens) {
      // What the player sees, which a rollback may still correct.
      const duel = h.predicted.get(Duel)
      const time = performance.now() / 1000
      if (h.props.match !== match) {
        match = h.props.match
        changed = true
      }
      if (duel && duel !== now) {
        // The old duel may be seen once more after the match has changed, and an online one takes a moment to begin.
        if (!now || changed && duel.tick < 40 || duel.tick < now.tick - 60) {
          changed = false
          film = createFilm()
          tape.clear()
          began = time
          last = time
          before = duel
        } else {
          before = duel.tick > now.tick ? now : duel
        }
        now = duel
        tape.record(duel)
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
          camera = {
            ...still.camera, aperture: 0, bars: 0, eye: orbit(target, lens.yaw, lens.pitch, lens.distance), target, roll: 0, fov: 0.62
          }
          const cut = !posing
          posing = true
          screen.show({ ...still, camera, cut, step: 0, drops: [] }, {
            subject: String(current.tick), focus: lens.distance, aperture: lens.aperture
          })
        } else {
          const step = Math.min(0.1, time - last)
          // The result is written over the last blow, shown again and again.
          const comfort = { shake: Number(h.props.shake), flashes: Number(h.props.flashes) }
          const showing = replay !== undefined
          if (h.props.screen !== "results") replay = undefined
          else if (current.phase === "over") replay ??= tape.replay()
          const shot = replay ? replay(step, aspect, comfort) : film.shoot({
            duel: current, alpha: h.alpha, at, step, seconds: time - began, screen: h.props.screen, aspect
          }, comfort)
          const { lightning } = shot.mood
          if (h.props.screen === "duel" && lightning > loud && storm <= loud) onLightning?.(Math.min(1, lightning))
          storm = lightning
          still = { ...shot, cut: shot.cut || posing || showing !== (replay !== undefined) }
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
    sample: (ms: number) => adaptive.sample(ms)
  }
}
export type World = ReturnType<typeof createWorld>
