# Joints that code can pose

Status: **built.** This is C27 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). U16 (inverse kinematics) goes on top of it and is not built. "Before" is fe83f91.

## In short

1. `Three.joints(model, clips)` gives the joints of a model in the pose of its clips, as a value. `at` reads one, and `put` and `turn` give new joints with some of them moved.
2. `Draw3D.Model` takes `joints` in place of `model` and `clips`. Both of those stay as they are for a model that only plays clips.
3. All places are in the space of the model, by the names in the file.
4. A rotation counts from the model's own pose. There every joint has `Quat.identity`, whatever axes the artist gave it.
5. The weight of the issue is `Three.mixJoints(from, to, t)`. Limbs keep their length on the way.
6. **It is not the `pose` prop of the issue.** A hand can only follow a guitar neck if the page can ask where the clips have moved the guitar, and a prop with transforms is written before anyone knows that.

## The signatures

```ts
/** Where a joint goes, in the space of the model. What is left out stays as it is. */
export interface Joint extends Partial<Node3D.Pose> {
  /**
   * How many times as large it is drawn, or that for each axis of the model at rest, for a squash. What is below it neither
   * moves nor changes its size. It has to be above 0.
   */
  readonly stretch?: number | Vec3.Vec3
}

/** The joints of a model at one moment. It is a value, so nothing changes it. */
export interface Joints {
  readonly model: Model
  /** Where a joint is, so `Node3D.bind` puts another node into its hand. */
  readonly at: (joint: string) => Node3D.Pose
  /** Put joints somewhere. What is below a joint goes along, unless it is listed too. */
  readonly put: (joints: Readonly<Record<string, Joint>>) => Joints
  /** Turn joints further, each around its own axes, which are those of the model at rest. */
  readonly turn: (joints: Readonly<Record<string, Quat.Quat>>) => Joints
}

/** The joints of a model in the pose of these clips, or in its own pose without any. */
export function joints(model: Model, clips?: readonly Clip[]): Joints
/** The pose this far from one to another, both of the same model. */
export function mixJoints(from: Joints, to: Joints, t: number): Joints

// Draw3D
export interface ModelProps extends Three.ModelProps { readonly model: Three.Model | undefined; readonly joints?: never }
export interface JointsProps extends Omit<Three.ModelProps, "clips"> {
  readonly joints: Three.Joints | undefined
  readonly model?: never
  readonly clips?: never
}
// Three.Draw, for a page that draws by hand
readonly model: {
  (key: string, model: Model, props?: ModelProps): Node
  (key: string, joints: Joints, props?: Omit<ModelProps, "clips"> & { readonly clips?: never }): Node
}
```

`morphs`, `castShadow`, `receiveShadow` and the place of the model work beside `joints` as they do beside `model`.

## What a page writes

`model` is what `yield* Node.load(Three.gltf(url))` gives, so it is `undefined` until the file is there. The simulation never knows a model. It keeps angles and moments, and the page works out the joints from those before each frame.

**A turret** that turns by an angle of the game, smoothly between two ticks:

```ts
const yaw = Node.between(turret.yaw, Scalar.lerpAngle)
yield* Draw3D.Model.add("Turret", {
  joints: Effect.map(Effect.all([model, yaw]), ([model, yaw]) =>
    model && Three.joints(model).turn({ Gun: Quat.fromEuler({ yaw }) }))
})
```

**A head that looks at something** while the legs walk. `interest` goes from 0 to 1 and back:

```ts
const look = (model: Three.Model, clips: readonly Three.Clip[], target: Vec3.Vec3, interest: number) => {
  const walking = Three.joints(model, clips)
  // A glTF model looks along +z, so this is from the target to the head.
  const to = Quat.lookRotation(Vec3.subtract(walking.at("Head"), target))
  return Option.isNone(to) ? walking : Three.mixJoints(walking, walking.put({ Head: { rotation: to.value } }), interest)
}
```

**A hand on a guitar neck** that the clips move. `reach` is U16, or the game's own until then:

```ts
const grip = { x: 0.45, y: 0.05, z: 0, rotation: Quat.identity }
const play = (model: Three.Model, clips: readonly Three.Clip[]) => {
  const swaying = Three.joints(model, clips)
  return reach(swaying, ["Arm.L", "Elbow.L", "Hand.L"], Node3D.compose(swaying.at("Guitar"), grip))
}
```

**A whole character from the game's own maths**, with no clips and a squash that stays in its joint:

```ts
const dance = (model: Three.Model, bones: readonly (Three.Joint & { readonly name: string })[]) =>
  Three.joints(model).put(Object.fromEntries(bones.map(({ name, ...joint }) => [name, joint])))
```

**A sword in the hand**, right in the same frame, as both ask the same thing:

```ts
const joints = Effect.map(Effect.all([model, clips]), ([model, clips]) => model && Three.joints(model, clips))
yield* Draw3D.Model.add("Body", { joints })
yield* Sword.add("Sword", { hand: Effect.map(joints, joints => joints?.at("Hand.R")) }) // It does `Node3D.bind(hand)`.
```

