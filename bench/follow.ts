/**
 * What it costs to show a game of many nodes: with views that run on every frame, with nodes that follow the game, and
 * with one node that paints everything. Every unit is three nodes of the game and three shapes on the screen.
 */
import { performance } from "node:perf_hooks"
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Health extends Node.Service<Health>()("Health", {
  make: Effect.fnUntraced(function*() {
    const points = yield* Node.state(100)
    return { points: points.get }
  })
}) {}
class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fnUntraced(function*() {
    const aim = yield* Node2D.place({ x: 1, y: 0 }), fired = yield* Node.signal()
    yield* Node.process(aim.update(pose => ({ ...pose, angle: pose.angle + 0.01 })))
    return { fired }
  })
}) {}
class Unit extends Node.Service<Unit>()("Unit", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const place = yield* Node2D.place({ x, y: 0 }), health = yield* Health.add("Health")
    yield* Turret.add("Turret")
    yield* Node.process(place.update(pose => ({ ...pose, y: pose.y + 0.1 })))
    return { health: health.points, pose: place.get }
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*({ units }: { readonly units: number }) {
    const all = yield* Node.group("Units", Unit)
    for (let i = 0; i < units; i++) yield* all.spawn({ x: i })
    return { poses: Effect.flatMap(all.all, units => Effect.forEach(units, unit => unit.pose)) }
  })
}) {}
const Game = Node.simulation(Field)

const hull = { x: -1, y: -1, width: 2, height: 2, fill: "green" }, barrel = { x: 0, y: 0, width: 1, height: 0.2, fill: "black" }
const bar = (points: number) => ({ x: -1, y: -2, width: points / 50, height: 0.2, fill: "lime" })

// Today: a function per class, which runs for each node on every frame.
const TurretLook = Canvas.node(Turret, h => h.rect("barrel", barrel))
const UnitLook = Canvas.node(Unit, Effect.fnUntraced(function*(h, unit) {
  return [h.rect("hull", hull), h.rect("health", bar(yield* unit.health))]
}))
const FieldLook = Canvas.node(Field, { size: [640, 360] }, h => h.nodes(UnitLook, TurretLook))
class Plain extends Node.Service<Plain>()("Plain", {
  make: ({ units }: { readonly units: number }) => Session.add("Match", Session.local(Game, { props: { units } }))
}) {}
const PlainView = Browser.node(Plain, h => h.div())

// Nodes that follow, each with its shapes.
class TurretView extends Node.Service<TurretView>()("TurretView", {
  make: (_: Node.Observed<typeof Turret>) => Draw2D.Rect.add("Barrel", barrel)
}) {}
class UnitView extends Node.Service<UnitView>()("UnitView", {
  make: Effect.fnUntraced(function*(unit: Node.Observed<typeof Unit>) {
    yield* Draw2D.Rect.add("Hull", hull)
    yield* Draw2D.Rect.add("Health", { ...bar(0), width: Effect.map(unit.health, points => points / 50) })
    yield* Node.follow(Turret, TurretView)
  })
}) {}
class Following extends Node.Service<Following>()("Following", {
  make: Effect.fnUntraced(function*({ units }: { readonly units: number }) {
    const match = yield* Session.add("Match", Session.local(Game, { props: { units } }))
    yield* Node.follow(Unit, UnitView, { in: match })
  })
}) {}
const FollowingView = Browser.surface(Following, { size: [640, 360] })

// One node for all of them, by hand.
class FieldView extends Node.Service<FieldView>()("FieldView", {
  make: (field: Node.Observed<typeof Field>) => Canvas.paint(h => Effect.map(field.poses, poses =>
    h.paint("units", ctx => { for (const { x, y } of poses) ctx.fillRect(x - 1, y - 1, 2, 2) })))
}) {}
class Painted extends Node.Service<Painted>()("Painted", {
  make: Effect.fnUntraced(function*({ units }: { readonly units: number }) {
    const match = yield* Session.add("Match", Session.local(Game, { props: { units } }))
    yield* Node.follow(Field, FieldView, { in: match })
  })
}) {}
const PaintedView = Browser.surface(Painted, { size: [640, 360] })

const median = (times: number[]) => times.sort((a, b) => a - b)[times.length >> 1]!
/** A tick of the page and the first frame after it, and a second frame of the same tick. */
const measure = (open: Effect.Effect<Story.Local<any>, never, any>, view: unknown) => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const before = performance.now(), story = yield* open
  yield* story.tick()
  const made = performance.now() - before, ticks: number[] = [], first: number[] = [], second: number[] = []
  for (let i = 0; i < 160; i++) {
    const a = performance.now()
    yield* story.tick()
    const b = performance.now()
    story.paint(view as never, { alpha: 0.3 })
    const c = performance.now()
    story.paint(view as never, { alpha: 0.6 })
    const d = performance.now()
    if (i >= 60) ticks.push(b - a), first.push(c - b), second.push(d - c)
  }
  return [made, median(ticks), median(first), median(second)].map(ms => ms.toFixed(2)).join("\t")
})).pipe(Effect.provide(Canvas.layer)) as Effect.Effect<string>)

console.log("game nodes  shown by        made ms  tick ms  frame ms  next frame ms")
for (const units of [100, 300, 1000]) {
  const nodes = units * 3 + 2, props = { units }
  console.log(`${nodes}\tnothing   \t${(await measure(Story.run(PlainView, { props }), { type: "", paint: () => [] }))}`)
  console.log(`${nodes}\tviews     \t${(await measure(Story.run(PlainView, { props }), FieldLook))}`)
  console.log(`${nodes}\tnodes     \t${(await measure(Story.run(FollowingView, { props }), FollowingView))}`)
  console.log(`${nodes}\tone node  \t${(await measure(Story.run(PaintedView, { props }), PaintedView))}`)
}
