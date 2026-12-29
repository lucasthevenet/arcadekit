// What bodies do on a heightfield, and on a mesh of the same triangles. `node design/heightfield/behave.ts falls`
import { Option } from "effect"
import { Vec3 } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/3d"
import { random, rowsOf, Scene, settings } from "../../packages/jolt/test/scene.ts"
import { dt, field, hill, sides, type Snapshot, type Solver, stats, time, withSolver } from "./shared.ts"

const [probe = "falls"] = process.argv.slice(2)
const alone = 0x0002_0001, land = 0x0001_0002
const drum = (corners: number, radius: number, half: number) => Shape.hull([-half, half].flatMap(y =>
  Array.from({ length: corners }, (_, i) => ({ x: radius * Math.cos(i * 2 * Math.PI / corners), y, z: radius * Math.sin(i * 2 * Math.PI / corners) }))))
const things = {
  sphere: Shape.sphere(0.4), box: Shape.box(0.6, 0.5, 0.7), capsule: Shape.capsule(0.5, 0.3), cylinder: Shape.cylinder(0.5, 0.4),
  cone: Shape.cone(0.6, 0.4), "hull of 12": drum(12, 0.4, 0.25), "pebble of 5 cm": Shape.sphere(0.05), "plank of 5 cm": Shape.box(2, 0.05, 0.3), "coin of 5 cm": Shape.cylinder(0.05, 0.3), "coin of 2 cm": Shape.cylinder(0.02, 0.3)
}
const steep = (x: number, z: number) => 0.5 * Math.sin(x * 0.8) + 0.4 * Math.cos(z * 0.9)

/** How many of 413 bodies end below the ground. */
function lost(solver: Solver, shape: Shape.Solid, ground: Shape.Heightfield, as: (ground: Shape.Heightfield) => Shape.Surface, speed: number) {
  const r = random(1), scene = new Scene(), world = settings(), half = ground.columns * ground.cell / 4
  scene.spawn(Body.fixed({ shape: as(ground), groups: land }), Vec3.zero)
  for (let i = 0; i < 413; i++) {
    const x = r.between(-half, half), z = r.between(-half, half), { height } = Option.getOrThrow(Shape.groundAt(ground, { x, z }))
    scene.spawn(Body.dynamic({ shape, groups: alone }), { x, y: height + 2, z, rotation: r.turn(), vy: -speed })
  }
  let snapshot: Snapshot | undefined
  for (let i = 0; i < 240; i++) snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
  return scene.rows.slice(1).filter(({ pose }) => {
    const at = Option.getOrUndefined(Shape.groundAt(ground, pose))
    return at && pose.y < at.height - 0.15
  }).length
}

const probes: Record<string, (solver: Solver) => unknown> = {
  falls: solver => Object.fromEntries(([["cells of 2 m", field(20, 2, steep)], ["cells of 0.5 m", field(80, 0.5, steep)]] as const).flatMap(([name, ground]) =>
    sides.map(([side, as]) => [`${name}, ${side}`, Object.fromEntries(Object.entries(things).map(([thing, shape]) => [thing, lost(solver, shape, ground, as, 0)]))]))),
  fast: solver => Object.fromEntries([20, 50, 100].flatMap(speed => sides.map(([side, as]) => {
    const ground = field(80, 1, hill)
    return [`${speed} m/s, ${side}`, Object.fromEntries(Object.entries(things).map(([thing, shape]) => [thing, lost(solver, shape, ground, as, speed)]))]
  }))),
  /** Slides without friction at 8 m/s over 12 m of flat ground and of a slope. */
  seams: solver => Object.fromEntries([0.25, 1].flatMap(cell => sides.map(([side, as]) => {
    const ground = as(field(Math.round(40 / cell), cell, () => 0))
    return [`cells of ${cell} m, ${side}`, Object.fromEntries((["sphere", "box", "capsule", "cylinder", "hull of 12"] as const).map(thing => {
      const world = settings(), scene = new Scene(), half = thing === "sphere" ? 0.4 : thing === "capsule" ? 0.55 : 0.25
      scene.spawn(Body.fixed({ shape: ground, friction: 0 }), Vec3.zero)
      const body = scene.spawn(Body.dynamic({ shape: things[thing], friction: 0 }), { x: -10.3, y: half, z: 0.17, vx: 8, vz: 1.3 })
      let snapshot: Snapshot | undefined, slowest = 9, top = 0
      for (let i = 0; i < 120; i++) {
        snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
        slowest = Math.min(slowest, body.velocity.x)
        top = Math.max(top, body.pose.y - half)
      }
      return [thing, `${slowest.toFixed(2)}, ${(top * 1000).toFixed(1)} mm`]
    }))]
  }))),
  /** Milliseconds of a tick with its save, all bodies awake. The sides take turns. */
  cost(solver) {
    const cases = [["500 boxes", 500, 64], ["500 boxes", 500, 256], ["50 boxes", 50, 256], ["500 capsules", 500, 256]] as const
    return Object.fromEntries(cases.flatMap(([name, count, n]) => {
      const runs = sides.map(([side, as]) => {
        const r = random(3), scene = new Scene(), world = settings(), ground = field(n)
        scene.spawn(Body.fixed({ shape: as(ground) }), Vec3.zero)
        for (let i = 0; i < count; i++) {
          const x = i % 20 * 1.1 - 11, z = Math.floor(i / 20) * 1.1 - 12
          scene.spawn(Body.dynamic({ shape: name.endsWith("capsules") ? things.capsule : things.box, canSleep: false }), { x, y: Option.getOrThrow(Shape.groundAt(ground, { x, z })).height + 1, z, rotation: r.turn() })
        }
        return { side, scene, world, snapshot: undefined as Snapshot | undefined, ms: [] as number[] }
      })
      for (let i = 0; i < 300; i++) for (const run of runs) {
        const took = time(() => { run.snapshot = solver.step(run.world, run.snapshot, rowsOf(run.scene.rows), dt) })
        if (i >= 100) run.ms.push(took)
      }
      return runs.map(({ side, ms }) => [`${name} on ${n} by ${n}, ${side}`, { ms: stats(ms) }])
    }))
  }
}
await withSolver(solver => console.table(probes[probe]!(solver)))