## Every rule

| Case | Result |
| --- | --- |
| Order | The model's own pose, its clips, `put` and `turn` as they are called, then `morphs` |
| A joint that is not listed | It stays on the one above it, so it goes along |
| Several in one `put` or `turn` | The order of the list does not matter |
| `put` with only `y`, or only `rotation` | The rest stays where it is, after the joints above it have moved |
| `turn` | After it `at(name).rotation` is `Quat.multiply(before, by)` |
| `stretch` | Again replaces it. The joints below keep their places and sizes |
| `mixJoints` with 0, or 1 and more | The first, or the second. Below 0 and `NaN` are a `RangeError` |
| `mixJoints` of two models | `TypeError` |
| A name that is not in the file | `TypeError`, and it lists those that are. The loader's own spelling, `mixamorigHead` for `mixamorig:Head`, is such a name |
| A name that several joints have | `TypeError` that says to rename one, as for two clips |
| `NaN` in a place, a rotation of 0, a `stretch` of 0 or below | `RangeError` with the name of the joint |
| Two copies of a model | Each has the pose that it is given. A copy that never got one is never touched |
| Pause, replay, rollback | Nothing is kept between frames, so the same props give the same picture |

A page that throws ends with that reason, as it does for a wrong clip.

## Why rotations count from the model's own pose

Each tool gives bones axes of its own. An arm from Blender points along its own y, and the Mixamo model below has all axes straight. With the raw rotation of the file a page would have to multiply each one with that of the rest pose, and forgetting it bends the model out of shape. Counted from the model's own pose, `lookRotation` can go straight into a head, and one `bend` closes the fingers of any hand.

It has a cost: a socket that an artist turned on purpose, so that a sword lies right in it, reads as not turned. The page then puts that turn into the grip. A reader for raw axes can come later without a change to this.

## How it is built

- **A value is ten numbers for each node** (place, rotation, scale on the node above), three more for each one when something is stretched, and the morph weights. A skeleton for each model, in a `WeakMap`, keeps the order of the nodes, their names and the turn that each has at rest.
- **`at` and `put` work out places from the root** and keep them in the value. Joints are written from the top down, so what is kept stays true.
- **One mixer for each model** plays the clips, and copies only show numbers. Before, each copy had a mixer.
- **The mixer plays on plain objects** with a name, a `uuid`, a place, a rotation, a scale and the shape, and not on a copy of the model. An `Object3D` works out Euler angles on each write to its rotation, which nobody reads here.
- **`put`** writes `inverse(above) * rotation * rest`. **`turn`** writes `local * inverse(rest) * by * rest`. `rest` is the turn of the joint in the model's own pose.
- **`stretch`** needs a matrix, because a joint below a squash that is taken back can lean over. The matrix of a stretched joint is multiplied by `inverse(rest) * S * rest`, and that of a joint below it starts with the inverse of that. Such a node has `matrixAutoUpdate` off for that frame only.
- **`mixJoints`** mixes each joint on the one above it, with a slerp for the rotation. Mixing places in the model would shorten an arm half way.
- The name of a node is `userData.name`, where `GLTFLoader` keeps it, unless an extra of the file is called `name` too.
- **A pivot** that `GLTFExporter` wrote is taken back when the file is loaded. `GLTFLoader` makes one node of its two, and neither clips nor joints go by that.

| File in `packages/three` | Change |
| --- | --- |
| `src/joints.ts` | New: `Joints`, `Joint`, `joints`, `mixJoints`, and what shows them on a copy |
| `src/gltf.ts` | Pivots are nodes again, as in the file |
| `src/clips.ts` | `poser` becomes a sampler that gives numbers |
| `src/models.ts`, `src/Three.ts`, `src/Draw3D.ts` | `joints` as a prop and in `h.model` |
| Docs | A section "Pose the joints of a model" in the renderer guide, the skill, the README and a changeset |

## Inverse kinematics on top (U16)

U16 can be functions from `Joints` to `Joints`, so nothing here has to change:

```ts
export function reach(joints: Joints, limb: readonly [string, string, string], goal: Node3D.Pose, hint?: Vec3.Vec3): Joints
export function lookAt(joints: Joints, joint: string, target: Vec3.Vec3): Joints
```

A weight is `mixJoints` again. `three-joints.test.ts` has a `reach` of about 15 lines, called `hold`.

**The elbow does not have to flip, and no state is needed.** With the hint alone, the side of the elbow is the hint without its part along the arm, which is nothing when both point the same way. A goal that moved in steps of 0.1 mm past that point made the elbow jump by 28 cm. `Three.joints(joints.model)` gives the limb at rest, so the side can be taken there once and carried along by `Quat.fromTo(armAtRest, armNow)`. With that, the largest step of the elbow was 0.07 mm. What is left is an arm that points exactly opposite to its rest pose. How much a hint that moves should count is for U16 to decide. The design of the [quaternions](../quaternions/DESIGN.md) expected U16 to keep the plane of the tick before, and this makes that unnecessary.

