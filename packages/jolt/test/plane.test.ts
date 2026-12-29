/** What the plane adds to Jolt, which only has space. The suites in `packages/rapier/test` hold what every 2D engine does. */
import { describe, expect, it } from "vitest"
import { Vec2 } from "arcadekit/math"
import { Physics } from "arcadekit/physics"
import { Body, type Physics2D, Shape } from "arcadekit/physics/2d"
import { floats, random } from "./scene.ts"
import { hillAt, hills2D, joint2D, notched, Scene2D, shape2D, withSolver2D } from "./scene2d.ts"

const square = [{ x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }]
/** Bodies with these meet only what is fixed. */
const alone = 0x0002_0001, ground = 0x0001_0002

describe("a floor of tiles", () => {
  const tiles: Record<string, Body.Definition> = {
    "of boxes": Body.fixed({ shape: Shape.box(1, 1), friction: 0 }),
    "of outlines": Body.fixed({ shape: Shape.polygon(square), friction: 0 }),
    "that a node moves": Body.kinematic({ shape: Shape.box(1, 1), friction: 0 }),
    "that overlap": Body.fixed({ shape: Shape.box(1.1, 1), friction: 0 }),
    "with gaps of a millimetre": Body.fixed({ shape: Shape.box(0.999, 1), friction: 0 })
  }
  const bodies = [
    { shape: Shape.circle(0.3), up: 0.3 }, { shape: Shape.box(0.6, 0.6), up: 0.3 }, { shape: Shape.capsule(0.6, 0.3), up: 0.6 },
    { shape: Shape.polygon([{ x: -0.3, y: -0.3 }, { x: 0.3, y: -0.3 }, { x: 0.2, y: 0.3 }]), up: 0.3 }
  ]
  // Lying, as a slope, and as the wall of a game that is seen from above.
  it.each(Object.keys(tiles).flatMap(name => [0, 0.35, Math.PI / 2].map(angle => ({ name, angle }))))("$name at an angle of $angle has no seams", ({ name, angle }) => withSolver2D(solver => {
    const { x: c, y: s } = Vec2.fromAngle(angle), place = (x: number, y: number) => ({ x: x * c - y * s, y: x * s + y * c })
    for (const { shape, up } of bodies) for (const speed of [2, 8]) {
      // What pulls presses on the floor alone.
      const scene = new Scene2D(solver, { gravity: { x: 9.81 * s, y: -9.81 * c } }), what = `${shape.kind} at ${speed}`
      for (let i = -2; i < 24; i++) scene.spawn(tiles[name]!, { ...place(i, -0.5), angle })
      const body = scene.spawn(Body.dynamic({ shape, friction: 0, lockRotation: shape.kind === "capsule" }), { ...place(0.13, up), angle, vx: speed * c, vy: speed * s })
      scene.run(150, tick => {
        const { velocity: v, pose: p } = body
        expect((v.x * c + v.y * s) / speed, `${what} in tick ${tick}`).toBeGreaterThan(0.99)
        expect(Math.abs(p.y * c - p.x * s - up), `${what} in tick ${tick}`).toBeLessThan(0.01)
      })
    }
  }))

  it("still has corners and steps where nothing lies beside them", () => withSolver2D(solver => {
    for (const { shape, up } of bodies) for (const lift of [0.1, 0.5, 1]) {
      const scene = new Scene2D(solver)
      for (let i = -2; i < 24; i++) scene.spawn(tiles["of boxes"]!, { x: i, y: i < 4 ? -0.5 : lift - 0.5 })
      const body = scene.spawn(Body.dynamic({ shape, friction: 0, lockRotation: true }), { x: 0, y: up, vx: 1 })
      scene.run(300)
      expect(body.pose.x, `${shape.kind} at ${lift}`).toBeLessThan(3.5)
    }
    // Over the edge of the last tile.
    const scene = new Scene2D(solver)
    for (let i = 0; i < 4; i++) scene.spawn(tiles["of boxes"]!, { x: i, y: -0.5 })
    const box = scene.spawn(Body.dynamic({ shape: Shape.box(0.6, 0.6), friction: 0 }), { x: 0, y: 0.3, vx: 2 })
    scene.run(240)
    expect(box.pose.y).toBeLessThan(-3)
  }))

  it("keeps in a room what is shot at its seams and its corners", () => withSolver2D(solver => {
    const r = random(3), scene = new Scene2D(solver, { gravity: Vec2.zero })
    for (let i = 0; i <= 8; i++) for (const [x, y] of [[i, 0], [i, 8], [0, i], [8, i]] as const) scene.spawn(Body.fixed({ shape: Shape.box(1, 1), groups: ground }), { x, y })
    const shots = Array.from({ length: 120 }, (_, i) => {
      const way = Vec2.fromAngle(r.between(-3, 3)), speed = r.one([20, 80, 200])
      return scene.spawn(Body.dynamic({ shape: i % 2 ? Shape.circle(0.05) : Shape.box(0.1, 0.1), groups: alone, restitution: 1 }), { x: 4, y: 4, vx: way.x * speed, vy: way.y * speed })
    })
    scene.run(200)
    for (const { pose } of shots) expect(Math.max(Math.abs(pose.x - 4), Math.abs(pose.y - 4))).toBeLessThan(3.5)
  }))
})

