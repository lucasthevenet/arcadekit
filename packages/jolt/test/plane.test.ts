/** What the plane adds to Jolt, which only has space. */
import { describe, expect, it } from "vitest"
import { Option } from "effect"
import { Vec2 } from "arcadekit/math"
import { Physics } from "arcadekit/physics"
import { Body, type Physics2D, Shape } from "arcadekit/physics/2d"
import { floats, random } from "./scene.ts"
import { corners, hillAt, hills2D, joint2D, notched, Scene2D, shape2D, withSolver2D } from "./scene2d.ts"

const square = [{ x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }]
/** Bodies with these meet only what is fixed. */
const alone = 0x0002_0001, ground = 0x0001_0002

it("tells of a shot in the tick in which it hits, also when it bounces off in that tick", () => withSolver2D(solver => {
  for (const body of [Body.fixed({ shape: Shape.box(1, 4), restitution: 0.5 }), Body.dynamic({ shape: Shape.box(1, 4), restitution: 0.5 })]) {
    const scene = new Scene2D(solver, { gravity: Vec2.zero }), begins: number[] = []
    scene.spawn(body, { x: 5, y: 0 })
    const shot = scene.spawn(Body.dynamic({ shape: Shape.circle(0.15), restitution: 0.5, density: 0.2, ccd: true }), { x: 0, y: 0, vx: 30 })
    let turned = -1
    scene.run(20, tick => {
      if (turned < 0 && shot.velocity.x < 0) turned = tick
      if (scene.snapshot!.contacts.some(contact => contact.phase === "begin")) begins.push(tick)
    })
    expect(begins, body.kind).toEqual([turned])
  }
}))

it("does not make balls spin that hit in the middle of a step, and keeps their energy", () => withSolver2D(solver => {
  const scene = new Scene2D(solver, { gravity: Vec2.zero }), ball = Body.dynamic({ shape: Shape.circle(0.25), friction: 0, restitution: 1 })
  const balls = [scene.spawn(ball, { x: -1.3, y: 0.15, vx: 60 }), scene.spawn(ball, { x: 1.3, y: -0.15, vx: -60 })]
  scene.run(5)
  expect(Math.abs(balls[0]!.velocity.y)).toBeGreaterThan(1)
  for (const { velocity: v } of balls) expect(Math.abs(v.angular)).toBeLessThan(0.001)
  expect(balls.reduce((sum, { velocity: v }) => sum + v.x ** 2 + v.y ** 2, 0) / 7200).toBeCloseTo(1, 5)
}))

/** The longest time in ticks that a body stands still although it has a speed. */
function hangs(scene: Scene2D, bodies: readonly Physics2D.Row[], ticks: number) {
  const now = bodies.map(() => 0), last = bodies.map(({ pose }) => ({ ...pose }))
  let longest = 0
  scene.run(ticks, () => bodies.forEach(({ pose, velocity }, i) => {
    const speed = Math.hypot(velocity.x, velocity.y), moved = Math.hypot(pose.x - last[i]!.x, pose.y - last[i]!.y) * 60
    now[i] = speed > 1 && moved < speed / 10 ? now[i]! + 1 : 0
    longest = Math.max(longest, now[i]!)
    last[i] = { ...pose }
  }))
  return longest
}

it("lets nothing hang in the air in a heap of balls", () => withSolver2D(solver => {
  let longest = 0
  for (let seed = 0; seed < 20; seed++) {
    const scene = new Scene2D(solver)
    scene.spawn(Body.fixed({ shape: Shape.box(60, 1) }), { x: 0, y: -0.5 })
    for (const x of [-1.6, 1.6]) scene.spawn(Body.fixed({ shape: Shape.box(0.2, 40) }), { x, y: 20 })
    const balls = Array.from({ length: 30 }, (_, i) => scene.spawn(Body.dynamic({ shape: Shape.circle(0.1 + i % 3 * 0.1) }), { x: Vec2.fromAngle(i * 7 + seed).y, y: 1 + i * 0.7 }))
    longest = Math.max(longest, hangs(scene, balls, 480))
  }
  expect(longest).toBeLessThan(20)
}))

