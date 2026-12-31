// What the triangles of a mesh cost a game with 50 crates. `node packages/jolt/bench/meshes.ts`
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { hills, random } from "../test/scene.ts"

const median = (of: number[]) => +[...of].sort((a, b) => a - b)[of.length >> 1]!.toFixed(2)
const time = (use: () => void) => { const at = performance.now(); use(); return performance.now() - at }

class Solid extends Node.Service<Solid>()("Solid", {
  make: ({ body, at }: { readonly body: Body.Definition; readonly at: Vec3.Vec3 }) => Effect.asVoid(Body3D.make(body, at))
}) {}
const game = (ground: Body.Definition, spawned: boolean) => Node.simulation(Node.Service<{ readonly Yard: true }>()("Yard", {
  make: () => Effect.gen(function*() {
    const r = random(3), late = yield* Node.group("Late", Solid)
    if (!spawned) yield* Solid.add("Ground", { body: ground, at: Vec3.zero })
    for (let i = 0; i < 50; i++) yield* Solid.add(`Crate ${i}`, {
      body: Body.dynamic({ shape: Shape.box(0.6, 0.6, 0.6), canSleep: false }),
      at: { x: i % 10 * 0.9 - 4 + r.between(0, 0.1), y: 1.5, z: Math.floor(i / 10) * 0.9 - 4 }
    })
    yield* Node.process(Effect.gen(function*() {
      if (spawned && (yield* Node.tick) === 1) yield* late.spawn({ body: ground, at: Vec3.zero })
    }))
  })
}))

/** Of one second to the fifth, when all crates lie on the ground. */
const measure = (ground: Body.Definition, spawned = false) => Effect.scoped(Effect.gen(function*() {
  const yard = game(ground, spawned), session = yield* Session.run(yard), ticks: number[] = []
  for (let i = 0; i < 300; i++) {
    const from = performance.now()
    yield* session.tick()
    if (i >= 60) ticks.push(performance.now() - from)
  }
  const save = session.checkpoint(), loads: number[] = []
  for (let i = 0; i < 9; i++) {
    const from = performance.now()
    yield* Effect.scoped(Session.run(yard, { resume: save }))
    loads.push(performance.now() - from)
  }
  return {
    tick: median(ticks), save: median(Array.from({ length: 30 }, () => time(() => { session.checkpoint() }))),
    load: median(loads), kilobytes: Math.round(save.length / 1000)
  }
}))

await Effect.runPromise(Effect.gen(function*() {
  const box = Body.fixed({ shape: Shape.box(200, 1, 200) })
  yield* measure(box)
  console.log("a box", yield* measure(box))
  for (const cells of [32, 71, 158]) {
    const shape = hills(cells, 0.6, 0.4), name = `${2 * cells ** 2} triangles`
    console.log(name, "fixed", yield* measure(Body.fixed({ shape })))
    console.log(name, "kinematic", yield* measure(Body.kinematic({ shape })))
    console.log(name, "that a handler gave", yield* measure(Body.fixed({ shape }), true))
  }
}).pipe(Effect.provide(Jolt3D.layer)))
