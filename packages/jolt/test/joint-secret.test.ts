/** Bodies that hang on others in a game with `authority: "server"`. A joint names a node, so each machine has a number of its own there. */
import { type Context, Effect, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Known, Node, Player } from "arcadekit"
import type { Entity } from "arcadekit/ecs"
import * as Plane from "arcadekit/physics/2d"
import * as Space from "arcadekit/physics/3d"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { Writer } from "../../arcadekit/dist/internal/kernel/bytes.js"
import { naming } from "../../arcadekit/dist/server/units.js"
import { hosted } from "../../arcadekit/test/hosted.ts"

const other = Player.Id.make("1"), ahead = 6
/** All that the root of a match gives, in one view. */
const all = (view: any): any => view.read((root: any) => Effect.all(root))

interface At { readonly x: number; readonly y: number }
/** What a test needs of a body in either dimension. */
interface Hung {
  readonly pose: Node.State<At>
  readonly definition: Node.State<{ readonly joints: readonly { readonly parent: Entity.Ref }[] }>
}
/** What both dimensions do the same. The program of each test has the solver, so no type asks for one here. A body hangs 2 m below what it is joined to. */
interface Dimension {
  readonly layer: any
  /** What others hang on. It does not move. */
  readonly pin: (at: At) => Effect.Effect<unknown>
  readonly bob: (pin: Node.Ref, at: At) => Effect.Effect<Hung>
  /** The same body on another pin. */
  readonly on: (pin: Node.Ref) => never
}
const plane = (pin: Node.Ref) => Plane.Body.dynamic({
  shape: Plane.Shape.circle(0.3), joints: [Plane.Joint.revolute({ parent: Plane.Body2D.entity(pin), anchor: { x: 0, y: 2 } })]
})
const space = (pin: Node.Ref) => Space.Body.dynamic({
  shape: Space.Shape.sphere(0.3), joints: [Space.Joint.revolute({ parent: Space.Body3D.entity(pin), anchor: { x: 0, y: 2, z: 0 }, axis: { x: 0, y: 0, z: 1 } })]
})
const dimensions: Readonly<Record<"2D" | "3D", Dimension>> = {
  "2D": {
    layer: Jolt2D.layer, on: pin => plane(pin) as never, pin: at => Plane.Body2D.make(Plane.Body.fixed({ shape: Plane.Shape.circle(0.1) }), at) as never,
    bob: (pin, at) => Plane.Body2D.make(plane(pin), { ...at, vx: 3 }) as never
  },
  "3D": {
    layer: Jolt3D.layer, on: pin => space(pin) as never, pin: at => Space.Body3D.make(Space.Body.fixed({ shape: Space.Shape.sphere(0.1) }), { ...at, z: 0 }) as never,
    bob: (pin, at) => Space.Body3D.make(space(pin), { ...at, z: 0, vx: 3 }) as never
  }
}

/** A pendulum whose pin only some players know, and that is hung on another pin in tick 60. */
const pendulum = ({ pin, bob, on }: Dimension, who: (tick: number) => "everybody" | ReadonlySet<Player.Id> = () => "everybody") => {
  class Pin extends Node.Service<Pin>()("Pin", {
    make: ({ x }: { readonly x: number }) => Effect.gen(function*() {
      yield* Known.only(Effect.map(Node.tick, who))
      yield* pin({ x, y: 4 })
      return yield* Node.self
    })
  }) {}
  class Bob extends Node.Service<Bob>()("Bob", {
    make: ({ pin }: { readonly pin: Node.Ref }) => Effect.gen(function*() {
      const body = yield* bob(pin, { x: 0, y: 2 })
      // The same in a state of the game itself, which no solver reads.
      const held = yield* Node.state<unknown>({ of: [Space.Body3D.entity(pin)] })
      return { pose: body.pose.get, definition: body.definition, held: held.get }
    })
  }) {}
  type Hanging = Context.Service.Shape<typeof Bob>
  class Hall extends Node.Service<Hall>()("Hall", {
    make: () => Effect.gen(function*() {
      const pins = yield* Node.group("Pins", Pin), bobs = yield* Node.group("Bobs", Bob)
      const first = yield* pins.spawn({ x: 0 }), second = yield* pins.spawn({ x: 0.5 }), held = yield* bobs.spawn({ pin: first })
      yield* Node.process(Effect.gen(function*() {
        if ((yield* Node.tick) !== 60) return
        yield* Random.next
        yield* held.definition.set(on(second))
      }))
      const of = <A>(what: (bob: Hanging) => Effect.Effect<A>) => Effect.flatMap(bobs.all, ([bob]) => what(bob!))
      return {
        pose: of(bob => bob.pose), held: of(bob => bob.held),
        parent: of(bob => Effect.map(bob.definition.get, ({ joints }) => joints[0]!.parent)),
        pins: Effect.map(pins.known, all => all.map(({ node }) => node))
      }
    })
  }) {}
  return Node.simulation(Hall, { authority: "server" })
}

