/** What the types of cameras refuse. Checking the types is the test. */
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Bounds2, Vec2, Vec3 } from "arcadekit/math"
import { Draw3D } from "@arcadekit/three"

const limits = Bounds2.make(Vec2.zero, Vec2.one)
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const zoom = yield* Node.state(1)
    const camera = yield* Draw2D.Camera.add("Camera", {
      zoom: Node.between(zoom.get), limits: Effect.succeed(limits), smoothing: "200 millis", drag: { left: 0.2 }, offset: Vec2.zero, turns: true
    })
    yield* Draw2D.Camera.add("Plain", {})
    yield* Draw2D.Camera.add("Map", { limits, zoom: "fit" })
    // @ts-expect-error there is nothing to fit without limits
    yield* Draw2D.Camera.add("Lost", { zoom: "fit" })
    // @ts-expect-error the node that a camera is on says where it is
    yield* Draw2D.Camera.add("Placed", { position: Vec2.zero })
    // @ts-expect-error smoothing is a time
    yield* Draw2D.Camera.add("Smooth", { smoothing: true })

    const { min }: Bounds2.Bounds2 = yield* camera.visible
    // @ts-expect-error an answer cannot be changed
    min.x = 1
    const seen: Vec2.Vec2 = yield* camera.screenToWorld(yield* camera.worldToScreen(Vec2.zero))
    void seen
    // @ts-expect-error a point of the plane has no ray
    void camera.ray

    const eye = yield* Draw3D.Camera.add("Eye", { smoothing: zoom.get, offset: Vec2.zero, lookAt: [0, 0, 0] })
    // @ts-expect-error a camera in space has no limits
    yield* Draw3D.Camera.add("Bound", { limits })
    // @ts-expect-error a point of the surface is a line in space, so it needs a distance
    void eye.screenToWorld(Vec2.zero)
    // @ts-expect-error what is behind the camera is nowhere on the surface
    const point: Vec2.Vec2 = yield* eye.worldToScreen(Vec3.zero)
    void point
    // @ts-expect-error a part of the surface has a place and a size
    yield* Draw2D.viewport({ width: 10, height: 10 })
    // @ts-expect-error a camera is a node, and not something to paint
    yield* Canvas.paint(h => h.camera("view", camera))
  })
}) {}
void Browser.surface(Page, { size: [100, 100] })

class Ship extends Node.Service<Ship>()("Ship", {
  make: Effect.fnUntraced(function*() {
    yield* Node2D.place({ x: 0, y: 0 })
    yield* Draw2D.Camera.add("Camera", {})
  })
}) {}
// @ts-expect-error a game has no camera, only the page that shows it
void Session.run(Node.simulation(Ship))

class Squashed extends Node.Service<Squashed>()("Squashed", { make: () => Draw2D.item({ scale: 2 }) }) {}
void Browser.surface(Squashed, { size: [100, 100] })
// @ts-expect-error a scale is how a page draws a node, so no game has one and its bodies keep their shape
void Session.run(Node.simulation(Squashed))

class Beam extends Node.Service<Beam>()("Beam", {
  make: Effect.fnUntraced(function*() {
    // @ts-expect-error a node without a size sees no point
    const end: Vec2.Vec2 = yield* Node2D.toLocal(Vec2.zero)
    return { end }
  })
}) {}
// A game asks for it as a page does.
void Session.run(Node.simulation(Beam))