it("lets a box that spins fall along a wall", () => withSolver2D(solver => {
  for (const size of [0.1, 0.2]) for (let i = 0; i < 10; i++) {
    const scene = new Scene2D(solver)
    scene.spawn(Body.fixed({ shape: Shape.box(1, 200), friction: 0 }), { x: -0.5, y: 0 })
    // A quarter turn in each tick, so it goes into the wall in the same way each time.
    const box = scene.spawn(Body.dynamic({ shape: Shape.box(size, size), friction: 0, ccd: true }), { x: size * Math.SQRT1_2 + 0.02, y: 90, vx: -1, angular: 94, angle: i * 0.16 })
    expect(hangs(scene, [box], 240), `${size} m, start ${i}`).toBeLessThan(20)
  }
}))

it("lets a ball roll off the edge of a tile", () => withSolver2D(solver => {
  for (const radius of [0.2, 0.5]) for (const past of [0.03, 0.06, 0.09]) {
    const scene = new Scene2D(solver)
    for (let x = 0; x > -4; x--) scene.spawn(Body.fixed({ shape: Shape.box(1, 1) }), { x: x - 0.5, y: -0.5 })
    const ball = scene.spawn(Body.dynamic({ shape: Shape.circle(radius), canSleep: false }), { x: past * radius * 2, y: radius })
    scene.run(180)
    expect(ball.pose.y, `radius ${radius}, ${past}`).toBeLessThan(-1)
  }
}))

it.each([15, 40])("slides at %d m/s over kinematic tiles that stand still", speed => withSolver2D(solver => {
  for (const [shape, up] of [[Shape.box(0.1, 0.1), 0.05], [Shape.box(0.4, 0.4), 0.2], [Shape.circle(0.2), 0.2]] as const) for (let i = 0; i < 6; i++) {
    const scene = new Scene2D(solver)
    for (let x = -2; x < 90; x++) scene.spawn(Body.kinematic({ shape: Shape.box(1, 1), friction: 0 }), { x, y: -0.5 })
    const body = scene.spawn(Body.dynamic({ shape, friction: 0 }), { x: i * 0.17, y: up, vx: speed })
    scene.run(120, () => expect(body.pose.y).toBeLessThan(up + 0.03))
    expect(body.velocity.x).toBeGreaterThan(speed - 0.5)
  }
}))

it("goes on from a save as it would have, with fast bodies among sticks that spin", () => withSolver2D(solver => {
  for (let seed = 15; seed <= 22; seed++) {
    const r = random(seed), scene = new Scene2D(solver, { gravity: Vec2.zero })
    for (const [x, y, width, height] of [[0, -4, 9, 1], [0, 4, 9, 1], [-4, 0, 1, 9], [4, 0, 1, 9]] as const) scene.spawn(Body.fixed({ shape: Shape.box(width, height) }), { x, y })
    for (let i = 0; i < 24; i++) scene.spawn(Body.dynamic({ shape: i % 2 ? Shape.circle(0.1) : Shape.box(1.2, 0.05), restitution: 1, friction: 0 }), {
      x: r.between(-3, 3), y: r.between(-3, 3), angle: r.between(-3, 3), vx: r.between(-60, 60), vy: r.between(-60, 60), angular: r.between(-60, 60)
    })
    for (let tick = 0; tick < 60; tick++) {
      const rows = scene.copy(), before = scene.snapshot
      scene.run(1)
      if (Buffer.compare(scene.step(rows, before).bytes, scene.snapshot!.bytes) !== 0) expect.fail(`seed ${seed} in tick ${tick}`)
    }
  }
}))

