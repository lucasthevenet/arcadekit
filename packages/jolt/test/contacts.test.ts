/** Which bodies start to touch and which part, where the solver could get it wrong. */
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Node } from "arcadekit"
import type { Physics } from "arcadekit/physics"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Body as Body3, type Physics3D, Shape as Shape3 } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { random, rowsOf, Scene, settings, withSolver } from "./scene.ts"
import { Scene2D, withSolver2D } from "./scene2d.ts"

type Bodies = readonly { readonly entity: { readonly index: number } }[]
/** What began and ended between the bodies of this list, as "begin 0-1", where a number is the place in the list. */
const told = (contacts: readonly Physics.Contact[], bodies: Bodies) => {
  const at = ({ index }: { readonly index: number }) => bodies.findIndex(({ entity }) => entity.index === index)
  return contacts.flatMap(({ phase, a, b }) => phase !== "stay" && at(a) >= 0 && at(b) >= 0 ? [`${phase} ${at(a)}-${at(b)}`] : [])
}

describe.each([1, 2, 4])("a crate that sleeps on the floor and is struck from above, with %d substeps", substeps => {
  const heights = Array.from({ length: 30 }, (_, i) => 0.4 * (i + 1))
  it("does not part from the floor in the plane", () => withSolver2D(solver => {
    for (const height of heights) {
      const s = new Scene2D(solver, { substeps }), log: string[] = []
      const floor = s.spawn(Body.fixed({ shape: Shape.box(50, 1) }), { x: 0, y: -0.5 })
      const crate = s.spawn(Body.dynamic({ shape: Shape.box(1, 1) }), { x: 0, y: 0.5 })
      s.run(90)
      const falls = s.spawn(Body.dynamic({ shape: Shape.box(1, 1) }), { x: 0, y: 1.5 + height })
      s.run(110, () => log.push(...told(s.snapshot!.contacts, [floor, crate, falls])))
      expect(log, `from ${height}`).toEqual(["begin 1-2"])
    }
  }))
  it("does not part from the floor in space", () => withSolver(solver => {
    for (const height of heights) {
      const s = new Scene(), world = settings({ substeps }), log: string[] = []
      let now: Physics3D.Snapshot | undefined
      const run = (ticks: number, each = () => {}) => {
        for (let i = 0; i < ticks; i++) {
          now = solver.step(world, now, rowsOf(s.rows), 1 / 60)
          each()
        }
      }
      const floor = s.spawn(Body3.fixed({ shape: Shape3.box(50, 1, 50) }), { x: 0, y: -0.5, z: 0 })
      const crate = s.spawn(Body3.dynamic({ shape: Shape3.box(1, 1, 1) }), { x: 0, y: 0.5, z: 0 })
      run(90)
      const falls = s.spawn(Body3.dynamic({ shape: Shape3.box(1, 1, 1) }), { x: 0, y: 1.5 + height, z: 0 })
      run(110, () => log.push(...told(now!.contacts, [floor, crate, falls])))
      expect(log, `from ${height}`).toEqual(["begin 1-2"])
    }
  }))
})

it("parts a crate from the floor when it is thrown up in its sleep", () => withSolver2D(solver => {
  const s = new Scene2D(solver), log: string[] = []
  const floor = s.spawn(Body.fixed({ shape: Shape.box(50, 1) }), { x: 0, y: -0.5 })
  const crate = s.spawn(Body.dynamic({ shape: Shape.box(1, 1) }), { x: 0, y: 0.5 })
  s.run(90)
  crate.impulse.y = 5
  s.run(20, () => log.push(...told(s.snapshot!.contacts, [floor, crate])))
  expect(log).toEqual(["end 0-1"])
}))

