import { Effect, Schema } from "effect"
import * as T from "three"
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"
import { Three } from "@arcadekit/three"
import { Input, Scene } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import { Body } from "arcadekit/physics/3d"
import { board, count, DominoRunLogic, size, tiles } from "./dominoes.ts"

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

/** The page's button turns the table. No key does. */
export const Tripod = Input.actions("Tripod", { Turn: Input.button() })

/**
 * Where this machine looks from. No tick depends on it, so it is a local scene that the page places beside the board,
 * and turning it never reaches the physics.
 */
export const Camera = Scene.local({
  name: "Camera", input: Tripod, model: Schema.Struct({ overhead: Schema.Boolean }),
  shares: ({ model }) => model.overhead
})
export const CameraLogic = Camera.logic({
  init: () => ({ overhead: false }),
  on: { Turn: $ => $.evolve({ overhead: overhead => !overhead }) }
})

/** The board. The scope that opens it owns the mesh and the materials every tile shares. */
export const boardView = Effect.gen(function*() {
  const { geometry, materials } = yield* Effect.acquireRelease(
    Effect.sync(pieces), assets => Effect.sync(assets.dispose)
  )
  return Three.configure({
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
  }).scene(DominoRunLogic).make({
    size: [1080, 540],
    uses: [Camera],
    view(h) {
      const { world } = h
      return h.group("table",
        h.camera("eye", {
          projection: "orthographic", height: 0.32, far: 2,
          position: h.get(Camera) ? [0, 0.8, 0.001] : [0.14, 0.5, 0.67], lookAt: [0, 0.007, 0]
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
})