## Limits

- **Joints are for a page.** A simulation has no model, so a hit on a hand needs a body of the game's own.
- **A stretch ends at its joint.** For a big head with big ears, list the ears too.
- **The clips are played for each node that asks.** A body and a sword that share `joints` play them twice in a frame, at about 0.07 ms each for the model below.
- **A model whose nodes are mirrored or scaled unevenly** in the file gets wrong rotations for the joints below those. Below a mirrored node a joint turns the other way. Places stay right.
- **The model itself must stay as it was loaded** once it has been drawn. Its nodes and its own pose are read once, for all copies. Before, each copy read them again.
- **A clip that a page adds to `model.animations`** can move places, rotations, scales and morph targets, which is all that a glTF file has. It no longer shows or hides a node.
- **A mesh with several materials** is several meshes, which are not in the file and have names of the loader. Put the node above them.
- **`Draw3D.Instances` and `@arcadekit/gpu`** draw no joints.

## Cost

Measured in Node 22 on a virtual machine with 4 cores, with a public Mixamo character of 67 bones. Each number is the median of 10 rounds of 2000, in microseconds, from two runs.

| Work | Before | Now |
| --- | --- | --- |
| Two clips on one copy, all of it | 82, 82 | 84, 84 |
| `Three.joints(model, clips)` with two clips | | 73, 75 |
| `put` of 60 joints, each with a place, a rotation and a stretch | | 52, 47 |
| Show those on a copy | | 40, 39 |
| `mixJoints` of two whole poses | | 34, 33 |
| `at` for 60 joints of a new pose | | 32, 36 |
| `turn` of 25 joints in one call | | 19, 15 |
| `turn` of 25 joints in 25 calls | | 112, 112 |

So a character that code poses whole takes about 0.09 ms per frame, and a model that only plays clips takes about 3% longer than before. Each call copies the pose, so list joints that belong together in one call.

## How it was chosen

Three designs were made apart from each other, each with a prototype and its own tests, for the same seven jobs. All three left the `pose` prop of the issue behind for the same reason, and all three came to the space of the model, a stretch that is not inherited, and morphs last.

| | A | B | C | This design |
| --- | --- | --- | --- | --- |
| Shape | `pose: joints => void` in the renderer | The same | A value, `Three.joints` | A value |
| Rotations | Raw, of the file | From the model's own pose | Raw, of the file | From the model's own pose |
| Weight | An argument of each `put` | `fade(weight, pose)` | An argument of `put` and `turn` | `mixJoints` |
| Names | The file's | The file's | The file's or the loader's | The file's |
| A sword in the hand | Left for later | Left for later | `at` | `at` |

**C is the base.** A callback runs inside the renderer, so another node cannot ask it for a place. A value can be shared, mixed, and tested without a picture. It costs a `model &&` in each page until the file is there, which a callback does not need. **From B** come rotations from the model's own pose, a weight for a whole pose that keeps limbs long, and the check for an extra called `name`. A had the file's names too. New here are the plain objects for the mixer, which take the place of a private function of three.js that C used.

Not taken:

- **`pose={{ Hand: … }}` with a weight**, as in the issue. It does the turret and the whole character, and not the guitar, the sword or the head on top of a walk.
- **A weight for each `put`.** Mixing places in the model makes a limb shorter half way.
- **Typed names**, `Joints<"Head">`. Nothing checks them against the file, so the error that lists the names helps more.
- **Handing out the `T.Object3D`.** What a page changes there stays for the next frame, and a rollback shows it.

No second judge compared them. The author of this document read all three and ran their tests.

## What was checked

- **In Chromium**, `three-joints.test.ts` has 16 new tests. They load a skinned model whose bones lie on their back in centimetres and have axes of their own, and compare where the corners of its skin are drawn.
- **The seven jobs** have a test each: a look, a whole character of 60 joints, a hand on something that a clip moves, two copies, an angle of the simulation between ticks, names, and something in the hand.
- **Sabotage.** 15 faults were put in one at a time, and each makes at least one test fail. An earlier round found that a `mixJoints` that loses the stretch passed, so there is a test for it now.
- **A review** by someone who had not seen the reasons compared 400 random models that only play clips with fe83f91. Their matrices, morphs, lights and culling were the same to the last bit. 300 random skeletons agreed with other maths for `put`, `turn` and `stretch` to about 1e-13. It also found the pivots, two names, a flag that was set on each frame and a type that broke wrappers. Those are fixed. That comparison was not run again after the fixes, and the tests were.
- **A real model.** On the Mixamo character a head turned to a target is right to within 0.001 mm, and both parts of an arm keep their length in a mix of two poses. This was run on the prototype. Its bones have straight axes, so only the test model checks those that are turned.

Not checked: Firefox and Safari, a model that a person rigged in Blender, a rollback in a running match, and a real game that moved to this.