describe.each([1, 4])("a body that nothing can push, with %d substeps", substeps => {
  const tiles = (s: Scene2D) => Array.from({ length: 11 }, (_, i) => s.spawn(Body.fixed({ shape: Shape.box(1, 1) }), { x: i - 5, y: -0.5 }))
  it("does not touch the tiles that it moves over with a gap", () => withSolver2D(solver => {
    for (const speed of [2, 4, 7]) {
      const s = new Scene2D(solver, { substeps }), floor = tiles(s), log: string[] = []
      const hero = s.spawn(Body.kinematic({ shape: Shape.box(1, 2) }), { x: -4, y: 1.008, vx: speed })
      s.run(60, () => log.push(...told(s.snapshot!.contacts, [...floor, hero])))
      expect(log, `at ${speed}`).toEqual([])
    }
  }))
  it("touches the tiles that it moves over without a gap, each once", () => withSolver2D(solver => {
    const s = new Scene2D(solver, { substeps }), floor = tiles(s), log: string[] = []
    const hero = s.spawn(Body.kinematic({ shape: Shape.box(0.9, 2) }), { x: -4, y: 1, vx: 4 })
    s.run(60, () => log.push(...told(s.snapshot!.contacts, [...floor, hero])))
    // It starts on tile 1 and goes 4 to the right.
    expect(log.filter(it => it.startsWith("begin"))).toEqual([1, 2, 3, 4, 5].map(tile => `begin ${tile}-11`))
    expect(log.filter(it => it.startsWith("end"))).toEqual([1, 2, 3, 4].map(tile => `end ${tile}-11`))
  }))
  it("touches a wall that it is put against, and parts from it", () => withSolver2D(solver => {
    const s = new Scene2D(solver, { substeps }), log: string[] = []
    const wall = s.spawn(Body.fixed({ shape: Shape.box(1, 6) }), { x: 1, y: 0 })
    const door = s.spawn(Body.kinematic({ shape: Shape.box(1, 1) }), { x: -1, y: 0, vx: 1 })
    s.run(60, () => log.push(...told(s.snapshot!.contacts, [wall, door])))
    door.velocity.x = -1
    s.run(10, () => log.push(...told(s.snapshot!.contacts, [wall, door])))
    expect(log).toEqual(["begin 0-1", "end 0-1"])
  }))
})

describe("a body that gets a new definition", () => {
  const box = (width: number, sensor = false) => Body.dynamic({ shape: Shape.box(width, 1), sensor })
  /** What the body and the floor say when it rests on the floor and is built anew at ticks 60 and 90. */
  const after = (first: Body.Definition, second: Body.Definition) => Effect.runPromise(Effect.gen(function*() {
    const ends = Effect.fnUntraced(function*(body: Body2D.Rigid) {
      const log = yield* Node.state<readonly string[]>([])
      yield* Node.connect(body.entered, () => log.update(all => [...all, "in"]))
      yield* Node.connect(body.exited, () => log.update(all => [...all, "out"]))
      return log.get
    })
    class Floor extends Node.Service<Floor>()("Floor", {
      make: Effect.flatMap(Body2D.make(Body.fixed({ shape: Shape.box(40, 1) }), { x: 0, y: -0.5 }), ends)
    }) {}
    class Crate extends Node.Service<Crate>()("Crate", {
      make: Effect.gen(function*() {
        const body = yield* Body2D.make(box(1), { x: 0, y: 0.5 })
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 60 ? body.definition.set(first) : tick === 90 ? body.definition.set(second) : Effect.void))
        return yield* ends(body)
      })
    }) {}
    class Room extends Node.Service<Room>()("Room", { make: Effect.all({ floor: Floor.add("Floor"), crate: Crate.add("Crate") }) }) {}
    const game = Node.simulation(Room)
    let story = yield* Story.simulate(game)
    for (let i = 0; i < 100; i++) {
      story.tick()
      // A page that joins at any tick goes on in the same way.
      const saved = story.checkpoint()
      story = yield* Story.simulate(game)
      story.restore(saved)
    }
    return story.read(room => Effect.all(room))
  }).pipe(Effect.provide(Jolt2D.layer)))

  it("still touches what it touched", async () => {
    expect(await after(box(2), box(3))).toEqual({ floor: ["in"], crate: ["in"] })
  })
  it("parts from what its new shape does not reach", async () => {
    // The floor is 0.5 below the middle of the crate, and the ball reaches 0.2.
    const ball = Body.dynamic({ shape: Shape.circle(0.2), gravityScale: 0 })
    expect(await after(box(2), ball)).toEqual({ floor: ["in", "out"], crate: ["in", "out"] })
  })
  it("starts anew when it stops or starts to be solid", async () => {
    expect(await after(box(2), Body.dynamic({ shape: Shape.box(2, 1), sensor: true, gravityScale: 0 }))).toEqual({ floor: ["in", "out", "in"], crate: ["in", "out", "in"] })
  })
})