it("lets nothing sink into an outline of hills, however thin or small", () => withSolver2D(solver => {
  const shapes = {
    ball: Shape.circle(0.4), pebble: Shape.circle(0.015), box: Shape.box(0.6, 0.5), "plank of 1 cm": Shape.box(0.6, 0.01),
    capsule: Shape.capsule(0.5, 0.1), notched
  }
  for (const [name, shape] of Object.entries(shapes)) {
    const r = random(1), scene = new Scene2D(solver)
    scene.spawn(Body.fixed({ shape: hills2D, groups: ground }), { x: 0, y: 0 })
    const drops = Array.from({ length: 150 }, () => scene.spawn(Body.dynamic({ shape, groups: alone }), {
      x: r.between(-15, 15), y: r.between(2, 5), angle: r.between(-3, 3), vx: r.between(-3, 3), angular: r.between(-3, 3)
    }))
    scene.run(200)
    // What rolled over the edge did not sink. The solver leaves an overlap of 5 mm, which is half of the plank.
    expect(drops.filter(({ pose: { x, y } }) => Math.abs(x) < 21 && y < hillAt(x) - 0.01).length, name).toBe(0)
  }
}))

it("stands towers and carries what weighs more", () => withSolver2D(solver => {
  const box = Shape.box(1, 1), stack = (densities: readonly number[], ticks: number) => {
    const scene = new Scene2D(solver)
    scene.spawn(Body.fixed({ shape: Shape.box(60, 1) }), { x: 0, y: -0.5 })
    const rows = densities.map((density, i) => scene.spawn(Body.dynamic({ shape: box, density }), { x: 0, y: i + 0.5 }))
    scene.run(ticks)
    return rows
  }
  const top = stack(Array.from({ length: 40 }, () => 1), 600).at(-1)!
  expect(Math.abs(top.pose.x)).toBeLessThan(0.01)
  expect(top.pose.y).toBeGreaterThan(39)
  expect(stack([1, 100], 400)[0]!.pose.y).toBeGreaterThan(0.48)
}))

/** What a page has that joins a match: equal bytes and links, and none of the same objects. */
const joined = (s: Physics2D.Snapshot): Physics2D.Snapshot => ({
  solver: s.solver, bytes: s.bytes.slice(), links: structuredClone(s.links), contacts: s.contacts.map(c => new Physics.Contact(structuredClone({ ...c })))
})
it.each(Array.from({ length: 12 }, (_, i) => i + 1))("a match with every shape and joint goes on from its bytes as it does alive, with seed %d", seed => withSolver2D(solver => {
  const r = random(seed), scene = new Scene2D(solver, { substeps: seed % 3 + 1, ...seed % 4 === 0 && { gravity: Vec2.zero } })
  if (seed % 2) scene.spawn(Body.fixed({ shape: hills2D }), { x: 0, y: 0 })
  else for (let i = -12; i < 12; i++) scene.spawn(i % 5 ? Body.fixed({ shape: Shape.box(1, 1) }) : Body.kinematic({ shape: Shape.box(1, 1) }), { x: i, y: 0 })
  scene.spawn(Body.fixed({ shape: Shape.box(3, 1), sensor: true }), { x: 0, y: 2 })
  const lift = scene.spawn(Body.kinematic({ shape: Shape.box(3, 0.3) }), { x: 4, y: 2 })
  const drop = () => {
    const near = r.one(scene.rows), linked = near.body.kind === "dynamic" && r.next() < 0.3
    scene.spawn(Body.dynamic({
      shape: shape2D(r), restitution: r.between(0, 0.6), density: r.between(0.3, 5), ccd: r.next() < 0.3, sensor: r.next() < 0.05, lockRotation: r.next() < 0.1,
      ...linked && { joints: [joint2D(r, near.entity)] }
    }), { x: r.between(-6, 6), y: r.between(2, 8), angle: r.between(-3, 3), vx: r.between(-6, 6), vy: r.between(-6, 6), angular: r.between(-6, 6) })
  }
  for (let i = 0; i < 20; i++) drop()
  let met = 0
  for (let tick = 0; tick < 200; tick++) {
    lift.velocity.y = Math.fround(Vec2.fromAngle(tick / 20).y)
    const push = r.one(scene.rows.filter(({ body }) => body.kind === "dynamic"))
    if (r.next() < 0.1) Object.assign(push.impulse, floats({ x: r.between(-2, 2), y: 2, angular: 0.2 }))
    if (r.next() < 0.05) push.pace = r.one([0, 0.3, 1, 2])
    for (const { pace, velocity } of scene.rows) if (pace === 0) Object.assign(velocity, { x: 0, y: 0, angular: 0 })
    if (r.next() < 0.03) scene.despawn(push)
    if (r.next() < 0.05) drop()
    const copy = scene.copy(), saved = scene.snapshot && joined(scene.snapshot)
    const live = scene.snapshot = scene.step(scene.rows, scene.snapshot), again = scene.step(copy, saved)
    expect(Buffer.compare(again.bytes, live.bytes), `bytes of tick ${tick}`).toBe(0)
    expect(copy, `rows of tick ${tick}`).toEqual(scene.rows)
    expect(again.contacts.map(c => ({ ...c }))).toEqual(live.contacts.map(c => ({ ...c })))
    met += live.contacts.filter(c => c.phase === "begin").length
  }
  expect(met).toBeGreaterThan(20)
}), 30_000)
