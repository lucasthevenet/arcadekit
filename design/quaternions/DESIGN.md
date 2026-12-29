# Quaternions: aim, turn evenly and read angles

Status: **proposed.** This is I15 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). A prototype passes every check below, and none of it is on `main`. "Before" is 1f9bc9f.

## In short

1. `Quat` gets `lookRotation`, `fromTo`, `angleBetween`, `rotateTowards` and `toEuler`, and nothing else.
2. A thing looks along -z with +y up, as cameras and `Audio.ears3D` do.
3. `lookRotation` gives `undefined` for a direction of 0, so the types ask what counts then.
4. Angles are `{ yaw, pitch, roll }`. **Breaking:** `fromEuler` takes them in place of `{ x, y, z }`.
5. The camera has had a private `lookRotation` all along, called `towards`. It goes away.

## The signatures

```ts
/** Where something points. A `Quat` is not one, so nobody passes a rotation as the direction to look along. */
type Direction = Vec3.Vec3 & { readonly w?: never }

/** The rotation that looks along a direction, with its top as near to `up` as that allows. There is none for a direction of 0. */
export function lookRotation(direction: Direction, up: Direction = Vec3.unitY): Quat | undefined
/** The shortest turn that takes one direction to another. Also `pipe(from, Quat.fromTo(to))`. */
export const fromTo: (from: Direction, to: Direction) => Quat
/** The angle of the shortest turn between two rotations, in radians from 0 to π. Also in a pipe. */
export const angleBetween: (from: Quat, to: Quat) => number
/** Turn `by` radians nearer to a rotation, the short way, and never past it. For an even rate `by` is `rate * dt`. */
export function rotateTowards(value: Quat, target: Quat, by: number): Quat

/** Three angles in radians. All are 0 for what looks along -z with its top along +y. */
export interface Euler {
  /** Around the up of the world. More of it turns to the left. */
  readonly yaw: number
  /** More of it looks up. */
  readonly pitch: number
  /** Around the way that it looks. More of it leans to the left. */
  readonly roll: number
}
/** First yaw, then pitch, then roll, each around the axes as the one before left them. One that is left out is 0. */
export function fromEuler(angles: Partial<Euler>): Quat
/** The angles that `fromEuler` makes this rotation of. */
export function toEuler(rotation: Quat): Euler
```

## What a game writes

| A game wants to | It writes |
| --- | --- |
| Aim | `const aim = Quat.lookRotation(Vec3.subtract(to, at)) ?? rotation` |
| Turn by 90 degrees per second | `Quat.rotateTowards(rotation, aim, Scalar.radians(90) * dt)` |
| Fire when it is aimed | `Quat.angleBetween(rotation, aim) < Scalar.radians(2)` |
| Put a craft on a road that loops | `Quat.lookRotation(frame.forward, frame.up)` |
| Aim a glTF model, which looks along +z | `Quat.lookRotation(Vec3.subtract(at, to))` |
| Lay a crate on a slope | `Quat.multiply(Quat.fromTo(Quat.rotate(rotation, Vec3.unitY), normal), rotation)` |
| Read a compass | `Quat.toEuler(rotation).yaw` |
| Look around with a mouse | Keep `yaw` and `pitch`, and `Quat.fromEuler({ yaw, pitch })` |

To slow down on the way, give the same `aim` to `Quat.damp`.

## Why `fromEuler` breaks

Today it turns around x first. In that order y is the middle angle, and the inverse can only read a middle angle from -90 to 90 degrees. So a `toEuler` that matches today's `fromEuler` is right for what looks ahead and wrong for what looks back:

| Turned to the left by | As XYZ | As yaw, pitch, roll |
| --- | --- | --- |
| 80 degrees | 0, 80, 0 | 80, 0, 0 |
| 100 degrees | -180, **80**, -180 | 100, 0, 0 |
| 170 degrees | -180, **10**, -180 | 170, 0, 0 |

With names there is no order to know. An old call does not compile, so no game gets other angles without noticing. In the repository only tests call it. A game that needs the old order multiplies three `fromAxisAngle`, and the migration guide says so. The `rotation` of a `Draw3D` shape stays the XYZ angles of Three.js.

## Every edge case

| Case | Result |
| --- | --- |
| `lookRotation` of 0, such as a stick at rest or a target that is reached | `undefined` |
| `lookRotation` along `up` or against it, to within 1e-6, or with an `up` of 0 | +y of the world is up instead |
| `lookRotation` straight up or down the world | The right side is +x, as the camera has it now |
| `fromTo` with a direction of 0 | `identity`, because there is nothing to turn |
| `fromTo` of opposite directions | Half a turn around the axis nearest to +y, so a character turns on its feet. Around x for a direction along y |
| `angleBetween` of a rotation and itself, with either sign | Exactly 0 |
| `rotateTowards` that gets there | The target as long as 1, with the sign of `value`, as `damp` ends |
| `rotateTowards` that is there, or with `by` 0 | The same object, so `Node.state` does not change |
| `rotateTowards` from half a turn away | One of the two ways, the same one on every machine |
| `toEuler` straight up or down | `roll` is 0 and `yaw` has all of the turn |
| Directions of any length, from 5e-324 to 1.8e308 | Only where they point counts |
| `NaN`, `Infinity` as a part, a quaternion of 0, a negative `by` | `RangeError`. `by` itself can be `Infinity` |

