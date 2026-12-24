import { Cause, Effect } from "effect"
import { Scene } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, WebAudio } from "arcadekit/browser"
import { begin } from "../fight/rules.ts"
import type { Action, DuelState, Fighter, Phase } from "../fight/model.ts"
import { createScreen } from "../render/screen.ts"
import type { Shot } from "../render/shot.ts"
import { partIndex } from "../rig/parts.ts"
import { createFilm } from "../view/film.ts"

/**
 * A page for looking at frozen moments of the game. `scripts/shot.mjs` drives it. The query says what to show:
 *
 * a, b         action and frame of each fighter, such as `kick:9`. Earlier frames are played first, so cloth has moved.
 * ax, bx, ay, by   where they stand. The defaults are -0.75 and 0.75, on the ground.
 * solo         0 or 1 shows one fighter alone at the centre
 * looks        `0,1` picks the sculptures
 * round, phase, tick   set the stage, the phase and the phase's tick
 * orbit        `yaw,pitch,distance` in degrees and metres looks at the centre, or at `focus`
 * focus        name of a piece to look at, such as `head`. It belongs to fighter `solo` or 0.
 * eye, at, fov  a free camera
 * crack, gold, hole, heat   a wound on the chest
 * photo        `focus,aperture` in metres shows the path traced photograph instead
 * t            seconds on the clock
 * scale        traced pixels per output pixel
 */
type Query = URLSearchParams
const lab = { drawn: 0, error: "", live: false, go: (next: string) => show(new URLSearchParams(next)) }
Object.assign(window, { lab })

let query: Query
let film: ReturnType<typeof createFilm>
let frozen: Shot | undefined
const number = (key: string, fallback: number) => (query.has(key) ? Number(query.get(key)) : fallback)
const triple = (key: string) => query.get(key)?.split(",").map(Number) as [number, number, number] | undefined
function show(next: Query) {
  query = next
  film = createFilm()
  frozen = undefined
  lab.drawn = 0
}
show(new URLSearchParams(location.search))

const screen = createScreen({
  quality: () => ({ scale: number("scale", 1), sky: [2048, 1024] }),
  size: canvas => [Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight)],
  onFail(cause) {
    lab.error += String(cause) + "\n"
  },
  onError(error) {
    lab.error += String(error) + "\n"
    console.error(error)
  }
})

const doing = (key: string): [Action, number] => {
  const [action = "idle", frame = "20"] = (query.get(key) ?? "").split(":")
  return [(action || "idle") as Action, Number(frame)]
}
function stateAt(ago: number): DuelState {
  const looks = (query.get("looks") ?? "0,1").split(",").map(Number) as [0 | 1, 0 | 1]
  const base = begin({ looks, cpu: [null, null], training: false, quick: true })
  const solo = query.has("solo") ? number("solo", 0) : -1
  const fighter = (seat: 0 | 1): Fighter => {
    const key = seat ? "b" : "a"
    const [action, frame] = doing(key)
    const early = ago > frame
    const away = solo >= 0 && solo !== seat
    return {
      ...base.fighters[seat], action: early ? "idle" : action, frame: early ? 100 - ago : frame - ago, turn: early ? 0 : 1,
      x: away ? 60 : number(key + "x", solo >= 0 ? 0 : seat ? 0.75 : -0.75), y: number(key + "y", 0)
    }
  }
  const tick = 1000 - ago
  return {
    ...base, tick, phase: (query.get("phase") ?? "fight") as Phase, phaseTick: Math.max(0, number("tick", 600) - ago),
    round: number("round", 1), fighters: [fighter(0), fighter(1)]
  }
}
/** Play the last second up to the moment, then hold it still. */
function compose(): Shot {
  const seconds = number("t", 10)
  let shot: Shot | undefined
  for (let ago = 60; ago >= 0; ago--) {
    const duel = stateAt(ago)
    const at = duel.fighters.map(f => ({ x: f.x, y: f.y })) as [{ x: number; y: number }, { x: number; y: number }]
    shot = film.shoot({ duel, alpha: 1, at, step: 1 / 60, seconds: seconds - ago / 60 })
  }
  let camera = shot!.camera
  const focus = query.get("focus")
  const orbit = triple("orbit")
  const who = query.has("solo") ? number("solo", 0) : 0
  const centre = focus ? shot!.bodies[who]!.frames[partIndex[focus]!]!.at : ([0, 1.0, 0] as const)
  if (orbit) {
    const [yaw, pitch, distance] = [orbit[0] * Math.PI / 180, orbit[1] * Math.PI / 180, orbit[2]]
    camera = {
      ...camera, target: centre,
      eye: [
        centre[0] + distance * Math.sin(yaw) * Math.cos(pitch), Math.max(0.06, centre[1] + distance * Math.sin(pitch)),
        centre[2] + distance * Math.cos(yaw) * Math.cos(pitch)
      ]
    }
  }
  camera = {
    ...camera, eye: triple("eye") ?? camera.eye, target: triple("at") ?? camera.target,
    fov: query.has("fov") ? number("fov", 36) * Math.PI / 180 : camera.fov
  }
  const wound = {
    part: 2, at: [0.05, 0.16, 0.10] as const, radius: 0.14, gold: number("gold", 0), heat: number("heat", 0), hole: number("hole", 0)
  }
  const bodies = query.has("crack")
    ? shot!.bodies.map(body => ({ ...body, wounds: [...body.wounds, wound] }))
    : shot!.bodies
  return { ...shot!, camera, bodies }
}

function photograph() {
  const [focus = 4, aperture = 0.01] = query.get("photo")?.split(",").map(Number) ?? []
  return query.has("photo") ? { subject: "lab", focus, aperture } : undefined
}

const Lab = Scene.local({ name: "Lab" })
const view = screen.builder.scene(Lab.logic({})).make({
  size: [1280, 720],
  view(h) {
    lab.live = screen.live
    if (screen.live) {
      frozen ??= compose()
      const first = lab.drawn++ === 0
      screen.show({ ...frozen, cut: first, drops: lab.drawn < 4 ? frozen.drops : [] }, photograph())
      // A photograph counts its paths, so a script waits for the exposure and not for the frames.
      if (query.has("photo")) lab.drawn = Math.max(1, screen.exposed)
    }
    return [h.effect("present", screen.present.shader, screen.present.bindings)]
  }
})
const app = document.getElementById("app")!
const play = Effect.gen(function* () {
  const handle = yield* Browser.attach(view, app)
  yield* Browser.drive(handle, app)
}).pipe(
  Effect.scoped,
  Effect.provide([Asset.layer(), WebAudio.layer()]),
  Effect.catchCause(cause => Effect.sync(() => {
    lab.error += Cause.pretty(cause)
    console.error(cause)
  }))
)
Effect.runFork(play)