describe.each([1, 4])("a hero that falls, with %d substeps", substeps => {
  /** Falls onto a floor whose top is at 0, and says how far above the floor it was when it first stood. */
  const landing = (solver: Scene2D["solver"], height: number, zeroed: boolean) => {
    const s = new Scene2D(solver, { substeps })
    s.spawn(Body.fixed({ shape: Shape.box(50, 1) }), { x: 0, y: -0.5 })
    const hero = s.spawn(Body.kinematic({ shape: Shape.box(1, 2) }), { x: 0, y: 1.01 + height })
    s.run(1)
    let fall = 0
    for (let tick = 0; tick < 200; tick++) {
      fall -= 20 / 60
      const { movement, grounded } = Option.getOrThrow(s.frame().moveCharacter(hero.entity, { x: 0, y: fall / 60 }))
      hero.velocity.y = movement.y * 60
      fall = zeroed && grounded ? 0 : hero.velocity.y
      s.run(1)
      if (grounded) return hero.pose.y - 1
    }
    throw new Error("It never landed")
  }
  it("stands when it met the floor, and not a little above it", () => withSolver2D(solver => {
    for (let i = 0; i < 100; i++) for (const zeroed of [false, true]) {
      const height = 0.5 + i * 0.07
      expect(landing(solver, height, zeroed), `from ${height}`).toBeLessThan(0.012)
    }
  }))
})

describe("a flat floor that a fast body hits while it spins", () => {
  // Some of them meet the floor in the middle of a step, where the hit changes the spin.
  const throws = Array.from({ length: 200 }, (_, i) => random(i + 1))
  it("has a normal that points up in the plane, also in a world from a save", () => withSolver2D(solver => {
    let seen = 0, least = 1
    for (const r of throws) {
      const s = new Scene2D(solver, { substeps: r.one([1, 2]) })
      const floor = s.spawn(Body.fixed({ shape: Shape.box(400, 1) }), { x: 0, y: -0.5 })
      const falls = s.spawn(Body.dynamic({ shape: r.one([Shape.box(1, 1), Shape.capsule(0.8, 0.3)]), friction: r.next() }), {
        x: 0, y: r.between(1, 4), vx: r.between(-20, 20), vy: r.between(-30, 0), angular: r.between(-40, 40), angle: r.between(-3, 3)
      })
      s.run(20, () => {
        const met = s.frame().manifolds(floor.entity, falls.entity)
        for (const { normal } of met) {
          seen++
          least = Math.min(least, normal.y)
        }
        // The solver knows a snapshot by its object, so it has to read the bytes of a copy.
        expect(solver.restore(s.settings, { ...s.snapshot! }).manifolds(floor.entity, falls.entity)).toEqual(met)
      })
    }
    expect(seen).toBeGreaterThan(500)
    expect(least).toBeGreaterThan(0.9999)
  }))
  it("has a normal that points up in space", () => withSolver(solver => {
    let seen = 0, least = 1
    for (const r of throws) {
      const s = new Scene(), world = settings({ substeps: r.one([1, 2]) })
      const floor = s.spawn(Body3.fixed({ shape: Shape3.box(400, 1, 400) }), { x: 0, y: -0.5, z: 0 })
      const falls = s.spawn(Body3.dynamic({ shape: Shape3.box(1, 1, 1), friction: r.next() }), {
        x: 0, y: r.between(1.5, 4), z: 0, vx: r.between(-20, 20), vy: r.between(-30, 0), angular: r.vector(30)
      })
      let now: Physics3D.Snapshot | undefined
      for (let tick = 0; tick < 20; tick++) {
        now = solver.step(world, now, rowsOf(s.rows), 1 / 60)
        for (const { normal } of solver.restore(world, now).manifolds(floor.entity, falls.entity)) {
          seen++
          least = Math.min(least, normal.y)
        }
      }
    }
    expect(seen).toBeGreaterThan(500)
    expect(least).toBeGreaterThan(0.9999)
  }))
})
