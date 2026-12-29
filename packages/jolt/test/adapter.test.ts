import { describe, expect, it } from "vitest"
import { Option } from "effect"
import { Vec3 } from "arcadekit/math"
import { Body, type Physics3D, Shape } from "arcadekit/physics/3d"
import { hills, random, rowsOf, Scene, settings, withSolver } from "./scene.ts"

const dt = 1 / 60
const world = settings()
const run = (solver: Physics3D.Solver, scene: Scene, ticks: number, each: () => void = () => {}) => {
  let snapshot = solver.step(world, undefined, rowsOf(scene.rows), dt)
  for (let i = 1; i < ticks; i++) {
    each()
    snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
  }
  return snapshot
}
const floor = { shape: Shape.box(80, 1, 80), friction: 0 }

describe("a solver of Jolt", () => {
  it("refuses bytes that do not fit the bodies, and goes on", () => withSolver(solver => {
    const scene = new Scene()
    scene.spawn(Body.dynamic({ shape: Shape.sphere(0.5) }), Vec3.zero)
    const good = run(solver, scene, 3)
    expect(good.solver).toBe("jolt3d/5.6.0/1")
    for (const bytes of [good.bytes.slice(0, -1), new Uint8Array(0), Uint8Array.from([...good.bytes, 0])]) {
      expect(() => solver.restore(world, { ...good, bytes })).toThrow(/do not fit/)
    }
    expect(() => solver.restore(world, { ...good, links: [] })).toThrow(/do not fit/)
    expect(solver.step(world, { ...good }, rowsOf(scene.copy()), dt).bytes).toEqual(solver.step(world, good, rowsOf(scene.rows), dt).bytes)
  }))

  it("answers nothing after its scope", async () => {
    const scene = new Scene()
    scene.spawn(Body.dynamic({ shape: Shape.sphere(0.5) }), Vec3.zero)
    const { solver, frame, snapshot } = await withSolver(solver => {
      const snapshot = run(solver, scene, 1)
      return { solver, snapshot, frame: solver.restore(world, snapshot) }
    })
    expect(() => frame.point(Vec3.zero)).toThrow(/scope has closed/)
    expect(() => solver.step(world, snapshot, rowsOf(scene.rows), dt)).toThrow(/scope has closed/)
  })

  it("starts over with more room when a tick has too many contacts, and gets the same bytes from a restored world", () => withSolver(solver => {
    // Each of these meets hundreds of the others at once.
    const scene = new Scene(), r = random(4)
    for (let i = 0; i < 90; i++) scene.spawn(Body.dynamic({ shape: Shape.box(1, 1, 1) }), { ...r.vector(0.4), rotation: r.turn() })
    let live = solver.step(world, undefined, rowsOf(scene.rows), dt)
    for (let i = 0; i < 5; i++) {
      const copy = scene.copy(), again = solver.step(world, { ...live }, rowsOf(copy), dt)
      live = solver.step(world, live, rowsOf(scene.rows), dt)
      expect(Buffer.compare(again.bytes, live.bytes)).toBe(0)
      expect(copy).toEqual(scene.rows)
    }
    expect(live.contacts.length).toBeGreaterThan(400)
  }))

  it("saves a mesh once, with its body and not in the bytes", () => withSolver(solver => {
    const sizes = [4, 70].map(cells => {
      const scene = new Scene()
      scene.spawn(Body.fixed({ shape: hills(cells, 1, 0.3) }), Vec3.zero)
      scene.spawn(Body.dynamic({ shape: Shape.sphere(0.5) }), { x: 0, y: 5, z: 0 })
      return run(solver, scene, 2).bytes.length
    })
    expect(sizes[1]).toBe(sizes[0])
    expect(sizes[0]).toBeLessThan(400)
  }))
})

