/** Joints of a glTF model that a page poses, seen in what a real WebGL surface draws. The jobs are those of the design. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import * as T from "three"
import { Node, Node3D, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser } from "arcadekit/browser"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { Draw3D, Three } from "@arcadekit/three"
import { crowd, dancer, many, player, reach } from "../fixtures/body.ts"
import { model } from "../triangle.ts"
import { presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

interface Page {
  readonly draw: (alpha?: number) => void
  readonly tick: Effect.Effect<void, any, any>
  readonly scene: () => T.Scene
  readonly red: (x: number, y: number) => boolean
}
/** Opens a page with these nodes. A metre is 40 pixels, and the middle of the picture is one metre up. */
const open = <E>(make: Effect.Effect<unknown, never, any>, program: (page: Page) => Effect.Effect<void, E>) => Effect.gen(function*() {
  let scene: T.Scene | undefined
  const { layer } = Three.configure({ preserveDrawingBuffer: true, beforeRender: next => { scene = next } })
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.fnUntraced(function*() {
      yield* Node3D.place({ x: 0, y: 1, z: 10 })
      yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 5 })
    })
  }) {}
  class Stage extends Node.Service<Stage>()("Stage", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* make as Effect.Effect<unknown, never, never>
    })
  }) {}
  const element = yield* stage
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Stage, { size: [400, 200] }), element), layer)
  const draw = (alpha = 1) => {
    const failed = handle.draw({ alpha, dropped: 0, backlog: 0 }, 0)
    if (failed) throw failed
  }
  yield* presentUntil(handle, () => { let found = false; scene?.traverse(one => { found ||= one instanceof T.Mesh && !(one.geometry instanceof T.BoxGeometry) }); return found })
  const gl = element.querySelector("canvas")!.getContext("webgl2")!
  yield* program({
    draw, tick: handle.tick, scene: () => scene!,
    red(x, y) {
      const pixel = new Uint8Array(4)
      gl.readPixels(200 + x * 40, 100 + (y - 1) * 40, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return pixel[0]! > 200 && pixel[1]! < 50
    }
  })
}).pipe(Effect.scoped, Effect.provide(services)) as Effect.Effect<void, E>

const skins = (scene: T.Object3D) => {
  const found: T.SkinnedMesh[] = []
  scene.traverse(one => { if (one instanceof T.SkinnedMesh) found.push(one) })
  return found
}
/** Where the skin of a bone is drawn, and its three edges, which are the axes of the model at rest. */
function drawn(mesh: T.SkinnedMesh, bone: number) {
  mesh.skeleton.update()
  const [at, x, y, z] = [0, 1, 2, 3].map(corner => {
    const { x, y, z } = mesh.getVertexPosition(bone * 4 + corner, new T.Vector3()).applyMatrix4(mesh.matrixWorld)
    return Vec3.make(x, y, z)
  })
  const edge = (to: Vec3.Vec3) => Vec3.scale(Vec3.subtract(to, at!), 1 / reach)
  return { at: at!, x: edge(x!), y: edge(y!), z: edge(z!) }
}
const near = (a: Vec3.Vec3, b: Vec3.Vec3, digits = 4) => {
  expect(a.x).toBeCloseTo(b.x, digits)
  expect(a.y).toBeCloseTo(b.y, digits)
  expect(a.z).toBeCloseTo(b.z, digits)
}
const HEAD = 2, HAND = 5, GUITAR = 6, EARS = [7, 8] as const
const v = Vec3.make

