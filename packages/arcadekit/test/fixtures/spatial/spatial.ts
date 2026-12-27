import { Effect, Schema } from "effect"
import { Input, Message, Node } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, Transform2D, World } from "arcadekit/ecs"
import { Bounds2, Mat3, Vec2 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"

export const size = [960, 480] as const
export const systems = [
  [153, 163, 101], [320, 348, 81], [474, 171, 121], [688, 326, 107], [837, 120, 72]
] as const
const { Local, Parent, local } = Transform2D
const Orbit = Component.struct("Orbit", { speed: Field.f64(), offset: Field.f64(), radius: Field.f64() })
const Center = Prefab.make("Center", { local: Local })
const Satellite = Prefab.make("Satellite", { local: Local, orbit: Orbit })
const point = Bounds2.point(Vec2.zero)

const radius = Schema.Finite.check(Schema.isBetween({ minimum: 25, maximum: 300 }))
const config = { paused: Schema.Boolean, radius, mode: Schema.Literals(["grid", "bvh"]) }
const Settings = Schema.Struct(config)
class Changed extends Message.make("Changed", config) {}
class Selected extends Message.make("Selected", { point: Vec2.schema }) {}
/** The satellites are where they are in this tick, so now is the time to look for them. */
class Moved extends Message.make("Moved") {}

/** The pointer over the chart. Holding it down drags the scanner along. */
export const Scanner = Input.actions("Survey", {
  X: Input.axis(),
  Y: Input.axis(),
  Drag: Input.button()
})
export const ScannerKeys = Input.bind(Scanner, {
  X: [Input.pointer("x")],
  Y: [Input.pointer("y")],
  Drag: [Input.pointerDown()]
})
/** The page's own controls: the index in use, the radius it searches and whether time runs. */
export class Configure extends Message.player("Survey.Configure", config) {}

const screenPoint = (x: number, y: number) => Vec2.make(size[0] * (1 + x) / 2, size[1] * (1 + y) / 2)
function orbitAt(orbit: Component.Data<typeof Orbit>, time: number) {
  const angle = orbit.offset + time * orbit.speed
  return local({ ...Vec2.scale(Vec2.fromAngle(angle), orbit.radius), angle })
}

/** How long the satellites have been moving. The world keeps it, because it is what their system reads. */
const Clock = Resource.make("Clock", Schema.Struct({ elapsed: Schema.Int, paused: Schema.Boolean }), () => ({
  elapsed: 0, paused: false
}))
const Revolve = System.define("Revolve", {
  phase: Phase.motion, query: Query.make({ read: { orbit: Orbit }, write: { at: Local } }), write: { clock: Clock },
  sends: [Moved]
}).make(({ rows, resources, dt, send }) => {
  if (!resources.clock.paused) {
    const elapsed = resources.clock.elapsed + 1
    resources.clock = { elapsed, paused: false }
    rows.forEach(({ orbit, at }) => { Object.assign(at, orbitAt(orbit, elapsed * dt)) })
  }
  send(new Moved())
})

const Space = World.define({
  components: [Local, Orbit], relations: [Parent], resources: [Clock], systems: [Revolve]
})

const fill = (world: World.Writer<typeof Local | typeof Orbit, typeof Clock, typeof Parent>): undefined => {
  for (const [x, y, radius] of systems) {
    const center = world.spawn(Center, { local: local({ x, y }) })
    for (let i = 0; i < 8; i++) {
      const orbit = { radius: radius * (i < 3 ? 0.54 : 1), speed: i < 3 ? 0.48 : -0.24, offset: i * 2.4 }
      const satellite = world.spawn(Satellite, { local: orbitAt(orbit, 0), orbit })
      world.relate(satellite, Parent, center)
      if (i % 2 === 0) {
        const path = { radius: 16, speed: 1.6, offset: i }
        const moon = world.spawn(Satellite, { local: orbitAt(path, 0), orbit: path })
        world.relate(moon, Parent, satellite)
      }
    }
  }
}

/** Where every satellite is on the chart, and whether it is the moon of another one. */
function positions(world: World.View<typeof Local | typeof Orbit, typeof Clock, typeof Parent>) {
  return Transform2D.hierarchy(world).entries.filter(({ entity }) => world.has(entity, Orbit)).map(({ entity, matrix }) =>
    ({ id: entity.index, at: Mat3.position(matrix), moon: world.has(world.targets(entity, Parent)[0]!, Orbit) }))
}

/** The satellites are a crowd in a world. The node keeps what the scanner is set to and what it finds among them. */
export class Survey extends Node.Service<Survey>()("Survey", {
  make: Effect.fnUntraced(function*() {
    const space = yield* World.add("Space", Space, fill)
    const settings = yield* Node.state<typeof Settings.Type>({ paused: false, radius: 125, mode: "grid" })
    const cursor = yield* Node.state(Vec2.make(480, 240))
    const found = yield* Node.state<{
      readonly hits: readonly number[]; readonly closest: number; readonly distance: number
    }>({ hits: [], closest: -1, distance: 0 })
    const aim = Effect.map(Input.read(Scanner), ({ X, Y }) => screenPoint(X, Y))

    yield* Node.connect(Node.told(Configure), Effect.fnUntraced(function*({ paused, radius, mode }) {
      yield* space.change(world => { world.setResource(Clock, { ...world.resource(Clock), paused }) })
      yield* settings.set({ paused, radius, mode })
      yield* Node.announce(new Changed({ paused, radius, mode }))
    }))
    yield* Node.connect(Input.pressed(Scanner.Drag), Effect.fnUntraced(function*() {
      yield* Node.announce(new Selected({ point: yield* aim }))
    }))
    yield* Node.process(Effect.gen(function*() {
      if ((yield* Input.read(Scanner)).Drag) yield* cursor.set(yield* aim)
    }))
    yield* Node.connect(space.heard(Moved), Effect.fnUntraced(function*() {
      const world = yield* space.view, { mode, radius } = yield* settings.get
      const entries = Transform2D.hierarchy(world).bounds(entity => world.has(entity, Orbit) ? point : undefined)
      const index = mode === "grid" ? Spatial2D.grid(entries, it => it.bounds, { cellSize: 64 }) : Spatial2D.bvh(entries, it => it.bounds)
      const matches = index.within(yield* cursor.get, radius)
      yield* found.set({
        hits: matches.map(hit => hit.item.entity.index),
        closest: matches[0]?.item.entity.index ?? -1, distance: matches[0]?.distance ?? 0
      })
    }))
    return {
      satellites: Effect.map(space.view, positions), settings: settings.get, cursor: cursor.get, found: found.get
    }
  })
}) {}

export const SurveyGame = Node.simulation(Survey, { input: [Scanner], accepts: [Configure], emits: [Changed, Selected], players: 1 })
