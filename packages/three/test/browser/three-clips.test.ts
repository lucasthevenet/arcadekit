/** Clips of a glTF model, seen in the bones and in the pixels of a real WebGL surface. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import * as T from "three"
import { Node } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser } from "arcadekit/browser"
import { Draw3D, Three } from "@arcadekit/three"
import { puppet } from "../fixtures/puppet.ts"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

type Copies = Readonly<Record<string, Three.ModelProps>>

/** Draws copies of the puppet by key. A square of the model is 10 pixels wide, and the origin is in the middle. */
const withPuppets = <E>(
  program: (show: (copies: Copies) => void, find: (copy: string, node: string) => T.Object3D, red: (x: number, y: number) => boolean) =>
    Effect.Effect<void, E>
) => Effect.gen(function*() {
  let copies: Copies = {}
  let scene: T.Scene | undefined
  const { layer } = Three.configure({ preserveDrawingBuffer: true, beforeRender: next => { scene = next } })
  class Stage extends Node.Service<Stage>()("Stage", {
    make: Effect.fnUntraced(function*() {
      const model = yield* Node.load(puppet)
      yield* Draw3D.Camera.add("Eye", { projection: "orthographic", height: 18, near: -5 })
      yield* Three.paint(Effect.fnUntraced(function*(h) {
        const loaded = yield* model
        return loaded ? Object.entries(copies).map(([key, props]) => h.model(key, loaded, props)) : null
      }))
      return { ready: Effect.map(model, loaded => loaded !== undefined) }
    })
  }) {}
  const view = Browser.surface(Stage, { size: [320, 180], until: stage => stage.ready })
  const element = yield* stage
  const handle = yield* Effect.provide(Browser.attach(view, element), layer)
  yield* presentUntil(handle, () => scene !== undefined)
  const canvas = element.querySelector("canvas")!
  const gl = canvas.getContext("webgl2")!
  yield* program(
    next => { copies = next; present(handle) },
    (copy, node) => {
      const found = scene?.getObjectByName(copy)?.getObjectByName(node)
      if (!found) throw new Error(`No ${node} in ${copy}`)
      return found
    },
    (x, y) => {
      const pixel = new Uint8Array(4)
      gl.readPixels(160 + x * 10, 90 + y * 10, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return pixel[0]! > 230 && pixel[1]! < 20 && pixel[2]! < 20
    }
  )
}).pipe(Effect.scoped, Effect.provide(services))

const at = (object: T.Object3D) => object.getWorldPosition(new T.Vector3()).toArray()
const near = (object: T.Object3D, expected: Three.Vec3) =>
  at(object).forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 5))

it.live("a clip starts over at its end or holds its last pose, and without clips the model has its own pose again", () =>
  withPuppets((show, find) => Effect.sync(() => {
    const pose = (clips: readonly Three.Clip[] | undefined, expected: Three.Vec3) => {
      show({ puppet: clips ? { clips } : {} })
      near(find("puppet", "Hand"), expected)
    }
    pose(undefined, [0, 1, 0])
    pose([{ name: "Reach", time: 0.5 }], [1, 0, 0])
    pose([{ name: "Reach", time: 1 }], [2, 0, 0])
    pose([{ name: "Reach", time: 4.5 }], [1, 0, 0])
    pose([{ name: "Reach", time: -0.5 }], [1, 0, 0])
    pose([{ name: "Lift", time: 1 }], [0, 0, 0])
    pose([{ name: "Lift", time: 1, loop: false }], [0, 4, 0])
    pose([{ name: "Lift", time: 9, loop: false }], [0, 4, 0])
    pose([{ name: "Lift", time: -9, loop: false }], [0, 0, 0])
    pose([{ name: "Pose", time: 7 }], [0, 3, 0])
    pose([], [0, 1, 0])
    pose([{ name: "Lift", time: 0.5 }], [0, 2, 0])
    pose(undefined, [0, 1, 0])
  })))

it.live("weights blend clips, scale down above 1 and let the model's own pose through below 1", () =>
  withPuppets((show, find) => Effect.sync(() => {
    const pose = (clips: readonly Three.Clip[], expected: Three.Vec3) => {
      show({ puppet: { clips } })
      near(find("puppet", "Hand"), expected)
    }
    const reach = { name: "Reach", time: 1 }, lift = { name: "Lift", time: 1, loop: false }
    pose([{ ...reach, weight: 0.25 }, { ...lift, weight: 0.75 }], [0.5, 3, 0])
    pose([{ ...reach, weight: 1 }, { ...lift, weight: 3 }], [0.5, 3, 0])
    pose([{ ...reach, weight: 0.5 }], [1, 0.5, 0])
    pose([{ ...reach, weight: 0 }], [0, 1, 0])
    // A clip that fades into its own start is in the list twice.
    pose([{ ...lift, weight: 0.5 }, { name: "Lift", time: 0, weight: 0.5 }], [0, 2, 0])
    pose([{ ...lift, weight: 0.5 }, { name: "Lift", time: 0.5, weight: 0.5 }], [0, 3, 0])
    pose([lift], [0, 4, 0])
  })))

