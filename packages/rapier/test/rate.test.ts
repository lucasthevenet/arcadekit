import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, type Layer } from "effect"
import type { Physics } from "arcadekit/physics"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Body as B3, Physics3D, Shape as S3 } from "arcadekit/physics/3d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"

interface Point { x: number; y: number }
/** A row as the solver gets it, with the names both dimensions share. */
interface Row {
  readonly entity: { readonly index: number; readonly generation: number }
  readonly body: { readonly kind: string }
  readonly pose: Point
  velocity: Point
  impulse: Point
  rate?: number
}
interface Options {
  readonly kind?: "dynamic" | "fixed" | "kinematic"
  readonly width?: number
  readonly linearDamping?: number
  readonly angularDamping?: number
  readonly lockRotation?: boolean
  readonly at?: Partial<Record<"x" | "y" | "vx" | "vy" | "spin", number>>
}
type Snapshot = Physics.Snapshot<any>
interface Setup {
  readonly make: (options: Options) => Omit<Row, "entity">
  readonly solver: Physics.Solver<any, any, any, any, any, any>
  readonly settings: (gravity: number) => unknown
  /** The name of the spin that a turn in the plane has. */
  readonly spin: string
}

const plane = Effect.map(Physics2D.Engine, (solver): Setup => ({
  solver, spin: "angular", settings: y => Physics2D.define({ gravity: { x: 0, y } }),
  make: ({ kind = "dynamic", width = 1, at: { x = 0, y = 0, vx = 0, vy = 0, spin = 0 } = {}, ...options }) =>
    Body.at(Body[kind]({ shape: Shape.box(width, 1), ...options }), { x, y, vx, vy, angular: spin })
}))
const space = Effect.map(Physics3D.Engine, (solver): Setup => ({
  solver, spin: "angularZ", settings: y => Physics3D.define({ gravity: { x: 0, y, z: 0 } }),
  make: ({ kind = "dynamic", width = 1, at: { x = 0, y = 0, vx = 0, vy = 0, spin = 0 } = {}, ...options }) => ({
    ...B3.at(B3[kind]({ shape: S3.box(width, 1, width), ...options }), { x, y, z: 0, vx, vy, angular: { x: 0, y: 0, z: spin } })
  })
}))

/** Bodies without a game around them, because only a node gives a rate. */
function yard({ make, solver, settings, spin }: Setup, gravity = -9.81) {
  const rows: Row[] = [], given = settings(gravity), told: string[] = []
  let last: Snapshot | undefined
  return {
    told,
    add(options: Options = {}) {
      const row: Row = { ...make(options), entity: { index: rows.length, generation: 1 } }
      rows.push(row)
      return row
    },
    spin: (motion: Point) => (motion as unknown as Record<string, number>)[spin]!,
    step(times = 1) {
      for (let i = 0; i < times; i++) {
        last = solver.step(given, last, { count: rows.length, forEach: (f: (row: Row) => undefined) => rows.forEach(f) }, 1 / 60)
        for (const { phase, a, b } of last.contacts) if (phase !== "stay") told.push(`${phase} ${a.index}/${b.index}`)
      }
      return last!
    },
    /** Another snapshot with the same bytes, so the solver has to read them again. */
    reload() { last = { ...last!, bytes: last!.bytes.slice() } }
  }
}

