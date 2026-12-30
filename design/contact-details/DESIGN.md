# A body hears what hit it, where and how hard

Status: **proposed, with a prototype that works.** This is C11 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Today" below is 0376771, after [#1050](https://github.com/lucasthevenet/arcadekit/pull/1050), and 0e908d2 where it says so. [The prototype](prototype.patch) is a patch for 2D and 3D, with tests. Nothing in `packages/` changes yet.

## In short

1. A solid body has a new signal, `hit`. It brings the other node, the point, the normal, the speed and the impulse.
2. `entered`, `exited` and `touching` stay as they are. They say who touches. `hit` says how two solids met.
3. An area has no `hit`, by type. An area stops nobody, so nothing hits it.
4. The solver package works out the hit in the substep in which it happens. The hit is part of the contact in the frame, so checkpoints, rollback and worlds of entities have it.
5. The simulation does not change. Both solvers write the same bytes, and saves of today load.
6. In 3D a hard bounce is told now. Today nobody hears of it, not even through `entered`.
7. Two bodies that touch already hit each other again when they meet **at a new place**, at more than 1 m/s. So a ball that rolls over a level hears its wall. A player who keeps walking against a wall hears it once.

**The main limit.** A long body that falls flat on a floor of many pieces can be told of in two or more hits, a moment apart. See [Limits](#limits).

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
interface Contact<V> {
  /* a, b, sensor and substep, as today */
  readonly phase: "begin" | "hit" | "stay" | "end"   // "hit" is new
  readonly impact?: Impact<V>
}

// Body2D, and Body3D with its own vector
type Impact = Physics.Impact<Vector> & { readonly node: Ref }
interface Rigid { readonly hit: Signal<Impact> }
```

A game of nodes needs one new word, `hit`.

## The rules

| What | Exact meaning |
| --- | --- |
| When | Two solid bodies start to touch. Each of them hears `hit` once, right after its `entered`. A pair that parts and meets again within a tick is told each time |
| When again | Two solid bodies touch already, and meet at a new place at more than 1 m/s of the match. They hear `hit` without `entered`. See [the rule](#when-bodies-that-touch-hit-again) |
| Order | The older node hears `entered` and `hit`, and then the younger one does. If a handler frees either of them, neither hears more |
| `point` | Where the surfaces met, in the world, at the moment they met. For a side that lands flat, the middle of what met |
| `normal` | Length 1, out of the other body to the one that hears. A ball on a floor hears up, and the floor hears down. `raycast` and `slide` point the same way |
| `speed` | How fast the surfaces came together along the normal, in metres per second. Spin counts, and speed along the surface does not. 0 for bodies that only start to touch |
| `impulse` | `(1 + bounce) * speed / (1 / massA + 1 / massB)`, in the unit of `push`. This is the push that turns two bodies back if nothing else holds them and neither turns |
| Own time | `speed` and `impulse` are in the time of the node that hears, as `velocity` and `push` are. At a quarter of the time, 0.5 m/s of the match are 2 m/s of its own. A node that stands still hears the time of the match |
| Worlds of entities | `heard(Physics2D.Contact)` brings `impact` on the `begin` of two solids, and on each `hit`. A `hit` comes in addition to the `begin` or `stay` of that pair. The normal goes from `a` to `b`, in the time of the match |

`speed` is the same for a pebble and a truck, so it suits falls and sound. `impulse` tells them apart, so it suits what breaks.

The signal keeps nothing. A game that wants to know later puts the hit in a state.

## How it works

Before each substep the solver package notes how the bodies move. After it, for each pair that began or [met at a new place](#when-bodies-that-touch-hit-again):

1. It takes the points of the contact at the poses from before the substep.
2. It keeps the point that met first, and those of the same side that meet within the same substep.
3. It goes to the moment when the gap was 0, with gravity on the way. That gives the point and the speed.

**Rapier.** The step is in WASM, so TypeScript reads the motion of each body that can move before each substep.

**Jolt.** This is C++ in `jolt.cpp`. Jolt stops a fast body with a sweep, outside of its contact cache. Only a contact listener hears of that, and it also hears of hits that Jolt then drops. So the patch of Jolt notes a hit where Jolt solves it, with the speed that Jolt solves it for. The set of touching pairs reads that note, and that is why hard bounces are told.

**A solver of somebody else** has to give every `begin` and `hit` of two solids an `impact`. If it does not, the tick fails with a `TypeError` that names the solver.

## When bodies that touch hit again

A level is often one body. A ball that rolls on its floor touches it already, so its wall is not a new touch. Other engines answer this in different ways. Unity and Godot tell of the first touch only. Box2D 3 tells of each contact that closes in at more than 1 m/s, new or not. Unreal can tell in every frame.

Three rules were built and played on the same 15 scenes in 2D, with 1 and 4 substeps. The numbers are the hits after the first touch, at 1 substep:

| Scene | Every step above 1 m/s, as Box2D | When the speed rises above 1 m/s | At a new place |
| --- | --- | --- | --- |
| A ball rolls into the wall of its level at 8 m/s | heard | heard | heard |
| A plank of 4 m tips over | heard | heard | heard |
| A player walks against a wall for 3 seconds | 169 | 1 | 1 |
| A player taps against a wall 10 times | 100 | 11 | 0 |
| A player holds on to a wall and falls 5 m on the floor of the same level | 193 | 1, and not the landing | 1, the landing |

**At a new place** is the only rule that hears the landing and stays silent for the tapping. It also needs no new state in a save. The places of the substep before are in the bytes of the solver, or in the contacts of the frame.

A place is known when the two touched there before the substep, on the same side and in the same plane. "There" is the area between the old points, and as far beyond it as a body can slide within a substep, plus 2 cm. So a body that slides or rolls over seams hears nothing.

Two things came up in Jolt:

- It stops a fast body with a sweep and leaves no contact in its cache. The next substep finds the wall and takes it for new. So the hits of the tick before are handed to the solver, and the same side does not count twice.
- It forgets the contacts of bodies that sleep. `jolt.cpp` keeps those already, and the rule reads them.

## What breaks

- `Physics.Contact` was a class for both dimensions. It is a type with the vector as a parameter now. `Physics2D.Contact` and `Physics3D.Contact` are still messages, with one more field.
- `Physics.Snapshot<B>` is `Snapshot<B, V>`. Only a solver package meets that.
- In 3D, `entered`, `exited` and `heard` tell of hard bounces that they missed. A fast hit also begins in its own substep, and not up to a tick later. A game that counts them counts more.
- `Contact.phase` has a fourth value, `"hit"`. A game that reads `heard(Physics2D.Contact)` and takes everything that is not `"end"` for a touch counts such a pair twice. A `switch` with a `never` check does not compile until it handles it.

## Limits

- `impulse` leaves out what lies on top, joints, friction and other hits in the same substep. A body that is hit off its centre turns, and gets less than `impulse` says. A box at 0.4 radians got 7.0 of 12.7.
- `point` jumps from a corner to the middle when a box lands so flat that both corners meet within a substep.
- Along the surface, `point` can be off by the way that the body slides within a substep and a gap of 2 cm. The worst was 4 cm, for a ball that comes in very flat and slow.
- A plank of 4 m that tips over on one flat floor says one hit of 10 m/s. On a floor of 1 m strips it said one to five. Parts nearer to its foot meet their strip first, and then the plank rocks. The loudest was between 3.6 and 10 m/s, so damage from a single hit can be too low there.
- A second edge that lands within a tick after the first one, on the same side, may not be told.
- The threshold of 1 m/s is fixed, and in the time of the match. A setting can be added later without a break.
- What the solver misses is not told. Two fast bodies can go by each other between two substeps, or be found deep in each other. In one of the 460 cases [below](#what-was-checked) Rapier's normal was useless, and the speed was wrong.
- Rapier slows a body down to 400 m/s, and `speed` is that of the slower one.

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

All of this was measured on the prototype. What concerns bodies that touch already comes first, and was measured last, on 0376771.

`again.ts` in the patch plays 18 scenes in both dimensions, at 1 and at 4 substeps. Among them:

| Scene | Hits after the first touch, 2D and 3D |
| --- | --- |
| Ball rolls into the wall of its level at 8 m/s | 8.0 m/s, and one more of 2 to 3 m/s where it climbs the wall and falls back. 3D at 4 substeps tells that one as a new touch |
| Plank of 4 m tips over on a flat floor | one, 9.9 to 10.0 m/s |
| Ball at 8 m/s meets a slope of 30° | one, 3.9 to 4.1 m/s. 8 · sin 30° is 4 |
| Player walks against a wall, stays and taps | one for the wall, and none after it |
| Player holds on to a wall and falls | one, on the floor |
| Player or ball goes over seams at 8 m/s | none |
| Heaps of 60 boxes and of 60 balls | none after tick 300 |

- The solver writes the same bytes as today's build in all 72 runs of these scenes.
- In the same 72 runs, a match that is restored in every tick has the same contacts and bytes.
- In the falling heaps below, bodies that touch already hit each other 2,343 times in 2D and 1,414 times in 3D. Each number is finite and survives a save.
- With this rule all 1,941 unit tests, the types and three e2e tests in Chromium pass.

The rest was measured before that rule. The first touches in the heaps are the same since. `check.ts` in the patch compares both solvers with geometry of its own. #1050 changed how Jolt solves fast hits, so the 3D column of the second table was measured again on 0376771. 2D has not changed since 0e908d2, and its two balls gave the same again.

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
- On 0376771 all 1,925 unit tests, the types and three e2e tests in Chromium pass. The other browser and e2e tests were not run.

**Time of a tick** when all bodies move, which is the worst case. Median of 5 runs in turns, with the range, on 4 shared cores, on 0e908d2:

| Bodies, substeps | 2D today | 2D now | 3D today | 3D now |
| --- | --- | --- | --- | --- |
| 128, 1 | 0.29 ms (0.24 to 0.30) | 0.33 ms (0.31 to 0.35) | 0.28 ms | 0.26 ms |
| 128, 4 | 0.54 ms (0.48 to 0.57) | 0.63 ms (0.61 to 0.66) | 0.50 ms | 0.47 ms |
| 512, 4 | 2.21 ms (2.06 to 2.35) | 2.68 ms (2.58 to 2.76) | 1.86 ms | 1.85 ms |

A game in 2D pays this also when it never listens. In a profile the reading of the bodies before each substep took 9 % and the hits 4 %. In 3D there is no measurable difference.

**The rule for touching bodies costs more.** The same scene, with the prototype before and after it. Median of 3 runs in turns, with the range, on 4 shared cores, on 0376771:

| Bodies, substeps | 2D before | 2D after | 3D before | 3D after |
| --- | --- | --- | --- | --- |
| 128, 1 | 0.37 ms (0.32 to 0.55) | 0.38 ms (0.37 to 0.41) | 0.25 ms (0.25 to 0.26) | 0.27 ms (0.27 to 0.28) |
| 128, 4 | 0.64 ms (0.64 to 0.67) | 0.78 ms (0.75 to 0.81) | 0.48 ms (0.40 to 0.59) | 0.55 ms (0.50 to 0.57) |
| 512, 4 | 2.83 ms (2.78 to 2.86) | 3.60 ms (3.56 to 3.63) | 1.81 ms (1.58 to 1.90) | 2.08 ms (2.02 to 2.09) |

It reads the contact of each touching pair that moves faster than 1 m/s, before and after each substep. A pair that rests is skipped.

## How to run the prototype

`packages/jolt/wasm/jolt.js` is built from the patch, so the patch leaves it out. Emscripten 7.0.5 has to be on the `PATH`, and `packages/jolt/native/.cache` must not hold an older build.

```bash
git apply design/contact-details/prototype.patch
packages/jolt/native/build.sh
pnpm install && pnpm run build
node --experimental-strip-types design/contact-details/check.ts
node --experimental-strip-types design/contact-details/again.ts 2
node --experimental-strip-types design/contact-details/again.ts 3
```

The guides, the changeset and the notes for agents are not written.