it("casts a shape only onto what it touches there", () => withSolver2D(solver => {
  const r = random(5)
  let hits = 0
  for (let world = 0; world < 100; world++) {
    const scene = new Scene2D(solver, { gravity: Vec2.zero }), target = scene.spawn(Body.fixed({ shape: Shape.box(r.between(0.1, 1), r.between(0.1, 1)) }), { x: 0, y: 0, angle: r.between(-3, 3) })
    scene.run(1)
    const frame = scene.frame()
    for (let i = 0; i < 100; i++) {
      const w = r.between(0.1, 1), h = r.between(0.1, 1), way = Vec2.fromAngle(r.between(-3, 3)), aside = r.between(-1, 1), angle = r.between(-3, 3)
      const from = { x: -3 * way.x - aside * way.y, y: -3 * way.y + aside * way.x }
      const hit = Option.getOrUndefined(frame.castShape(Shape.box(w, h), { ...from, angle }, way, 6))
      if (!hit) continue
      hits++
      expect(frame.overlap(Shape.circle(0.002), { ...hit.point, angle: 0 }), `cast ${i} of world ${world}`).toEqual([target.entity])
      // The same point in the box that was cast.
      const { x: c, y: s } = Vec2.fromAngle(angle), x = hit.point.x - from.x - way.x * hit.distance, y = hit.point.y - from.y - way.y * hit.distance
      expect(Math.max(Math.abs(x * c + y * s) - w / 2, Math.abs(y * c - x * s) - h / 2), `cast ${i} of world ${world}`).toBeLessThan(0.002)
    }
  }
  expect(hits).toBeGreaterThan(4000)
}))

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

it.each([0.1, 0.3, 1])("holds a crate of %d m in the corner of a floor and a wall of tiles", size => withSolver2D(solver => {
  const r = random(1)
  for (let n = 0; n < 60; n++) {
    const scene = new Scene2D(solver)
    for (const [x, y] of [[-1, -1], [1, -1], [3, -1], [-1, 1], [-1, 3]] as const) scene.spawn(Body.fixed({ shape: Shape.box(2, 2) }), { x, y })
    const crate = scene.spawn(Body.dynamic({ shape: Shape.box(size, size) }), {
      x: size * r.between(0.75, 1.5), y: size * r.between(0.75, 3), angle: r.between(-3, 3), vx: r.between(-3, 0)
    })
    scene.run(150, tick => expect(Math.min(crate.pose.x, crate.pose.y), `crate ${n} in tick ${tick}`).toBeGreaterThan(size * 0.4))
  }
}))

it("holds what lies in the groove between two round stones", () => withSolver2D(solver => {
  for (const [shape, gap, angle] of [[Shape.circle(1), 1, 0], [Shape.capsule(1, 0.3), 0.9, Math.PI / 2]] as const) {
    const r = random(5), scene = new Scene2D(solver)
    for (let i = -10; i <= 10; i++) scene.spawn(Body.fixed({ shape, groups: ground }), { x: i * gap, y: 0, angle })
    const things = [Shape.circle(0.015), Shape.circle(0.1), Shape.box(0.05, 0.05), Shape.box(0.4, 0.4), Shape.box(0.4, 0.05)]
    const drops = Array.from({ length: 150 }, () => scene.spawn(Body.dynamic({ shape: r.one(things), groups: alone }), { x: r.between(-3, 3), y: r.between(1.6, 3), angle: r.between(-3, 3) }))
    scene.run(240)
    expect(drops.filter(({ pose }) => pose.y < 0).length, shape.kind).toBe(0)
  }
}))

it("leaves on the floor what a kinematic body pushes against a wall", () => withSolver2D(solver => {
  // On the floor, and 1 cm in it.
  for (const y of [0.9, 0.89]) for (const speed of [1, 3, 10]) {
    const scene = new Scene2D(solver)
    scene.spawn(Body.fixed({ shape: Shape.box(60, 2) }), { x: 0, y: -1 })
    scene.spawn(Body.fixed({ shape: Shape.box(1, 4) }), { x: 6, y: 2 })
    const pusher = scene.spawn(Body.kinematic({ shape: Shape.box(0.8, 1.8) }), { x: -5, y, vx: speed })
    const crates = Array.from({ length: 8 }, (_, i) => scene.spawn(Body.dynamic({ shape: Shape.box(0.3, 0.3), ccd: true }), { x: -3 + i * 0.8, y: 0.15 }))
    scene.run(Math.ceil(9.9 / speed * 60))
    pusher.velocity.x = 0
    scene.run(60)
    for (const { pose } of crates) expect(pose.y, `at ${speed} from ${y}`).toBeGreaterThan(-0.1)
  }
}))

