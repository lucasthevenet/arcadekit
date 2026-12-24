import * as T from "three"
import { frame } from "./track.ts"

interface Shot {
  d: number
  x: number
  time: number
  speed: number
  boost: number
  lean: number
  shake: number
  narrow: boolean
  reducedMotion: boolean
}

export function raceCamera(f: ReturnType<typeof frame>, shot: Shot) {
  const { d, x, time, speed, boost, lean, narrow, reducedMotion } = shot
  const shake = reducedMotion ? 0 : shot.shake
  // Arc around the starting grid, settling into chase before the lights
  // change. Blend viewing directions so the distant apex can't pull the
  // camera away from the pilot at the beginning of the shot.
  const ready = reducedMotion ? 1 : T.MathUtils.smootherstep(time, -3, -0.35)
  const angle = (ready - 1) * (narrow ? 0.45 : 0.715)
  const radius = T.MathUtils.lerp(narrow ? 10.8 : 7.35, 9.2, ready)
  const eye = f
    .at(
      (narrow ? 0.96 : 0.84) * x + radius * Math.sin(angle) + shake * 0.16 * Math.sin(time * 121),
      2.84 + 0.93 * ready + shake * 0.18 * Math.cos(time * 85)
    )
    .addScaledVector(f.forward, -radius * Math.cos(angle))
  const chase = frame(d + 21)
    .at(0.75 * x, 0.76)
    .sub(eye)
    .normalize()
  const aim = f.at(x, 1.89).sub(eye).normalize().lerp(chase, ready)
  const camera = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, aim.add(eye), f.up))
  if (!reducedMotion) camera.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), -0.04 * lean))

  return {
    position: eye.toArray(),
    quaternion: camera.toArray(),
    fov: 49 + 8 * ready + speed * 0.045 + boost * 7 + (narrow ? 22 : 0)
  }
}
