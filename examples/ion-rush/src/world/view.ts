import { Three } from "@arcadekit/three"
import { Quality } from "arcadekit/quality"
import { Effect } from "effect"
import * as T from "three"
import { type Craft, Race } from "../race/craft.ts"
import { boostSpeed, cruiseSpeed, impactTicks, Pilot } from "../race/pilot.ts"
import { Rival } from "../race/rival.ts"
import { length } from "../race/course.ts"
import { effects } from "./effects.ts"
import { createShip } from "./ship.ts"
import { frame, texture, track } from "./track.ts"
import { scenery, sky } from "./canyon.ts"

const palette = [0xd6ff12, 0xf83612, 0x09a6fc, 0xffad14, 0x9b57fa, 0xff375a]

function shadow() {
  const map = texture(128, 128, c => {
    const fade = c.createRadialGradient(64, 64, 5, 64, 64, 64)
    fade.addColorStop(0, "#050715ed")
    fade.addColorStop(0.6, "#070a17a8")
    fade.addColorStop(1, "#06071900")
    c.fillStyle = fade
    c.fillRect(0, 0, 128, 128)
  })
  return {
    material: new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
    geometry: new T.PlaneGeometry(6, 8).rotateX(-Math.PI / 2)
  }
}

const mix = (a: number, b: number, alpha: number) => a + alpha * (b - a)
const between = (a: Craft, b: Craft, alpha: number): Craft => ({
  distance: mix(a.distance, b.distance, alpha),
  x: mix(a.x, b.x, alpha),
  speed: mix(a.speed, b.speed, alpha)
})

// Created once per mount. Arcade Kit owns the renderer and reconciles keyed
// nodes. The application owns the geometry, textures and materials it supplies.
export function createWorld() {
  const particles = effects()
  const ships = palette.map((color, i) => createShip(color, i === 0))
  const { rocks, batches } = scenery()
  const staticParts = [rocks, ...track()]
  const horizon = sky(),
    shade = shadow()
  const haze = new T.FogExp2(0xf6c5a3, 0.0029)
  const quality = Quality.adaptive({ scales: [0.5, 0.7, 1], window: 18, budgetMs: 24 })
  const renderer = Three.configure({
    antialias: false,
    background: 0x0888a6,
    resolution: () =>
      quality.resolution() * Math.max(0.65, Math.min(1.35, (window.innerWidth * window.devicePixelRatio) / 1200)),
    beforeRender(scene, camera, device) {
      scene.fog = haze
      const { clientWidth, clientHeight } = device.domElement
      if (camera instanceof T.PerspectiveCamera && clientWidth && clientHeight) {
        camera.aspect = clientWidth / clientHeight
        camera.updateProjectionMatrix()
      }
    }
  })

  // Everything a craft shows, wherever it is on the track.
  function craft(h: Three.Draw, id: number, time: number, at: Craft, lean: number) {
    const pose = frame(at.distance)
    const rotation = pose.rotation
      .clone()
      .multiply(
        new T.Quaternion().setFromEuler(new T.Euler(0.018 * Math.sin(time * 5 + id), -lean * 0.18, -lean * 0.38))
      )
    return [
      h.mesh("shadow", shade.geometry, shade.material, {
        position: pose.at(at.x, 0.1).toArray(),
        quaternion: pose.rotation.toArray()
      }),
      h.group(
        "ship",
        {
          position: pose.at(at.x, 1.06 + 0.08 * Math.sin(time * 5 + id)).toArray(),
          quaternion: rotation.toArray()
        },
        ...ships[id]!.draw(h, at.speed / cruiseSpeed, time)
      )
    ]
  }
  const seconds = Effect.flatMap(Race, race => Effect.map(race.clock, ticks => ticks / 60))

  const rival = renderer.node(
    Rival,
    (h, { slot }) =>
    Effect.gen(function* () {
      const at = h.between(rival => rival.craft, between)
      const ahead = h.lerp(() => Effect.flatMap(Race, race => Effect.map(race.pilot, pilot => at.distance - pilot.distance)))
      const delta = ((ahead % length) + length) % length
      if (delta > 440 && delta < length - 8) return []
      return craft(h, slot + 1, yield* seconds, at, 0)
    })
  )
  const pilot = renderer.node(
    Pilot,
    (h) =>
    Effect.gen(function* () {
      const at = h.between(pilot => pilot.flight, between)
      return craft(h, 0, yield* seconds, at, h.lerp(pilot => Effect.map(pilot.flight, now => now.lean)))
    })
  )

  const view = renderer.node(Race, {
    size: [1440, 810],
    view: (h, race) =>
    Effect.gen(function* () {
      const { hit } = yield* race.pilot
      const { distance, x, speed } = h.between(race => race.pilot, between)
      const time = (yield* race.clock) / 60
      const f = frame(distance)
      const boost = Math.max(0, (speed - cruiseSpeed) / (boostSpeed - cruiseSpeed))
      const shake = hit / impactTicks
      const eye = f
        .at(0.84 * x + shake * 0.16 * Math.sin(time * 121), 4.55 + shake * 0.18 * Math.cos(time * 85))
        .addScaledVector(f.forward, -10.4)
      const target = frame(distance + 21).at(0.75 * x, 0.75)
      const camera = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, target, f.up))
      return [
        h.camera("chase", {
          position: eye.toArray(),
          quaternion: camera.toArray(),
          far: 1750,
          fov: 57 + speed * 0.045 + boost * 7 + (window.innerWidth < window.innerHeight ? 22 : 0)
        }),
        h.ambientLight("fill", { color: 0xd7e6ff, intensity: 1.6 }),
        h.directionalLight("sun", { position: [-45, 60, 25], color: 0xffedd7, intensity: 2.4 }),
        h.mesh("sky", horizon.geometry, horizon.material, { position: eye.toArray() }),
        ...staticParts.map((part, i) => h.mesh("part" + i, part.geometry, part.material)),
        ...batches.map(({ geometry, material, matrices }, i) =>
          h.instances("batch" + i, geometry, material, matrices.length, (matrix, j) => matrix.copy(matrices[j]!))
        ),
        ...h.nodes(rival),
        particles.draw(h, f, x, hit, boost, distance),
        ...h.nodes(pilot)
      ]
    })
  })

  function dispose() {
    particles.dispose()
    for (const ship of ships) ship.dispose()
    const resources = new Set<T.BufferGeometry | T.Material | T.Texture>()
    for (const { geometry, material } of [...staticParts, ...batches, horizon, shade]) {
      resources.add(geometry)
      resources.add(material)
      if ("map" in material && material.map instanceof T.Texture) resources.add(material.map)
    }
    for (const resource of resources) resource.dispose()
  }
  return { view, dispose, quality }
}