it("holds a fast stick that spins", () => withSolver2D(solver => {
  const r = random(9), scene = new Scene2D(solver, { gravity: Vec2.zero })
  scene.spawn(Body.fixed({ shape: Shape.box(200, 1), groups: ground }), { x: 0, y: -0.5 })
  const shots = Array.from({ length: 600 }, () => {
    const way = Vec2.fromAngle(r.between(0.3, 2.8))
    return scene.spawn(Body.dynamic({ shape: Shape.capsule(0.5, 0.1), groups: alone, ccd: true }), {
      x: 0, y: r.between(1, 3), angle: r.between(-3, 3), vx: way.x * 60, vy: way.y * -60, angular: r.between(-10, 10)
    })
  })
  scene.run(60)
  expect(shots.filter(({ pose }) => pose.y < 0).length).toBe(0)
}))

describe("thin bodies", () => {
  const thin = [Shape.capsule(0.9, 0.05), Shape.box(0.1, 1)]
  it("lie on their side and on each other", () => withSolver2D(solver => {
    for (const shape of thin) {
      const scene = new Scene2D(solver)
      for (const [x, y, width, height] of [[0, -0.5, 8, 1], [-1.05, 4, 1, 9], [1.05, 4, 1, 9]] as const) scene.spawn(Body.fixed({ shape: Shape.box(width, height) }), { x, y })
      const pile = Array.from({ length: 10 }, (_, i) => scene.spawn(Body.dynamic({ shape }), { x: 0, y: 0.05 + i * 0.11, angle: Math.PI / 2 + (i % 2 ? 0.05 : -0.05) }))
      scene.run(300)
      pile.forEach(({ pose }, i) => expect(Math.abs(pose.y - 0.05 - i * 0.1), `${shape.kind} ${i}`).toBeLessThan(0.05))
    }
  }))

  it("come apart in the plane when they cross", () => withSolver2D(solver => {
    for (const shape of thin) {
      const scene = new Scene2D(solver, { gravity: Vec2.zero })
      scene.spawn(Body.fixed({ shape }), { x: 0, y: 0 })
      const other = scene.spawn(Body.dynamic({ shape }), { x: 0.4, y: 0, angle: Math.PI / 2 })
      scene.run(1)
      const hit = Option.getOrThrow(scene.frame().castShape(shape, { x: 0.4, y: 0, angle: Math.PI / 2 }, { x: -1, y: 0 }, 1))
      expect(Vec2.length(hit.normal)).toBeCloseTo(1, 4)
      scene.run(300)
      expect(other.pose.x, shape.kind).toBeGreaterThan(0.54)
    }
  }))
})

it.each([2, 10])("tells the normal of a ball that rolls at %d m/s, whichever of the two came first", speed => withSolver2D(solver => {
  for (const floorFirst of [true, false]) {
    const scene = new Scene2D(solver), spawn = [
      () => scene.spawn(Body.fixed({ shape: Shape.box(200, 1) }), { x: 0, y: -0.5 }), () => scene.spawn(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 0.5, vx: speed, angular: -2 * speed })
    ]
    const [one, two] = (floorFirst ? spawn : spawn.toReversed()).map(add => add()), [floor, ball] = floorFirst ? [one!, two!] : [two!, one!]
    scene.run(30)
    expect(scene.frame().manifolds(floor.entity, ball.entity)[0]!.normal.y).toBeGreaterThan(0.99999)
  }
}))

it("draws every side of an outline with notches", () => withSolver2D(solver => {
  const scene = new Scene2D(solver)
  scene.spawn(Body.fixed({ shape: notched }), { x: 0, y: 0 })
  scene.run(1)
  const lines = [...scene.frame().lines()], drawn = (x: number, y: number) => lines.some((_, i) => i % 2 === 0 && Math.hypot(lines[i]! - x, lines[i + 1]! - y) < 1e-3)
  expect(corners.filter(({ x, y }) => !drawn(x, y))).toEqual([])
}))

it("turns a body to an angle of any size", () => withSolver2D(solver => {
  for (const angle of [-3, 100, 1e6, 1e12]) {
    const scene = new Scene2D(solver, { gravity: Vec2.zero }), { pose } = scene.spawn(Body.dynamic({ shape: Shape.box(1, 0.2) }), { x: 0, y: 0, angle })
    const set = Vec2.fromAngle(Math.fround(angle))
    scene.run(1)
    expect(Vec2.dot(Vec2.fromAngle(pose.angle), set), `${angle}`).toBeGreaterThan(0.9999)
  }
}))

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