const close = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`)
const copy = (row: Row) => structuredClone({ pose: row.pose, velocity: row.velocity })

function suite<E>(name: string, setup: Effect.Effect<Setup, never, E>, layer: Layer.Layer<E, unknown>) {
  const rated = (what: string, run: (setup: Setup) => void) =>
    it.effect(`${name}: ${what}`, () => Effect.map(setup, run).pipe(Effect.provide(layer)))

  rated("a body falls, glides and turns as far in twice the steps at half the rate", setup => {
    const ran = (rate: number, steps: number, gravity: number, options: Options) => {
      const { add, step, spin } = yard(setup, gravity), body = add(options)
      body.rate = rate
      step(steps)
      return { ...body.pose, vx: body.velocity.x, vy: body.velocity.y, spin: spin(body.velocity) }
    }
    const thrown = { at: { vx: 2, vy: 3 } }
    const once = ran(1, 60, -9.81, thrown), half = ran(0.5, 120, -9.81, thrown), double = ran(2, 30, -9.81, thrown)
    close(once.vy, 3 - 9.81, 0.001)
    for (const other of [half, double]) {
      close(other.x, once.x, 0.001)
      close(other.y, once.y, 0.09)
      close(other.vy, once.vy, 0.001)
    }
    const damped = { linearDamping: 0.8, angularDamping: 1.5, at: { vx: 4, spin: 3 } }
    const slid = ran(1, 60, 0, damped), slow = ran(0.5, 120, 0, damped)
    assert.ok(slid.vx < 2 && slid.spin < 1)
    close(slow.x, slid.x, 0.02)
    close(slow.vx, slid.vx, 0.02)
    close(slow.spin, slid.spin, 0.02)
  })

  rated("a body that stood still in the air goes on as if nothing had happened", setup => {
    const { add, step } = yard(setup)
    const options = { linearDamping: 0.1, lockRotation: true, at: { vx: 1, vy: 2 } }
    const steady = add(options), stopped = add({ ...options, at: { ...options.at, x: 50 } })
    step(20)
    stopped.rate = 0
    const before = copy(stopped)
    step(200)
    assert.deepEqual(copy(stopped), before)
    // Start the other one where this one is, so that both have the same way before them.
    steady.pose.x = stopped.pose.x - 20
    steady.pose.y = stopped.pose.y
    steady.velocity = { ...stopped.velocity }
    delete stopped.rate
    step(40)
    close(stopped.pose.x, steady.pose.x + 20, 0.00001)
    assert.equal(stopped.pose.y, steady.pose.y)
    assert.deepEqual(stopped.velocity, steady.velocity)
  })

  rated("a very slow body does not fall asleep in the air", setup => {
    const { add, step } = yard(setup), body = add()
    body.rate = 0.1
    step(400)
    // 400 steps at a tenth are two thirds of a second.
    close(body.velocity.y, -9.81 * 2 / 3, 0.01)
    close(body.pose.y, -9.81 * (2 / 3) ** 2 / 2, 0.02)
  })

  rated("an impulse is felt in the time of the body, and waits while it stands still", setup => {
    const { add, step, spin } = yard(setup, 0)
    const plain = add(), slow = add({ at: { y: 10 } }), late = add({ at: { y: 20, vy: 1 } })
    slow.rate = 0.5
    late.rate = 0
    for (const { impulse } of [plain, slow, late]) Object.assign(impulse, { x: 3, [setup.spin]: 0.5 })
    step(40)
    assert.equal(slow.impulse.x, 0)
    close(slow.velocity.x, plain.velocity.x, 0.00001)
    close(spin(slow.velocity), spin(plain.velocity), 0.0001)
    close(slow.pose.x, plain.pose.x / 2, 0.00001)
    assert.deepEqual([late.impulse.x, spin(late.impulse), late.velocity.x, late.pose.x], [3, 0.5, 0, 0])
    late.rate = 1
    step()
    assert.deepEqual([late.impulse.x, spin(late.impulse), late.velocity.y], [0, 0, 1])
    close(late.velocity.x, plain.velocity.x, 0.00001)
    close(spin(late.velocity), spin(plain.velocity), 0.0001)
  })

  rated("nothing moves a body that stands still, and it carries what lies on it until it goes on", setup => {
    const { add, step, told } = yard(setup)
    const shelf = add({ width: 3, at: { y: 5, vx: 0.5 } })
    shelf.rate = 0
    const box = add({ at: { y: 6 } }), ram = add({ at: { x: -4, y: 5, vx: 9 } })
    const lift = add({ kind: "kinematic", at: { x: 1, y: 2, vy: 1.5 } })
    const before = copy(shelf)
    step(300)
    assert.deepEqual(copy(shelf), before)
    assert.ok(told.includes("begin 0/2") && told.includes("begin 0/3"))
    assert.ok(ram.pose.x < -1.9 && lift.pose.y > 9)
    close(box.pose.y, 6, 0.02)
    // The box sleeps by now, and has to notice that the shelf falls.
    shelf.rate = 1
    step(60)
    assert.ok(shelf.pose.y < 1 && box.pose.y < 2)
  })

  rated("bodies that stay in touch are not told of a stop, whatever they touch", setup => {
    const { add, step, told } = yard(setup)
    const bodies = [
      add({ kind: "fixed", width: 20 }), add({ at: { y: 1 } }), add({ at: { y: 2 } }),
      add({ kind: "kinematic", at: { x: 5, y: 1 } })
    ]
    step(30)
    const begun = ["begin 0/1", "begin 0/3", "begin 1/2"]
    assert.deepEqual([...told].sort(), begun)
    for (const rate of [0, 0.25, 0, 1, 0, 2, 1]) {
      for (const [count, steps] of [[2, 1], [bodies.length, 90]] as const) {
        bodies.slice(0, count).forEach(body => { body.rate = rate })
        const { contacts } = step(steps)
        assert.deepEqual(contacts.map(({ phase }) => phase), ["stay", "stay", "stay"])
      }
    }
    assert.deepEqual([...told].sort(), begun)
    close(bodies[2]!.pose.y, 2, 0.02)
  })

  rated("a kinematic body goes at its velocity times its rate and keeps the velocity", setup => {
    const { add, step } = yard(setup), lift = add({ kind: "kinematic", at: { vx: 0.7, vy: 0.3 } })
    lift.rate = 0.3
    step()
    const { velocity } = copy(lift)
    close(velocity.x, 0.7, 0.000001)
    step(299)
    // A velocity the solver gave back is the one it takes again.
    assert.deepEqual(lift.velocity, velocity)
    close(lift.pose.x, 0.7 * 0.3 * 5, 0.0001)
    lift.rate = 0
    const before = copy(lift)
    step(60)
    assert.deepEqual(copy(lift), before)
    lift.rate = 1
    step(60)
    close(lift.pose.x, 0.7 * 0.3 * 5 + 0.7, 0.0001)
  })

  rated("a turn that is locked stays locked after a stop, and a free one comes back", setup => {
    const { add, step, spin } = yard(setup, 0)
    const locked = add({ lockRotation: true }), free = add({ at: { y: 5 } })
    for (const rate of [0, 1]) {
      locked.rate = free.rate = rate
      step()
    }
    for (const { impulse } of [locked, free]) Object.assign(impulse, { [setup.spin]: 1 })
    step(10)
    assert.equal(spin(locked.velocity), 0)
    assert.ok(spin(free.velocity) > 1)
  })

  rated("a restored world goes on with the same bytes, and a rate of 1 is no rate", setup => {
    const [live, restored, plain] = [0, 1, 2].map(() => {
      const { add, ...rest } = yard(setup)
      add({ kind: "fixed", width: 20 })
      const box = add({ linearDamping: 0.2, at: { y: 1, vx: 1 } })
      return { ...rest, box, all: [box, add({ at: { y: 3, spin: 1 } }), add({ kind: "kinematic", at: { x: -4, y: 1, vx: 0.4 } })] }
    })
    for (let i = 0; i < 240; i++) {
      const rate = [1, 0.3, 0, 1.7, 0, 1][Math.floor(i / 40)]!
      for (const { all, box } of [live!, restored!]) {
        all.forEach(body => { body.rate = rate })
        if (i % 50 === 5) box.impulse.x = 0.5
      }
      if (i) restored!.reload()
      const { bytes } = live!.step()
      assert.deepEqual(restored!.step().bytes, bytes)
      if (i < 40) {
        if (i === 5) plain!.box.impulse.x = 0.5
        assert.deepEqual(plain!.step().bytes, bytes)
      }
    }
    assert.deepEqual(restored!.all, live!.all)
  })
}

suite("2D", plane, Rapier2D.layer)
suite("3D", space, Rapier3D.layer)