it.live("a pose depends on the listed clips alone and not on what the copy showed before", () =>
  withPuppets((show, find) => Effect.sync(() => {
    const clips = [
      { name: "Turn", time: 0.9, weight: 0.3 }, { name: "Tilt", time: 0.8, weight: 0.4 }, { name: "Turn", time: 0.2, weight: 0.3 }
    ]
    const hip = (copy: string) => find(copy, "Hand").parent!.quaternion.toArray()
    show({ old: { clips: [{ name: "Tilt", time: 0.5 }] } })
    show({ old: { clips: [{ name: "Lift", time: 0.5 }, { name: "Turn", time: 0.7 }, { name: "Tilt", time: 0.1 }] } })
    show({ old: { clips }, fresh: { clips } })
    expect(hip("old")).toEqual(hip("fresh"))
    // Something else in the game may turn a bone after the clips. The next frame starts from the clips again.
    find("old", "Hand").parent!.quaternion.set(1, 0, 0, 0)
    show({ old: { clips }, fresh: { clips } })
    expect(hip("old")).toEqual(hip("fresh"))
    // Also when no clip of that frame moves the bone, so that nothing puts it back.
    show({ old: { clips: [{ name: "Reach", time: 0.5 }] } })
    find("old", "Hand").parent!.quaternion.set(1, 0, 0, 0)
    const half = [{ name: "Turn", time: 0.5, weight: 0.5 }]
    show({ old: { clips: half }, newer: { clips: half } })
    expect(hip("old")).toEqual(hip("newer"))
  })))

it.live("copies of one model play their own clips, also on a bone without a name", () =>
  withPuppets((show, find) => Effect.sync(() => {
    show({
      turned: { clips: [{ name: "Turn", time: 1, loop: false }] },
      moved: { position: [5, 0, 0], clips: [{ name: "Reach", time: 0.5 }] },
      still: { position: [-5, 0, 0] }
    })
    near(find("turned", "Hand"), [-1, 0, 0])
    near(find("moved", "Hand"), [6, 0, 0])
    near(find("still", "Hand"), [-5, 1, 0])
  })))

it.live("a clip moves morph targets, and a weight in morphs wins over it", () =>
  withPuppets((show, find) => Effect.sync(() => {
    const grin = { clips: [{ name: "Grin", time: 0.75 }] }
    const smile = (props: Three.ModelProps, expected: number) => {
      show({ puppet: props })
      const body = find("puppet", "Body")
      expect(body instanceof T.Mesh && body.morphTargetInfluences?.[0]).toBeCloseTo(expected, 5)
    }
    smile({}, 0.25)
    smile(grin, 0.75)
    smile({ ...grin, morphs: { Smile: 0.1 } }, 0.1)
    smile(grin, 0.75)
    smile({ morphs: { Smile: 1 } }, 1)
    smile({}, 0.25)
  })))

it.live("a clip that carries a skinned model into the picture shows it there", () =>
  withPuppets((show, _, red) => Effect.sync(() => {
    const below = [0, -12, 0] as const
    show({ puppet: { position: below } })
    expect(red(0, -8)).toBe(false)
    show({ puppet: { position: below, clips: [{ name: "Lift", time: 1, loop: false }] } })
    expect(red(0, -8)).toBe(true)
    show({ puppet: { position: below } })
    expect(red(0, -8)).toBe(false)
  })))

it.live.each([
  [{ name: "Wave", time: 0 }, /Unknown clip "Wave".*Reach, Lift, Turn/],
  [{ name: "Twin", time: 0 }, /more than one clip "Twin"/],
  [{ name: "Lift", time: NaN }, /Invalid time of clip "Lift"/],
  [{ name: "Lift", time: Infinity }, /Invalid time of clip "Lift"/],
  [{ name: "Lift", time: 0, weight: -1 }, /Invalid weight of clip "Lift"/],
  [{ name: "Lift", time: 0, weight: NaN }, /Invalid weight of clip "Lift"/]
] as const)("a clip like %o fails with the reason", ([clip, reason]) =>
  withPuppets(show => Effect.sync(() => {
    let cause: unknown
    try { show({ puppet: { clips: [clip] } }) } catch (failed) { cause = failed instanceof Error && failed.cause }
    expect(String(cause)).toMatch(reason)
  })))

it.live("a pose of Animation.model moves the bones, also between two ticks of a fade", () =>
  withPuppets((show, find) => Effect.sync(() => {
    const Arm = Animation.model({ initial: "Lift", clips: { Lift: { ticks: 60, loop: false }, Reach: { ticks: 120, blend: 10 } } })
    const steps = (state: typeof Arm.initial, count: number) => {
      for (let i = 0; i < count; i++) state = Arm.step(state).state
      return state
    }
    const pose = (clips: Animation.Pose, expected: Three.Vec3) => {
      show({ puppet: { clips } })
      near(find("puppet", "Hand"), expected)
    }
    const raised = steps(Arm.initial, 30)
    pose(Arm.pose(raised), [0, 2, 0])
    pose(Arm.pose(steps(raised, 90)), [0, 4, 0])
    // Lift goes on under the fade. After 5 of its 10 ticks each clip counts half.
    const half = steps(Arm.play(raised, "Reach"), 5), next = steps(half, 1)
    pose(Arm.pose(half), [5 / 60, 35 / 30, 0])
    pose(Animation.mix(Arm.pose(half), Arm.pose(next), 0.5), [0.55 * 2 * 5.5 / 60, 0.45 * 4 * 35.5 / 60, 0])
    pose(Arm.pose(steps(half, 55)), [2, 0, 0])
  })))
