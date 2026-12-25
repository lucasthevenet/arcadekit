/**
 * Fixed-step 2D physics on the kernel: the solver, the ECS synchronization, ordered contacts and the world a commit
 * carries. The JSON save, the restore and the replay cross-check stay outside the timing loop.
 *
 * Run with `node bench/run-physics2d.ts`.
 */
import { Effect } from "effect"
import { Behavior, Entity, Scene, Session } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const Push = Behavior.make("Push", {
  write: { impulse: Body.Impulse }, phase: "intent",
  step: ({ entity, impulse, tick }) => {
    if (tick % 15 !== 0 || entity.index !== 1 + (tick / 15) % 16) return
    impulse.x = 0.01
    impulse.y = 0.35
  }
})

const Floor = Entity.make("Floor", { has: Body.parts(Body.fixed({ shape: Shape.box(200, 1) })) })
const Ball = Entity.make("Ball", {
  has: {
    ...Body.parts(Body.dynamic({ shape: Shape.circle(0.4), restitution: 0.15, canSleep: false })),
    push: Push
  }
})
const physics = Physics2D.define()
const Stack = Scene.simulation({ name: "Stack", entities: [Floor, Ball], systems: [physics] })
const StackLogic = Stack.logic({
  init({ world }) {
    world.spawn(Floor, { pose: { x: 0, y: -0.5 } })
    for (let i = 0; i < 128; i++) {
      world.spawn(Ball, { pose: { x: (i % 16) - 8, y: 0.75 + Math.floor(i / 16) * 0.9 } })
    }
  }
})

export const benchmark = Effect.gen(function*() {
  const open = (checkpoint?: string) =>
    Session.run(Session.local(StackLogic, { seats: 1 }), checkpoint === undefined ? {} : { checkpoint })

  const game = yield* open()
  for (let i = 0; i < 90; i++) yield* game.tick()
  const save = game.checkpoint()
  const times: number[] = []
  let contacts = 0
  for (let i = 0; i < 300; i++) {
    const start = performance.now()
    yield* game.tick()
    times.push(performance.now() - start)
    contacts += game.world(Stack)!.resource(physics.frame).contacts.length
  }
  if (!contacts || game.world(Stack)!.size !== 129) throw new Error("Expected 128 balls and contacts")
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