`yaw` and `roll` are from -π up to π, and `pitch` is from -π/2 to π/2.

## How it is built

All of it is + - * /, a square root, `sinCos` and `atan2`, so every engine gives the same bits. The functions keep nothing. A game keeps a `Quat` or an `Euler` in `Node.state`, which checkpoints and rollback already handle.

- **`fromTo`** adds the two directions. With `s = a + b` the turn is `make(cross(a, s), |s|² / 2)`. The usual `1 + dot(a, b)` has no digits left when they are nearly opposite.
- **`lookRotation`** is `fromTo(-z, direction)`, then a lean until the top is up. The direction stays exact next to straight up, where a matrix loses digits.
- **`angleBetween`** is `4 * atan2` of the lengths of `a - b` and `a + b`, the shorter one first. An arc cosine loses half of the digits of a small angle.
- **`rotateTowards`** uses the `delta` of `damp` and the `part` of `moveTowards`. It also arrives when at most 1e-12 is left, because each step rounds by about 1e-17 and a slow turn would take a tick more.
- **`toEuler`** reads yaw - roll and yaw + roll from two pairs, `atan2(y - z, w + x)` and `atan2(y + z, w - x)`. Their lengths say the pitch, so it needs no arc sine.

## What changes in the code

| File | Change |
| --- | --- |
| `math/Quat.ts` | The five functions, `Euler`, `Direction` and the new `fromEuler` |
| `internal/page/camera3d.ts` | `towards` goes away. A camera on its own `lookAt` point still gets `identity` |
| Tests | A new `quat.test.ts`, a fingerprint `turns` in `follow.browser.ts`, types that must not compile, 15 sabotage rules, and the calls of `fromEuler` |
| Docs | A section "Aim and turn in space" in the math guide, the migration guide, README, skill and a changeset |

`Mat4.lookAt` stays. It makes a view for a renderer, which wants the error for an `up` that says nothing.

## Limits

- `rotateTowards` can lean on its way when the pitch changes too: 24 degrees in a turn of 143 to the left and 57 up. A turret keeps yaw and pitch, and moves each with `Scalar.moveTowardsAngle`.
- What passes straight overhead turns around quickly there. No rule for `up` avoids that.
- A `lookRotation` takes 0.9 µs, a few times as long as `towards`. A thousand per tick are about 1 ms.
- `Vec3.angleBetween` takes a `Quat` without an error, because that has an x, y and z too. `Quat.angleBetween` refuses a `Vec3`.
- **U16** gets the swing of a bone from `fromTo`. When the arm points along its hint, `lookRotation` cannot say where the elbow goes, so U16 has to keep the plane of the tick before.

## Decisions to make

| Question | Recommendation |
| --- | --- |
| Break `fromEuler`? | Yes, while the package is in alpha. The way without a break is to take both shapes, and then one function has two orders |
| `undefined` or `Option`? | `undefined`. Nearly every caller writes `?? rotation`, and `worldToScreen` does the same. But `Mat4.inverse` gives an `Option` |
| `rotateTowards` or `Quat.moveTowards`? | `rotateTowards`, the name in the issue, Unity and Three.js. `Vec3.moveTowards` speaks for the other |

## How it was chosen

Three designs were made apart from each other, each with a prototype. All three came to five functions on `Quat`, -z and no `towards`. One script then measured all of them. The numbers are the worst of 60,000 random cases, in radians.

| | A | B | C | This design |
| --- | --- | --- | --- | --- |
| `lookRotation(0)` | `identity` | `undefined` | `undefined` | `undefined` |
| Angles | XYZ and five other orders | Names, and XYZ too | Names only | Names only |
| Off its direction, near straight up | 5.0e-7 | 2.1e-14 | 9.3e-16 | 9.3e-16 |
| `fromTo` off its target, near opposite | 1.0e-12 | 5.0e-8 | 1.4e-14 | 1.4e-14 |
| Turns of 120 that take a wrong number of ticks | 0 | 9 | 10 | 0 |

**C is the base.** It has the fewest ways to do one thing, and its arithmetic was the most exact. From A come the arrival within 1e-12, +y in place of an `up` that says nothing, and the type `Direction`. From B comes the crate on a slope. Nobody but the author of this document compared them.

Not taken:

- **`identity` for a direction of 0**, as Unity does. A hero would snap to face -z whenever the stick is let go. An error would end the match instead.
- **An order such as `"YXZ"`.** Whoever leaves it out gets angles that look right until something faces back.
- **+z as ahead**, as in Unity and glTF. Then a camera in a car would look back.
- **One `aim(rotation, direction, by)`.** A camera, a spawn and `damp` need the target alone, so `lookRotation` would come back beside it.

## What was checked

On the prototype of this design:

- All 1550 unit tests pass on 1f9bc9f, 23 of them new. The types pass too. The prototype was made on 821b08b, and the browser, e2e and sabotage runs are from there.
- `quat.test.ts` compares with Three.js, and a missile goes on the same from every checkpoint and after every rollback.
- The fingerprint is the same in Node and Chromium, and the old ones did not change. The camera tests in Chromium and `spatial.e2e.mjs` pass.
- Each of the 15 new sabotage rules is caught by its test.
- 170 degrees at 90 per second take 114 ticks at 60 per second.
- Not run: the docs build, WebKit, Firefox, the other browser and e2e tests, and the older sabotage rules beyond `--check`.
