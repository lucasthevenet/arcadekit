import type { DuelState } from "../fight/model.ts"
import type { Screen } from "../game/menu.ts"
import type { Exposure } from "../render/photo.ts"
import type { Shot } from "../render/shot.ts"
import { between } from "../rig/moment.ts"
import { partIndex } from "../rig/parts.ts"
import { orbit } from "./camera.ts"
import { createFilm } from "./film.ts"
import { createTape } from "./replay.ts"

/** What the view knows when it draws a frame. */
export interface Frame {
  /** What the player sees of the duel, which a rollback may still correct. */
  readonly duel: DuelState | undefined
  /** The tick of the page, and how far the frame is on the way to it. They go on while the duel stands still. */
  readonly tick: number
  readonly alpha: number
  /** Seconds on any clock that never stops. */
  readonly time: number
  readonly aspect: number
  /** Another name is another match. */
  readonly match: string
  readonly screen: Screen
  readonly shake: boolean
  readonly flashes: boolean
  /** The camera of photo mode. */
  readonly lens: { readonly yaw: number; readonly pitch: number; readonly distance: number; readonly aperture: number }
}

/** What to show on it, and how to expose it if it is a photograph. */
export interface Picture {
  readonly shot: Shot
  readonly photo?: Exposure
}

/** Decides what a frame shows: the duel as it goes on, its last blow once more, or a photograph of either. */
export function createProjector() {
  const tape = createTape()
  let replay: ReturnType<typeof tape.replay>
  let film = createFilm()
  // The states of the last two ticks that were drawn, and the tick of the page that brought the newer one.
  let before: DuelState | undefined
  let now: DuelState | undefined
  let fresh = 0
  let match = ""
  let changed = false
  let began = 0
  let last = 0
  let still: Shot | undefined
  let posing = false

  function follow({ duel, match: name, tick, time }: Frame) {
    if (name !== match) {
      match = name
      changed = true
    }
    if (!duel || duel === now) return
    // The old duel may be seen once more after the match has changed, and an online one takes a moment to begin.
    if (!now || changed && duel.tick < 40 || duel.tick < now.tick - 60) {
      changed = false
      film = createFilm()
      began = time
      last = time
      before = duel
      fresh = tick
    } else if (duel.tick !== now.tick) {
      before = duel.tick > now.tick ? now : duel
      fresh = tick
    }
    now = duel
  }

  /** A photograph holds the moment: the pose, the water and the light stop, and only the camera moves. */
  function photograph(held: Shot, { yaw, pitch, distance, aperture }: Frame["lens"]): Picture {
    const [a, b] = held.bodies.map(body => body.frames[partIndex.pelvis!]!.at[0])
    const target = [(a! + b!) / 2, 1.05, 0] as const
    const camera = {
      ...held.camera, aperture: 0, bars: 0, eye: orbit(target, yaw, pitch, distance), target, roll: 0, fov: 0.62
    }
    return {
      shot: { ...held, camera, cut: !posing, step: 0, drops: [] },
      photo: { subject: String(held.seconds), focus: distance, aperture }
    }
  }

  return {
    /** Keep a confirmed tick for the replay of the last blow. */
    record: tape.record,
    show(frame: Frame): Picture | undefined {
      follow(frame)
      if (!now || !before) return undefined
      const { screen, aspect, time } = frame
      const passed = Math.min(0.1, time - last)
      last = time
      if (screen === "photo" && still) {
        const picture = photograph(still, frame.lens)
        posing = true
        return picture
      }
      const comfort = { shake: Number(frame.shake), flashes: Number(frame.flashes) }
      // The result is written over the last blow, shown again and again.
      const showing = replay !== undefined
      if (screen !== "results") replay = undefined
      else if (now.phase === "over") replay ??= tape.replay()
      // While the page ticks and the duel does not, it is paused: the last tick is complete, and nothing moves on.
      const held = frame.tick !== fresh
      const alpha = held ? 1 : frame.alpha
      // A frame may skip a tick or two. The place is always the one that belongs to `alpha` of the last tick.
      const at = between(before, now, 1 - (1 - alpha) / Math.max(1, now.tick - before.tick))
      const shot = replay ? replay(passed, aspect, comfort) : film.shoot({
        duel: now, alpha, at, step: held ? 0 : passed, seconds: time - began, screen, aspect
      }, comfort)
      still = { ...shot, cut: shot.cut || posing || showing !== (replay !== undefined) }
      posing = false
      return { shot: still }
    }
  }
}
