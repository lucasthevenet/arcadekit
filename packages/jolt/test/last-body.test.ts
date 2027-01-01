/** What questions find once the last body of a match is gone, on the real solver. */
import { Effect, Layer, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Player } from "arcadekit"
import { Land } from "arcadekit/land"
import { Body as Flat, Body2D, Physics2D, Shape as Outline } from "arcadekit/physics/2d"
import { Body, Body3D, Physics3D, Shape } from "arcadekit/physics/3d"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { present } from "../../arcadekit/src/internal/kernel/players.js"
import { many, shared } from "../../arcadekit/test/hosting.ts"

const Hands = Input.actions("Hands", { Clear: Input.button() })
const engines = Layer.mergeAll(Jolt2D.layer, Jolt3D.layer)
const only = <A, R>(name: string, make: () => Effect.Effect<A, never, R>) =>
  Node.implement(Node.Contract<{ readonly [name]: true }, A>()(name), { make })

interface Ball {
  readonly x: number
  readonly vx: number
}
const circle = Outline.circle(0.5), sphere = Shape.sphere(0.5), turned = { x: 0, y: 0, z: 0, w: 1 }
/** A ray, an overlap and a point at the place where the balls are, as one letter for each that finds something. */
const letters = (ray: Option.Option<unknown>, overlap: readonly unknown[], point: readonly unknown[]) =>
  `${Option.isSome(ray) ? "r" : ""}${overlap.length > 0 ? "o" : ""}${point.length > 0 ? "p" : ""}` || "-"
