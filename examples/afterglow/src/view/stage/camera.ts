/** Where the picture is taken from. Every shot is worked out from the race alone, so a paused race holds still. */
import { Matrix4, Quaternion, Vector3 } from "three"
import type { Three } from "@arcadekit/three"
import { Scalar, Vec3 } from "arcadekit/math"
import { handling } from "../../race/handling.ts"
import { frameAt, lift, sample, type Track } from "../../track/index.ts"
import { world } from "./lens.ts"

/** How one craft moves right now, already smoothed between two ticks. */
export interface Pose {
  readonly distance: number
  readonly offset: number
  readonly speed: number
  readonly slide: number
  readonly heat: number
  readonly scrape: number
}

const vector = ({ x, y, z }: Vec3.Vec3) => new Vector3(x, y, z)

/** Turn axes into the rotation that points -z forward. */
export function facing(forward: Vec3.Vec3, up: Vec3.Vec3) {
  const back = vector(forward).negate().normalize()
  const right = vector(up).cross(back).normalize()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, back.clone().cross(right), back))
}

function look(eye: Vec3.Vec3, at: Vec3.Vec3, up: Vec3.Vec3, fov: number, roll = 0): Three.Camera {
  const turn = facing(Vec3.subtract(at, eye), up).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll))
  return {
    panel: world, position: Vec3.toTuple(eye), quaternion: [turn.x, turn.y, turn.z, turn.w], fov, near: 0.4, far: 14_000
  }
}

/** Behind the player. The camera rides the road itself, so it leans, climbs and loops along with it. `shake` is 0 or 1. */
export function chase(track: Track, { distance, offset, speed, slide, heat, scrape }: Pose, seconds: number, shake: number): Three.Camera {
  const pace = speed / handling.cruise
  // The camera lags behind a slide. That follows from `slide` alone, so no earlier frame has to be kept.
  const across = offset * 0.93 - slide * 0.055
  const back = 9.2 + pace * 1.2 + heat * 1.6
  const rattle = (Math.abs(scrape) * 0.16 + heat * 0.035 + pace * 0.008) * shake
  const eye = lift(
    frameAt(track, distance - back), across + Math.sin(seconds * 71) * rattle, 3.5 + Math.sin(seconds * 93 + 1) * rattle
  )
  const ahead = lift(frameAt(track, distance + 26), offset * 0.8 + slide * 0.05, 1.1)
  const { up } = frameAt(track, distance - back * 0.5)
  return look(eye, ahead, up, 66 + pace * 10 + heat * 9, -slide * 0.0028)
}

/** The road is filmed in stretches of this many metres. The picture cuts whenever the craft enters the next one. */
const stretch = 640

/** Television coverage of one craft, for the title and the results. */
export function film(track: Track, { distance, offset }: Pose, seconds: number): Three.Camera {
  const scene = Math.floor(distance / stretch), into = distance - scene * stretch
  const subject = lift(frameAt(track, distance), offset, 0.8)
  switch (((scene % 3) + 3) % 3) {
    case 0: {
      // From beside the road, close enough to feel the field go by.
      const at = (scene + 0.62) * stretch
      const side = sample(track, track.bend, at) > 0 ? -1 : 1
      const eye = lift(frameAt(track, at), side * (sample(track, track.half, at) + 7), 9)
      const far = Vec3.distance(eye, subject)
      return look(eye, subject, Vec3.unitY, Scalar.clamp(4200 / (far + 20), 24, 64))
    }
    case 1: {
      // From just ahead, looking back over the nose and drifting around it.
      const swing = Scalar.lerp(-9, 9, into / stretch)
      const eye = lift(frameAt(track, distance + 17), Scalar.clamp(offset + swing, -11, 11), 4.6 + Math.sin(seconds * 0.7) * 0.5)
      return look(eye, lift(frameAt(track, distance - 6), offset, 0.4), frameAt(track, distance).up, 58)
    }
    default: {
      // From a helicopter that keeps up on the right.
      const frame = frameAt(track, distance - 30)
      const eye = Vec3.add(lift(frame, 46, 0), Vec3.make(0, 34 + Math.sin(seconds * 0.4) * 6, 0))
      return look(eye, lift(frameAt(track, distance + 20), offset * 0.5), Vec3.unitY, 46)
    }
  }
}
