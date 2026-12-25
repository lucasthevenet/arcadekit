/**
 * Fixed-step 2D physics on the kernel: the solver, the ECS synchronization, ordered contacts and the world a commit
 * carries. The JSON save, the restore and the replay cross-check stay outside the timing loop.
 *
 * Run with `node bench/run-physics2d.ts`.
 */
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Phase, Query, System, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const push = System.define("Push", {
  phase: Phase.intent, query: Query.make({ write: { impulse: Body.Impulse } })
}).make(({ rows, tick }) => {
  if (tick % 15 !== 0) return
  const target = 1 + (tick / 15) % 16
  rows.forEach(({ entity, impulse }) => {
    if (entity.index === target) {
      impulse.x = 0.01
      impulse.y = 0.35
    }
  })
})

const physics = Physics2D.define()
const world = World.define({ ...physics, systems: [push, ...physics.systems] })
class Stack extends Node.Service<Stack>()("Stack", {
  make: () => Effect.map(World.add("World", world, world => {
    const floor = Body.fixed({ shape: Shape.box(200, 1) })
    const ball = Body.dynamic({ shape: Shape.circle(0.4), restitution: 0.15, canSleep: false })
    world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.5 }))
    for (let i = 0; i < 128; i++) {
      world.spawn(Body.prefab, Body.at(ball, { x: (i % 16) - 8, y: 0.75 + Math.floor(i / 16) * 0.9 }))
    }
  }), held => held.view)
}) {}
const Game = Node.simulation(Stack)

export const benchmark = Effect.gen(function*() {
  const open = (checkpoint?: string) =>
    Session.run(Session.local(Game), checkpoint === undefined ? {} : { checkpoint })

  const game = yield* open()
  for (let i = 0; i < 90; i++) yield* game.tick()
  const save = game.checkpoint()
  const times: number[] = []
  let contacts = 0
  for (let i = 0; i < 300; i++) {
    const start = performance.now()
    yield* game.tick()
    times.push(performance.now() - start)
    contacts += game.read(view => view).resource(physics.frame).contacts.length
  }
  if (!contacts || game.read(view => view).size !== 129) throw new Error("Expected 128 balls and contacts")
  const checkpoint = game.checkpoint()
  const restored = yield* open(save)
  while (restored.state.tick < game.state.tick) yield* restored.tick()
  if (restored.checkpoint() !== checkpoint) throw new Error("Physics replay diverged")
  times.sort((a, b) => a - b)
  const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
  return {
    checkpoint,
    contacts,
    replayTicks: game.state.tick - 90,
    p50ms: percentile(0.50),
    p95ms: percentile(0.95),
    p99ms: percentile(0.99)
  }
}).pipe(Effect.provide(Rapier2D.layer))
