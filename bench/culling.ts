/**
 * What a frame of a page costs when a part of its nodes is in view, with 1000 units of three game nodes and three shapes
 * each. `everything` asks for all of them. `bound` and `fixed` go by the sizes of the shapes, of which one is bound to the
 * game or none is, and `bounds` goes by a box of each unit.
 */
import { performance } from "node:perf_hooks"
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"

class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.gen(function*() {
    const aim = yield* Node2D.place({ x: 1, y: 0 })
    yield* Node.process(aim.update(pose => ({ ...pose, angle: pose.angle + 0.01 })))
  })
}) {}
class Unit extends Node.Service<Unit>()("Unit", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const place = yield* Node2D.place({ x, y: 0 }), health = yield* Node.state(100)
    yield* Turret.add("Turret")
    yield* Node.process(place.update(pose => ({ ...pose, y: pose.y + 0.01 })))
    return { health: health.get }
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    const units = yield* Node.group("Units", Unit)
    for (let i = 0; i < 1000; i++) yield* units.spawn({ x: i })
  })
}) {}

const around = Bounds2.make(Vec2.make(-3, -3), Vec2.make(3, 3))
class TurretView extends Node.Service<TurretView>()("TurretView", {
  make: (_: Node.Observed<typeof Turret>) => Draw2D.Rect.add("Barrel", { x: 0, y: 0, width: 1, height: 0.2, fill: "black" })
}) {}
const looks = ["everything", "bound", "fixed", "bounds"] as const
type Look = typeof looks[number]
const PageView = (look: Look, from: number) => {
  class UnitView extends Node.Service<UnitView>()("UnitView", {
    make: Effect.fnUntraced(function*(unit: Node.Observed<typeof Unit>) {
      if (look === "bounds") yield* Draw2D.bounds(around)
      yield* Draw2D.Rect.add("Hull", { x: -1, y: -1, width: 2, height: 2, fill: "green" })
      yield* Draw2D.Rect.add("Health", { x: -1, y: -2, width: look === "fixed" ? 2 : Effect.map(unit.health, points => points / 50), height: 0.2, fill: "lime" })
      yield* Node.follow(Turret, TurretView)
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      if (look === "everything") yield* Draw2D.bounds("everywhere")
      const match = yield* Session.add("Match", Node.simulation(Field))
      yield* Node.follow(Unit, UnitView, { in: match })
      yield* Node.box("Eye", Node2D.place({ x: from, y: 0 }), Draw2D.Camera.add("Camera"))
    })
  }) {}
  return Browser.surface(Page, { size: [1200, 360] })
}

const median = (times: number[]) => times.sort((a, b) => a - b)[times.length >> 1]!
const measure = (look: Look, from: number) => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const view = PageView(look, from), story = yield* Story.run(view), frames: number[] = []
  for (let i = 0; i < 160; i++) {
    yield* story.tick()
    const start = performance.now()
    story.paint(view, { alpha: 0.3 })
    if (i >= 60) frames.push(performance.now() - start)
  }
  return median(frames)
})).pipe(Effect.provide(Canvas.layer)) as Effect.Effect<number>)

console.log(`in view\t${looks.map(look => look.padEnd(10)).join("\t")}\t(ms for a frame)`)
for (const [name, from] of [["all", 500], ["a tenth", -500], ["none", -5000]] as const) {
  const times: number[] = []
  // The best of three, because other programs of a computer only make it slower.
  for (const look of looks) times.push(Math.min(await measure(look, from), await measure(look, from), await measure(look, from)))
  console.log(`${name}\t${times.map(ms => ms.toFixed(2).padEnd(10)).join("\t")}`)
}
