# A body hears what hit it, where and how hard

Status: **proposed, with a prototype that works.** This is C11 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Today" below is 0376771, after [#1050](https://github.com/lucasthevenet/arcadekit/pull/1050), and 0e908d2 where it says so. [The prototype](prototype.patch) is a patch for 2D and 3D, with tests. Nothing in `packages/` changes yet.

## In short

1. A solid body has a new signal, `hit`. It brings the other node, the point, the normal, the speed and the impulse.
2. `entered`, `exited` and `touching` stay as they are. They say who touches. `hit` says how two solids met.
3. An area has no `hit`, by type. An area stops nobody, so nothing hits it.
4. The solver package works out the hit in the substep in which it happens. The hit is part of the contact in the frame, so checkpoints, rollback and worlds of entities have it.
5. The simulation does not change. Both solvers write the same bytes, and saves of today load.
6. In 3D a hard bounce is told now. Today nobody hears of it, not even through `entered`.

**The main limit.** Two bodies that touch already do not hit each other again. `body_entered` in Godot works like that too. See [the decision](#only-the-first-touch-is-a-hit).

## What a game writes

```ts
const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), at)

yield* Node.connect(body.hit, ({ point, speed, impulse }) => Effect.gen(function*() {
  if (speed > 8) yield* health.damage(speed - 8)     // a fall
  if (impulse > 50) yield* shell.crack(point)        // a truck, and not a pebble
}))
```

A page that follows the node connects to the same signal, for sparks and sound:

```ts
yield* Node.connect(crate.hit, ({ point, normal, speed }) => sparks.burst(point, normal, speed))
```

## Every new name

```ts
// arcadekit/physics
interface Impact<V> { readonly point: V; readonly normal: V; readonly speed: number; readonly impulse: number }
interface Contact<V> { /* phase, a, b, sensor and substep, as today */ readonly impact?: Impact<V> }

// Body2D, and Body3D with its own vector
type Impact = Physics.Impact<Vector> & { readonly node: Ref }
interface Rigid { readonly hit: Signal<Impact> }
```

A game of nodes needs one new word, `hit`.

## The rules

| What | Exact meaning |
| --- | --- |
| When | Two solid bodies start to touch. Each of them hears `hit` once, right after its `entered`. They have to part before they can hit each other again. A pair that parts and meets again within a tick is told each time |
| Order | The older node hears `entered` and `hit`, and then the younger one does. If a handler frees either of them, neither hears more |
| `point` | Where the surfaces met, in the world, at the moment they met. For a side that lands flat, the middle of what met |
| `normal` | Length 1, out of the other body to the one that hears. A ball on a floor hears up, and the floor hears down. `raycast` and `slide` point the same way |
| `speed` | How fast the surfaces came together along the normal, in metres per second. Spin counts, and speed along the surface does not. 0 for bodies that only start to touch |
| `impulse` | `(1 + bounce) * speed / (1 / massA + 1 / massB)`, in the unit of `push`. This is the push that turns two bodies back if nothing else holds them and neither turns |
| Own time | `speed` and `impulse` are in the time of the node that hears, as `velocity` and `push` are. At a quarter of the time, 0.5 m/s of the match are 2 m/s of its own. A node that stands still hears the time of the match |
| Worlds of entities | `heard(Physics2D.Contact)` brings `impact` on the `begin` of two solids. Its normal goes from `a` to `b`, in the time of the match |

`speed` is the same for a pebble and a truck, so it suits falls and sound. `impulse` tells them apart, so it suits what breaks.

The signal keeps nothing. A game that wants to know later puts the hit in a state.

## How it works

Before each substep the solver package notes how the bodies move. After it, for each pair that began:

1. It takes the points of the contact at the poses from before the substep.
2. It keeps the point that met first, and those of the same side that meet within the same substep.
3. It goes to the moment when the gap was 0, with gravity on the way. That gives the point and the speed.

**Rapier.** The step is in WASM, so TypeScript reads the motion of each body that can move before each substep.

**Jolt.** This is C++ in `jolt.cpp`. Jolt stops a fast body with a sweep, outside of its contact cache. Only a contact listener hears of that, and it also hears of hits that Jolt then drops. So the patch of Jolt notes a hit where Jolt solves it, with the speed that Jolt solves it for. The set of touching pairs reads that note, and that is why hard bounces are told.

**A solver of somebody else** has to give every `begin` of two solids an `impact`. If it does not, the tick fails with a `TypeError` that names the solver.

## What breaks

- `Physics.Contact` was a class for both dimensions. It is a type with the vector as a parameter now. `Physics2D.Contact` and `Physics3D.Contact` are still messages, with one more field.
- `Physics.Snapshot<B>` is `Snapshot<B, V>`. Only a solver package meets that.
- In 3D, `entered`, `exited` and `heard` tell of hard bounces that they missed. A fast hit also begins in its own substep, and not up to a tick later. A game that counts them counts more.

## Limits

- `impulse` leaves out what lies on top, joints, friction and other hits in the same substep. A body that is hit off its centre turns, and gets less than `impulse` says. A box at 0.4 radians got 7.0 of 12.7.
- `point` jumps from a corner to the middle when a box lands so flat that both corners meet within a substep.
- Along the surface, `point` can be off by the way that the body slides within a substep and a gap of 2 cm. The worst was 4 cm, for a ball that comes in very flat and slow.
- What the solver misses is not told. Two fast bodies can go by each other between two substeps, or be found deep in each other. In one of the 460 cases [below](#what-was-checked) Rapier's normal was useless, and the speed was wrong.
- Rapier slows a body down to 400 m/s, and `speed` is that of the slower one.

## Only the first touch is a hit

`hit` follows [`body_entered` of Godot](https://docs.godotengine.org/en/stable/classes/class_rigidbody3d.html). It tells of a pair of bodies when they start to touch, and not again until they part. This has a price:

- A ball that rolls on a level made of one polygon and runs into its wall at 8 m/s hears nothing. The physics guide advises such a level. Godot can tell the wall from the floor there with `body_shape_entered`, if they are two shapes. `hit` does not tell of shapes.
- A plank of 4 m that tips over tells of its first touch at about 2 m/s, and not of the slam. Godot's signals miss the slam too.

A floor and walls that are bodies of their own avoid the first case.

In Godot a game can also read the contacts of a body in each step, in `_integrate_forces`, and find later hits by itself. A node cannot do that here. The collisions of `slide` cover a player, as `get_slide_collision` does.

**The other choice was built too.** In [4fe3dc8](https://github.com/lucasthevenet/arcadekit/commit/4fe3dc841af22af6e7bb2115d82ce8a792499852) two bodies that touch hit again when they meet at a new place at more than 1 m/s. It hears the wall and the slam, and stays silent for a player who pushes against a wall. It also makes a tick of 512 moving bodies at 4 substeps 27 % longer in 2D and 15 % in 3D, and tells of one slam up to five times on a floor of many pieces. Adding it later needs no new name, but a game that takes damage from `hit` would then take more.

## How it was chosen

Three designs were made apart from each other, each with a prototype. A fourth reviewer judged them against a rubric that was written before, and ran its own probes. All four were models of one vendor, so they may share blind spots.

| Design | Score of 30 | Kept |
| --- | --- | --- |
| `hit` as a new signal, with speed and impulse | 25 | The base |
| `entered` brings an object, with the speed only | 19 | A solver that leaves out a hit fails loudly |
| `entered` brings an object, with speed and impulse | 18 | An impulse without lever arms, and the speed of a fast hit from where Jolt solves it |

All three put `impact` on the contact of the frame and measured it before the solve.

The impulse is a mix of two designs. The base had lever arms, so a box that landed 3° from flat said 4.3 and got 10. The third left out the bounce, so it was 33 to 44 % too low for a ball that bounces.

A flat array in place of a `Map` for the motions was tried, and was not faster.

## What I did not take

| Shape | Why not |
| --- | --- |
| `entered` brings `{ node, point, … }` and not the `Ref` | Every use of `entered` breaks. An area shares the name, so `if (speed > 8) damage()` would also hurt a player who runs into an invisible checkpoint |
| `body.impact(other)`, or `manifolds` for nodes | A page hears the signal some ticks later, when the frame is another one. `manifolds` describes the last substep, so with 4 substeps it says 0 |
| The impulse that the solver used | Rapier starts a contact up to 2 cm early, with a push of 0. Jolt keeps none for a sweep |
| Jolt's contact listener | It told of 8 hits in 3,168 that never happened |

## What was checked

All of this was measured on the prototype. `check.ts` in the patch compares both solvers with geometry of its own. #1050 changed how Jolt solves fast hits, so the 3D column of the second table was measured again on 0376771. 2D has not changed since 0e908d2, and its two balls gave the same again.

| A ball of 1 kg on a floor | True push | `manifolds` today, 2D and 3D | `hit`, 2D and 3D |
| --- | --- | --- | --- |
| 10 m/s, no bounce, 1 substep | 10 | 10 and 0 | 10 and 10 |
| 10 m/s, no bounce, 4 substeps | 10 | 0 and 0 | 10 and 10 |

| Scene | 2D | 3D |
| --- | --- | --- |
| Ball straight on a floor, 0.02 to 200 m/s, 1 to 8 substeps | 1,168 of 1,168 told | 1,280 of 1,280 told |
| Their error in speed and impulse | below 0.01 % | below 0.01 % |
| Two balls in the air, up to 50 m/s | 460, none left out | 182, none left out |
| Their error in the point, for 19 of 20 | 5 cm | 3 cm |
| Their impulse against the push that the ball got, for 19 of 20 | below 0.01 % | 4 % |
| Heaps of 60 bodies that fall, 20 seeds | 12,038 touches, each with a hit | 8,668 touches, each with a hit |
| The same heaps, each tick again from a save | 0 of 6,000 ticks differ | 0 of 6,000 ticks differ |

- On 0e908d2, in a box of 12 bouncing balls at 1 substep, 59 of 85 hard changes of speed in 3D were not heard before. Now all 85 are.
- In the same box at 1 and 4 substeps, 438 of 444 single hits have the impulse that the ball got.
- A save of today's build loads in both dimensions. 60 ticks later the solver has the same bytes as today's build. 2D was checked on 0e908d2. So the solver stays `jolt3d/5.6.0/2`, and what #1050 refuses is still refused.
- The 20 matches of `matches.json` have the same bytes of Jolt as on 0376771. Only the hash of the answers changes.
- On 0376771 all 1,927 unit tests, the types and three e2e tests in Chromium pass. The other browser and e2e tests were not run.

**Time of a tick** when all bodies move, which is the worst case. Median of 5 runs in turns, with the range, on 4 shared cores, on 0e908d2:

| Bodies, substeps | 2D today | 2D now | 3D today | 3D now |
| --- | --- | --- | --- | --- |
| 128, 1 | 0.29 ms (0.24 to 0.30) | 0.33 ms (0.31 to 0.35) | 0.28 ms | 0.26 ms |
| 128, 4 | 0.54 ms (0.48 to 0.57) | 0.63 ms (0.61 to 0.66) | 0.50 ms | 0.47 ms |
| 512, 4 | 2.21 ms (2.06 to 2.35) | 2.68 ms (2.58 to 2.76) | 1.86 ms | 1.85 ms |

A game in 2D pays this also when it never listens. In a profile the reading of the bodies before each substep took 9 % and the hits 4 %. In 3D there is no measurable difference.

## How to run the prototype

`packages/jolt/wasm/jolt.js` is built from the patch, so the patch leaves it out. Emscripten 7.0.5 has to be on the `PATH`, and `packages/jolt/native/.cache` must not hold an older build.

```bash
git apply design/contact-details/prototype.patch
packages/jolt/native/build.sh
pnpm install && pnpm run build
node --experimental-strip-types design/contact-details/check.ts
```

The guides, the changeset and the notes for agents are not written.
