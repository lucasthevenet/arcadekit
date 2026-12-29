// What a game author has to know: borders, digging, walking, large bodies. `node design/heightfield/limits.ts borders`
import { Option } from "effect"
import { Vec3 } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/3d"
import { random, rowsOf, Scene, settings } from "../../packages/jolt/test/scene.ts"
import { asMesh, dt, field, hill, sides, type Snapshot, type Solver, stats, time, withSolver } from "./shared.ts"

const [probe = "borders"] = process.argv.slice(2)
const things = { sphere: [Shape.sphere(0.4), 0.4], box: [Shape.box(0.6, 0.5, 0.7), 0.25], capsule: [Shape.capsule(0.5, 0.3), 0.55], cylinder: [Shape.cylinder(0.5, 0.4), 0.25] } as const
const heightAt = (ground: Shape.Heightfield, x: number, z: number) => Option.getOrThrow(Shape.groundAt(ground, { x, z })).height

const probes: Record<string, (solver: Solver) => unknown> = {
  /** 40 bodies of each kind slide without friction over x = 0 at 8 m/s, where two grounds meet. Flat, and on a slope of 1 in 5. */
  borders: solver => Object.fromEntries([0, 0.2].flatMap(slope => {
    const up = (x: number) => x * slope, tilt = Math.atan(slope), along = { x: Math.cos(tilt), y: Math.sin(tilt) }
    const pair = (as: (ground: Shape.Heightfield) => Shape.Surface) => [-10, 10].map(x => [as(field(20, 1, at => up(at + x))), x] as const)
    const grounds: [string, (readonly [Shape.Shape, number, number?])[]][] = [
      ["one heightfield", [[field(40, 1, up), 0]]], ["two heightfields", pair(ground => ground)], ["two meshes", pair(asMesh)],
      ...slope ? [] : [["two boxes", [[Shape.box(20, 2, 20), -10, -1], [Shape.box(20, 2, 20), 10, -1]]] as [string, [Shape.Shape, number, number][]]]
    ]
    return grounds.map(([kind, parts]) => [`slope ${slope}, ${kind}`, Object.fromEntries(Object.entries(things).map(([name, [shape, half]]) => {
      const hops: number[] = []
      let change = 0
      for (let run = 0; run < 40; run++) {
        // Gravity is square to the slope, so nothing but a bump changes the speed along it.
        const scene = new Scene(), world = settings({ gravity: { x: 9.81 * along.y, y: -9.81 * along.x, z: 0 } }), from = -5 + run * 0.013
        for (const [ground, x, y = 0] of parts) scene.spawn(Body.fixed({ shape: ground, friction: 0 }), { x, y, z: 0 })
        const body = scene.spawn(Body.dynamic({ shape, friction: 0 }), {
          x: from - along.y * half, y: from * slope + along.x * half, z: 0.17 + run * 0.09,
          rotation: { x: 0, y: 0, z: Math.sin(tilt / 2), w: Math.cos(tilt / 2) }, vx: 8 * along.x, vy: 8 * along.y
        })
        let snapshot: Snapshot | undefined, hop = 0
        for (let i = 0; i < 75; i++) {
          snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
          hop = Math.max(hop, body.pose.y * along.x - body.pose.x * along.y - half)
          change = Math.max(change, Math.abs(body.velocity.x * along.x + body.velocity.y * along.y - 8))
        }
        hops.push(hop * 1000)
      }
      return [name, `${hops.filter(hop => hop > 5).length} of 40 hop, most ${Math.max(...hops).toFixed(1)} mm, speed off ${change.toFixed(2)}`]
    }))])
  })),
  /** The time to dig a hole with the recipe of the design, and the tick that takes it. 50 boxes rest on the ground. */
  dig: solver => Object.fromEntries([64, 128, 256].flatMap(n => sides.map(([side, as]) => {
    const world = settings(), scene = new Scene(), r = random(2)
    let ground = field(n)
    const land = scene.spawn(Body.fixed({ shape: as(ground) }), Vec3.zero)
    for (let i = 0; i < 50; i++) { const x = r.between(-20, 20), z = r.between(-20, 20); scene.spawn(Body.dynamic({ shape: things.box[0] }), { x, y: heightAt(ground, x, z) + 0.6, z }) }
    let snapshot: Snapshot | undefined
    for (let i = 0; i < 300; i++) snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
    const makes: number[] = [], ticks: number[] = [], plain: number[] = []
    for (let i = 0; i < 12; i++) {
      const cx = r.between(-20, 20), cz = r.between(-20, 20), before = ground
      makes.push(time(() => {
        ground = Shape.sculpt(before, (h, x, z) => h === null ? null : h - Math.max(0, 1 - ((x - cx) ** 2 + (z - cz) ** 2) / 9))
        land.body = Body.fixed({ shape: as(ground) })
      }))
      ticks.push(time(() => { snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt) }))
      plain.push(time(() => { snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt) }))
    }
    return [`${n} by ${n}, ${side}`, { "make ms": stats(makes), "tick that takes it ms": stats(ticks), "tick after ms": stats(plain) }]
  }))),
  /** The ground rises under a box of 1 m that rests on it. Where the box is 3 s later, from the new ground. */
  raise: solver => Object.fromEntries(sides.map(([side, as]) => [side, Object.fromEntries([0.1, 0.3, 0.45, 0.55, 0.8, 1.2].map(by => {
    const world = settings(), scene = new Scene(), land = scene.spawn(Body.fixed({ shape: as(field(20, 1, () => 0)) }), Vec3.zero)
    const box = scene.spawn(Body.dynamic({ shape: Shape.box(1, 1, 1) }), { x: 0.2, y: 0.5, z: 0.3 })
    let snapshot: Snapshot | undefined, top = 0
    for (let i = 0; i < 60; i++) snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
    land.body = Body.fixed({ shape: as(field(20, 1, () => by)) })
    for (let i = 0; i < 180; i++) { snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt); top = Math.max(top, box.pose.y) }
    return [`by ${by} m`, `${(box.pose.y - by - 0.5).toFixed(2)}, top ${(top - by - 0.5).toFixed(2)}`]
  }))])),
  /** Characters that walk for 4 s over hills at 3 m/s, in any direction. How many go less than 75% of the way, and the time of a move. */
  walk: solver => Object.fromEntries(sides.flatMap(([side, as]) => (["capsule", "box", "cylinder"] as const).map(name => {
    const ground = field(120, 1, (x, z) => 0.35 * hill(x, z)), world = settings(), scene = new Scene(), r = random(5), [shape, half] = things[name]
    scene.spawn(Body.fixed({ shape: as(ground) }), Vec3.zero)
    const walkers = Array.from({ length: 100 }, () => {
      const x = r.between(-40, 40), z = r.between(-40, 40), turn = r.between(0, 6.28)
      return { from: { x, z }, vx: 3 * Math.cos(turn), vz: 3 * Math.sin(turn), row: scene.spawn(Body.kinematic({ shape, groups: 0x0002_0001 }), { x, y: heightAt(ground, x, z) + half + 0.3, z }) }
    })
    let snapshot = solver.step(world, undefined, rowsOf(scene.rows), dt), low = 9, high = 0, air = 0
    const ms: number[] = []
    for (let i = 0; i < 270; i++) {
      const frame = solver.restore(world, snapshot)
      ms.push(time(() => {
        for (const { row, vx, vz } of walkers) {
          const { movement: m, grounded } = Option.getOrThrow(frame.moveCharacter(row.entity, { x: i < 30 ? 0 : vx * dt, y: -4 * dt, z: i < 30 ? 0 : vz * dt }, { snap: 0.2, step: { height: 0.3, width: 0.1 } }))
          Object.assign(row.velocity, { x: Math.fround(m.x / dt), y: Math.fround(m.y / dt), z: Math.fround(m.z / dt) })
          if (i > 30 && !grounded) air++
        }
      }) * 10)
      snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
      if (i > 30) for (const { row: { pose } } of walkers) {
        const above = pose.y - half - heightAt(ground, pose.x, pose.z)
        low = Math.min(low, above)
        high = Math.max(high, above)
      }
    }
    const short = walkers.filter(({ from, row: { pose } }) => Math.hypot(pose.x - from.x, pose.z - from.z) < 9).length
    return [`${name}, ${side}`, { "short of 9 of 12 m": short, "ticks in the air %": +(air / 239).toFixed(2), "lowest above ground": +low.toFixed(3), "highest": +high.toFixed(3), "µs a move": stats(ms) }]
  }))),
  /** One box that slides on the ground, by its size in cells. */
  large: solver => Object.fromEntries(([[0.6, 1], [5, 1], [10, 1], [20, 1], [20, 0.25]] as const).map(([size, cell]) => {
    const runs = sides.map(([side, as]) => {
      const world = settings(), scene = new Scene()
      scene.spawn(Body.fixed({ shape: as(field(Math.round(60 / cell), cell, (x, z) => 0.05 * hill(x, z))) }), Vec3.zero)
      scene.spawn(Body.dynamic({ shape: Shape.box(size, 1, size), canSleep: false }), { x: 0, y: 1.2, z: 0, vx: 1 })
      return { side, world, scene, snapshot: undefined as Snapshot | undefined, ms: [] as number[] }
    })
    for (let i = 0; i < 200; i++) for (const run of runs) {
      const took = time(() => { run.snapshot = solver.step(run.world, run.snapshot, rowsOf(run.scene.rows), dt) })
      if (i > 60) run.ms.push(took)
    }
    return [`box of ${size} m on cells of ${cell} m`, Object.fromEntries(runs.map(({ side, ms, snapshot }) => [side, `${stats(ms)} ms, ${snapshot!.bytes.length} bytes`]))]
  })),
  /** How many of 413 thin things fall through hills of 1 m cells, by substeps and `lengthUnit`. */
  thin: solver => Object.fromEntries(([[1, 1], [2, 1], [4, 1], [1, 0.1]] as const).map(([substeps, lengthUnit]) => {
    return [`substeps ${substeps}, lengthUnit ${lengthUnit}`, Object.fromEntries(([["plank of 5 cm", Shape.box(2, 0.05, 0.3)], ["plank of 10 cm", Shape.box(2, 0.1, 0.3)], ["plank of 20 cm", Shape.box(2, 0.2, 0.3)], ["coin of 5 cm", Shape.cylinder(0.05, 0.3)], ["coin of 2 cm", Shape.cylinder(0.02, 0.3)]] as const).map(([name, shape]) => {
      const r = random(1), scene = new Scene(), world = settings({ substeps, lengthUnit }), ground = field(80)
      scene.spawn(Body.fixed({ shape: ground, groups: 0x0001_0002 }), Vec3.zero)
      for (let i = 0; i < 413; i++) { const x = r.between(-20, 20), z = r.between(-20, 20); scene.spawn(Body.dynamic({ shape, groups: 0x0002_0001 }), { x, y: heightAt(ground, x, z) + 2, z, rotation: r.turn() }) }
      let snapshot: Snapshot | undefined
      for (let i = 0; i < 240; i++) snapshot = solver.step(world, snapshot, rowsOf(scene.rows), dt)
      return [name, scene.rows.slice(1).filter(({ pose }) => Option.exists(Shape.groundAt(ground, pose), at => pose.y < at.height - 0.15)).length]
    }))]
  }))
}
await withSolver(solver => console.table(probes[probe]!(solver)))
