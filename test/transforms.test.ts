import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Component, Entity, Scene, System, World } from "arcadekit"
import { Bounds2, Mat3, Mat4, Quat, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D, Transform2D, Transform3D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"

function close(a: readonly number[], b: readonly number[]) {
  assert.ok(a.every((n, i) => Math.abs(n - b[i]!) < 1e-10), `${a} != ${b}`)
}

const { Parent, Local, local } = Transform2D
const Leaf = Component.make("Leaf")
const Part = Entity.make("Part", { has: { local: Local, parent: Parent, leaf: Leaf } })
const Joint = Entity.make("Joint", { has: { local: Local, parent: Parent } })
const tree = World.make({ entities: [Part, Joint] })
function sceneGraph() {
  const view = tree.initial(w => {
    const end = w.spawn(Part, { local: local({ x: 3, angle: -0.6 }), parent: null })
    const mid = w.spawn(Joint, { local: local({ y: 2, angle: 0.7 }), parent: null })
    const root = w.spawn(Joint, { local: local({ x: 1, y: 2, angle: 0.5, scale: Vec2.make(2, -3) }), parent: null })
    w.relate(end, Parent, mid)
    w.relate(mid, Parent, root)
  })
  const ids = view.rows(Transform2D.query).map(r => r.entity)
  return { view, end: ids[0]!, mid: ids[1]!, root: ids[2]! }
}

it("child-first views resolve ancestors once and provide independent spatial snapshots", () => {
  const { view, end, mid, root } = sceneGraph()
  const hierarchy = Transform2D.hierarchy(view)
  const matrices = view.rows(Transform2D.query).map(r => Transform2D.matrix(r.local))
  const expected = Mat3.multiply(Mat3.multiply(matrices[2]!, matrices[1]!), matrices[0]!)
  assert.deepEqual(hierarchy.world(end), expected)
  assert.deepEqual(Transform2D.world(view, end), expected)
  assert.deepEqual(hierarchy.entries.map(n => n.entity), [end, mid, root])
  const box = Bounds2.fromCenter(Vec2.zero, Vec2.one)
  const index = Spatial2D.grid(hierarchy.bounds(id => view.has(id, Leaf) ? box : undefined), { cellSize: 4 })
  const point = Mat3.position(expected)
  assert.deepEqual(index.overlap(Bounds2.point(point)), [end])
  const removed = tree.edit(view, w => w.despawn(end))
  const next = tree.edit(removed, w => { w.spawn(Joint, { local: local(), parent: null }) })
  const replacement = next.rows(Transform2D.query)[0]!.entity
  assert.equal(replacement.index, end.index)
  assert.throws(() => hierarchy.world(replacement), /Missing/)
  assert.throws(() => Transform2D.world(next, end), /Missing/)
  const hit = Option.getOrThrow(index.nearest(point))
  assert.equal(next.has(hit.entity), false)
  assert.deepEqual(hit.entity, end)
})

it("keepWorld reparenting preserves shear", () => {
  const { view, end, root, mid } = sceneGraph()
  const original = Transform2D.world(view, end)
  const moved = tree.edit(view, w => {
    Transform2D.reparent(w, end, root, { keepWorld: true })
    assert.deepEqual(w.targets(end, Parent), [mid])
  })
  assert.deepEqual(moved.targets(end, Parent), [root])
  close(Transform2D.world(moved, end), original)
  const detached = tree.edit(moved, w => Transform2D.reparent(w, end, undefined, { keepWorld: true }))
  assert.deepEqual(detached.targets(end, Parent), [])
  close(Transform2D.world(detached, end), original)
  const linked = tree.edit(detached, w => Transform2D.reparent(w, end, mid))
  close(Transform2D.world(linked, end), Mat3.multiply(Transform2D.world(view, mid), original))
  assert.deepEqual(Transform2D.world(view, end), original)
})

it("invalid graph edits, singular parents and missing transforms never corrupt a previous snapshot", () => {
  const { view, end, root, mid } = sceneGraph()
  const before = Transform2D.world(view, end)
  assert.throws(() => tree.edit(view, w => Transform2D.reparent(w, root, end, { keepWorld: true })), /Cycle/)
  const collapsed = tree.edit(view, w => w.set(root, Local, local({ scale: 0 })))
  assert.throws(() => tree.edit(collapsed, w => Transform2D.reparent(w, end, root, { keepWorld: true })), /singular/)
  // A joint without a transform cannot be: the definition says that every joint has one.
  assert.throws(() => tree.edit(view, w => w.detach(mid, Local)), /Joint cannot gain or lose Transform2D\.Local/)
  assert.deepEqual(Transform2D.world(view, end), before)
  const orphan = tree.edit(view, w => w.despawn(mid))
  assert.deepEqual(orphan.targets(end, Parent), [])
  assert.deepEqual(Transform2D.world(orphan, end), Transform2D.matrix(view.get(end, Local)!))
})

it("deep child-first chains do not depend on the JS call stack", () => {
  const count = 12_000
  const result = tree.initial(w => {
    let child = w.spawn(Joint, { local: local({ x: 1 }), parent: null })
    for (let i = 1; i < count; i++) {
      const parent = w.spawn(Joint, { local: local({ x: 1 }), parent: null })
      w.relate(child, Parent, parent)
      child = parent
    }
  })
  const first = Transform2D.hierarchy(result).entries[0]!
  assert.equal(Mat3.position(first.matrix).x, count)
  assert.deepEqual(Transform2D.world(result, first.entity), first.matrix)
})

it.effect("a rule reads the hierarchy after motion, and a restored graph is the same graph", () => Effect.gen(function*() {
  const Move = System.make("Move", {
    phase: "motion", queries: { joints: { write: { local: Local }, without: [Leaf] } },
    step: ({ queries }) => queries.joints.forEach(({ local }) => { local.x += 2 })
  })
  const seen: number[] = []
  const Scan = System.make("Scan", {
    phase: "contacts", queries: { places: Transform2D.query },
    step: ({ queries, targets }) => {
      const entries = Transform2D.hierarchy({ rows: queries.places, targets }).bounds(Bounds2.point(Vec2.zero))
      const hit = Option.getOrThrow(Spatial2D.bvh(entries).nearest(Vec2.make(100, 0)))
      seen.push(hit.point.x)
    }
  })
  const Transform = Scene.simulation({ name: "Transform", entities: [Joint, Part], systems: [Scan, Move] })
  const TransformLogic = Transform.logic({
    init({ world }) {
      const root = world.spawn(Joint, { local: local(), parent: null })
      world.spawn(Part, { local: local({ x: 3 }), parent: root })
    }
  })
  const next = yield* Story.simulate(TransformLogic)
  next.tick()
  const copy = yield* Story.simulate(TransformLogic)
  copy.restore(next.checkpoint())
  const old = next.world(Transform)!.rows(Transform2D.query)[1]!.entity
  assert.deepEqual(Transform2D.world(copy.world(Transform)!, old), Transform2D.world(next.world(Transform)!, old))
  copy.tick()
  next.tick()
  assert.equal(copy.checkpoint(), next.checkpoint())
  assert.deepEqual(seen, [5, 7, 7])
}))

it("3D reparenting retains rotations, reflections and nonuniform scales", () => {
  const { Local, Parent, local, world, reparent, hierarchy, query } = Transform3D
  const Solid = Entity.make("Solid", { has: { local: Local, parent: Parent } })
  const plan = World.make({ entities: [Solid] })
  const initial = plan.initial(w => {
    const a = w.spawn(Solid, { local: local({ rotation: Quat.fromEuler(Vec3.one), scale: Vec3.make(1, 3, 4) }), parent: null })
    w.spawn(Solid, { local: local({ x: 9, z: 2, scale: Vec3.make(-2, 3, 1) }), parent: a })
    w.spawn(Solid, { local: local({ z: 4, rotation: Quat.fromEuler(Vec3.unitZ) }), parent: a })
  })
  const rows = initial.rows(query)
  const b = rows[1]!.entity, c = rows[2]!.entity
  const expected = hierarchy(initial).world(c)
  const next = plan.edit(initial, w => reparent(w, c, b, { keepWorld: true }))
  close(world(next, c), expected)
  close(Vec3.toTuple(Mat4.position(world(next, c))), Vec3.toTuple(Mat4.position(hierarchy(next).world(c))))
})
