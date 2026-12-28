import * as T from "three"
import { laps, length } from "../race/course.ts"
import { frame } from "./track.ts"
import { tunnelLight } from "./tunnel.ts"

interface Shot {
  d: number
  x: number
  time: number
  speed: number
  boost: number
  lean: number
  narrow: boolean
  reducedMotion: boolean
}

export function raceCamera(f: ReturnType<typeof frame>, shot: Shot) {
  const { d, x, time, speed, boost, lean, narrow, reducedMotion } = shot
  // Arc around the starting grid, settling into chase before the lights
  // change. Blend viewing directions so the distant apex can't pull the
  // camera away from the pilot at the beginning of the shot.
  const ready = reducedMotion ? 1 : T.MathUtils.smootherstep(time, -3, -0.35)
  const angle = (ready - 1) * (narrow ? 0.45 : 0.715)
  const radius = T.MathUtils.lerp(narrow ? 10.8 : 7.35, 9.2, ready)
  const eye = f
    .at((narrow ? 0.96 : 0.84) * x + radius * Math.sin(angle), 2.84 + 0.93 * ready)
    .addScaledVector(f.forward, -radius * Math.cos(angle))
  const chase = frame(d + 21)
    .at(0.75 * x, 0.76)
    .sub(eye)
    .normalize()
  const aim = f.at(x, 1.89).sub(eye).normalize().lerp(chase, ready)
  const camera = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, aim.add(eye), f.up))
  if (!reducedMotion) camera.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), -0.04 * lean))

  return {
    eye,
    rotation: camera,
    fov: 49 + 8 * ready + speed * 0.045 + boost * 7 + (narrow ? 22 : 0)
  }
}

// The camera sweeps behind the pilot, staying inside the gate supports and
// dipping under the tunnel lights. Its path follows the same bank as the road.
export function paradeCamera(distance: number, x: number, width: number, height: number, reducedMotion = false) {
  // Match the results card, which grows wider on small landscape screens.
  const aspect = width / height
  const narrow = aspect <= 4 / 5
  const compact = !narrow && width <= 880
  const road = frame(distance)
  // Pull back to reveal the road, then close in from the other side.
  // Reduced motion keeps a steady trailing view while the ship flies on.
  const phase = (distance - laps * length) / 135
  const pullback = reducedMotion ? 0.6 : (1 - Math.cos(phase * 1.7)) / 2
  const angle = reducedMotion ? -0.35 : -0.83 * Math.cos(phase + 0.4)
  const radius = (compact ? 8.2 : 6.7) + 4.6 * pullback
  const altitude = 6.7 + 1.3 * pullback - 1.4 * tunnelLight(distance % length)
  const offset = T.MathUtils.clamp(x + radius * Math.sin(angle), -8.5, 8.5)
  // Keep the same orbit radius when the pilot finishes against a rail.
  const behind = Math.sqrt(radius ** 2 - (offset - x) ** 2)
  const eye = road.at(offset, altitude).addScaledVector(road.forward, -behind)
  const hero = road.at(x, 1.06)
  const rotation = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, hero, road.up))

  // Move the optical centre away from the results panel. Convert screen
  // fractions to angles in the camera's local axes so the framing survives
  // a change of aspect ratio anywhere on the circuit.
  const tangent = narrow ? Math.max(1.26, 0.66 / aspect) : Math.max(0.51, 0.93 / aspect)
  const pitch = narrow ? -Math.atan(0.48 * tangent) : 0
  const yaw = narrow ? 0 : Math.atan((compact ? 0.38 : 0.32) * aspect * tangent)
  rotation.multiply(new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, 0)))
  return { eye, rotation, fov: T.MathUtils.radToDeg(2 * Math.atan(tangent)) }
}