/** A number as a packet has it, without the tag in front. */
const written = (id: number) => {
  const to = new Writer(new Map())
  to.value(id)
  return to.done().subarray(1)
}
const holds = (bytes: Uint8Array, part: Uint8Array) => bytes.some((_, at) => part.every((byte, i) => bytes[at + i] === byte))
/** All numbers in what a page was told. */
const numbersIn = (value: unknown): readonly number[] => typeof value === "number" ? [value]
  : typeof value === "object" && value !== null ? Object.values(value).flatMap(numbersIn) : []
const toldTo = (node: any): readonly number[] => [...numbersIn(node.props), ...numbersIn(node.cells), ...node.children.flatMap(toldTo)]

describe.each(["2D", "3D"] as const)("a body that hangs on another one in %s", name => {
  const dimension = dimensions[name]
  const run = <A>(effect: Effect.Effect<A, unknown, any>) => effect.pipe(Effect.provide(dimension.layer as any)) as Effect.Effect<A>
  /** A match whose page runs ahead on a link that takes a while. In no tick anything that the page gets has a number of a node of the room. */
  const play = (game: ReturnType<typeof pendulum>, ticks: number, each: (page: any, match: any, packet: Uint8Array | undefined, tick: number) => void) => Effect.gen(function*() {
    const match = hosted(game, yield* Effect.context<never>(), ["0", "1"], {}, () => ({})), page = match.page(["0"], { rate: Infinity, trip: 0.1 })
    /** The numbers that the nodes of the room have had. */
    const ids = new Set<number>()
    for (let tick = 1; tick <= ticks; tick++) {
      match.tick()
      const packet = page.take()
      for (const id of (match.state.game as any).tree.byId.keys()) if (id > 1) ids.add(id)
      if (packet) for (const id of ids) expect(holds(packet, written(id)), `a number of the room in the packet of tick ${tick}`).toBe(false)
      if (!page.showing.any) continue
      page.ahead(ahead)
      for (const one of toldTo(page.showing.eye(["0"])!.sure.image.root)) expect(ids.has(one), `a number of the room on the page in tick ${tick}`).toBe(false)
      expect(page.differs()).toBeUndefined()
      each(page, match, packet, tick)
    }
    expect(ids.size).toBeGreaterThan(3)
  })

  it.effect("swings on a page as it does in its room", () => run(Effect.gen(function*() {
    const guessed = new Map<number, At>(), off: number[] = []
    yield* play(pendulum(dimension), 180, (page, match, _, tick) => {
      const { view, sure } = page.showing.eye(["0"]), told = all(sure), was = guessed.get(tick)
      guessed.set(view.image.tick, all(view).pose)
      expect(told.parent).toEqual({ index: told.pins[page.showing.tick < 60 ? 0 : 1], generation: 1 })
      expect(told.held).toEqual({ of: [{ index: told.pins[0], generation: 1 }] })
      const { x, y } = all(match.state.game).pose
      // No page can know of the other pin before it is told of it.
      if (was && (tick < 60 || tick > 75)) off.push(Math.hypot(was.x - x, was.y - y))
    })
    expect(off.length).toBeGreaterThan(130)
    expect(Math.max(...off)).toBeLessThan(0.001)
  })))

  it.effect("says nothing of a hidden one that it hangs on, until that is known", () => run(Effect.gen(function*() {
    const seen: string[] = []
    yield* play(pendulum(dimension, tick => tick < 30 || tick >= 90 ? new Set([other]) : "everybody"), 120, page => {
      const { pins, parent, held } = all(page.showing.eye(["0"]).sure)
      const which = pins.indexOf(parent.index)
      if (pins.length === 0) expect([parent, held]).toEqual([{ index: 0, generation: 1 }, { of: [{ index: 0, generation: 1 }] }])
      if (seen.at(-1) !== `${pins.length},${which}`) seen.push(`${pins.length},${which}`)
    })
    expect(seen).toEqual(["0,-1", "2,0", "2,1", "0,-1"])
  })))
})

it("a message of a player names a body by the number that it has on the other end", () => {
  const near = 2 ** 32 + 5, far = 2 ** 40 + 7, gone = 2 ** 41, of = (index: number) => ({ index, generation: 1 })
  const frame = (push: readonly unknown[]) => ({ actions: { Push: [{ on: push }] }, groups: [] }) as never
  // An entity of an ECS world has a small index, and it can have another generation. Those are numbers of the game.
  const others = [{ index: 3, generation: 1 }, { index: near, generation: 2 }, { index: near, generation: 1, way: "up" }, { index: near }]
  expect(naming(frame([of(near), of(gone), ...others]), id => id === near ? far : undefined)).toEqual(frame([of(far), of(0), ...others]))
})