it.live("A. a head turns to a target over a clip, and that fades in and out", () => {
  const target = v(1.5, 2, 1)
  let interest = 0, time = 0.4
  return open(Effect.gen(function*() {
    const model = yield* Node.load(player)
    const legs = Effect.sync((): Animation.Pose => [{ name: "Walk", time, weight: 1, loop: true }])
    yield* Draw3D.Model.add("Body", {
      joints: Effect.gen(function*() {
        const loaded = yield* model
        if (!loaded) return
        const walking = Three.joints(loaded, yield* legs), head = walking.at("mixamorig:Head")
        // A model looks along +z, and `lookRotation` along -z.
        const to = Quat.lookRotation(Vec3.subtract(head, target))
        if (to._tag === "None") return walking
        return Three.mixJoints(walking, walking.put({ "mixamorig:Head": { rotation: to.value } }), interest)
      })
    })
  }), ({ draw, scene }) => Effect.sync(() => {
    const [mesh] = skins(scene()), look = () => { draw(); return drawn(mesh!, HEAD) }
    const byClip = look(), off = (z: Vec3.Vec3) => Vec3.angleBetween(z, Vec3.subtract(target, byClip.at))
    expect(off(byClip.z)).toBeGreaterThan(0.5)
    const ear = drawn(mesh!, EARS[0]).at
    interest = 0.5
    const half = look()
    interest = 1
    const all = look()
    // The clip still moves the head, and the target only turns it.
    near(all.at, byClip.at)
    near(half.at, byClip.at)
    expect(off(all.z)).toBeCloseTo(0, 3)
    expect(off(half.z)).toBeLessThan(off(byClip.z))
    expect(off(half.z)).toBeGreaterThan(0.2)
    // An ear is not listed, so it goes along with the head.
    expect(Vec3.distance(drawn(mesh!, EARS[0]).at, ear)).toBeGreaterThan(0.02)
    expect(Vec3.distance(drawn(mesh!, EARS[0]).at, all.at)).toBeCloseTo(Vec3.distance(ear, byClip.at), 4)
    // Later, and back again. What was drawn in between leaves nothing.
    time = 0.9
    expect(off(look().z)).not.toBeCloseTo(off(byClip.z), 1)
    time = 0.4
    interest = 0
    near(look().z, byClip.z, 6)
  }))
})

/** What the game knows of its own skeleton, and how it poses it at a moment. It is all in the space of the character. */
const dance = (time: number) => many.map((bone, i) => {
  const turn = Quat.fromAxisAngle(v(0.3, 1, 0.2), Math.sin(time + i) * 0.8)
  return {
    at: Vec3.add(Quat.rotate(turn, bone.at), v(0, 0.1 * Math.sin(time * 3), 0)), turn,
    stretch: i % 7 === 3 ? v(1.5, 0.6, 1.5) : undefined
  }
})
it.live("B. sixty joints are where code puts them in the space of the character, and a squash stays in its joint", () => {
  let time = 0
  return open(Effect.gen(function*() {
    const model = yield* Node.load(dancer)
    yield* Draw3D.Model.add("Dancer", {
      joints: Effect.map(model, model => {
        if (!model) return
        return Three.joints(model).put(Object.fromEntries(dance(time).map(({ at, turn, stretch }, i) =>
          [`J${i}`, { ...at, rotation: turn, ...stretch && { stretch } }])))
      })
    })
  }), ({ draw, scene }) => Effect.sync(() => {
    const [mesh] = skins(scene())
    for (time of [0, 1.3, 7]) {
      draw()
      dance(time).forEach(({ at, turn, stretch }, i) => {
        const it = drawn(mesh!, i)
        near(it.at, at)
        // The squash is along the axes of the model at rest, whatever axes the bone has in the file.
        const edge = (axis: Vec3.Vec3) => Quat.rotate(turn, Vec3.multiply(axis, stretch ?? Vec3.one))
        near(it.x, edge(Vec3.unitX))
        near(it.y, edge(Vec3.unitY))
        near(it.z, edge(Vec3.unitZ))
      })
    }
    expect(crowd).toBe(60)
  }))
})

