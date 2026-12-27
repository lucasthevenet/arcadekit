/** How the tanks look: nodes of the page that follow the nodes of the match. Nothing here is saved or rolled back. */
import { Effect } from "effect"
import { Node, Node2D, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { MatchScene, Shell, Tank, Tanks, Turret } from "./tanks.js"

export class TurretView extends Node.Service<TurretView>()("TurretView", {
  make: Effect.fnUntraced(function*(turret: Node.Observed<typeof Turret>) {
    // A flash that fades with the display. It belongs to the page alone, so a rollback cannot touch it.
    const flash = yield* Node.state(0), shots = yield* Node.state(0)
    yield* Node.connect(turret.fired, () => Effect.andThen(flash.set(1), shots.update(n => n + 1)))
    yield* Node.frame(seconds => flash.update(now => Math.max(0, now - seconds * 8)))
    yield* Draw2D.Rect.add("Barrel", { x: -0.4, y: -0.1, width: 1, height: 0.2, fill: "#333" })
    yield* Draw2D.Circle.add("Flash", { x: 0.7, y: 0, radius: 0.3, fill: "orange", opacity: flash.get })
    return { shots: shots.get, flash: flash.get }
  })
}) {}

export class TankView extends Node.Service<TankView>()("TankView", {
  make: Effect.fnUntraced(function*(tank: Node.Observed<typeof Tank>) {
    const blast = yield* Node.state(0)
    const whole = Effect.map(Node.leaving, gone => !gone)
    yield* Draw2D.Rect.add("Hull", { x: -0.8, y: -0.5, width: 1.6, height: 1, fill: "olive", visible: whole })
    yield* Draw2D.Rect.add("Health", {
      x: -0.8, y: -1, width: Effect.map(tank.health, points => points * 1.6 / 3), height: 0.15, fill: "lime", visible: whole
    })
    yield* Node.follow(Turret, TurretView)
    yield* Draw2D.Circle.add("Blast", { x: 0, y: 0, radius: blast.get, fill: "red", visible: Node.leaving })
    yield* Node.ending(Effect.gen(function*() {
      for (const size of [0.5, 1, 1.5]) {
        yield* blast.set(size)
        yield* Effect.sleep("100 millis")
      }
    }))
    return { player: tank.player, health: tank.health, blast: blast.get, leaving: Node.leaving }
  })
}) {}

export class ShellView extends Node.Service<ShellView>()("ShellView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Shell>) {
    yield* Canvas.paint(h => h.circle("shell", { x: 0, y: 0, radius: 0.15, fill: "black" }))
  })
}) {}

export class MatchView extends Node.Service<MatchView>()("MatchView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof MatchScene>) {
    yield* Node.follow(Tank, TankView)
    yield* Node.follow(Shell, ShellView)
    const middle = yield* CameraSpot.add("Middle")
    return middle
  })
}) {}

class CameraSpot extends Node.Service<CameraSpot>()("CameraSpot", {
  make: Effect.fnUntraced(function*() {
    yield* Node2D.place({ x: 0, y: 0 })
    yield* Draw2D.Camera.add("Camera", { zoom: 20 })
  })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*({ seats }: { readonly seats: Effect.Effect<number> }) {
    const match = yield* Session.add("Match", Tanks, { props: { crates: 0 }, playing: Effect.map(seats, count => Array.from({ length: count }, (_, seat) => Seat.Id.make(seat))) })
    yield* Node.follow(MatchScene, MatchView, { in: match })
    return { match }
  })
}) {}

export const PageView = Browser.surface(Page, { size: [640, 360] })
