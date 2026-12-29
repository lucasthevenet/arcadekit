// The limits of issue 1031, measured through both solver packages. `node packages/jolt/bench/limits.ts jolt falls`
import { Effect, type Layer } from "effect"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Physics3D, Shape } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { hills, random, rowsOf, Scene, settings } from "../test/scene.ts"

const [name = "jolt", probe = "falls"] = process.argv.slice(2)
const layers: Record<string, Layer.Layer<Physics3D.Engine, unknown>> = { jolt: Jolt3D.layer, rapier: Rapier3D.layer }
const dt = 1 / 60
type Solver = Physics3D.Solver
type Snapshot = Physics3D.Snapshot

const drum = (corners: number, radius: number, half: number) => Shape.hull([-half, half].flatMap(y =>
  Array.from({ length: corners }, (_, i) => ({ x: radius * Math.cos(i * 2 * Math.PI / corners), y, z: radius * Math.sin(i * 2 * Math.PI / corners) }))))
const time = (use: () => void) => { const at = performance.now(); use(); return performance.now() - at }
const median = (of: number[]) => +[...of].sort((a, b) => a - b)[of.length >> 1]!.toFixed(2)
/** The hills of the issue, 40 m along each side. */
function slopes() {
  const vertices: number[] = [], triangles: number[] = []
  for (let i = 0; i <= 20; i++) for (let j = 0; j <= 20; j++) {
    const x = i * 2 - 20, z = j * 2 - 20
    vertices.push(x, 0.5 * Math.sin(x * 0.8) + 0.4 * Math.cos(z * 0.9), z)
  }
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) {
    const a = i * 21 + j, b = a + 21
    triangles.push(a, a + 1, b, a + 1, b + 1, b)
  }
  return Shape.mesh({ vertices, triangles })
}
/** Bodies with these meet only what is fixed. */
const alone = 0x0002_0001, ground = 0x0001_0002

const shapes = { capsule: Shape.capsule(0.8, 0.3), box: Shape.box(0.6, 1.4, 0.6), cylinder: Shape.cylinder(1.4, 0.3) }
/** Walk for a second from x = 0 to a step or a wall at x = 2, and tell how the walk went. */
function walk(solver: Solver, shape: Shape.Solid, height: number, block: number, speed: number, way: number, step: boolean) {
  const world = settings(), scene = new Scene()
  scene.spawn(Body.fixed({ shape: Shape.box(80, 1, 80) }), { x: 0, y: -0.5, z: 0 })
  scene.spawn(Body.fixed({ shape: Shape.box(block, height, block) }), { x: 2 + block / 2, y: height / 2, z: 0 })
  const self = scene.spawn(Body.kinematic({ shape }), { x: 0.8, y: 0.711, z: 0 })
  let snapshot = solver.step(world, undefined, rowsOf(scene.rows), dt), fall = 0
  for (let i = 0; i < 60; i++) {
    fall -= 20 * dt
    const wanted = { x: Math.cos(way) * speed * dt, y: fall * dt, z: Math.sin(way) * speed * dt }
    const { movement: m, grounded } = solver.restore(world, snapshot).moveCharacter(self.entity, wanted,
      { snap: 0.1, ...step && { step: { height: 0.3, width: 0.2 } } }).pipe(o => o._tag === "Some" ? o.value : undefined!)
    if (grounded) fall = 0
    Object.assign(self.velocity, { x: Math.fround(m.x / dt), y: Math.fround(m.y / dt), z: Math.fround(m.z / dt) })
    snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
  }
  return self.pose
}