/** Two bones that reach a point, as a game writes them today. `pole` is the side to which the elbow goes. */
function hold(joints: Three.Joints, [upper, lower, end]: readonly [string, string, string], goal: Node3D.Pose, pole: Vec3.Vec3) {
  const root = joints.at(upper), elbow = joints.at(lower), hand = joints.at(end)
  const a = Vec3.distance(root, elbow), b = Vec3.distance(elbow, hand), to = Vec3.subtract(goal, root)
  const far = Scalar.clamp(Vec3.length(to), Math.abs(a - b) + 1e-3, a + b - 1e-3), way = Vec3.normalize(to)
  const along = (a * a + far * far - b * b) / (2 * far), side = Vec3.normalize(Vec3.projectOnPlane(pole, way))
  const bend = Vec3.add(root, Vec3.add(Vec3.scale(way, along), Vec3.scale(side, Math.sqrt(a * a - along * along))))
  const tip = Vec3.add(root, Vec3.scale(way, far))
  const aim = (from: Node3D.Pose, was: Vec3.Vec3, now: Vec3.Vec3) => Quat.multiply(Quat.fromTo(Vec3.subtract(was, from), now), from.rotation)
  return joints.put({
    [upper]: { rotation: aim(root, elbow, Vec3.subtract(bend, root)) },
    [lower]: { rotation: aim(elbow, hand, Vec3.subtract(tip, bend)) },
    [end]: { rotation: goal.rotation }
  })
}
it.live("C. a hand holds a point on something that a clip moves", () => {
  let time = 0
  const grip = { x: 0.45, y: 0.05, z: 0, rotation: Quat.fromAxisAngle(Vec3.unitX, 1) }
  return open(Effect.gen(function*() {
    const model = yield* Node.load(player)
    yield* Draw3D.Model.add("Player", {
      joints: Effect.map(model, model => {
        if (!model) return
        const swaying = Three.joints(model, [{ name: "Sway", time }, { name: "Walk", time: time / 2 }])
        return hold(swaying, ["Arm.L", "Elbow.L", "Hand.L"], Node3D.compose(swaying.at("Guitar"), grip), v(0, -1, 0.2))
      })
    })
  }), ({ draw, scene }) => Effect.sync(() => {
    const [mesh] = skins(scene()), seen: Vec3.Vec3[] = []
    for (time of [0, 0.3, 0.6, 0.95]) {
      draw()
      const guitar = drawn(mesh!, GUITAR), hand = drawn(mesh!, HAND)
      // The place on the neck, along the axes of the guitar as it is drawn.
      near(hand.at, Vec3.add(guitar.at, Vec3.add(Vec3.scale(guitar.x, grip.x), Vec3.add(Vec3.scale(guitar.y, grip.y), Vec3.scale(guitar.z, grip.z)))))
      seen.push(hand.at)
    }
    expect(Vec3.distance(seen[0]!, seen[3]!)).toBeGreaterThan(0.05)
  }))
})

it.live("D. two copies of one model have poses of their own, and one of them has none", () => open(Effect.gen(function*() {
  const model = yield* Node.load(player)
  const turned = (angle: number) => Effect.map(model, model => model && Three.joints(model).put({
    Hips: { x: angle, rotation: Quat.fromAxisAngle(Vec3.unitZ, angle) }
  }))
  yield* Draw3D.Model.add("One", { joints: turned(-1.2) })
  yield* Draw3D.Model.add("Other", { joints: turned(1) })
  yield* Draw3D.Model.add("Still", { model })
}), ({ draw, scene, red }) => Effect.sync(() => {
  draw()
  const found = skins(scene()).map(mesh => drawn(mesh, 0))
  near(found[0]!.at, v(-1.2, 1, 0))
  near(found[1]!.at, v(1, 1, 0))
  near(found[2]!.at, v(0, 1, 0))
  near(found[0]!.x, v(Math.cos(1.2), -Math.sin(1.2), 0))
  // The same in the picture: a triangle with its corner at the joint, turned by one radian.
  const inside = (angle: number) => Vec3.add(v(angle, 1, 0), Quat.rotate(Quat.fromAxisAngle(Vec3.unitZ, angle), v(0.06, 0.06, 0)))
  for (const angle of [-1.2, 1]) expect(red(inside(angle).x, inside(angle).y)).toBe(true)
  expect(red(-2, 1)).toBe(false)
})))

/** The state of the simulation. It knows no model. */
class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fnUntraced(function*() {
    const yaw = yield* Node.state(0)
    yield* Node3D.place({ x: 0, y: 0, z: 0 })
    yield* Node.process(yaw.update(yaw => yaw + 0.4))
    return { yaw: yaw.get }
  })
}) {}
class TurretView extends Node.Service<TurretView>()("TurretView", {
  make: Effect.fnUntraced(function*(turret: Node.Observed<typeof Turret>) {
    const model = yield* Node.load(player), yaw = Node.between(turret.yaw, Scalar.lerpAngle)
    yield* Draw3D.Model.add("Gun", {
      joints: Effect.map(Effect.all([model, yaw]), ([model, yaw]) => model && Three.joints(model).turn({ Hips: Quat.fromEuler({ yaw }) }))
    })
  })
}) {}
it.live("E. an angle of the simulation is drawn smoothly between two ticks", () => open(Effect.gen(function*() {
  const match = yield* Session.add("Match", Node.simulation(Turret))
  yield* Node.follow(Turret, TurretView, { in: match })
}), ({ draw, tick, scene }) => Effect.gen(function*() {
  yield* tick
  yield* tick
  const yaw = (alpha: number) => {
    draw(alpha)
    const { x } = drawn(skins(scene())[0]!, 0)
    return Math.atan2(-x.z, x.x)
  }
  const now = yaw(1), before = yaw(0), half = yaw(0.5)
  expect(now - before).toBeCloseTo(0.4, 4)
  expect(half - before).toBeCloseTo(0.2, 4)
  yield* tick
  expect(yaw(0)).toBeCloseTo(now, 4)
}) as Effect.Effect<void>))