describe("what Rapier 0.21 does not do", () => {
  it("keeps hulls with many corners on a mesh", () => withSolver(solver => {
    const drum = Shape.hull([-0.25, 0.25].flatMap(y => Array.from({ length: 16 }, (_, i) => ({ x: 0.4 * Math.cos(i * Math.PI / 8), y, z: 0.4 * Math.sin(i * Math.PI / 8) }))))
    const scene = new Scene(), r = random(1)
    scene.spawn(Body.fixed({ shape: hills(20, 2, 0.9), groups: 0x0001_0002 }), Vec3.zero)
    for (let i = 0; i < 200; i++) scene.spawn(Body.dynamic({ shape: drum, groups: 0x0002_0001 }), { x: r.between(-10, 10), y: 2, z: r.between(-10, 10), rotation: r.turn() })
    run(solver, scene, 200)
    expect(scene.rows.filter(({ pose: p }) => p.y < -2 && Math.abs(p.x) < 19 && Math.abs(p.z) < 19)).toEqual([])
  }))

  it.each([["capsule", Shape.capsule(0.8, 0.3)], ["box", Shape.box(0.6, 1.4, 0.6)], ["cylinder", Shape.cylinder(1.4, 0.3)]])(
    "takes a %s up a step as high as it may be, and no higher", (_, shape) => withSolver(solver => {
      const reached = [0.29, 0.3, 0.31].map(height => {
        const scene = new Scene()
        scene.spawn(Body.fixed(floor), { x: 0, y: -0.5, z: 0 })
        scene.spawn(Body.fixed({ shape: Shape.box(20, height, 20) }), { x: 12, y: height / 2, z: 0 })
        const self = scene.spawn(Body.kinematic({ shape }), { x: 1, y: 0.71, z: 0 })
        let snapshot = solver.step(world, undefined, rowsOf(scene.rows), dt)
        for (let i = 0; i < 60; i++) {
          const { movement: m } = Option.getOrThrow(solver.restore(world, snapshot).moveCharacter(self.entity, { x: 0.05, y: -0.05, z: 0 }, { snap: 0.1, step: { height: 0.3, width: 0.2 } }))
          Object.assign(self.velocity, { x: Math.fround(m.x / dt), y: Math.fround(m.y / dt), z: Math.fround(m.z / dt) })
          snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
        }
        return self.pose.x > 2
      })
      expect(reached).toEqual([true, true, false])
    }))

  it.each([["ball", Shape.sphere(0.5), 0.5, 7.2], ["box", Shape.box(0.8, 0.8, 0.8), 0.4, 7.8]] as const)("takes a %s across the blocks of a floor", (_, shape, high, least) => withSolver(solver => {
    const scene = new Scene()
    for (let i = 0; i < 20; i++) scene.spawn(Body.fixed({ shape: Shape.box(1, 1, 4), friction: 0 }), { x: i, y: -0.5, z: 0 })
    const body = scene.spawn(Body.dynamic({ shape, friction: 0 }), { x: 0, y: high + 0.01, z: 0, vx: 8 })
    run(solver, scene, 120, () => {
      expect(body.velocity.x).toBeGreaterThan(least)
      expect(body.pose.y).toBeLessThan(high + 0.05)
    })
  }))

  it.each([["revolute", 3], ["revolute", -20], ["prismatic", 3], ["prismatic", -20]] as const)("stops a %s motor of speed %d at its limit", (kind, speed) => withSolver(solver => {
    // The hinge is a metre from a small ball, which is much harder to turn around it than on the spot.
    const turns = kind === "revolute", weightless = settings({ gravity: Vec3.zero })
    const scene = new Scene()
    const base = scene.spawn(Body.fixed({ shape: Shape.box(0.1, 0.1, 0.1) }), Vec3.zero)
    const { pose, velocity } = scene.spawn(Body.dynamic({
      shape: Shape.sphere(0.1),
      joints: [{ kind, parent: base.entity, anchor: { x: turns ? -1 : 0, y: 0, z: 0 }, axis: turns ? Vec3.unitZ : Vec3.unitX, limits: [-0.5, 0.5], motor: { speed, factor: 10_000 } }]
    }), { x: turns ? 1 : 0, y: 0, z: 0 })
    let snapshot: Physics3D.Snapshot | undefined, fastest = 0
    for (let i = 0; i < 120; i++) {
      snapshot = solver.step(weightless, snapshot, rowsOf(scene.rows), dt)
      const at = Math.sign(speed) * (turns ? 2 * Math.atan2(pose.qz, pose.qw) : pose.x)
      expect(at).toBeLessThan(0.502)
      if (i > 60) expect(at).toBeGreaterThan(0.498)
      fastest = Math.max(fastest, Math.abs(turns ? velocity.angularZ : velocity.x))
    }
    if (speed === 3) expect(fastest).toBeCloseTo(3, 1)
  }))
})
