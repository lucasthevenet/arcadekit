/** A hit stop of real bodies. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node } from "arcadekit"
import { HitStop } from "arcadekit/combat"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import * as Space from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"

const five = `${5 * 50 / 3} millis` as const

class Boxer extends Node.Service<Boxer>()("Boxer", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x, y: 0 })
    const stop = yield* HitStop.make({ release: (knock: { readonly x: number; readonly y: number }) => body.push(knock) })
    return { x: Effect.map(body.pose.get, ({ x }) => x), stop }
  })
}) {}
class Cube extends Node.Service<Cube>()("Cube", {
  make: Effect.gen(function*() {
    const body = yield* Space.Body3D.make(Space.Body.dynamic({ shape: Space.Shape.box(1, 1, 1) }), { x: 30, y: 0, z: 0 })
    const stop = yield* HitStop.make({ release: (x: number) => body.push({ x, y: 0, z: 0 }) })
    return { x: Effect.map(body.pose.get, ({ x }) => x), stop }
  })
}) {}
/** Flies into a post, and that contact is the hit. */
class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.gen(function*() {
    const ball = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 20, vx: 20 })
    return { entered: ball.entered }
  })
}) {}
class Post extends Node.Service<Post>()("Post", {
  make: Effect.asVoid(Body2D.make(Body.fixed({ shape: Shape.box(1, 1) }), { x: 2.5, y: 20 }))
}) {}
class Match extends Node.Service<Match>()("Match", {
  make: Effect.fnUntraced(function*({ contact }: { readonly contact: boolean }) {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    yield* Space.Body3D.setup({ gravity: { x: 0, y: 0, z: 0 } })
    const attacker = yield* Boxer.add("Attacker", { x: 0 }), target = yield* Boxer.add("Target", { x: 3 }), cube = yield* Cube.add("Cube")
    const hit = yield* Node.state(0)
    const land = Effect.gen(function*() {
      if (yield* hit.get) return
      yield* hit.set(yield* Node.tick)
      yield* target.stop.hit({ for: five, by: attacker.stop, knock: { x: 4, y: 0 } })
      yield* cube.stop.hit({ for: five, knock: 4 })
    })
    if (contact) {
      yield* Post.add("Post")
      yield* Node.connect((yield* Shell.add("Shell")).entered, () => land)
    } else yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 3 ? land : Effect.void))
    return { hit: hit.get, target: target.x, cube: cube.x }
  })
}) {}
const layers = [Rapier2D.layer, Rapier3D.layer] as const

it("holds a body where it was hit, and throws it in the first tick after the stop, however the hit was found", () => Effect.runPromise(Effect.gen(function*() {
  for (const contact of [false, true]) {
    const story = yield* Story.simulate(Node.simulation(Match), { props: { contact } })
    const seen = Array.from({ length: 20 }, () => {
      story.tick(1)
      return story.read(root => Effect.all(root))
    })
    const { hit } = seen.at(-1)!, before = seen.slice(0, hit + 5), after = seen[hit + 5]!
    expect(hit).toBeGreaterThan(0)
    expect(new Set(before.map(it => it.target))).toEqual(new Set([3]))
    expect(new Set(before.map(it => it.cube))).toEqual(new Set([30]))
    expect(after.target).toBeGreaterThan(3.05)
    expect(after.cube).toBeGreaterThan(30.05)
  }
}).pipe(Effect.provide([...layers]))))

it("comes out with the same bytes from a checkpoint of any tick", () => Effect.runPromise(Effect.gen(function*() {
  const make = Story.simulate(Node.simulation(Match), { props: { contact: true } })
  const story = yield* make, other = yield* make, saved: string[] = [], count = 25
  for (let tick = 0; tick < count; tick++) {
    saved.push(story.checkpoint())
    story.tick(1)
  }
  const end = story.checkpoint()
  saved.forEach((from, at) => {
    other.restore(from)
    other.tick(count - at)
    expect(other.checkpoint(), `from ${at}`).toBe(end)
  })
}).pipe(Effect.provide([...layers]))))