it.live("F. a name is the one in the file, and a wrong one lists those that are there", () => Effect.gen(function*() {
  let model: Three.Model | undefined
  yield* open(Effect.gen(function*() {
    const loading = yield* Node.load(player)
    yield* Draw3D.Model.add("Body", { model: Effect.tap(loading, loaded => Effect.sync(() => { model = loaded })) })
  }), () => Effect.sync(() => {
    const joints = Three.joints(model!), why = (run: () => unknown) => {
      try { run() } catch (cause) { return String(cause) }
      return "nothing"
    }
    near(joints.at("mixamorig:Head"), v(0, 1.6, 0))
    near(joints.at("Arm.L"), v(0.2, 1.5, 0))
    for (const name of ["Hips", "Spine", "mixamorig:Head", "Arm.L", "Hand.L", "Guitar"]) {
      expect(Quat.angleBetween(joints.at(name).rotation, Quat.identity)).toBeLessThan(1e-6)
    }
    const list = "The model has Armature, Hips, Spine, mixamorig:Head, Ear, Arm.L, Elbow.L, Hand.L, Guitar, Skin"
    // What the loader makes of a name is not its name.
    expect(why(() => joints.at("mixamorigHead"))).toBe(`TypeError: Unknown joint "mixamorigHead". ${list}`)
    expect(why(() => joints.at("Ear"))).toBe(`TypeError: The model has more than one joint "Ear". Rename one in the file`)
    expect(why(() => joints.at("Haed"))).toBe(`TypeError: Unknown joint "Haed". ${list}`)
    expect(why(() => joints.put({ "": { x: 1 } }))).toBe(`TypeError: Unknown joint "". ${list}`)
    expect(why(() => joints.turn({ Haed: Quat.identity }))).toMatch(/Unknown joint "Haed"/)
    expect(why(() => joints.put({ Hips: { x: NaN } }))).toMatch(/RangeError: Invalid place NaN, 1.*, 0.* of joint "Hips"/)
    expect(why(() => joints.put({ Hips: { rotation: { x: 0, y: 0, z: 0, w: 0 } } }))).toMatch(/RangeError: Invalid rotation of joint "Hips"/)
    expect(why(() => joints.put({ Hips: { stretch: 0 } }))).toMatch(/RangeError: Invalid stretch 0, 0, 0 of joint "Hips"/)
    expect(why(() => Three.mixJoints(joints, joints, NaN))).toMatch(/RangeError: Invalid part NaN/)
    expect(why(() => Three.mixJoints(joints, joints, -0.1))).toMatch(/RangeError: Invalid part -0.1/)
    expect(why(() => Three.mixJoints(joints, Three.joints({ ...model! }), 0.5))).toMatch(/TypeError: These are the joints of two models/)
  }))
}))

it.live("F. a typo in a page ends it with the reason", () => {
  let name = "Hips"
  return open(Effect.gen(function*() {
    const model = yield* Node.load(player)
    yield* Draw3D.Model.add("Body", { joints: Effect.map(model, model => model && Three.joints(model).put({ [name]: { x: 1 } })) })
  }), ({ draw }) => Effect.sync(() => {
    name = "Hpis"
    let cause: unknown
    try { draw() } catch (failed) { cause = failed instanceof Error && failed.cause }
    expect(String(cause)).toMatch(/Unknown joint "Hpis"\. The model has Armature, Hips/)
  }))
})

