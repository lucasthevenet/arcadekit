import { Effect, Stream } from "effect"
import * as T from "three"
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"
import { Three } from "@arcadekit/three"
import { Input } from "arcadekit"
import { BrowserHost } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Body } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { board, count, dominoes, Push, Restart, settings, size, tiles } from "./dominoes.ts"

// A single texture and beveled mesh serve the entire line of tiles.
function pieces() {
  const surface = document.createElement("canvas")
  surface.width = 128
  surface.height = 256
  const c = surface.getContext("2d")!
  c.fillStyle = "#ffffff"
  c.fillRect(0, 0, 128, 256)
  c.fillStyle = "#264455"
  c.fillRect(12, 126, 104, 4)
  for (const [x, y] of [[33, 33], [64, 64], [95, 95], [33, 161], [95, 161], [33, 223], [95, 223]] as const) {
    c.beginPath()
    c.arc(x, y, 10, 0, 2 * Math.PI)
    c.fill()
  }
  const map = new T.CanvasTexture(surface)
  map.colorSpace = T.SRGBColorSpace
  const geometry = new RoundedBoxGeometry(size.x, size.y, size.z, 2, 0.0017)
  // Only the two wide faces (±X) have pips. Sample plain white on the other faces.
  const uv = geometry.getAttribute("uv")
  for (let i = uv.count / 3; i < uv.count; i++) uv.setXY(i, 0, 0)
  const colors = [0xff7048, 0xffbc4d, 0xffe9ba, 0x47ceb2, 0x89c9fc, 0xbb9cfb, 0xff917c]
  const materials = colors.map(color => new T.MeshLambertMaterial({ color, map }))
  return {
    geometry, materials,
    dispose() {
      materials.forEach(material => material.dispose())
      geometry.dispose()
      map.dispose()
    }
  }
}

export const play = Effect.scoped(Effect.gen(function*() {
  const { scene } = yield* dominoes
  const { geometry, materials } = yield* Effect.acquireRelease(
    Effect.sync(pieces), assets => Effect.sync(assets.dispose)
  )
  let overhead = false
  const screen = Three.configure({
    background: 0x113546, antialias: true,
    beforeRender(stage, _, renderer) {
      renderer.shadowMap.enabled = true
      const sun = stage.getObjectByName("sun") as T.DirectionalLight
      if (sun.castShadow) return
      sun.castShadow = true
      sun.shadow.mapSize.set(1024, 1024)
      sun.shadow.normalBias = 0.0008
      Object.assign(sun.shadow.camera, { left: -0.34, right: 0.34, top: 0.3, bottom: -0.3, near: 0.03, far: 1.4 })
      sun.shadow.camera.updateProjectionMatrix()
      stage.traverse(object => {
        if (object instanceof T.Mesh) {
          object.castShadow = object.geometry === geometry
          object.receiveShadow = true
        }
      })
    }
  }).scene(scene).make({
    size: [1080, 540],
    triggers: [
      Input.press(Input.any(Input.key("Space"), Input.mouse(), Input.touch()), new Push()),
      Input.press(Input.key("KeyR"), new Restart())
    ],
    view(h, { world }) {
      return h.group("table",
        h.camera("eye", {
          projection: "orthographic", height: 0.32, far: 2,
          position: overhead ? [0, 0.8, 0.001] : [0.14, 0.5, 0.67], lookAt: [0, 0.007, 0]
        }),
        h.ambientLight("sky", { intensity: 1.8 }),
        h.directionalLight("sun", { position: [-0.2, 0.4, 0.23], intensity: 2.15 }),
        h.box("base", { position: [0, -board.y / 2, 0], scale: Vec3.toTuple(board), color: 0x235163, lit: true }),
        ...[-1, 1].map(sign => h.box("trim" + sign, {
          position: [0, -0.007, sign * board.z / 2], scale: [board.x, 0.002, 0.0004], color: 0x77aca5
        })),
        ...world.rows(tiles).map(({ order, pose }) => {
          const color = Math.floor(order.index * materials.length / count)
          return h.mesh("tile" + order.index, geometry, materials[color]!, {
            position: Vec3.toTuple(pose), quaternion: Quat.toTuple(Body.rotation(pose))
          })
        }))
    }
  })
  const canvas = document.querySelector("canvas")!
  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  const el = (id: string) => document.getElementById(id)!
  const push = document.querySelector<HTMLButtonElement>("#push")!
  const listeners = new AbortController()
  const signal = listeners.signal
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
  function send(action: Push | Restart) {
    canvas.focus({ preventScroll: true })
    Effect.runSync(host.send(action))
  }
  push.addEventListener("click", () => send(new Push()), { signal })
  el("reset").addEventListener("click", () => send(new Restart()), { signal })
  el("angle").addEventListener("click", () => {
    canvas.focus({ preventScroll: true })
    overhead = !overhead
    el("angle").textContent = overhead ? "Side view" : "Top view"
  }, { signal })
  yield* Effect.forkScoped(host.changes(s => s.model).pipe(Stream.runForEach(m => Effect.sync(() => {
    push.disabled = m.running
    push.textContent = m.fallen === count ? "Complete" : m.running ? "Running…" : "Push first tile"
    el("fallen").textContent = String(m.fallen)
    el("total").textContent = String(count)
    el("time").textContent = (m.elapsed / 60).toFixed(2)
    el("hits").textContent = String(m.impacts)
    el("progress").style.width = m.fallen / count * 100 + "%"
  }))))
  yield* host.awaitExit
})).pipe(Effect.provide(Rapier3D.layer(settings)))
