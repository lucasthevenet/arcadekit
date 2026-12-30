import { describe, expect, it } from "vitest"
import { Option } from "effect"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Joint, type Physics3D, Shape } from "arcadekit/physics/3d"
import { hills, random, rowsOf, Scene, settings, solid, withSolver } from "./scene.ts"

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
    expect(good.solver).toBe("jolt3d/5.6.0/3")
    for (const bytes of [good.bytes.slice(0, -1), new Uint8Array(0), Uint8Array.from([...good.bytes, 0])]) {
      expect(() => solver.restore(world, { ...good, bytes })).toThrow(/do not fit/)
    }
    expect(() => solver.restore(world, { ...good, links: [] })).toThrow(/do not fit/)
    expect(solver.step(world, { ...good }, rowsOf(scene.copy()), dt).bytes).toEqual(solver.step(world, good, rowsOf(scene.rows), dt).bytes)
  }))

  it("tells of a shot in the tick in which it hits, also when it bounces off in that tick", () => withSolver(solver => {
    const scene = new Scene(), begins: number[] = [], still = settings({ gravity: Vec3.zero })
    scene.spawn(Body.fixed({ shape: Shape.box(1, 4, 4), restitution: 0.5 }), { x: 5, y: 0, z: 0 })
    const shot = scene.spawn(Body.dynamic({ shape: Shape.sphere(0.15), restitution: 0.5, ccd: true }), { x: 0, y: 0, z: 0, vx: 30 })
    let snapshot: Physics3D.Snapshot | undefined, turned = -1
    for (let tick = 0; tick < 20; tick++) {
      snapshot = solver.step(still, snapshot, rowsOf(scene.rows), dt)
      if (turned < 0 && shot.velocity.x < 0) turned = tick
      if (snapshot.contacts.some(contact => contact.phase === "begin")) begins.push(tick)
    }
    expect(begins).toEqual([turned])
  }))

  it("casts a shape only onto what it touches there", () => withSolver(solver => {
    const r = random(5)
    let hits = 0
    for (let at = 0; at < 200; at++) {
      const scene = new Scene(), size = () => r.between(0.1, 1)
      scene.spawn(Body.fixed({ shape: Shape.box(size(), size(), size()) }), { ...Vec3.zero, rotation: r.turn() })
      const frame = solver.restore(world, run(solver, scene, 1))
      for (let i = 0; i < 100; i++) {
        const w = size(), h = size(), d = size(), rotation = r.turn(), way = Vec3.normalize(r.vector(1)), from = Vec3.subtract(r.vector(0.8), Vec3.scale(way, 3))
        const hit = Option.getOrUndefined(frame.castShape(Shape.box(w, h, d), { ...from, rotation }, way, 6))
        if (!hit) continue
        hits++
        // The point of the hit, in the box that was cast.
        const p = Quat.rotate(Quat.inverse(rotation), Vec3.subtract(hit.point, Vec3.add(from, Vec3.scale(way, hit.distance))))
        expect(Math.max(Math.abs(p.x) - w / 2, Math.abs(p.y) - h / 2, Math.abs(p.z) - d / 2), `cast ${i} of world ${at}`).toBeLessThan(0.002)
      }
    }
    expect(hits).toBeGreaterThan(6000)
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

  it("draws the edges of every triangle, also of the parts of a compound", () => withSolver(solver => {
    const count = (shape: Shape.Shape) => {
      const scene = new Scene()
      scene.spawn(Body.fixed({ shape }), Vec3.zero)
      return solver.restore(world, run(solver, scene, 1)).lines().length
    }
    const box = Shape.box(1, 1, 1), triangles = 12, edges = 3, numbers = 6
    expect(count(box)).toBe(triangles * edges * numbers)
    expect(count(Shape.compound([{ shape: box }, { shape: box, position: { x: 2, y: 0, z: 0 } }]))).toBe(2 * triangles * edges * numbers)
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

describe("what 3D solvers often get wrong", () => {
  it("pulls a small body into place between two hinges that start far apart", () => withSolver(solver => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = random(seed), scene = new Scene(), anchor = { x: 0, y: 1, z: 0 }, axis = Vec3.unitZ
      const link = (parent: Physics3D.Row) => ({ joints: [Joint.revolute({ parent: parent.entity, parentAnchor: r.vector(0.5), anchor, axis, contacts: false })] })
      const arm = scene.spawn(Body.dynamic({ shape: Shape.capsule(0.6, 0.3), density: 1.6 }), { ...Vec3.zero, rotation: r.turn(), angular: r.vector(3) })
      const small = scene.spawn(Body.dynamic({ shape: Shape.cylinder(0.26, 0.19), density: 0.86, ...link(arm) }), anchor)
      scene.spawn(Body.dynamic({ shape: Shape.cone(0.45, 0.45), density: 0.35, lockRotation: true, ...link(small) }), { ...anchor, y: 2 })
      let fastest = 0
      run(solver, scene, 60, () => { for (const { velocity: v } of scene.rows) fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z)) })
      expect(fastest, `seed ${seed}`).toBeLessThan(100)
    }
  }))

  it("turns a chain of hinges with motors of any strength", () => withSolver(solver => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = random(seed), scene = new Scene()
      let last = scene.spawn(Body.dynamic({ shape: solid(r), density: r.between(0.2, 5) }), Vec3.zero)
      for (let i = 1; i <= 3; i++) {
        const motor = { speed: r.between(-3, 3), factor: 1e6 }, axis = Vec3.normalize(r.vector(1))
        const joints = [Joint.revolute({ parent: last.entity, parentAnchor: r.vector(0.5), anchor: { x: 0, y: 1, z: 0 }, axis, motor })]
        last = scene.spawn(Body.dynamic({ shape: solid(r), density: r.between(0.2, 5), joints }), { x: 0, y: i, z: 0 })
      }
      run(solver, scene, 90)
      for (const { velocity: v } of scene.rows) expect(Math.hypot(v.angularX, v.angularY, v.angularZ), `seed ${seed}`).toBeLessThan(100)
    }
  }))

  it("stops a fast hammer that only its handle brings to a wall", () => withSolver(solver => {
    // The center of mass is in the head, far from the middle, and it passes under the wall.
    const hammer = Shape.compound([{ shape: Shape.box(0.6, 0.6, 0.6) }, { shape: Shape.cylinder(1.6, 0.05), position: { x: 0, y: 1.1, z: 0 } }])
    const r = random(4)
    for (let i = 0; i < 50; i++) {
      const scene = new Scene()
      scene.spawn(Body.fixed({ shape: Shape.box(0.05, 2, 2) }), Vec3.zero)
      const thrown = scene.spawn(Body.dynamic({ shape: hammer }), { x: -r.between(3, 6), y: r.between(-2.7, -2.1), z: r.between(-0.6, 0.6), vx: 60 })
      run(solver, scene, 15)
      expect(thrown.velocity.x).toBeLessThan(59.9)
    }
  }))

  it("bounces a ball as high off a platform or a held body as off the ground", () => withSolver(solver => {
    const height = (body: Body.Definition, pace: number) => {
      const scene = new Scene()
      scene.spawn(body, Vec3.zero)
      for (const row of scene.rows) row.pace = pace
      // Slow for its size, as Jolt has another way for what is fast.
      const ball = scene.spawn(Body.dynamic({ shape: Shape.sphere(1), restitution: 1 }), { x: 0, y: 2.5, z: 0 })
      let live: Physics3D.Snapshot | undefined, top = 0
      for (let tick = 0; tick < 60; tick++) {
        live = solver.step(world, live, rowsOf(scene.rows), dt)
        if (tick > 35) top = Math.max(top, ball.pose.y)
      }
      return top
    }
    const slab = { shape: Shape.box(4, 1, 4), restitution: 1 }, ground = height(Body.fixed(slab), 1)
    expect(ground).toBeGreaterThan(2.3)
    expect(height(Body.kinematic(slab), 1)).toBe(ground)
    expect(height(Body.dynamic(slab), 0)).toBe(ground)
  }))

  describe("without friction, a hit in the middle of a step does not make a ball spin", () => {
    const weightless = settings({ gravity: Vec3.zero })
    const smooth = { friction: 0, restitution: 1 }, ball = Body.dynamic({ shape: Shape.sphere(0.25), ...smooth })
    const play = (solver: Physics3D.Solver, scene: Scene) => {
      let live: Physics3D.Snapshot | undefined
      for (let i = 0; i < 5; i++) live = solver.step(weightless, live, rowsOf(scene.rows), dt)
      for (const { velocity: v } of scene.rows) expect(Math.hypot(v.angularX, v.angularY, v.angularZ)).toBeLessThan(0.001)
    }

    // At 1.4 m/s Jolt moves the ball at once, and does not look for what is in its way.
    it.each([
      ["both are fast", { x: 1.3, y: -0.15, z: 0, vx: -60 }], ["they cross", { x: 0.1, y: -1.2, z: 0.1, vy: 60 }],
      ["the other is slow", { x: 0.2, y: -0.15, z: 0, vx: -1.4 }]
    ])("when %s, and energy and momentum stay", (_, other) => withSolver(solver => {
      const scene = new Scene()
      scene.spawn(ball, { x: -1.3, y: 0.15, z: 0, vx: 60 })
      scene.spawn(ball, other)
      const totals = () => (["x", "y", "z"] as const).map(k => scene.rows.reduce((sum, { velocity: v }) => sum + v[k], 0))
      const energy = () => scene.rows.reduce((sum, { velocity: v }) => sum + v.x ** 2 + v.y ** 2 + v.z ** 2, 0)
      const before = { energy: energy(), totals: totals(), y: scene.rows[0]!.velocity.y }
      play(solver, scene)
      expect(Math.abs(scene.rows[0]!.velocity.y - before.y)).toBeGreaterThan(1)
      expect(energy() / before.energy).toBeCloseTo(1, 5)
      totals().forEach((total, i) => expect(total).toBeCloseTo(before.totals[i]!, 3))
    }))

    it("when the floor has stopped it before that in the same step", () => withSolver(solver => {
      const scene = new Scene()
      scene.spawn(Body.fixed({ shape: Shape.box(10, 1, 10), ...smooth }), { x: 0, y: -0.5, z: 0 })
      const pushing = scene.spawn(ball, { x: -0.49, y: 0.3, z: 0, vx: 1.6 })
      scene.spawn(ball, { x: 0, y: 0.75, z: 0, vy: -60 })
      play(solver, scene)
      expect(Math.abs(pushing.velocity.x - 1.6)).toBeGreaterThan(1)
    }))
  })

  it.each([1, 0.03, 0.003])("makes a rock with many corners at a size of %d, and a ray finds it", size => withSolver(solver => {
    const r = random(3)
    for (const corners of [12, 40]) for (let i = 0; i < 40; i++) {
      const scene = new Scene()
      const points = Array.from({ length: corners }, () => Vec3.scale(Vec3.normalize(r.vector(1)), size / 2))
      scene.spawn(Body.fixed({ shape: Shape.hull([...points, { x: 0, y: size / 2, z: 0 }]) }), Vec3.zero)
      const frame = solver.restore(world, solver.step(world, undefined, rowsOf(scene.rows), dt))
      if (frame.point(Vec3.zero).length) expect(Option.isSome(frame.raycast({ x: 0, y: size, z: 0 }, { x: 0, y: -1, z: 0 }, size))).toBe(true)
    }
  }))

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