class Sword extends Node.Service<Sword>()("Sword", {
  make: Effect.fnUntraced(function*({ hand }: { readonly hand: Node.Reading<Node3D.Pose | undefined> }) {
    yield* Node3D.bind(hand)
    yield* Draw3D.Box.add("Blade", { position: [0, 0.5, 0], scale: [0.1, 1, 0.1] })
  })
}) {}
it.live("G. another node is in the hand in the same frame, with no more than a place", () => {
  let time = 0
  return open(Effect.gen(function*() {
    const model = yield* Node.load(player)
    const joints = Effect.map(model, model => model && Three.joints(model, [{ name: "Walk", time }]))
    yield* Sword.add("Sword", { hand: Effect.map(joints, joints => joints?.at("Hand.L")) })
    yield* Draw3D.Model.add("Body", { joints })
  }), ({ draw, scene }) => Effect.sync(() => {
    for (time of [0, 0.4, 0.8]) {
      draw()
      let blade: T.Object3D | undefined
      scene().traverse(one => { if (one instanceof T.Mesh && one.geometry instanceof T.BoxGeometry) blade = one })
      const { x, y, z } = new T.Vector3(0, -0.5, 0).applyMatrix4(blade!.matrixWorld)
      near(v(x, y, z), drawn(skins(scene())[0]!, HAND).at)
    }
  }))
})

it.live("a pose leaves nothing behind, also one with a squash", () => {
  let show: (model: Three.Model) => Three.Joints = Three.joints
  return open(Effect.gen(function*() {
    const model = yield* Node.load(player)
    yield* Draw3D.Model.add("Body", { joints: Effect.map(model, model => model && show(model)) })
    yield* Draw3D.Model.add("Other", { model })
  }), ({ draw, scene }) => Effect.sync(() => {
    const [mesh, other] = skins(scene())
    const all = () => { draw(); return Array.from({ length: 10 }, (_, i) => drawn(mesh!, i)) }
    const before = all()
    show = model => Three.joints(model, [{ name: "Walk", time: 0.5 }])
      .put({ Spine: { y: 1.4, rotation: Quat.identity, stretch: v(2, 0.5, 1) }, "Elbow.L": { stretch: 2 } })
      .turn({ Hips: Quat.fromAxisAngle(Vec3.unitX, 1) })
    const during = all()
    expect([Vec3.length(during[1]!.x), Vec3.length(during[1]!.y), Vec3.length(during[1]!.z)].map(n => +n.toFixed(4))).toEqual([2, 0.5, 1])
    expect(Vec3.length(during[2]!.x)).toBeCloseTo(1, 4)
    expect(Vec3.length(during[4]!.x)).toBeCloseTo(2, 4)
    expect(Vec3.length(during[5]!.z)).toBeCloseTo(1, 4)
    // Half way to a squash is half of it, along the same axes.
    show = model => Three.mixJoints(Three.joints(model), Three.joints(model).put({ Spine: { stretch: v(3, 0.5, 1) } }), 0.5)
    const half = all()
    expect([half[1]!.x, half[1]!.y, half[1]!.z].map(edge => +Vec3.length(edge).toFixed(4))).toEqual([2, 0.75, 1])
    near(half[2]!.x, before[2]!.x)
    show = Three.joints
    expect(all()).toEqual(before)
    expect(drawn(other!, 3)).toEqual(before[3])
    // A bone that something else has turned after the joints is put back as well.
    mesh!.skeleton.bones[3]!.quaternion.set(1, 0, 0, 0)
    expect(all()).toEqual(before)
  }))
})

it.live("something that a page hangs on a bone by hand does not mix up a pose that comes later", () => {
  let posing = false, expected: Node3D.Pose | undefined
  return open(Effect.gen(function*() {
    const model = yield* Node.load(player), walk = [{ name: "Walk", time: 0.5 }]
    const clips = Effect.map(model, model => {
      expected = model && Three.joints(model, walk).at("Hand.L")
      return posing ? walk : undefined
    })
    yield* Draw3D.Model.add("Body", { model, clips: clips as Effect.Effect<Three.Clip[]> })
  }), ({ draw, scene }) => Effect.sync(() => {
    const [mesh] = skins(scene()), hat = new T.Object3D().translateY(3)
    // It comes before the other bones in the tree.
    mesh!.skeleton.bones[1]!.children.unshift(hat)
    hat.parent = mesh!.skeleton.bones[1]!
    posing = true
    draw()
    near(drawn(mesh!, HAND).at, expected!)
    expect(hat.position.y).toBe(3)
  }))
})

