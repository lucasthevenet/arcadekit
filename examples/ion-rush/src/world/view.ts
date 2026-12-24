import { Three } from "@arcadekit/three"
import { Quality } from "arcadekit/quality"
import * as T from "three"
import { boostSpeed, cruiseSpeed, impactTicks, RaceLogic } from "../race/race.ts"
import { length } from "../race/course.ts"
import { effects } from "./effects.ts"
import { createShip } from "./ship.ts"
import { canyonLight, groundLight, sunlight } from "./lighting.ts"
import { optics } from "./optics.ts"
import { frame, track } from "./track.ts"
import { scenery, sky } from "./canyon.ts"

const palette = [0xd6ff12, 0xf83612, 0x09a6fc, 0xffad14, 0x9b57fa, 0xff375a]

// Created once per mount. Arcade Kit owns the renderer and reconciles keyed
// nodes. The application owns the geometry, textures and materials it supplies.
export function createWorld({ floatTargets }: Quality.Capabilities) {
  const particles = effects()
  const ships = palette.map((color, i) => createShip(color, i === 0))
  const { rocks, batches } = scenery()
  const staticParts = [rocks, ...track()]
  const horizon = sky()
  const shade = groundLight()
  const sun = sunlight()
  // Three also needs a float framebuffer to prefilter the environment map.
  const environment = floatTargets ? canyonLight() : null
  const haze = new T.FogExp2(0xffc394, 0.0021)
  const quality = Quality.adaptive({ scales: [0.5, 0.7, 1], window: 18, budgetMs: 24 })
  let boost = 0
  const { panel, graph } = optics(floatTargets, quality.resolution, () => boost)
  const portrait = () => window.innerWidth < window.innerHeight
  const renderer = Three.configure({
    shadows: true,
    ...(environment && { environment }),
    graph,
    antialias: false,
    background: 0x0888a6,
    resolution() {
      const longEdge = Math.max(window.innerWidth, window.innerHeight) * window.devicePixelRatio
      return quality.resolution() * T.MathUtils.clamp(longEdge / 1200, 0.65, 1.35)
    },
    beforeRender(scene, camera, device) {
      scene.fog = haze
      scene.environmentIntensity = 0.82
      sun.aim(scene)
      const { clientWidth, clientHeight } = device.domElement
      if (camera instanceof T.PerspectiveCamera && clientWidth && clientHeight) {
        camera.aspect = clientWidth / clientHeight
        camera.updateProjectionMatrix()
      }
    }
  })

  const view = renderer.scene(RaceLogic).make({
    size: portrait() ? [810, 1440] : [1440, 810],
    view(h, m) {
      const d = h.lerp(s => s.distance),
        x = h.lerp(s => s.x)
      const time = m.ticks / 60,
        speed = h.lerp(s => s.speed)
      const f = frame(d)
      boost = Math.max(0, (speed - cruiseSpeed) / (boostSpeed - cruiseSpeed))
      const shake = m.hit / impactTicks
      const eye = f
        .at(
          (portrait() ? 0.96 : 0.84) * x + shake * 0.16 * Math.sin(time * 121),
          4.08 + shake * 0.18 * Math.cos(time * 85)
        )
        .addScaledVector(f.forward, -9.65)
      const target = frame(d + 21).at(0.75 * x, 0.75)
      const camera = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, target, f.up))

      function racer(id: number, progress: number, lane: number, power: number, lean: number) {
        const pose = frame(progress)
        const rotation = pose.rotation
          .clone()
          .multiply(
            new T.Quaternion().setFromEuler(
              new T.Euler(0.018 * Math.sin(time * 5 + id), -lean * 0.18, -lean * 0.38)
            )
          )
        return [
          h.mesh("shadow" + id, shade.geometry, shade.material, {
            position: pose.at(lane, 0.1).toArray(),
            quaternion: pose.rotation.toArray()
          }),
          h.group(
            "ship" + id,
            {
              position: pose.at(lane, 1.06 + 0.08 * Math.sin(time * 5 + id)).toArray(),
              quaternion: rotation.toArray()
            },
            ...ships[id]!.draw(h, power, time)
          )
        ]
      }
      return [
        h.camera("chase", {
          panel,
          near: 0.45,
          position: eye.toArray(),
          quaternion: camera.toArray(),
          far: 1750,
          fov: 57 + speed * 0.045 + boost * 7 + (portrait() ? 22 : 0)
        }),
        h.ambientLight("fill", { color: 0xb0cdff, intensity: floatTargets ? 1.24 : 2.4 }),
        h.directionalLight("sun", sun.follow(f.origin, f.forward, quality.resolution() < 0.7 ? 1024 : 2048)),
        h.mesh("sky", horizon.geometry, horizon.material, { position: eye.toArray() }),
        ...staticParts.map((part, i) =>
          h.mesh("part" + i, part.geometry, part.material, {
            castShadow: part === rocks,
            receiveShadow: part !== rocks
          })
        ),
        ...batches.map(({ geometry, material, matrices }, i) =>
          h.instances("batch" + i, geometry, material, matrices.length, (matrix, j) => matrix.copy(matrices[j]!), {
            castShadow: true,
            receiveShadow: true
          })
        ),
        ...m.rivals.flatMap((r, i) => {
          const delta = (((r.distance - d) % length) + length) % length
          if (delta > 440 && delta < length - 8) return []
          return racer(
            i + 1,
            h.lerp(s => s.rivals[i]!.distance),
            h.lerp(s => s.rivals[i]!.x),
            r.speed / cruiseSpeed,
            0
          )
        }),
        particles.draw(h, f, x, m.hit, boost, d),
        ...racer(
          0,
          d,
          x,
          speed / cruiseSpeed,
          h.lerp(s => s.lean)
        )
      ]
    }
  })

  function dispose() {
    environment?.dispose()
    particles.dispose()
    for (const ship of ships) ship.dispose()
    const resources = new Set<T.BufferGeometry | T.Material | T.Texture>()
    resources.add(horizon.map)
    for (const { geometry, material } of [...staticParts, ...batches, horizon, shade]) {
      resources.add(geometry)
      resources.add(material)
      if ("map" in material && material.map instanceof T.Texture) resources.add(material.map)
    }
    for (const resource of resources) resource.dispose()
  }
  return { view, dispose, quality }
}
