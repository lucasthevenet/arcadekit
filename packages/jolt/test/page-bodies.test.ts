/** What a page that has just joined finds in its first tick, held against what the room finds in it. */
import { Effect, Layer, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Node, Node2D, Player } from "arcadekit"
import { Body as Flat, Body2D, Shape as Outline } from "arcadekit/physics/2d"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { load, save } from "../../arcadekit/dist/internal/kernel/checkpoint.js"
import { present } from "../../arcadekit/dist/internal/kernel/players.js"
import { program } from "../../arcadekit/dist/internal/kernel/program.js"
import type { State } from "../../arcadekit/dist/internal/kernel/records.js"

const engines = Layer.mergeAll(Jolt2D.layer, Jolt3D.layer)
type Needs = Effect.Services<ReturnType<typeof Body2D.make> | ReturnType<typeof Body3D.make>>
interface Solid {
  readonly x: number
  readonly vx: number
}
interface World {
  readonly setup: Effect.Effect<unknown, never, Needs>
  /** It gives what says that the ball touches another one. */
  readonly ball: (at: Solid) => Effect.Effect<Body2D.Rigid["entered"], never, Needs>
  /** One beside the place of the balls. It gives how fast it gets to slide there, and then stays where it is. */
  readonly walker: Effect.Effect<Effect.Effect<number>, never, Needs>
  readonly ask: Effect.Effect<readonly boolean[], never, Effect.Services<ReturnType<typeof Body2D.point>>>
}
const circle = Outline.circle(0.5), sphere = Shape.sphere(0.5), turned = { x: 0, y: 0, z: 0, w: 1 }
const inPlane: World = {
  setup: Body2D.setup({ gravity: { x: 0, y: 0 } }),
  ball: ({ x, vx }) => Effect.map(Body2D.make(Flat.dynamic({ shape: circle }), { x, y: 0, vx }), body => body.entered),
  walker: Effect.map(Body2D.make(Flat.kinematic({ shape: circle }), { x: 5, y: -1.1 }), body =>
    Effect.tap(Effect.map(body.slide({ x: 0, y: 30 }), ({ velocity }) => velocity.y), body.velocity.set({ x: 0, y: 0, angular: 0 }))),
  ask: Effect.gen(function*() {
    const at = { x: 5, y: 0 }, way = { x: 1, y: 0 }, from = { x: 0, y: 0 }
    return [
      Option.isSome(yield* Body2D.raycast(from, way, 9)), Option.isSome(yield* Body2D.castShape(circle, { ...from, angle: 0 }, way, 9)),
      (yield* Body2D.overlap(circle, { ...at, angle: 0 })).length > 0, (yield* Body2D.point(at)).length > 0
    ]
  })
}
const inSpace: World = {
  setup: Body3D.setup({ gravity: { x: 0, y: 0, z: 0 } }),
  ball: ({ x, vx }) => Effect.map(Body3D.make(Body.dynamic({ shape: sphere }), { x, y: 0, z: 0, vx }), body => body.entered),
  walker: Effect.map(Body3D.make(Body.kinematic({ shape: sphere }), { x: 5, y: -1.1, z: 0 }), body =>
    Effect.tap(Effect.map(body.slide({ x: 0, y: 30, z: 0 }), ({ velocity }) => velocity.y), body.velocity.update(now => ({ ...now, y: 0 })))),
  ask: Effect.gen(function*() {
    const at = { x: 5, y: 0, z: 0 }, way = { x: 1, y: 0, z: 0 }, from = { x: 0, y: 0, z: 0 }
    return [
      Option.isSome(yield* Body3D.raycast(from, way, 9)), Option.isSome(yield* Body3D.castShape(sphere, { ...from, rotation: turned }, way, 9)),
      (yield* Body3D.overlap(sphere, { ...at, rotation: turned })).length > 0, (yield* Body3D.point(at)).length > 0
    ]
  })
}
const Eyes = Node.Service<{ readonly Eyes: true }>()("Eyes", { make: () => Effect.asVoid(Node2D.place({ x: 0, y: 0 })) })

/** What happens to the balls after the first ticks. */
const turns = {
  "are freed by a rule": { balls: [{ x: 5, vx: 0 }], frees: true },
  "free each other as they meet": { balls: [{ x: 4, vx: 1 }, { x: 6.3, vx: -1 }], frees: false }
} as const
const late = 60

/** What a rule finds in each tick of the room, and in the first tick of a page that starts from the commit before it. */
const play = ({ setup, ball, walker, ask }: World, { balls, frees }: typeof turns[keyof typeof turns], walks: boolean) => Effect.gen(function*() {
  const Walker = Node.Service<{ readonly go: Effect.Effect<number> }>()("Walker", { make: () => Effect.map(walker, go => ({ go })) })
  const Room = Node.Service<{ readonly found: Effect.Effect<string> }>()("Room", {
    make: () => Effect.gen(function*() {
      yield* setup
      yield* Player.each("Eyes", Eyes)
      const meet = yield* Node.signal<void>(), found = yield* Node.state("")
      const Thing = Node.Service<{ readonly Thing: true }>()("Thing", {
        make: Effect.fnUntraced(function*(at: Solid) {
          yield* Node.connect(yield* ball(at), () => meet.emit())
        })
      })
      const things = yield* Node.group("Things", Thing), { go } = yield* Walker.add("Walker")
      yield* Node.connect(meet, () => things.free())
      yield* Node.process(Effect.gen(function*() {
        yield* found.set(JSON.stringify(walks ? yield* go : yield* ask))
      }))
      yield* Node.process(Effect.gen(function*() {
        const tick = yield* Node.tick
        if (tick === 2) for (const at of balls) yield* things.spawn(at)
        if (tick === late && frees) yield* things.free()
      }))
      return { found: found.get }
    })
  })
  const game = Node.simulation(Room), services = yield* Effect.context<never>(), input = { players: present(["0"]), frames: {} }
  const open = () => program(game as never, { services }), found = (state: State) => state.game.read((root: any) => root.found) as string
  const match = open(), room = new Map<number, string>(), first = new Map<number, string>()
  let state = match.start([], 1)
  for (let tick = 1; tick <= late + 20; tick++) {
    const page = open()
    first.set(tick, found(page.tick(load(page, save(match, state)), input)))
    state = match.tick(state, input)
    room.set(tick, found(state))
  }
  return { room, first }
})
const run = <A>(test: Effect.Effect<A, unknown, any>) => Effect.runPromise(test.pipe(Effect.provide(engines)) as Effect.Effect<A>)

describe.each([["in the plane", inPlane], ["in space", inSpace]] as const)("the first tick of a page %s", (_, world) => {
  describe.each(Object.entries(turns))("when bodies %s", (_, turn) => {
    it.each([["questions", false], ["a slide", true]] as const)("gives %s the answer of the room", (_, walks) => run(Effect.gen(function*() {
      const { room, first } = yield* play(world, turn, walks), ticks = [...first.keys()].filter(tick => tick > 15 && room.has(tick))
      expect(ticks.length).toBeGreaterThan(50)
      expect(ticks.map(tick => `${tick} ${first.get(tick)}`)).toEqual(ticks.map(tick => `${tick} ${room.get(tick)}`))
      // Both the answer with the balls and the one without them came up.
      expect(new Set(ticks.map(tick => room.get(tick))).size).toBeGreaterThan(1)
    })))
  })
})
