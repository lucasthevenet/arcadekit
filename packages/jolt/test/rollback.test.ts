import { describe, expect, it } from "vitest"
import { Physics } from "arcadekit/physics"
import { Body, type Physics3D } from "arcadekit/physics/3d"
import { hills, joint, random, rowsOf, Scene, settings, solid, withSolver, type Numbers } from "./scene.ts"

/** What a page has that joins a match: equal bytes and links, and none of the same objects. */
const joined = (s: Physics3D.Snapshot): Physics3D.Snapshot => ({
  solver: s.solver, bytes: s.bytes.slice(), links: structuredClone(s.links), contacts: s.contacts.map(c => new Physics.Contact(structuredClone({ ...c })))
})
const plain = (contacts: readonly Physics.Contact[]) => contacts.map(({ phase, a, b, sensor, substep }) => ({ phase, a: { ...a }, b: { ...b }, sensor, substep }))

describe("a match with every shape and joint", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 1348, 2413, 4323])("goes on from its bytes as it does alive, with seed %d", seed => withSolver(solver => {
    const r = random(seed), scene = new Scene(), world = settings({ substeps: seed % 3 + 1, lengthUnit: seed % 4 ? 1 : 0.5 })
    scene.spawn(Body.fixed({ shape: hills(16, 1.5, 0.8) }), { x: 0, y: 0, z: 0 })
    scene.spawn(Body.fixed({ shape: solid(r), sensor: true }), { x: 0, y: 1.5, z: 0 })
    const lift = scene.spawn(Body.kinematic({ shape: solid(r) }), { x: 2, y: 1, z: 0 })
    const drop = () => {
      const near = r.one(scene.rows.filter(({ body, pose }) => body.kind !== "fixed" && !body.sensor && pose.y > 0))
      const linked = r.next() < 0.3
      scene.spawn(Body.dynamic({
        shape: solid(r), friction: r.between(0, 1), restitution: r.between(0, 0.6), density: r.between(0.2, 5), linearDamping: r.between(0, 0.3),
        ccd: r.next() < 0.2, sensor: r.next() < 0.05, lockRotation: r.next() < 0.1, ...linked && { joints: [joint(r, near.entity)] }
      }), linked ? { ...near.pose, y: near.pose.y + 1 } : { ...r.vector(5), y: r.between(2, 6), rotation: r.turn(), angular: r.vector(3) })
    }
    for (let i = 0; i < 30; i++) drop()

    let live: Physics3D.Snapshot | undefined, met = 0
    for (let tick = 0; tick < 240; tick++) {
      const push = r.one(scene.rows)
      Object.assign(lift.velocity, { x: Math.fround(Math.sin(tick / 20) * 2), y: Math.fround(Math.cos(tick / 30)) })
      if (tick < 150) {
        if (push.body.kind === "dynamic" && r.next() < 0.2) Object.assign(push.impulse as Numbers, { x: r.between(-2, 2), y: 2, angularZ: 0.2 })
        if (push.body.kind === "dynamic" && r.next() < 0.05) push.pace = r.one([0, 0.3, 1, 2])
        // The engine hands over velocities in the time of the world, so a body that is held has none.
        for (const { pace, velocity } of scene.rows) if (pace === 0) Object.assign(velocity, { x: 0, y: 0, z: 0, angularX: 0, angularY: 0, angularZ: 0 })
        if (push.body.kind === "dynamic" && r.next() < 0.05) push.pose.y += 2
        if (r.next() < 0.05) push.body = { ...push.body, friction: 0.9 } as typeof push.body
        if (push.body.kind === "dynamic" && r.next() < 0.1) scene.despawn(push)
        if (r.next() < 0.1) drop()
      }
      const copy = scene.copy(), saved = live && joined(live)
      live = solver.step(world, live, rowsOf(scene.rows), 1 / 60)
      const again = solver.step(world, saved, rowsOf(copy), 1 / 60)
      expect(Buffer.compare(again.bytes, live.bytes), `bytes of tick ${tick}`).toBe(0)
      expect(copy, `rows of tick ${tick}`).toEqual(scene.rows)
      expect(plain(again.contacts)).toEqual(plain(live.contacts))
      met += live.contacts.filter(c => c.phase === "begin").length

      if (tick % 10) continue
      const one = solver.restore(world, live), two = solver.restore(world, joined(live))
      for (let i = 0; i < 20; i++) {
        const from = { ...r.vector(6), y: 5 }, way = { ...r.vector(0.5), y: -1 }, shape = solid(r)
        expect(two.raycast(from, way, 20)).toEqual(one.raycast(from, way, 20))
        expect(two.castShape(shape, from, way, 20)).toEqual(one.castShape(shape, from, way, 20))
        expect(two.overlap(shape, { ...from, y: 0.5 })).toEqual(one.overlap(shape, { ...from, y: 0.5 }))
        expect(two.point({ ...from, y: 0.5 })).toEqual(one.point({ ...from, y: 0.5 }))
      }
      for (const { a, b } of live.contacts) expect(two.manifolds(a, b)).toEqual(one.manifolds(a, b))
      expect(two.moveCharacter(lift.entity, { x: 0.1, y: -0.1, z: 0 }, { snap: 0.1, step: { height: 0.3, width: 0.1 } }))
        .toEqual(one.moveCharacter(lift.entity, { x: 0.1, y: -0.1, z: 0 }, { snap: 0.1, step: { height: 0.3, width: 0.1 } }))
    }
    expect(met).toBeGreaterThan(50)
  }), 30_000)
})
