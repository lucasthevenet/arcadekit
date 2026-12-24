import { Three } from "@arcadekit/three"
import { Quality } from "arcadekit/quality"
import * as T from "three"
import { boostSpeed, cruiseSpeed, impactTicks, RaceLogic } from "../race/race.ts"
import { length } from "../race/course.ts"
import { effects } from "./effects.ts"
import { flyover } from "./flyover.ts"
import { canyonLight, groundLight, sunlight } from "./lighting.ts"
import { optics } from "./optics.ts"
import { drawingSize } from "./resolution.ts"
import { createShip } from "./ship.ts"
import { frame, track } from "./track.ts"
import { tunnelStart, tunnelEnd } from "./tunnel.ts"
import { scenery } from "./canyon.ts"
import { sky } from "./sky.ts"
import { raceCamera } from "./camera.ts"

const palette = [0xd6ff12, 0xf83612, 0x09a6fc, 0xffad14, 0x9b57fa, 0xff375a]

// Created once per mount. Arcade Kit owns the renderer and reconciles keyed
// nodes. The application owns the geometry, textures and materials it supplies.
export function createWorld({ floatTargets, webgpu }: Quality.Capabilities) {
  const particles = effects()
  const squadron = flyover()
  const ships = palette.map((color, i) => createShip(color, i === 0))
  const { rocks, batches } = scenery()
  const staticParts = [rocks, ...track()]
  const horizon = sky(webgpu)
  const shade = groundLight()
  const sun = sunlight()
  // Three also needs a float framebuffer to prefilter the environment map.
  const environment = floatTargets ? canyonLight() : null
  const haze = new T.FogExp2(0xffc394, 0.0021)
  const quality = Quality.adaptive({ scales: [0.5, 0.7, 1], window: 24, budgetMs: 24 })
  const renderSize = (width: number, height: number) =>
    drawingSize(width, height, window.devicePixelRatio, quality.resolution())
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  let boost = 0,
    enclosure = 0
  const { panel, graph } = optics(floatTargets, quality.resolution, () => boost)
  const portrait = () => window.innerWidth < window.innerHeight
  const renderer = Three.configure({
    shadows: true,
    ...(environment && { environment }),
    graph,
    antialias: false,
    background: 0x0888a6,
    beforeRender(scene, camera, device) {
      scene.fog = haze
      scene.environmentIntensity = 0.88 - 0.6 * enclosure
      sun.aim(scene)
      // CSS owns the viewport. Size the GPU buffers to its current bounds
      // before the render graph reads them, including after a rotation.
      const canvas = device.domElement
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight || !(camera instanceof T.PerspectiveCamera)) return
      const [width, height] = renderSize(clientWidth, clientHeight)
      if (canvas.width !== width || canvas.height !== height) device.setSize(width, height, false)
      camera.aspect = clientWidth / clientHeight
      camera.updateProjectionMatrix()
    }
  })

  const view = renderer.scene(RaceLogic).make({
    size: renderSize(window.innerWidth, window.innerHeight),
    view(h, m) {
      const d = h.lerp(s => s.distance),
        x = h.lerp(s => s.x)
      const time = h.lerp(s => s.ticks) / 60,
        speed = h.lerp(s => s.speed)
      const f = frame(d)
      const lap = d % length
      enclosure =
        T.MathUtils.smoothstep(lap, tunnelStart - 10, tunnelStart + 14) *
        (1 - T.MathUtils.smoothstep(lap, tunnelEnd - 14, tunnelEnd + 10))
      boost = Math.max(0, (speed - cruiseSpeed) / (boostSpeed - cruiseSpeed))
      // Keep a pile-up from stacking several camera kicks. The player is
      // always the first racer in a contact pair.
      let shake = m.hit / impactTicks
      for (const contact of m.contacts) {
        if (contact.a === 0) shake = Math.max(shake, 0.55 * contact.strength * (contact.ticks / impactTicks) ** 2)
      }
      const lean = h.lerp(s => s.lean)
      const camera = raceCamera(f, {
        d,
        x,
        time,
        speed,
        boost,
        lean,
        shake,
        narrow: portrait(),
        reducedMotion: reducedMotion.matches
      })

      function racer(id: number, progress: number, lane: number, power: number, lean: number) {
        const pose = frame(progress)
        const height = 1.06 + 0.08 * Math.sin(time * 5 + id)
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
              position: pose.at(lane, height).toArray(),
              quaternion: rotation.toArray()
            },
            ...ships[id]!.draw(h, power, time)
          ),
          ...m.contacts
            .filter(contact => contact.a === id && contact.ticks > 0)
            .map(contact => particles.contact(h, pose, lane, height, contact))
        ]
      }
      return [
        h.camera("chase", { panel, near: 0.45, far: 1900, ...camera }),
        h.ambientLight("fill", { color: 0xb0cdff, intensity: floatTargets ? 1.24 : 2.4 }),
        h.directionalLight("sun", sun.follow(f.origin, f.forward, quality.resolution() < 0.7 ? 1024 : 2048)),
        h.pointLight("tunnel-strips", {
          color: 0x41cfff,
          position: f
            .at(x - 2, 6)
            .addScaledVector(f.forward, 1.6)
            .toArray(),
          intensity: enclosure * (124 + 20 * Math.cos(((lap - tunnelStart) * Math.PI) / 6))
        }),
        h.mesh("sky", horizon.geometry, horizon.material, { position: camera.position }),
        ...squadron.draw(h, time),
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
        ...racer(0, d, x, speed / cruiseSpeed, lean)
      ]
    }
  })

  function dispose() {
    environment?.dispose()
    particles.dispose()
    squadron.dispose()
    for (const ship of ships) ship.dispose()
    const resources = new Set<T.BufferGeometry | T.Material | T.Texture>()
    horizon.dispose()
    for (const { geometry, material } of [...staticParts, ...batches, shade]) {
      resources.add(geometry)
      resources.add(material)
      if ("map" in material && material.map instanceof T.Texture) resources.add(material.map)
    }
    for (const resource of resources) resource.dispose()
  }
  return { view, dispose, quality }
}
