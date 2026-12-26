import { Context, Effect, Layer } from "effect"
import * as T from "three"
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"
import { Draw3D, Three } from "@arcadekit/three"
import { Node, Node3D, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Body } from "arcadekit/physics/3d"
import { board, count, DominoRun, DominoRunGame, size } from "./dominoes.ts"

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

/** What every tile shares. The program that draws them owns it. */
export class Pieces extends Context.Service<Pieces>()("Pieces", {
  make: Effect.acquireRelease(Effect.sync(pieces), made => Effect.sync(made.dispose))
}) {
  static readonly layer = Layer.effect(Pieces, Pieces.make)
}

class TilesView extends Node.Service<TilesView>()("TilesView", {
  make: Effect.fnUntraced(function*({ tiles }: Node.Observed<typeof DominoRun>) {
    const { geometry, materials } = yield* Pieces
    yield* Three.paint(h => Effect.map(tiles, rows => rows.map(({ order, pose }) => {
      const color = Math.floor(order.index * materials.length / count)
      return h.mesh("tile" + order.index, geometry, materials[color]!, {
        position: Vec3.toTuple(pose), quaternion: Quat.toTuple(Body.rotation(pose)), castShadow: true, receiveShadow: true
      })
    })))
  })
}) {}

/** It looks at the board from the side or from above. */
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*({ overhead }: { readonly overhead: Node.Reading<boolean> }) {
    yield* Node3D.bind(Effect.map(overhead, above => above ? { x: 0, y: 0.8, z: 0.001 } : { x: 0.14, y: 0.5, z: 0.67 }))
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 0.32, far: 2, lookAt: [0, 0.007, 0] })
  })
}) {}

/**
 * The page: the run, and where this machine looks at it from. No tick of the game depends on that, so the page keeps it
 * and turning the table never reaches the physics.
 */
export class DominoPage extends Node.Service<DominoPage>()("DominoPage", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Session.local(DominoRunGame))
    const overhead = yield* Node.state(false)
    yield* Eye.add("Eye", { overhead: overhead.get })
    yield* Three.paint(h => [
      h.ambientLight("sky", { intensity: 1.8 }),
      h.directionalLight("sun", { position: [-0.2, 0.4, 0.23], intensity: 2.15, castShadow: true, shadowSize: 1024 }),
      h.box("base", {
        position: [0, -board.y / 2, 0], scale: Vec3.toTuple(board), color: 0x235163, lit: true, receiveShadow: true
      }),
      ...[-1, 1].map(sign => h.box("trim" + sign, {
        position: [0, -0.007, sign * board.z / 2], scale: [board.x, 0.002, 0.0004], color: 0x77aca5
      }))
    ])
    yield* Node.follow(DominoRun, TilesView, { in: match })
    return { match, overhead: overhead.get, turn: overhead.update(above => !above) }
  })
}) {}

export const boardView = Browser.surface(DominoPage, { size: [1080, 540] })

/** What draws the board. */
export const renderer = Three.configure({
  background: 0x113546, antialias: true, shadows: true,
  beforeRender(stage) {
    // The props of a light do not say how far its shadow reaches, and the usual reach is far too wide for a small board.
    const { shadow } = stage.getObjectByName("sun") as T.DirectionalLight
    if (shadow.normalBias) return
    shadow.normalBias = 0.0008
    Object.assign(shadow.camera, { left: -0.34, right: 0.34, top: 0.3, bottom: -0.3, near: 0.03, far: 1.4 })
    shadow.camera.updateProjectionMatrix()
  }
}).layer
