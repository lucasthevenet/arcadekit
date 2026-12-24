import { Three } from "@arcadekit/three"
import { Quality } from "arcadekit/quality"
import * as T from "three"
import { boostSpeed, cruiseSpeed, impactTicks, RaceLogic } from "../race/race.ts"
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

  const view = renderer.scene(RaceLogic).make({
    size: [1440, 810],
    view(h, m) {
      const d = h.lerp(s => s.distance),
        x = h.lerp(s => s.x)
      const time = m.ticks / 60,
        speed = h.lerp(s => s.speed)
      const f = frame(d)
      const boost = Math.max(0, (speed - cruiseSpeed) / (boostSpeed - cruiseSpeed))
      const shake = m.hit / impactTicks
      const eye = f
        .at(0.84 * x + shake * 0.16 * Math.sin(time * 121), 4.55 + shake * 0.18 * Math.cos(time * 85))
        .addScaledVector(f.forward, -10.4)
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