it.live("order in the list does not matter, a missing part stays, and turns add up along a finger", () => Effect.gen(function*() {
  let model: Three.Model | undefined
  yield* open(Effect.gen(function*() {
    const loading = yield* Node.load(player)
    yield* Draw3D.Model.add("Body", { model: Effect.tap(loading, loaded => Effect.sync(() => { model = loaded })) })
  }), () => Effect.sync(() => {
    const joints = Three.joints(model!), quarter = Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2)
    const same = (a: Three.Joints, b: Three.Joints) => ["Hips", "Arm.L", "Elbow.L", "Hand.L"].forEach(name => {
      near(a.at(name), b.at(name), 8)
      expect(Quat.angleBetween(a.at(name).rotation, b.at(name).rotation)).toBeLessThan(1e-6)
    })
    const arm = { y: 2 }, hand = { x: 1, y: 1, z: 1, rotation: quarter }
    same(joints.put({ "Arm.L": arm, "Hand.L": hand }), joints.put({ "Hand.L": hand, "Arm.L": arm }))
    const lifted = joints.put({ "Arm.L": arm, "Hand.L": hand })
    near(lifted.at("Hand.L"), hand)
    near(lifted.at("Arm.L"), v(0.2, 2, 0))
    // The elbow is not listed, so it went up with the arm. The value that it was made of is as it was.
    near(lifted.at("Elbow.L"), v(0.5, 2, 0))
    near(joints.at("Elbow.L"), v(0.5, 1.5, 0))
    // Half of the way of a hand whose arm moves is half way from where the arm takes it.
    const up = joints.put({ "Arm.L": arm })
    near(Three.mixJoints(up, up.put({ "Hand.L": { x: 1, y: 1, z: 1 } }), 0.5).at("Hand.L"), v(0.9, 1.5, 0.525))
    same(Three.mixJoints(joints, up, 3), up)
    same(Three.mixJoints(joints, up, 0), joints)
    // What a joint already is changes nothing, also under a node that scales and turns.
    same(joints.put({ "Hand.L": joints.at("Hand.L"), Hips: joints.at("Hips") }), joints)
    // Each around its own z, so a chain curls up, whatever the order.
    const bend = Quat.fromAxisAngle(Vec3.unitZ, 0.5), curled = joints.turn({ "Elbow.L": bend, "Arm.L": bend })
    same(curled, joints.turn({ "Arm.L": bend }).turn({ "Elbow.L": bend }))
    expect(Quat.angleBetween(curled.at("Elbow.L").rotation, joints.at("Elbow.L").rotation)).toBeCloseTo(1, 6)
    // A turn is on top of the rotation that a joint has, and at rest its axes are those of the model.
    const raised = Quat.fromAxisAngle(v(1, 2, 3), 1.1), twist = Quat.fromAxisAngle(Vec3.unitX, 0.7)
    const both = joints.put({ "Arm.L": { rotation: raised } }).turn({ "Arm.L": twist }).at("Arm.L").rotation
    expect(Quat.angleBetween(both, Quat.multiply(raised, twist))).toBeLessThan(1e-6)
    same(Three.mixJoints(joints, joints.turn({ "Arm.L": bend }), 0.5), joints.turn({ "Arm.L": Quat.fromAxisAngle(Vec3.unitZ, 0.25) }))
  }))
}))

/** Loads a model, and gives it to what needs no picture. */
const loaded = (asset: typeof player, use: (joints: Three.Joints) => void) => {
  let model: Three.Model | undefined
  return Effect.andThen(open(Effect.gen(function*() {
    const loading = yield* Node.load(asset)
    yield* Draw3D.Model.add("Body", { model: Effect.tap(loading, loaded => Effect.sync(() => { model = loaded })) })
  }), () => Effect.void), Effect.sync(() => use(Three.joints(model!))))
}
const ARM = ["Arm.L", "Elbow.L", "Hand.L"] as const
const long = (joints: Three.Joints, from: string, to: string) => Vec3.distance(joints.at(from), joints.at(to))

it.live("a pose that fades in keeps the length of the limbs", () => loaded(player, joints => {
  const held = hold(joints, ARM, { x: -0.1, y: 1.1, z: 0.3, rotation: Quat.identity }, v(0, -1, 0))
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const now = Three.mixJoints(joints, held, t)
    expect(long(now, "Arm.L", "Elbow.L")).toBeCloseTo(long(joints, "Arm.L", "Elbow.L"), 6)
    expect(long(now, "Elbow.L", "Hand.L")).toBeCloseTo(long(joints, "Elbow.L", "Hand.L"), 6)
  }
  near(Three.mixJoints(joints, held, 1).at("Hand.L"), v(-0.1, 1.1, 0.3), 6)
  const squashed = Three.mixJoints(joints, joints.put({ "Arm.L": { stretch: v(3, 1, 1) } }), 0.5)
  near(squashed.at("Elbow.L"), joints.at("Elbow.L"), 8)
}))