type Needs = Effect.Services<ReturnType<typeof Body2D.make> | ReturnType<typeof Body3D.make>>
type Asks = Effect.Services<ReturnType<typeof Body2D.point>>
interface World {
  readonly setup: Effect.Effect<unknown, never, Needs | Asks>
  /** It gives what says that the ball touches another one. */
  readonly ball: (at: Ball) => Effect.Effect<Body2D.Rigid["entered"], never, Needs>
  readonly ask: Effect.Effect<string, never, Asks>
}
const inPlane: World = {
  setup: Body2D.setup({ gravity: { x: 0, y: 0 } }),
  ball: ({ x, vx }: Ball) => Effect.map(Body2D.make(Flat.dynamic({ shape: circle }), { x, y: 0, vx }), body => body.entered),
  ask: Effect.gen(function*() {
    const at = { x: 5, y: 0 }
    return letters(yield* Body2D.raycast({ x: 0, y: 0 }, { x: 1, y: 0 }, 9), yield* Body2D.overlap(circle, { ...at, angle: 0 }), yield* Body2D.point(at))
  })
}
const inSpace: World = {
  setup: Body3D.setup({ gravity: { x: 0, y: 0, z: 0 } }),
  ball: ({ x, vx }: Ball) => Effect.map(Body3D.make(Body.dynamic({ shape: sphere }), { x, y: 0, z: 0, vx }), body => body.entered),
  ask: Effect.gen(function*() {
    const at = { x: 5, y: 0, z: 0 }
    return letters(yield* Body3D.raycast({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 9), yield* Body3D.overlap(sphere, { ...at, rotation: turned }), yield* Body3D.point(at))
  })
}
const onLand: World = {
  ...inSpace,
  setup: Effect.andThen(inSpace.setup, Land.add("Land", Land.make({ width: 64, depth: 64, height: () => -20 })))
}
const worlds = [["in the plane", inPlane], ["in space", inSpace], ["over land", onLand]] as const

/** When the balls go. Where they meet, one of them frees both as they touch, which is in the middle of the step. */
const ends = { "in a rule": [{ x: 5, vx: 0 }], "as they meet": [{ x: 4.2, vx: 1 }, { x: 5.4, vx: -1 }] } as const

/** A match whose balls go, and may come again. It notes what a rule finds in each tick. Another body can stay far away. */
const gameOf = ({ setup, ball, ask }: World, balls: readonly Ball[], { stays = false, again = 0 } = {}) => {
  const Far = only("Far", () => Effect.asVoid(ball({ x: 500, vx: 0 })))
  return Node.simulation(only("Room", Effect.fnUntraced(function*() {
    yield* setup
    const meet = yield* Node.signal<void>(), found = yield* Node.state("")
    const Thing = Node.Service<{ readonly Thing: true }>()("Thing", {
      make: Effect.fnUntraced(function*(at: Ball) {
        yield* Node.connect(yield* ball(at), () => meet.emit())
      })
    })
    const things = yield* Node.group("Things", Thing)
    if (stays) yield* Far.add("Far")
    yield* Node.connect(meet, () => things.free())
    yield* Node.connect(Player.anyone.pressed(Hands.Clear), () => things.free())
    yield* Node.process(Effect.gen(function*() {
      const tick = yield* Node.tick
      yield* found.set(yield* ask)
      if (tick === 1 || tick === again) for (const at of balls) yield* things.spawn(at)
      if (tick === 10 && balls.length === 1) yield* things.free()
    }))
    return { found: found.get, bodies: Effect.map(things.all, all => all.length) }
  })), { input: [Hands] })
}
const match = (...given: Parameters<typeof gameOf>) => Story.simulate(gameOf(...given))
type Match = Effect.Success<ReturnType<typeof match>>
const run = <A>(test: Effect.Effect<A, unknown, any>) => Effect.runPromise(test.pipe(Effect.provide(engines)) as Effect.Effect<A>)
/** For each tick what a rule found in it, and what one finds who asks after it. */
const answers = (story: Match, ask: World["ask"], ticks: number) => Array.from({ length: ticks }, () => {
  story.tick()
  return `${story.read(room => room.found)} ${story.read(() => ask)}`
})

describe.each(worlds)("the last body of a match %s", (_, world) => {
  it.each(Object.entries(ends))("is found no longer than one of several that goes %s", (_, balls) => run(Effect.gen(function*() {
    const alone = yield* match(world, balls), beside = yield* match(world, balls, { stays: true })
    const found = answers(alone, world.ask, 40)
    expect(found).toEqual(answers(beside, world.ask, 40))
    expect(found[3]).toBe("rop rop")
    expect(alone.read(room => room.bodies)).toBe(0)
    expect(found.at(-1)).toBe("- -")
  })))

  it("goes the same way from every save and after every rollback", () => run(Effect.gen(function*() {
    const balls = ends["as they meet"], again = 30, last = 60
    const story = yield* match(world, balls, { again }), other = yield* match(world, balls, { again })
    const saves: string[] = []
    for (let tick = 0; tick <= last; tick++) {
      saves.push(story.checkpoint())
      story.tick()
    }
    for (let tick = last - 4; tick >= 0; tick--) {
      other.restore(saves[tick]!)
      expect(other.checkpoint()).toBe(saves[tick])
      other.tick(4)
      expect(other.checkpoint()).toBe(saves[tick + 4])
    }
  })))

  it("goes the same way when the press that frees it comes late, and in a recording of that", () => run(Effect.gen(function*() {
    const pressed = 6, length = 12, game = gameOf(world, ends["in a rule"]), player = Player.Id.make("0"), roster = present([player])
    const open = shared(many(game, { room: "last", seats: 1 }), { record: true })
    const clean = yield* open, late = yield* open
    clean.press(player, Hands.Clear)
    const none: Input.Frame = { actions: {}, groups: [] }, press = clean.outgoing(player, none)
    const frame = (tick: number) => tick === pressed ? press : none
    for (let tick = 1; tick <= length; tick++) {
      clean.line.enroll(tick, roster)
      clean.line.submit(tick, player, frame(tick))
      clean.line.advance()
      yield* clean.confirm(tick)
    }
    for (let tick = 1; tick <= length; tick++) {
      late.line.enroll(tick, roster)
      if (tick < pressed) late.line.submit(tick, player, frame(tick))
      late.line.advance()
    }
    expect(late.checkpoint()).not.toBe(clean.checkpoint())
    for (let tick = pressed; tick <= length; tick++) late.line.submit(tick, player, frame(tick))
    yield* late.confirm(length)
    expect(late.progress().rollbacks).toBeGreaterThan(0)
    expect(late.checkpoint()).toBe(clean.checkpoint())

    const tape = yield* Replay.decode(Replay.encode(late.recording()!))
    for (const at of [pressed, pressed + 1, length]) {
      const played = yield* Replay.run(game, tape, { at })
      expect(played.diverged).toEqual([])
      expect(played.read(room => room.found)).toBe(at > pressed ? "-" : "rop")
    }
  })))

  it("costs no step once it is gone", () => run(Effect.gen(function*() {
    let steps = 0
    const counted = <S extends { readonly step: (...given: any) => any }>(solver: S): S =>
      ({ ...solver, step: (...given: Parameters<S["step"]>) => (steps++, solver.step(...given)) })
    yield* Effect.gen(function*() {
      const story = yield* match(world, ends["in a rule"]), none = yield* match(world, [])
      story.tick(10)
      expect(steps).toBe(10)
      story.tick(50)
      expect(steps).toBe(10)
      // Land is a ground to stand on, which the solver is told once.
      none.tick(50)
      expect(steps).toBe(world === onLand ? 11 : 10)
    }).pipe(Effect.updateService(Physics2D.Engine, counted), Effect.updateService(Physics3D.Engine, counted))
  })))
})
