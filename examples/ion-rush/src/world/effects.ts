import type { Three } from "@arcadekit/three"
import { Particles } from "arcadekit/particles"
import * as T from "three"
import { halfWidth } from "../race/course.ts"
import { impactTicks, type Contact } from "../race/contacts.ts"
import type { frame } from "./track.ts"

// Pre-sample a short impact burst. Indexing by the simulation's remaining
// hit time keeps the sparks in sync through skipped frames, pause and restart.
function burst() {
  const emitter = Particles.make({
    capacity: 48,
    seed: 7,
    lifetime: [8, impactTicks],
    speed: [0.055, 0.4],
    direction: 0.55,
    spread: 1.9,
    gravity: { x: 0, y: -0.022 },
    size: [0.065, 0.005]
  })
  const row: Particles.Quad = { x: 0, y: 0, width: 0, height: 0, rotation: 0, alpha: 0, tint: 0 }
  emitter.burst({ x: 0, y: 0 }, 48)
  return Array.from({ length: impactTicks }, (_, age) => {
    const transforms = Array.from({ length: emitter.count }, (_, i) => {
      emitter.write(row, i)
      return new T.Matrix4()
        .makeRotationX(-row.rotation * 0.3)
        .scale(new T.Vector3(row.width, row.height, row.width * 13))
        .setPosition(row.x, Math.abs(row.y), age * (0.11 + (0.21 * (i % 7)) / 7))
    })
    emitter.step()
    return transforms
  })
}

// A glancing collision sprays hot fragments in both directions. Wind carries
// them aft (+Z) as they fall. Orient each streak along its current velocity.
function contactBurst() {
  const axis = new T.Vector3(0, 0, 1)
  return Array.from({ length: impactTicks }, (_, age) => {
    const t = age + 1
    const fade = 1 - age / impactTicks
    return Array.from({ length: 22 }, (_, i) => {
      const angle = i * Math.PI * (3 - Math.sqrt(5))
      const speed = 0.075 + 0.11 * Math.sin(i * 4.6) ** 2
      const vx = speed * Math.cos(angle)
      const vy = speed * Math.sin(angle) + 0.09
      const vz = 0.08 + (i % 7) * 0.024
      const position = new T.Vector3(vx * t, vy * t - 0.005 * t * t, vz * t)
      const direction = new T.Vector3(vx, vy - 0.01 * t, vz)
      const width = 0.046 * fade
      const scale = new T.Vector3(width, width, 1.8 * direction.length() * fade)
      return new T.Matrix4().compose(
        position,
        new T.Quaternion().setFromUnitVectors(axis, direction.normalize()),
        scale
      )
    })
  })
}

export function effects() {
  const sparks = burst()
  const fragments = contactBurst()
  const box = new T.BoxGeometry()
  const glow = new T.MeshBasicMaterial({
    color: 0xffb23c,
    blending: T.AdditiveBlending,
    transparent: true,
    depthWrite: false
  })
  const hot = glow.clone()
  hot.color.setRGB(3.6, 1.45, 0.21)
  const mist = new T.MeshBasicMaterial({
    color: 0x57cfff,
    blending: T.AdditiveBlending,
    transparent: true,
    opacity: 0.32,
    depthWrite: false
  })
  const velocity = new T.Vector3()
  const streaks = Array.from({ length: 60 }, (_, i) => ({
    x: Math.sin(i * 42.2) * 10,
    y: Math.cos(i * 42.2) * 6 + 4,
    offset: (i * 103) % 61
  }))
  function draw(
    h: Three.Draw,
    pose: ReturnType<typeof frame>,
    lane: number,
    hit: number,
    boost: number,
    distance: number
  ) {
    const transforms = sparks[impactTicks - hit]
    const side = Math.sign(lane)
    return h.group(
      "effects",
      { position: pose.origin.toArray(), quaternion: pose.rotation.toArray() },
      ...(transforms
        ? [
            h.instances("sparks", box, glow, transforms.length, (matrix, i) => matrix.copy(transforms[i]!), {
              position: [side * (halfWidth - 0.25), 0.6, 0],
              scale: [-side, 1, 1]
            })
          ]
        : []),
      ...(boost > 0.1
        ? [
            h.instances("air", box, mist, streaks.length, (matrix, i) => {
              const s = streaks[i]!
              matrix
                .makeScale(0.023, 0.023, boost * 6)
                .setPosition(velocity.set(s.x + lane, s.y, ((s.offset + distance) % 61) - 54))
            })
          ]
        : [])
    )
  }
  return {
    draw,
    contact(h: Three.Draw, pose: ReturnType<typeof frame>, lane: number, height: number, hit: Contact) {
      const transforms = fragments[impactTicks - hit.ticks]!
      const origin = pose.at(lane + hit.offsetX, height + 0.08).addScaledVector(pose.forward, hit.offsetD)
      return h.instances(
        `contact-${hit.a}-${hit.b}`,
        box,
        hot,
        transforms.length,
        (matrix, i) => matrix.copy(transforms[i]!),
        {
          position: origin.toArray(),
          quaternion: pose.rotation.toArray(),
          scale: 0.58 + 0.42 * hit.strength
        }
      )
    },
    dispose() {
      box.dispose()
      glow.dispose()
      hot.dispose()
      mist.dispose()
    }
  }
}