it.live("inverse kinematics fits on top, and its elbow does not flip when the arm points along the hint", () => loaded(player, joints => {
  const root = joints.at("Arm.L"), hint = v(0, -1, 0), restWay = Vec3.normalize(Vec3.subtract(joints.at("Hand.L"), root))
  /** The side of the hint at rest, carried along the shortest way to where the arm points now. */
  const carried = (goal: Vec3.Vec3) => Quat.rotate(Quat.fromTo(restWay, Vec3.subtract(goal, root)), Vec3.projectOnPlane(hint, restWay))
  // The hand passes under the shoulder, so the arm points along the hint half way.
  const goals = Array.from({ length: 201 }, (_, i) => v(root.x + (i - 100) * 1e-4, root.y - 0.45, root.z + 1e-6))
  const steps = (side: (goal: Vec3.Vec3) => Vec3.Vec3) => {
    const elbows = goals.map(goal => {
      const held = hold(joints, ARM, { ...goal, rotation: Quat.identity }, side(goal))
      near(held.at("Hand.L"), goal, 6)
      return held.at("Elbow.L")
    })
    return Math.max(...elbows.slice(1).map((elbow, i) => Vec3.distance(elbow, elbows[i]!)))
  }
  const plain = steps(() => hint), steady = steps(carried)
  expect(plain).toBeGreaterThan(0.1)
  expect(steady).toBeLessThan(0.0005)
}))

/** Nodes without a skin, one below the other. Each draws nothing but one triangle at the end. */
const chain = (...nodes: readonly { readonly name: string; readonly translation?: readonly number[]; readonly extras?: object }[]) => {
  const triangle = btoa(String.fromCharCode(...new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)))
  return model({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: nodes.map((node, i) => ({ ...node, ...i < nodes.length - 1 ? { children: [i + 1] } : { mesh: 0 } })),
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36, uri: "data:application/octet-stream;base64," + triangle }]
  })
}

it.live("a pivot that three.js wrote into the file does not move what is asked for or drawn", () => loaded(chain(
  { name: "Door", translation: [1, 1, 0], extras: { pivot: [0, 1, 0] } }, { name: "Panel", translation: [0, -1, 0] },
  { name: "Knob", translation: [1, 0, 0] }
), joints => {
  near(joints.at("Knob"), v(2, 0, 0))
  const open = joints.turn({ Door: Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2) })
  near(open.at("Knob"), v(2, 2, 0))
  near(open.put({ Knob: { x: 3, y: 3 } }).at("Knob"), v(3, 3, 0))
  joints.model.scene.traverse(node => expect(node.pivot).toBeNull())
}))

it.live("an extra called name is no name of a joint", () => loaded(chain(
  { name: "Head" }, { name: "HeadLight", extras: { name: "Head" } }, { name: "Hips", extras: { name: "" } }, { name: "Arm.L" }
), joints => {
  for (const name of ["Head", "HeadLight", "Hips", "Arm.L"]) near(joints.at(name), Vec3.zero)
}))

it.live("what a page sets on a node of the copy stays, and a squash gives back what it took", () => {
  let squash = false
  return open(Effect.gen(function*() {
    const model = yield* Node.load(player)
    yield* Draw3D.Model.add("Body", {
      joints: Effect.map(model, model => model && Three.joints(model).put(squash ? { Spine: { stretch: 2 } } : {}))
    })
  }), ({ draw, scene }) => Effect.sync(() => {
    const [mesh] = skins(scene()), spine = mesh!.skeleton.bones[1]!, arm = mesh!.skeleton.bones[3]!
    mesh!.frustumCulled = true
    arm.matrixAutoUpdate = false
    for (squash of [false, true, false]) {
      draw()
      expect(spine.matrixAutoUpdate).toBe(!squash)
      expect(arm.matrixAutoUpdate).toBe(false)
      expect(mesh!.frustumCulled).toBe(true)
    }
  }))
})
