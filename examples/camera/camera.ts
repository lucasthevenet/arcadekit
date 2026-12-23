import { Schema } from "effect"
import { Input, Message, Scene } from "arcadekit"
import { Viewport, Camera2D } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"

export const surface = Viewport.make(960, 480)
export const park = Bounds2.make(Vec2.zero, Vec2.make(1920, 960))
export const map = Camera2D.minimap(park, Viewport.make(220, 110, 370, 350))
export const colors = ["#ff6443", "#60cbff"] as const
export function setup(split: boolean, zoom: number) {
  return Viewport.split(surface, split ? 2 : 1, 1, 6).map((viewport, i) => ({
    camera: Camera2D.make({ viewport, bounds: park, zoom, center: Vec2.make(440 + 900 * i, 465) }),
    at: Vec2.make(440 + 900 * i, 465), goal: Vec2.make(440 + 900 * i, 465), heading: 0, color: colors[i]!
  }))
}
export type Rover = ReturnType<typeof setup>[number]
export function travel(r: Rover) {
  const distance = Vec2.distance(r.at, r.goal)
  if (distance > 0) {
    r.heading = Vec2.angle(Vec2.subtract(r.goal, r.at))
    r.at = Vec2.lerp(r.at, r.goal, Math.min(1, 7 / distance))
  }
  r.camera = Camera2D.follow(r.camera, r.at, { deadZone: Vec2.make(48, 48), response: .14 })
}

const point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
/** A rover as plain data. Its camera is rebuilt from the center and the zoom, because a commit holds no classes. */
const rover = Schema.Struct({ at: point, goal: point, center: point, heading: Schema.Finite })
const trails = Schema.Struct({
  rovers: Schema.Array(rover), active: Schema.Int, zoom: Schema.Finite,
  /** Ticks into the current shake. It stops at `shaking`, when the camera is still. */
  shaken: Schema.Int
})
type Trails = typeof trails.Type

const shaking = 30

const data = ({ at, goal, heading, camera }: Rover) => ({
  at: { ...at }, goal: { ...goal }, center: { ...camera.center }, heading
})

const rovers = ({ rovers, zoom }: Trails): Rover[] => setup(rovers.length === 2, zoom).map((seat, i) => {
  const { center, ...was } = rovers[i]!
  return { ...seat, ...was, camera: Camera2D.make({ ...seat.camera, center }) }
})

/** The rovers of one commit, each with the camera it is seen through. The selected one's may be shaking. */
export const shown = (m: Trails) => rovers(m).map((r, i) =>
  i === m.active ? { ...r, camera: Camera2D.shake(r.camera, { amplitude: 14, duration: shaking, elapsed: m.shaken }) } : r)

/** Tap a trail to drive there, or the map to send the selected rover farther away. */
export const Pad = Input.actions("trails", {
  tap: Input.button([Input.press({ surface: true })]),
  x: Input.axis([Input.pointer("x", { surface: true })]),
  y: Input.axis([Input.pointer("y", { surface: true })])
})
export class Split extends Message.make("Split") {}
export class Shake extends Message.make("Shake") {}
export class Zoom extends Message.make("Zoom", { input: { zoom: Schema.Finite } }) {}

export const TwinTrails = Scene.local({ name: "TwinTrails", model: trails, messages: [Split, Shake, Zoom], input: Pad })

export const TwinTrailsLogic = TwinTrails.logic({
  init: () => ({ rovers: setup(true, 1).map(data), active: 0, zoom: 1, shaken: shaking }),
  update: {
    Split: $ => $.evolve({ rovers: was => setup(was.length === 1, $.model.zoom).map(data), active: 0 }),
    Shake: $ => $.evolve({ shaken: 0 }),
    Zoom: ($, { zoom }) => $.evolve({ zoom })
  },
  press: {
    tap($) {
      const { model, input } = $
      const tapped = Vec2.make((input.x + 1) / 2 * surface.width, (input.y + 1) / 2 * surface.height)
      const drive = (active: number, goal: Vec2.Vec2) => $.evolve({
        active, rovers: was => was.map((r, i) => i === active ? { ...r, goal: { ...goal } } : r)
      })
      if (Viewport.contains(map.viewport, tapped)) return drive(model.active, map.screenToWorld(tapped))
      const cameras = shown(model).map(r => r.camera)
      const index = cameras.findIndex(camera => Viewport.contains(camera.viewport, tapped))
      return index < 0 ? $ : drive(index, cameras[index]!.screenToWorld(tapped))
    }
  },
  step: $ => $.evolve({
    rovers: rovers($.model).map(r => {
      travel(r)
      return data(r)
    }),
    shaken: n => Math.min(shaking, n + 1)
  })
})