const probes: Record<string, (solver: Solver) => unknown> = {
  /** How many of 413 fall through hills, for each shape. */
  falls(solver) {
    const bodies = {
      "hull of 8": drum(8, 0.4, 0.25), "hull of 12": drum(12, 0.4, 0.25), "hull of 16": drum(16, 0.4, 0.25), "hull of 32": drum(32, 0.4, 0.25),
      cylinder: Shape.cylinder(0.5, 0.4), cone: Shape.cone(0.6, 0.4), "coin of 5 cm": Shape.cylinder(0.05, 0.3), "coin of 2 cm": Shape.cylinder(0.02, 0.3)
    }
    return Object.fromEntries(Object.entries(bodies).map(([name, shape]) => {
      const r = random(1), scene = new Scene(), world = settings()
      scene.spawn(Body.fixed({ shape: slopes(), groups: ground }), Vec3.zero)
      for (let i = 0; i < 413; i++) scene.spawn(Body.dynamic({ shape, groups: alone }), { x: r.between(-10, 10), y: 2, z: r.between(-10, 10), rotation: r.turn() })
      let snapshot: Snapshot | undefined
      for (let i = 0; i < 240; i++) snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
      // What rolled over the edge did not fall through.
      return [name, scene.rows.filter(({ pose }) => pose.y < -2 && Math.abs(pose.x) < 19 && Math.abs(pose.z) < 19).length]
    }))
  },
  /** The share of walks that get up a step, with a limit of 0.3 m. */
  steps(solver) {
    return Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, Object.fromEntries(
      [0.1, 0.2, 0.28, 0.29, 0.3, 0.302, 0.305, 0.31, 0.32, 0.34, 0.38, 0.42].map(height => {
        const r = random(23)
        let up = 0
        for (let i = 0; i < 50; i++) if (walk(solver, shape, height, 20, r.between(2, 6), r.between(-0.9, 0.9), true).x > 2) up++
        return [height, `${up * 2}%`]
      }))]))
  },
  /** How deep a character ends in a wall of any size, in metres. */
  walls(solver) {
    return Object.fromEntries(Object.entries(shapes).map(([name, shape]) => {
      const r = random(17)
      let worst = -1, deep = 0
      for (let i = 0; i < 300; i++) {
        const { x } = walk(solver, shape, r.between(1, 8), r.one([24, 160, 2000]), r.between(2, 6), r.between(-1.2, 1.2), i % 2 === 0)
        worst = Math.max(worst, x + 0.3 - 2)
        if (x + 0.3 - 2 > 0.001) deep++
      }
      return [name, `${deep} of 300 over 1 mm, worst ${worst.toFixed(4)}`]
    }))
  },
  /** Walks across tilted meshes that end up short, although nothing is in the way. */
  tilted(solver) {
    return Object.fromEntries(Object.entries(shapes).map(([name, shape]) => {
      const r = random(5)
      let stuck = 0
      for (let i = 0; i < 120; i++) {
        const world = settings(), scene = new Scene(), tilt = r.between(0, 0.4), face = r.between(0, 6), way = r.between(0, 6)
        const lean = Quat.fromAxisAngle({ x: Math.cos(face), y: 0, z: Math.sin(face) }, tilt)
        scene.spawn(Body.fixed({ shape: hills(20, 1, 0) }), { ...Vec3.zero, rotation: lean })
        const self = scene.spawn(Body.kinematic({ shape }), { x: 0, y: 1.2, z: 0 })
        let snapshot = solver.step(world, undefined, rowsOf(scene.rows), dt), fall = 0
        let from = { ...self.pose }
        for (let k = 0; k < 120; k++) {
          if (k === 40) from = { ...self.pose }
          fall -= 20 * dt
          const go = k < 40 ? 0 : 3
          const moved = solver.restore(world, snapshot).moveCharacter(self.entity, { x: Math.cos(way) * go * dt, y: fall * dt, z: Math.sin(way) * go * dt }, { snap: 0.1 })
          if (moved._tag === "None") throw new Error("no body")
          const { movement: m, grounded } = moved.value
          if (grounded) fall = 0
          Object.assign(self.velocity, { x: Math.fround(m.x / dt), y: Math.fround(m.y / dt), z: Math.fround(m.z / dt) })
          snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
        }
        if (Math.hypot(self.pose.x - from.x, self.pose.z - from.z) < 3) stuck++
      }
      return [name, `${stuck} of 120 went less than 3 of 4 m`]
    }))
  },
  /** How far bodies sink into a compound of 100 boxes, and what a ball loses on a row of boxes. */
  seams(solver) {
    const tiles = Shape.compound(Array.from({ length: 100 }, (_, i) => ({ shape: Shape.box(2, 1, 2), position: { x: i % 10 * 2 - 9, y: -0.5, z: Math.floor(i / 10) * 2 - 9 } })))
    const bodies = { ball: [Shape.sphere(0.3), 0.3], capsule: [Shape.capsule(0.6, 0.2), 0.2], cylinder: [Shape.cylinder(0.5, 0.3), 0.25], hull: [drum(16, 0.3, 0.25), 0.25], box: [Shape.box(0.6, 0.6, 0.6), 0.3] } as const
    const sinks = Object.fromEntries(Object.entries(bodies).map(([name, [shape, least]]) => {
      const r = random(1), scene = new Scene(), world = settings()
      scene.spawn(Body.fixed({ shape: tiles, groups: ground }), Vec3.zero)
      const drops = Array.from({ length: 100 }, () => scene.spawn(Body.dynamic({ shape, groups: alone }), { x: r.between(-5, 5), y: 1.5, z: r.between(-5, 5), rotation: r.turn(), vx: r.between(-3, 3), vz: r.between(-3, 3) }))
      const low = drops.map(() => 9)
      let snapshot: Snapshot | undefined
      for (let i = 0; i < 200; i++) {
        snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
        drops.forEach(({ pose: p }, i) => { if (Math.abs(p.x) < 9.6 && Math.abs(p.z) < 9.6) low[i] = Math.min(low[i]!, p.y) })
      }
      return [name, `${low.filter(y => least - y > 0.02).length} of 100 over 2 cm, worst ${(least - Math.min(...low)).toFixed(3)}`]
    }))
    const rolls = Object.fromEntries((["compound", "row"] as const).flatMap(kind => ([["ball", Shape.sphere(0.5), 0.5], ["box", Shape.box(0.8, 0.8, 0.8), 0.4]] as const).map(([name, shape, high]) => {
      const scene = new Scene(), world = settings(), at = (x: number) => ({ x, y: -0.5, z: 0 })
      if (kind === "row") for (let i = 0; i < 20; i++) scene.spawn(Body.fixed({ shape: Shape.box(1, 1, 4), friction: 0 }), at(i))
      else scene.spawn(Body.fixed({ shape: Shape.compound(Array.from({ length: 20 }, (_, i) => ({ shape: Shape.box(1, 1, 4), position: at(i) }))), friction: 0 }), Vec3.zero)
      const body = scene.spawn(Body.dynamic({ shape, friction: 0 }), { x: 0, y: high + 0.01, z: 0, vx: 8 })
      let snapshot: Snapshot | undefined, top = 0, slowest = 9
      for (let i = 0; i < 120 && body.pose.x < 18; i++) {
        snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
        top = Math.max(top, body.pose.y - high)
        slowest = Math.min(slowest, body.velocity.x)
      }
      return [`${name} at 8 m/s on a ${kind}`, `slowest ${slowest.toFixed(2)}, hop ${top.toFixed(3)}`]
    })))
    return { sinks, rolls }
  },
  /** Milliseconds of a tick with its save, of a tick from bytes, and the size of the bytes. All bodies stay awake. */
  cost(solver) {
    const crate = Shape.box(0.6, 0.6, 0.6), bell = Shape.compound([-0.4, 0.4].map(x => ({ shape: Shape.sphere(0.25), position: { x, y: 0, z: 0 } })))
    return Object.fromEntries(([["500 boxes on a mesh", 500, crate], ["50 boxes on a mesh", 50, crate], ["200 dumbbells on a mesh", 200, bell], ["50 dumbbells on a mesh", 50, bell]] as const).map(([name, count, shape]) => {
      const r = random(3), scene = new Scene(), world = settings()
      scene.spawn(Body.fixed({ shape: hills(71, 0.6, 0.4) }), Vec3.zero)
      for (let i = 0; i < count; i++) scene.spawn(Body.dynamic({ shape, canSleep: false }), { x: i % 10 * 0.9 - 4, y: 1.5 + Math.floor(i / 100) * 0.8, z: Math.floor(i / 10) % 10 * 0.9 - 4, rotation: r.turn() })
      let snapshot: Snapshot | undefined
      const steps: number[] = [], loads: number[] = []
      for (let i = 0; i < 300; i++) {
        const ms = time(() => { snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt) })
        if (i >= 120) steps.push(ms)
      }
      for (let i = 0; i < 30; i++) {
        const fresh = { ...snapshot!, bytes: snapshot!.bytes.slice() }
        loads.push(time(() => { solver.restore(world, fresh) }))
      }
      return [name, { "step and save": median(steps), load: median(loads), bytes: snapshot!.bytes.length }]
    }))
  }
}

const found = await Effect.runPromise(Effect.map(Physics3D.Engine, probes[probe]!).pipe(Effect.provide(layers[name]!)))
console.log(JSON.stringify({ [name]: { [probe]: found } }, undefined, 1))
